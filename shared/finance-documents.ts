/**
 * FIN-02: supplier invoices and receipts read by the AI. Pure: what the AI returned is normalised
 * here, checked (does it add up? does it match the approved cost?) and turned into the ledger's
 * amount + tax rate. The server (server/finance/documents.ts) does the reading and the matching.
 */

export const DOCUMENT_STATUSES = ["processing", "needs_review", "recorded", "not_invoice", "discarded", "failed"] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
export const DOCUMENT_STATUS_LABEL: Record<DocumentStatus, string> = {
  processing: "Reading…", needs_review: "Needs review", recorded: "Recorded", not_invoice: "Not an invoice", discarded: "Discarded", failed: "Could not read",
};
/** Below this the AI's reading waits for a person. */
export const REVIEW_CONFIDENCE = 0.7;

export type InvoiceLine = { description: string; quantity: number | null; amount: number | null };
export type InvoiceReading = {
  isInvoice: boolean; supplierName: string | null; invoiceNumber: string | null; invoiceDate: string | null; dueDate: string | null;
  currency: string | null; subtotal: number | null; tax: number | null; total: number | null; lines: InvoiceLine[];
  ticketRef: number | null; confidence: number;
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: unknown) => {
  if (typeof v === "number") return Number.isFinite(v) ? round2(v) : null;
  if (typeof v !== "string") return null;
  const n = Number(v.replace(/[^\d.-]/g, ""));
  return v.trim() && Number.isFinite(n) ? round2(n) : null;
};
const text = (v: unknown, max = 200) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);
const isoDate = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.trim()) && !Number.isNaN(Date.parse(v.trim())) ? v.trim() : null);

/** Whatever the AI answered → a clean reading (unknown fields null, never thrown). */
export function normalizeReading(raw: unknown): InvoiceReading {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const lines = Array.isArray(r.lines) ? r.lines.slice(0, 50).map((l: any) => ({ description: text(l?.description, 300) ?? "", quantity: num(l?.quantity), amount: num(l?.amount) })).filter((l) => l.description) : [];
  let subtotal = num(r.subtotal), tax = num(r.tax), total = num(r.total);
  if (total == null && subtotal != null) total = round2(subtotal + (tax ?? 0));
  if (subtotal == null && total != null && tax != null) subtotal = round2(total - tax);
  const ref = typeof r.ticketRef === "number" ? r.ticketRef : typeof r.ticketRef === "string" ? Number(/\d+/.exec(r.ticketRef)?.[0]) : NaN;
  const conf = Number(r.confidence);
  return {
    isInvoice: r.isInvoice !== false, supplierName: text(r.supplierName), invoiceNumber: text(r.invoiceNumber, 120),
    invoiceDate: isoDate(r.invoiceDate), dueDate: isoDate(r.dueDate), currency: typeof r.currency === "string" && /^[A-Za-z]{3}$/.test(r.currency.trim()) ? r.currency.trim().toUpperCase() : null,
    subtotal: subtotal != null && subtotal >= 0 ? subtotal : null, tax: tax != null && tax >= 0 ? tax : null, total: total != null && total > 0 ? total : null,
    lines, ticketRef: Number.isInteger(ref) && ref > 0 ? ref : null, confidence: Number.isFinite(conf) ? Math.min(1, Math.max(0, conf)) : 0.5,
  };
}

/**
 * The ledger keeps amount before tax + a tax rate; the total must come out exactly as printed.
 * When the printed tax does not give an exact rate (or there is none), the total is recorded as
 * the amount with no tax.
 */
export function ledgerAmounts(r: Pick<InvoiceReading, "subtotal" | "tax" | "total">): { amount: number; taxRate: number } {
  const total = r.total ?? 0;
  if (r.subtotal != null && r.tax != null && r.tax > 0 && r.subtotal > 0 && round2(r.subtotal + r.tax) === total) {
    const rate = Math.round((r.tax / r.subtotal) * 100 * 1000) / 1000;
    if (rate <= 100 && round2(r.subtotal + round2((r.subtotal * rate) / 100)) === total) return { amount: r.subtotal, taxRate: rate };
  }
  return { amount: total, taxRate: 0 };
}

const money = (n: number, c: string) => `${c} ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** What a person should look at: unreadable parts, sums that don't add up, a price different from the approved one. */
export function invoiceIssues(r: InvoiceReading, approved: { total: number; currency: string } | null): string[] {
  const issues: string[] = [];
  if (!r.isInvoice) return ["This does not look like an invoice or receipt"];
  if (r.total == null) issues.push("No total found");
  if (r.confidence < REVIEW_CONFIDENCE) issues.push(`The AI is not sure it read it right (${Math.round(r.confidence * 100)}%)`);
  if (r.subtotal != null && r.tax != null && r.total != null && round2(r.subtotal + r.tax) !== r.total) {
    issues.push(`Subtotal + tax (${round2(r.subtotal + r.tax)}) is not the total (${r.total})`);
  }
  const lineSum = round2(r.lines.reduce((s, l) => s + (l.amount ?? 0), 0));
  if (r.lines.length && r.lines.every((l) => l.amount != null) && r.subtotal != null && lineSum !== r.subtotal && lineSum !== r.total) {
    issues.push(`The lines add up to ${lineSum}, not ${r.subtotal}`);
  }
  if (approved && r.total != null) {
    if (r.currency && r.currency !== approved.currency) issues.push(`Invoice in ${r.currency}, approved in ${approved.currency}`);
    else if (r.total !== approved.total) {
      const diff = round2(r.total - approved.total);
      issues.push(`${money(Math.abs(diff), approved.currency)} ${diff > 0 ? "more" : "less"} than the approved ${money(approved.total, approved.currency)}`);
    }
  }
  return issues;
}

/** Only these issues stop an invoice from being recorded on its own (a price difference is recorded and flagged). */
export function blocksRecording(issue: string) {
  return !/ (more|less) than the approved /.test(issue);
}
