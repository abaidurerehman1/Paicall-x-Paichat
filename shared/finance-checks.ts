/**
 * FIN-05: the anomaly rules, as pure functions over ledger rows (server/finance/checks.ts reads the
 * rows and keeps the flags). Each finding has a stable key — one flag per key — and a link to look.
 *
 *   missing_invoice    a job finished (ticket resolved / task done) X days ago, its approved cost
 *                      still has no invoice
 *   duplicate          two cost invoices from the same supplier with the same total within N days,
 *                      or with the same invoice number
 *   overdue            an invoice past its due date and not fully paid (ours to pay, or owed to us)
 *   invoice_mismatch   an invoice that does not match the approved cost it follows
 *   budget_overrun     this month's costs above a monthly budget (account, property and / or category)
 */

export const CHECK_RULES = ["missing_invoice", "duplicate", "overdue", "invoice_mismatch", "budget_overrun"] as const;
export type CheckRule = (typeof CHECK_RULES)[number];
export const CHECK_RULE_LABEL: Record<CheckRule, string> = {
  missing_invoice: "Job done, no invoice", duplicate: "Possible duplicate", overdue: "Overdue",
  invoice_mismatch: "Invoice ≠ approved", budget_overrun: "Over budget",
};

export type CheckSettings = { missingInvoiceDays: number; duplicateWindowDays: number; digest: boolean };
export const DEFAULT_CHECK_SETTINGS: CheckSettings = { missingInvoiceDays: 7, duplicateWindowDays: 3, digest: true };

export type Finding = {
  rule: CheckRule; key: string; recordId: string | null; relatedIds: string[]; link: string;
  title: string; detail: string; amount: number | null; currency: string | null;
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const money = (n: number, c: string) => `${c} ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const days = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const recordLink = (id: string) => `/app/finance/${id}`;

/** An approved cost whose job is done, and how long ago. */
export type CostRow = { id: string; number: number; total: number; currency: string; description: string; supplierName: string | null; doneOn: string | null; hasInvoice: boolean };
export function missingInvoices(rows: CostRow[], today: string, s: CheckSettings): Finding[] {
  return rows.filter((r) => !r.hasInvoice && r.doneOn && days(r.doneOn, today) >= s.missingInvoiceDays).map((r) => ({
    rule: "missing_invoice", key: `missing_invoice:${r.id}`, recordId: r.id, relatedIds: [], link: recordLink(r.id),
    title: `No invoice for ${r.description}${r.supplierName ? ` (${r.supplierName})` : ""}`,
    detail: `The job was done ${days(r.doneOn!, today)} days ago; the approved cost #${r.number} (${money(r.total, r.currency)}) has no invoice yet.`,
    amount: r.total, currency: r.currency,
  }));
}

export type InvoiceRow = { id: string; number: number; supplierId: string | null; supplierName: string | null; total: number; currency: string; date: string; reference: string | null };
/** Pairs of cost invoices that look like the same bill (each pair once, the newer one is linked). */
export function duplicates(rows: InvoiceRow[], s: CheckSettings): Finding[] {
  const out: Finding[] = [];
  const bySupplier = new Map<string, InvoiceRow[]>();
  for (const r of rows) if (r.supplierId) bySupplier.set(r.supplierId, [...(bySupplier.get(r.supplierId) ?? []), r]);
  for (const list of bySupplier.values()) {
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date) || a.number - b.number);
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = sorted[i], b = sorted[j];
        const sameRef = Boolean(a.reference && b.reference && a.reference.trim().toLowerCase() === b.reference.trim().toLowerCase());
        const sameAmount = a.currency === b.currency && a.total === b.total && Math.abs(days(a.date, b.date)) <= s.duplicateWindowDays;
        if (!sameRef && !sameAmount) continue;
        const [first, second] = [a.id, b.id].sort();
        out.push({
          rule: "duplicate", key: `duplicate:${first}:${second}`, recordId: b.id, relatedIds: [a.id], link: recordLink(b.id),
          title: `Possible duplicate invoice from ${b.supplierName ?? "a supplier"}`,
          detail: sameRef ? `Invoices #${a.number} and #${b.number} have the same number (${b.reference}).`
            : `Invoices #${a.number} (${a.date}) and #${b.number} (${b.date}) are both ${money(b.total, b.currency)}.`,
          amount: b.total, currency: b.currency,
        });
      }
    }
  }
  return out;
}

export type DueRow = { id: string; number: number; direction: "cost" | "income"; description: string; dueDate: string; left: number; currency: string; counterparty: string | null };
export function overdue(rows: DueRow[], today: string): Finding[] {
  return rows.filter((r) => r.dueDate < today && r.left > 0.005).map((r) => ({
    rule: "overdue", key: `overdue:${r.id}`, recordId: r.id, relatedIds: [], link: recordLink(r.id),
    title: r.direction === "cost" ? `Bill overdue: ${r.description}` : `Payment overdue from ${r.counterparty ?? "a customer"}: ${r.description}`,
    detail: `Invoice #${r.number} was due ${r.dueDate} (${days(r.dueDate, today)} days ago); ${money(round2(r.left), r.currency)} ${r.direction === "cost" ? "still to pay" : "still owed to you"}.`,
    amount: round2(r.left), currency: r.currency,
  }));
}

/** An approved cost and the invoices that follow it (their sum is compared, so deposit + final invoices are fine). */
export type MismatchRow = { expenseId: string; expenseNumber: number; expenseTotal: number; invoicesTotal: number; invoiceCount: number; latestInvoiceId: string; currency: string; supplierName: string | null };
export function mismatches(rows: MismatchRow[]): Finding[] {
  return rows.filter((r) => Math.abs(r.invoicesTotal - r.expenseTotal) >= 0.01).map((r) => {
    const diff = round2(r.invoicesTotal - r.expenseTotal);
    return {
      rule: "invoice_mismatch", key: `invoice_mismatch:${r.expenseId}`, recordId: r.latestInvoiceId, relatedIds: [r.expenseId], link: recordLink(r.latestInvoiceId),
      title: `Invoice ${diff > 0 ? "above" : "below"} the approved cost${r.supplierName ? ` (${r.supplierName})` : ""}`,
      detail: `${r.invoiceCount === 1 ? "The invoice is" : `${r.invoiceCount} invoices total`} ${money(r.invoicesTotal, r.currency)}; the approved cost #${r.expenseNumber} was ${money(r.expenseTotal, r.currency)} (${diff > 0 ? "+" : "−"}${money(Math.abs(diff), r.currency)}).`,
      amount: Math.abs(diff), currency: r.currency,
    };
  });
}

export type BudgetRow = { id: string; label: string; month: string; budget: number; spent: number; currency: string; link: string };
export function overBudget(rows: BudgetRow[]): Finding[] {
  return rows.filter((b) => b.spent > b.budget).map((b) => ({
    rule: "budget_overrun", key: `budget_overrun:${b.id}:${b.month}`, recordId: null, relatedIds: [], link: b.link,
    title: `Over budget: ${b.label} (${b.month})`,
    detail: `Spent ${money(b.spent, b.currency)} of a ${money(b.budget, b.currency)} monthly budget (${Math.round((b.spent / b.budget) * 100)}%).`,
    amount: round2(b.spent - b.budget), currency: b.currency,
  }));
}
