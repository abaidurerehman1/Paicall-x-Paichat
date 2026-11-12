/**
 * FIN-06: what the sync needs from an accounting tool — a supplier (contact / vendor), a bill created or updated,
 * voided, a file attached, and the expense accounts for the category mapping. One adapter per tool.
 *
 * Errors: 401 / 403 mean the connection is broken (reconnect); anything else is an AccountingError for that record.
 */
import { ConnectionBrokenError, type ProviderContext } from "../integrations/types";
import { qboBase, xeroBase } from "../integrations/providers/accounting";
import type { Bill } from "@shared/finance-sync";

export class AccountingError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export interface RemoteBill { id: string; url: string | null }
export interface AccountingAdapter {
  label: string;
  findOrCreateContact(ctx: ProviderContext, name: string, email: string | null): Promise<string>;
  /** Creates the bill, or updates it when `remoteId` is given. */
  saveBill(ctx: ProviderContext, bill: Bill, contactId: string, remoteId: string | null): Promise<RemoteBill>;
  voidBill(ctx: ProviderContext, remoteId: string): Promise<void>;
  attach(ctx: ProviderContext, remoteId: string, file: { name: string; mime: string; bytes: Buffer }): Promise<void>;
  expenseAccounts(ctx: ProviderContext): Promise<Array<{ code: string; name: string }>>;
}

async function check(res: Response, what: string): Promise<any> {
  const data: any = await res.json().catch(() => ({}));
  if (res.status === 401 || res.status === 403) throw new ConnectionBrokenError(`${what}: access refused (${res.status}), reconnect`);
  if (!res.ok) {
    const detail = data?.Elements?.[0]?.ValidationErrors?.map((e: any) => e.Message).join("; ") || data?.Message || data?.Detail
      || data?.Fault?.Error?.map((e: any) => e.Detail || e.Message).join("; ") || data?.error?.message || "";
    throw new AccountingError(res.status, `${what} failed (${res.status})${detail ? `: ${String(detail).slice(0, 300)}` : ""}`);
  }
  return data;
}

const safeFileName = (name: string) => (name.replace(/[^\w.\- ]+/g, "_").trim() || "invoice").slice(0, 100);

// ── Xero ─────────────────────────────────────────────────────────────────────────────

const xeroFetch = (ctx: ProviderContext, path: string, init: RequestInit = {}) => ctx.authorizedFetch(`${xeroBase()}/api.xro/2.0${path}`, {
  ...init, headers: { Accept: "application/json", "xero-tenant-id": ctx.externalAccountId, ...(init.body && !(init.body instanceof Buffer) ? { "Content-Type": "application/json" } : {}), ...(init.headers as any) },
});

export const xeroAdapter: AccountingAdapter = {
  label: "Xero",
  async findOrCreateContact(ctx, name, email) {
    const where = encodeURIComponent(`Name=="${name.replace(/"/g, '\\"')}"`);
    const found = await check(await xeroFetch(ctx, `/Contacts?where=${where}`), "Xero contact lookup");
    if (found?.Contacts?.[0]?.ContactID) return String(found.Contacts[0].ContactID);
    const made = await check(await xeroFetch(ctx, "/Contacts", { method: "POST", body: JSON.stringify({ Contacts: [{ Name: name, ...(email ? { EmailAddress: email } : {}) }] }) }), "Xero contact");
    return String(made.Contacts[0].ContactID);
  },
  async saveBill(ctx, b, contactId, remoteId) {
    const line: Record<string, unknown> = { Description: b.line.description, Quantity: 1, UnitAmount: b.line.amount };
    if (b.line.account) line.AccountCode = b.line.account;
    if (b.line.taxAmount) line.TaxAmount = b.line.taxAmount;
    const invoice = {
      ...(remoteId ? { InvoiceID: remoteId } : {}),
      Type: "ACCPAY", Contact: { ContactID: contactId }, Date: b.date, DueDate: b.dueDate, InvoiceNumber: b.invoiceNumber,
      CurrencyCode: b.currency, Status: b.status === "authorised" ? "AUTHORISED" : "DRAFT",
      LineAmountTypes: b.line.taxAmount ? "Exclusive" : "NoTax", LineItems: [line],
    };
    const r = await check(await xeroFetch(ctx, "/Invoices", { method: "POST", body: JSON.stringify({ Invoices: [invoice] }) }), "Xero bill");
    const id = String(r.Invoices[0].InvoiceID);
    return { id, url: `https://go.xero.com/AccountsPayable/View.aspx?InvoiceID=${id}` };
  },
  async voidBill(ctx, remoteId) {
    // An approved bill is voided; a draft can only be deleted.
    try {
      await check(await xeroFetch(ctx, "/Invoices", { method: "POST", body: JSON.stringify({ Invoices: [{ InvoiceID: remoteId, Status: "VOIDED" }] }) }), "Xero void");
    } catch (e) {
      if (!(e instanceof AccountingError) || e.status !== 400) throw e;
      await check(await xeroFetch(ctx, "/Invoices", { method: "POST", body: JSON.stringify({ Invoices: [{ InvoiceID: remoteId, Status: "DELETED" }] }) }), "Xero delete");
    }
  },
  async attach(ctx, remoteId, file) {
    await check(await xeroFetch(ctx, `/Invoices/${remoteId}/Attachments/${encodeURIComponent(safeFileName(file.name))}`, {
      method: "PUT", headers: { "Content-Type": file.mime }, body: file.bytes,
    }), "Xero attachment");
  },
  async expenseAccounts(ctx) {
    const r = await check(await xeroFetch(ctx, `/Accounts?where=${encodeURIComponent('Class=="EXPENSE"')}`), "Xero accounts");
    return (r.Accounts ?? []).filter((a: any) => a.Code && a.Status !== "ARCHIVED").map((a: any) => ({ code: String(a.Code), name: String(a.Name) }));
  },
};

// ── QuickBooks Online ────────────────────────────────────────────────────────────────

const qboUrl = (ctx: ProviderContext, path: string) => `${qboBase()}/v3/company/${ctx.externalAccountId}${path}${path.includes("?") ? "&" : "?"}minorversion=73`;
const qboFetch = (ctx: ProviderContext, path: string, init: RequestInit = {}) => ctx.authorizedFetch(qboUrl(ctx, path), {
  ...init, headers: { Accept: "application/json", ...(typeof init.body === "string" ? { "Content-Type": "application/json" } : {}), ...(init.headers as any) },
});
const qboQuery = async (ctx: ProviderContext, q: string, what: string) => (await check(await qboFetch(ctx, `/query?query=${encodeURIComponent(q)}`), what))?.QueryResponse ?? {};
const qboText = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

export const quickbooksAdapter: AccountingAdapter = {
  label: "QuickBooks",
  async findOrCreateContact(ctx, name, email) {
    const found = await qboQuery(ctx, `select Id from Vendor where DisplayName = '${qboText(name)}'`, "QuickBooks vendor lookup");
    if (found.Vendor?.[0]?.Id) return String(found.Vendor[0].Id);
    const made = await check(await qboFetch(ctx, "/vendor", { method: "POST", body: JSON.stringify({ DisplayName: name.slice(0, 100), ...(email ? { PrimaryEmailAddr: { Address: email } } : {}) }) }), "QuickBooks vendor");
    return String(made.Vendor.Id);
  },
  async saveBill(ctx, b, vendorId, remoteId) {
    let account = b.line.account;
    if (!account) account = (await this.expenseAccounts(ctx))[0]?.code ?? null;
    if (!account) throw new AccountingError(400, "QuickBooks has no expense account: map the categories in the sync settings");
    const body: Record<string, unknown> = {
      VendorRef: { value: vendorId }, TxnDate: b.date, DueDate: b.dueDate, DocNumber: b.invoiceNumber.slice(0, 21), PrivateNote: b.line.description.slice(0, 4000),
      // Amounts include tax: QuickBooks applies its own tax codes, so the bill carries the invoice total.
      Line: [{ DetailType: "AccountBasedExpenseLineDetail", Amount: b.total, Description: b.line.description, AccountBasedExpenseLineDetail: { AccountRef: { value: account } } }],
    };
    if (remoteId) {
      const current = await check(await qboFetch(ctx, `/bill/${remoteId}`), "QuickBooks bill");
      Object.assign(body, { Id: remoteId, SyncToken: current.Bill.SyncToken });
    }
    const r = await check(await qboFetch(ctx, "/bill", { method: "POST", body: JSON.stringify(body) }), "QuickBooks bill");
    const id = String(r.Bill.Id);
    return { id, url: `https://app.qbo.intuit.com/app/bill?txnId=${id}` };
  },
  async voidBill(ctx, remoteId) {
    // Bills can't be voided in QuickBooks: an unpaid one is deleted.
    const current = await check(await qboFetch(ctx, `/bill/${remoteId}`), "QuickBooks bill");
    await check(await qboFetch(ctx, "/bill?operation=delete", { method: "POST", body: JSON.stringify({ Id: remoteId, SyncToken: current.Bill.SyncToken }) }), "QuickBooks delete");
  },
  async attach(ctx, remoteId, file) {
    const form = new FormData();
    const meta = { AttachableRef: [{ EntityRef: { type: "Bill", value: remoteId } }], FileName: safeFileName(file.name), ContentType: file.mime };
    form.append("file_metadata_0", new Blob([JSON.stringify(meta)], { type: "application/json" }), "metadata.json");
    form.append("file_content_0", new Blob([new Uint8Array(file.bytes)], { type: file.mime }), safeFileName(file.name));
    await check(await ctx.authorizedFetch(qboUrl(ctx, "/upload"), { method: "POST", headers: { Accept: "application/json" }, body: form }), "QuickBooks attachment");
  },
  async expenseAccounts(ctx) {
    const r = await qboQuery(ctx, "select Id, Name from Account where AccountType = 'Expense' and Active = true", "QuickBooks accounts");
    return (r.Account ?? []).map((a: any) => ({ code: String(a.Id), name: String(a.Name) }));
  },
};

export const ADAPTERS: Record<string, AccountingAdapter> = { xero: xeroAdapter, quickbooks: quickbooksAdapter };
