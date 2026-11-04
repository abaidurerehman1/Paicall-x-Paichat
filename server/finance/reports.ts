/**
 * FIN-04: reports from the ledger. reportEntries() reads the records that count (shared/finance-reports.ts
 * says which and how much); report() adds them up by the chosen dimensions; entriesFor() is the
 * drill-down behind any row, so every total can be traced to its records.
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { REPORT_DIMENSIONS, aggregate, categoryLabel, dimensionOf, type ReportDimension, type ReportEntry } from "@shared/finance-reports";
import { FinanceError } from "./records";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates are YYYY-MM-DD");
export const reportQuery = z.object({
  from: day,
  to: day,
  groupBy: z.string().default("property,month")
    .transform((v) => v.split(",").map((x) => x.trim()).filter(Boolean))
    .pipe(z.array(z.enum(REPORT_DIMENSIONS)).min(1).max(3)),
  propertyId: z.string().uuid().optional(),
  ownerId: z.string().uuid().optional(),
  supplierId: z.string().uuid().optional(),
  category: z.string().max(60).optional(),
}).refine((q) => q.from <= q.to, { message: "from must be on or before to" });
export type ReportQuery = z.infer<typeof reportQuery>;

/** The ledger records that count in reports for the period (and filters), with the amount each counts for. */
export async function reportEntries(userId: string, q: { from: string; to: string; propertyId?: string; ownerId?: string; supplierId?: string; category?: string; propertyIds?: string[] }): Promise<ReportEntry[]> {
  const params: unknown[] = [userId, q.from, q.to];
  const where = ["f.user_id = $1", "f.record_date BETWEEN $2::date AND $3::date"];
  if (q.propertyId) where.push(`f.property_id = $${params.push(q.propertyId)}`);
  if (q.propertyIds) where.push(`f.property_id = ANY($${params.push(q.propertyIds)}::varchar[])`);
  if (q.ownerId) where.push(`coalesce(f.owner_id, p.owner_id) = $${params.push(q.ownerId)}`);
  if (q.supplierId) where.push(`f.supplier_id = $${params.push(q.supplierId)}`);
  if (q.category) where.push(`f.category = $${params.push(q.category)}`);
  const { rows } = await utcQuery(pool,
    `SELECT f.id, f.number, f.type, f.direction, f.total, f.currency, f.record_date::text AS record_date, f.description, f.category, f.department,
            f.property_id, p.name AS property_name, coalesce(f.owner_id, p.owner_id) AS owner_id, o.name AS owner_name,
            f.supplier_id, s.name AS supplier_name, f.campaign_id, cmp.name AS campaign_name, f.contact_id, f.reservation_id, f.ticket_id,
            coalesce(c.display_name, nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), c.primary_email, c.primary_phone) AS contact_name,
            CASE WHEN f.type = 'expense'
                 THEN coalesce((SELECT sum(i.total) FROM finance_records i WHERE i.parent_id = f.id AND i.type = 'invoice' AND i.status <> 'void'), f.total)
                 ELSE f.total END AS counted
     FROM finance_records f
       LEFT JOIN properties p ON p.id = f.property_id
       LEFT JOIN property_owners o ON o.id = coalesce(f.owner_id, p.owner_id)
       LEFT JOIN suppliers s ON s.id = f.supplier_id
       LEFT JOIN campaigns cmp ON cmp.id = f.campaign_id
       LEFT JOIN global_contacts c ON c.id = f.contact_id
     WHERE ${where.join(" AND ")} AND (
          (f.direction = 'income' AND f.type = 'revenue' AND f.status = 'recorded')
       OR (f.direction = 'income' AND f.type = 'invoice' AND f.status <> 'void')
       OR (f.direction = 'income' AND f.type = 'refund' AND f.status = 'confirmed')
       OR (f.direction = 'cost' AND f.type = 'expense' AND f.status IN ('approved', 'invoiced', 'paid'))
       OR (f.direction = 'cost' AND f.type = 'invoice' AND f.parent_id IS NULL AND f.status <> 'void'))
     ORDER BY f.record_date, f.number`, params);
  return rows.map((r: any) => ({
    recordId: r.id, number: r.number, type: r.type, kind: r.direction === "income" ? "revenue" : "cost",
    amount: (r.type === "refund" ? -1 : 1) * Number(r.counted), currency: r.currency, date: r.record_date, description: r.description,
    propertyId: r.property_id, propertyName: r.property_name, ownerId: r.owner_id, ownerName: r.owner_name,
    supplierId: r.supplier_id, supplierName: r.supplier_name, category: r.category, department: r.department,
    campaignId: r.campaign_id, campaignName: r.campaign_name, contactId: r.contact_id, contactName: r.contact_name,
    reservationId: r.reservation_id, ticketId: r.ticket_id,
  }));
}

export async function report(userId: string, raw: unknown) {
  const q = reportQuery.parse(raw);
  const entries = await reportEntries(userId, q);
  const { rows, totals } = aggregate(entries, q.groupBy, categoryLabel);
  return { from: q.from, to: q.to, groupBy: q.groupBy, rows, totals, entries: entries.length };
}

/** The records behind one row: the same filters plus the row's keys (e.g. property=…&month=2026-11). */
export async function entriesFor(userId: string, raw: Record<string, unknown>) {
  const q = reportQuery.parse(raw);
  const entries = await reportEntries(userId, q);
  const keyed = REPORT_DIMENSIONS.filter((d) => typeof raw[`key_${d}`] === "string");
  if (keyed.some((d) => !q.groupBy.includes(d))) throw new FinanceError(400, "Filter only by the dimensions the report is grouped by");
  return entries.filter((e) => keyed.every((d) => {
    const want = raw[`key_${d}`] as string;
    const got = dimensionOf(e, d as ReportDimension, categoryLabel);
    return want === "" ? got.id == null : got.id === want;
  }) && (typeof raw.currency !== "string" || e.currency === raw.currency));
}
