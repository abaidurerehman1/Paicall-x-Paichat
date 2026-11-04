/**
 * FIN-04: financial reports from the FIN-01 ledger — revenue, costs and profit, grouped by any of
 * month / property / owner / supplier / category / department / campaign / customer. Pure: the
 * server builds the entries, the reports, exports and owner statements (HHO-17) all add them up
 * here, so every total reconciles with the records behind it.
 *
 * What counts (by the record's date, totals including tax, one currency per row — no conversion):
 *   revenue   revenue records (bookings: server/finance/booking-revenue.ts) and income invoices,
 *             minus confirmed refunds of them
 *   cost      approved expenses — at their invoiced amount once invoiced (the supplier's real
 *             price), else the approved amount — and bills (cost invoices not following an expense)
 * Quotes, estimates and payments are never counted (a payment settles a cost, it is not another one).
 */

import { CATEGORY_LABEL, type FinanceCategory } from "./finance";

export const categoryLabel = (c: string) => CATEGORY_LABEL[c as FinanceCategory] ?? c;

export const REPORT_DIMENSIONS = ["month", "property", "owner", "supplier", "category", "department", "campaign", "customer"] as const;
export type ReportDimension = (typeof REPORT_DIMENSIONS)[number];
export const DIMENSION_LABEL: Record<ReportDimension, string> = {
  month: "Month", property: "Property", owner: "Owner", supplier: "Supplier", category: "Category",
  department: "Department", campaign: "Campaign", customer: "Customer",
};

/** One record as it counts in a report: revenue or cost, the amount counted, its date and links. */
export type ReportEntry = {
  recordId: string; number: number; type: string; kind: "revenue" | "cost"; amount: number; currency: string; date: string; description: string;
  propertyId: string | null; propertyName: string | null; ownerId: string | null; ownerName: string | null;
  supplierId: string | null; supplierName: string | null; category: string; department: string | null;
  campaignId: string | null; campaignName: string | null; contactId: string | null; contactName: string | null;
  reservationId: string | null; ticketId: string | null;
};

export type ReportRow = {
  keys: Partial<Record<ReportDimension, { id: string | null; label: string }>>;
  currency: string; revenue: number; cost: number; profit: number; count: number;
};
export type ReportTotals = Array<{ currency: string; revenue: number; cost: number; profit: number; count: number }>;

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

const NONE: Record<ReportDimension, string> = {
  month: "", property: "No property", owner: "No owner", supplier: "No supplier", category: "", department: "No department", campaign: "No campaign", customer: "No customer",
};

export function dimensionOf(e: ReportEntry, d: ReportDimension, categoryLabel: (c: string) => string = (c) => c): { id: string | null; label: string } {
  switch (d) {
    case "month": return { id: e.date.slice(0, 7), label: e.date.slice(0, 7) };
    case "property": return { id: e.propertyId, label: e.propertyName ?? NONE.property };
    case "owner": return { id: e.ownerId, label: e.ownerName ?? NONE.owner };
    case "supplier": return { id: e.supplierId, label: e.supplierName ?? NONE.supplier };
    case "category": return { id: e.category, label: categoryLabel(e.category) };
    case "department": return { id: e.department, label: e.department ?? NONE.department };
    case "campaign": return { id: e.campaignId, label: e.campaignName ?? NONE.campaign };
    case "customer": return { id: e.contactId, label: e.contactName ?? NONE.customer };
  }
}

/** Adds the entries up per group (and currency). Rows sorted by each dimension's label, months in order. */
export function aggregate(entries: ReportEntry[], dims: ReportDimension[], categoryLabel?: (c: string) => string): { rows: ReportRow[]; totals: ReportTotals } {
  const rows = new Map<string, ReportRow>();
  const totals = new Map<string, ReportTotals[number]>();
  for (const e of entries) {
    const keys = Object.fromEntries(dims.map((d) => [d, dimensionOf(e, d, categoryLabel)])) as ReportRow["keys"];
    const k = JSON.stringify([...dims.map((d) => keys[d]!.id ?? `~${keys[d]!.label}`), e.currency]);
    const row = rows.get(k) ?? { keys, currency: e.currency, revenue: 0, cost: 0, profit: 0, count: 0 };
    const t = totals.get(e.currency) ?? { currency: e.currency, revenue: 0, cost: 0, profit: 0, count: 0 };
    for (const x of [row, t]) {
      if (e.kind === "revenue") x.revenue = round2(x.revenue + e.amount);
      else x.cost = round2(x.cost + e.amount);
      x.profit = round2(x.revenue - x.cost);
      x.count++;
    }
    rows.set(k, row);
    totals.set(e.currency, t);
  }
  const label = (r: ReportRow, d: ReportDimension) => r.keys[d]?.label ?? "";
  const sorted = [...rows.values()].sort((a, b) => {
    for (const d of dims) {
      const c = label(a, d).localeCompare(label(b, d));
      if (c) return c;
    }
    return a.currency.localeCompare(b.currency);
  });
  return { rows: sorted, totals: [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency)) };
}

/** Months from..to (YYYY-MM-DD) as YYYY-MM, e.g. for an empty-month-aware table. */
export function monthsBetween(from: string, to: string) {
  const out: string[] = [];
  let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
  const endY = Number(to.slice(0, 4)), endM = Number(to.slice(5, 7));
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    if (++m > 12) { m = 1; y++; }
    if (out.length > 240) break;
  }
  return out;
}

/** The first and last day of a month "YYYY-MM". */
export function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

// ── HHO-17: owner statements ─────────────────────────────────────────────────────────

export type OwnerFee = { feeType: "percentage" | "fixed_per_booking" | "fixed_monthly"; feeValue: number; feeBasis: "gross" | "net" };
/** A booking in a statement: what the guest paid (gross) and what was received (net, the revenue counted). */
export type StatementBooking = { recordId: string; reservationId: string | null; label: string; date: string; gross: number | null; net: number };

/**
 * The management fee for a month: a percentage of each booking (gross or net, per the owner's
 * basis), a fixed amount per booking, or a fixed amount per month (when the owner had any activity).
 */
export function managementFee(fee: OwnerFee, bookings: StatementBooking[], hadActivity: boolean) {
  if (fee.feeType === "fixed_monthly") return hadActivity ? round2(fee.feeValue) : 0;
  if (fee.feeType === "fixed_per_booking") return round2(fee.feeValue * bookings.filter((b) => b.reservationId).length);
  return round2(bookings.reduce((s, b) => s + ((fee.feeBasis === "gross" ? b.gross ?? b.net : b.net) * fee.feeValue) / 100, 0));
}
