/**
 * FIN-01: the operational finance ledger — record types, statuses, the allowed transitions, which
 * record can follow which, categories and the money maths. Shared by the server (which enforces
 * it) and the client (which only shows what is allowed).
 *
 * One cost moves through linked records, each with its own type:
 *
 *   estimate ─▶ quote ─▶ approved expense ─▶ invoice ─▶ payment ─▶ refund
 *                                       └──────────▶ payment (paid without an invoice)
 *
 * A record's parent is the record it came from. Expense and invoice statuses after "approved" /
 * "unpaid" follow from their children (settlementStatus) and are never set by hand.
 */

export const RECORD_TYPES = ["estimate", "quote", "expense", "invoice", "payment", "refund", "revenue"] as const;
export type RecordType = (typeof RECORD_TYPES)[number];

export const RECORD_TYPE_LABEL: Record<RecordType, string> = {
  estimate: "Estimate",
  quote: "Quote",
  expense: "Approved expense",
  invoice: "Invoice",
  payment: "Payment",
  refund: "Refund",
  revenue: "Revenue",
};

/** cost = money going out (suppliers, bills); income = money coming in (guests, customers). */
export const DIRECTIONS = ["cost", "income"] as const;
export type Direction = (typeof DIRECTIONS)[number];

export const STATUSES: Record<RecordType, readonly string[]> = {
  estimate: ["open", "pending_approval", "approved", "rejected", "expired", "void"],
  quote: ["open", "pending_approval", "approved", "rejected", "expired", "void"],
  expense: ["approved", "invoiced", "paid", "cancelled"],
  invoice: ["unpaid", "part_paid", "paid", "void"],
  payment: ["pending", "confirmed", "void"],
  refund: ["pending", "confirmed", "void"],
  revenue: ["recorded", "void"],
};

export const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  pending_approval: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
  expired: "Expired",
  void: "Void",
  invoiced: "Invoiced",
  paid: "Paid",
  cancelled: "Cancelled",
  unpaid: "Unpaid",
  part_paid: "Part paid",
  pending: "Pending",
  confirmed: "Confirmed",
  recorded: "Recorded",
};

/** Statuses that no longer count towards any total. */
export const DEAD_STATUSES = ["void", "rejected", "expired", "cancelled"] as const;
export const isDead = (status: string) => (DEAD_STATUSES as readonly string[]).includes(status);

export const INITIAL_STATUS: Record<RecordType, string> = {
  estimate: "open",
  quote: "open",
  expense: "approved",
  invoice: "unpaid",
  payment: "confirmed",
  refund: "confirmed",
  revenue: "recorded",
};

/**
 * What a person may do to a record. Approving / rejecting a quote that waits for an approval
 * request is the approval engine's job; settlement statuses follow from payments.
 */
export const MANUAL_TRANSITIONS: Record<RecordType, Record<string, readonly string[]>> = {
  estimate: { open: ["approved", "rejected", "void"] },
  quote: { open: ["approved", "rejected", "void"] },
  expense: { approved: ["cancelled"] },
  invoice: { unpaid: ["void"] },
  payment: { pending: ["confirmed", "void"], confirmed: ["void"] },
  refund: { pending: ["confirmed", "void"], confirmed: ["void"] },
  revenue: { recorded: ["void"] },
};

export function canTransition(type: RecordType, from: string, to: string): boolean {
  return (MANUAL_TRANSITIONS[type][from] ?? []).includes(to);
}

/** Which record types may follow a record of this type (become its children). */
export const CHILD_TYPES: Record<RecordType, readonly RecordType[]> = {
  estimate: ["quote", "expense"],
  quote: ["expense"],
  expense: ["invoice", "payment"],
  invoice: ["payment"],
  payment: ["refund"],
  refund: [],
  revenue: ["refund"],
};

/** Parent statuses that accept a new child of that type. */
export function canFollow(parent: { type: RecordType; status: string }, childType: RecordType): string | null {
  if (!CHILD_TYPES[parent.type].includes(childType)) return `A ${RECORD_TYPE_LABEL[childType].toLowerCase()} cannot follow a ${RECORD_TYPE_LABEL[parent.type].toLowerCase()}`;
  if (isDead(parent.status)) return `That ${RECORD_TYPE_LABEL[parent.type].toLowerCase()} is ${STATUS_LABEL[parent.status]?.toLowerCase() ?? parent.status}`;
  if (childType === "expense" && parent.status !== "approved") return "Approve it first";
  if (parent.type === "payment" && parent.status !== "confirmed") return "Only a confirmed payment can be refunded";
  if (parent.type === "invoice" && parent.status === "paid" && childType === "payment") return "That invoice is already paid";
  return null;
}

export function defaultDirection(type: RecordType): Direction {
  return type === "revenue" ? "income" : "cost";
}

/** Payments and refunds carry no tax of their own: the tax is on the invoice they pay. */
export const TAXABLE_TYPES: readonly RecordType[] = ["estimate", "quote", "expense", "invoice", "revenue"];

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function computeTotals(amount: number, taxRate: number) {
  const net = round2(amount);
  const tax = round2((net * taxRate) / 100);
  return { amount: net, taxAmount: tax, total: round2(net + tax) };
}

/**
 * Expense / invoice status from what follows them (statuses "cancelled" / "void" stay as they are).
 *   invoice: paid when confirmed payments minus refunds cover the total; part paid when some.
 *   expense: paid when every live invoice is paid (or, with no invoice, payments cover the total);
 *            invoiced while it has a live invoice; otherwise approved.
 */
export function settlementStatus(
  rec: { type: RecordType; status: string; total: number },
  children: Array<{ type: RecordType; status: string; total: number; netPaid?: number }>,
): string {
  if (rec.status === "cancelled" || rec.status === "void") return rec.status;
  const paidDirect = round2(children.filter((c) => c.type === "payment" && c.status === "confirmed").reduce((s, c) => s + (c.netPaid ?? c.total), 0));
  if (rec.type === "invoice") {
    if (rec.total > 0 ? paidDirect >= rec.total : paidDirect > 0) return "paid";
    return paidDirect > 0 ? "part_paid" : "unpaid";
  }
  if (rec.type === "expense") {
    const invoices = children.filter((c) => c.type === "invoice" && c.status !== "void");
    if (invoices.length) return invoices.every((i) => i.status === "paid") ? "paid" : "invoiced";
    return rec.total > 0 && paidDirect >= rec.total ? "paid" : "approved";
  }
  return rec.status;
}

export const FINANCE_CATEGORIES = [
  "cleaning", "maintenance", "repairs", "consumables", "utilities", "marketing", "telephony", "software",
  "commissions", "fees", "taxes", "rent", "payroll", "booking_income", "service_income", "other",
] as const;
export type FinanceCategory = (typeof FINANCE_CATEGORIES)[number];

export const CATEGORY_LABEL: Record<FinanceCategory, string> = {
  cleaning: "Cleaning",
  maintenance: "Maintenance",
  repairs: "Repairs",
  consumables: "Consumables & supplies",
  utilities: "Utilities",
  marketing: "Marketing",
  telephony: "Telephony",
  software: "Software & subscriptions",
  commissions: "Commissions",
  fees: "Bank & platform fees",
  taxes: "Taxes",
  rent: "Rent",
  payroll: "Staff & payroll",
  booking_income: "Booking income",
  service_income: "Service income",
  other: "Other",
};

export const PAYMENT_METHODS = ["bank_transfer", "card", "cash", "cheque", "online", "other"] as const;
export const PAYMENT_METHOD_LABEL: Record<(typeof PAYMENT_METHODS)[number], string> = {
  bank_transfer: "Bank transfer", card: "Card", cash: "Cash", cheque: "Cheque", online: "Online", other: "Other",
};

/** Files kept with a record (supplier quote PDF, invoice, receipt photo). */
export const ATTACHMENT_TYPES: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};
export const MAX_ATTACHMENT_MB = 10;
export const MAX_ATTACHMENTS = 10;
