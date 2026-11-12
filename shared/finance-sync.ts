/**
 * FIN-06: finance records to accounting tools (Xero, QuickBooks Online) and a live Google Sheet — the settings, a
 * supplier invoice as a bill, and the sheet's rows. Pure: the sync job, the settings dialog and the tests share it.
 *
 * What is pushed: every supplier invoice on the cost side (an approved expense's invoice, or a cost invoice on its own),
 * as a bill for its supplier, with its invoice file attached. A voided invoice voids (or deletes) its bill.
 */
import { CATEGORY_LABEL, FINANCE_CATEGORIES, STATUS_LABEL, type FinanceCategory } from "./finance";

export const ACCOUNTING_PROVIDERS = ["xero", "quickbooks"] as const;
export type AccountingProvider = (typeof ACCOUNTING_PROVIDERS)[number];
export const SHEETS_PROVIDER = "google_sheets";
export const FINANCE_SYNC_PROVIDERS = [...ACCOUNTING_PROVIDERS, SHEETS_PROVIDER] as const;

export const BILL_STATUSES = ["draft", "authorised"] as const;
export type BillStatus = (typeof BILL_STATUSES)[number];

export interface AccountingSettings {
  enabled: boolean;
  /** Only invoices recorded on or after this day (YYYY-MM-DD) are sent. */
  fromDate: string;
  /** How bills arrive: draft (for the accountant to review) or approved. */
  billStatus: BillStatus;
  /** The account (Xero code / QuickBooks id) per finance category; others use the default. */
  accounts: Partial<Record<FinanceCategory, string>>;
  defaultAccount: string | null;
  sendAttachments: boolean;
}

export interface SheetSettings {
  enabled: boolean;
  spreadsheetId: string | null;
  spreadsheetUrl: string | null;
}

export class FinanceSyncInputError extends Error {}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const account = (v: unknown) => {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (s.length > 64 || !/^[\w .:-]+$/.test(s)) throw new FinanceSyncInputError(`"${s.slice(0, 40)}" is not an account code`);
  return s;
};

export function defaultAccountingSettings(today: string): AccountingSettings {
  return { enabled: true, fromDate: today, billStatus: "draft", accounts: {}, defaultAccount: null, sendAttachments: true };
}

export function normalizeAccountingSettings(raw: unknown, base: AccountingSettings): AccountingSettings {
  const r = raw && typeof raw === "object" ? (raw as Record<string, any>) : {};
  const fromDate = r.fromDate === undefined ? base.fromDate : String(r.fromDate);
  if (!DATE.test(fromDate)) throw new FinanceSyncInputError("The start date is YYYY-MM-DD");
  const billStatus = r.billStatus === undefined ? base.billStatus : r.billStatus;
  if (!(BILL_STATUSES as readonly string[]).includes(billStatus)) throw new FinanceSyncInputError("Bills arrive as draft or authorised");
  const accounts: Partial<Record<FinanceCategory, string>> = { ...base.accounts };
  if (r.accounts !== undefined) {
    if (!r.accounts || typeof r.accounts !== "object") throw new FinanceSyncInputError("accounts: category → account");
    for (const [k, v] of Object.entries(r.accounts)) {
      if (!(FINANCE_CATEGORIES as readonly string[]).includes(k)) throw new FinanceSyncInputError(`Unknown category "${k.slice(0, 40)}"`);
      const a = account(v);
      if (a) accounts[k as FinanceCategory] = a; else delete accounts[k as FinanceCategory];
    }
  }
  return {
    enabled: typeof r.enabled === "boolean" ? r.enabled : base.enabled,
    fromDate, billStatus,
    accounts,
    defaultAccount: r.defaultAccount === undefined ? base.defaultAccount : account(r.defaultAccount),
    sendAttachments: typeof r.sendAttachments === "boolean" ? r.sendAttachments : base.sendAttachments,
  };
}

/** A supplier invoice as the sync reads it. */
export interface InvoiceRecord {
  id: string; number: number; reference: string | null; description: string | null; category: string | null;
  status: string; currency: string; amount: number; taxAmount: number; total: number;
  recordDate: string; dueDate: string | null;
  supplier: { id: string; name: string; email: string | null } | null;
}

/** The bill an accounting tool gets: amounts exclusive of tax, one line. */
export interface Bill {
  contactName: string;
  contactEmail: string | null;
  invoiceNumber: string;
  date: string;
  dueDate: string;
  currency: string;
  status: BillStatus;
  line: { description: string; amount: number; taxAmount: number; account: string | null };
  total: number;
  voided: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The bill for an invoice. The account comes from the category's mapping, else the default (null: the tool's first expense account). */
export function billFor(r: InvoiceRecord, s: AccountingSettings): Bill {
  const category = (FINANCE_CATEGORIES as readonly string[]).includes(String(r.category)) ? (r.category as FinanceCategory) : null;
  const label = category ? CATEGORY_LABEL[category] : null;
  const description = [r.description?.trim(), label && !r.description?.toLowerCase().includes(label.toLowerCase()) ? `(${label})` : null].filter(Boolean).join(" ") || `Invoice #${r.number}`;
  return {
    contactName: r.supplier?.name?.trim() || "Unspecified supplier",
    contactEmail: r.supplier?.email ?? null,
    // The supplier's own invoice number when it was read (FIN-02), else ours.
    invoiceNumber: (r.reference?.trim() || `INV-${r.number}`).slice(0, 255),
    date: r.recordDate,
    dueDate: r.dueDate ?? r.recordDate,
    currency: r.currency,
    status: s.billStatus,
    line: { description: description.slice(0, 4000), amount: round2(r.amount), taxAmount: round2(r.taxAmount), account: (category && s.accounts[category]) || s.defaultAccount },
    total: round2(r.total),
    voided: r.status === "void",
  };
}

/** Stable text of a bill, hashed to skip pushes that would change nothing. */
export function billKey(b: Bill): string {
  return JSON.stringify([b.contactName, b.contactEmail, b.invoiceNumber, b.date, b.dueDate, b.currency, b.status, b.line.description, b.line.amount, b.line.taxAmount, b.line.account, b.total, b.voided]);
}

// ── Google Sheets ────────────────────────────────────────────────────────────────────

export const SHEET_TITLE = "Finance records";
export const SHEET_HEADERS = [
  "Number", "Date", "Type", "Status", "Cost / income", "Description", "Category", "Supplier", "Property", "Currency",
  "Amount", "Tax", "Total", "Due date", "Reference", "Linked to", "Attachments", "Last change",
];
/** Rows written at most (the rest is left out with a note in the last row). */
export const MAX_SHEET_ROWS = 20_000;

export interface SheetRecord {
  number: number; recordDate: string; type: string; status: string; direction: string; description: string | null; category: string | null;
  supplier: string | null; property: string | null; currency: string; amount: number; taxAmount: number; total: number; dueDate: string | null;
  reference: string | null; parentNumber: number | null; attachments: number; updatedAt: string;
}

/** One record as a sheet row (values are written as plain text / numbers: nothing is evaluated as a formula). */
export function sheetRow(r: SheetRecord): Array<string | number> {
  return [
    r.number, r.recordDate, r.type, STATUS_LABEL[r.status] ?? r.status, r.direction, r.description ?? "",
    (CATEGORY_LABEL as Record<string, string>)[String(r.category)] ?? (r.category ?? ""), r.supplier ?? "", r.property ?? "", r.currency,
    round2(r.amount), round2(r.taxAmount), round2(r.total), r.dueDate ?? "", r.reference ?? "", r.parentNumber ? `#${r.parentNumber}` : "",
    r.attachments, r.updatedAt,
  ];
}
