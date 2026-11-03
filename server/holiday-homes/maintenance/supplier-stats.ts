/**
 * HHO-09: supplier performance, computed from their jobs each time it is read — so it is always up
 * to date with completed tickets, quotes, costs and ratings (nothing to keep in step).
 *
 *   jobs / completed / cancelled   tickets booked with them (resolved / verified / closed = completed)
 *   completion rate                completed ÷ (completed + cancelled)
 *   time to arrive                 booked (→ scheduled) to work started (→ in progress), average
 *   time to fix                    booked to resolved, average, on completed jobs
 *   quote acceptance               their quotes approved ÷ quotes decided (approved, rejected, expired)
 *   average cost                   per completed job: invoiced, else approved (FIN-01)
 *   rating                         the host's 1–5 ratings of their jobs, average
 */
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { EMPTY_STATS, type SupplierStats } from "@shared/suppliers";

const DONE = `('resolved', 'verified', 'closed')`;
const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : null);
const num = (v: unknown) => (v == null ? null : Math.round(Number(v)));

export async function supplierStats(userId: string, supplierId?: string): Promise<Map<string, SupplierStats>> {
  const params: unknown[] = [userId];
  const one = supplierId ? ` AND t.supplier_id = $${params.push(supplierId)}` : "";
  const oneQ = supplierId ? ` AND f.supplier_id = $2` : "";

  const [{ rows: jobs }, { rows: quotes }, { rows: costs }] = await Promise.all([
    utcQuery(pool,
      `WITH j AS (
         SELECT t.supplier_id, t.status, t.supplier_rating, t.resolved_at,
                coalesce((SELECT min(e.created_at) FROM maintenance_ticket_events e WHERE e.ticket_id = t.id AND e.type = 'status' AND e.data->>'to' = 'scheduled'),
                         (SELECT min(e.created_at) FROM maintenance_ticket_events e WHERE e.ticket_id = t.id AND e.type = 'supplier_booked')) AS booked_at,
                (SELECT min(e.created_at) FROM maintenance_ticket_events e WHERE e.ticket_id = t.id AND e.type = 'status' AND e.data->>'to' = 'in_progress') AS started_at
         FROM maintenance_tickets t WHERE t.user_id = $1 AND t.supplier_id IS NOT NULL${one})
       SELECT supplier_id, count(*)::int AS jobs,
              count(*) FILTER (WHERE status IN ${DONE})::int AS completed,
              count(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
              avg(extract(epoch FROM started_at - booked_at) / 60) FILTER (WHERE started_at >= booked_at) AS arrive,
              avg(extract(epoch FROM resolved_at - booked_at) / 60) FILTER (WHERE status IN ${DONE} AND resolved_at >= booked_at) AS fix,
              avg(supplier_rating)::float AS rating, count(supplier_rating)::int AS ratings
       FROM j GROUP BY supplier_id`, params),
    utcQuery(pool,
      `SELECT f.supplier_id, count(*)::int AS quotes,
              count(*) FILTER (WHERE f.status = 'approved')::int AS accepted,
              count(*) FILTER (WHERE f.status IN ('approved', 'rejected', 'expired'))::int AS decided
       FROM finance_records f WHERE f.user_id = $1 AND f.type IN ('quote', 'estimate') AND f.supplier_id IS NOT NULL${oneQ}
       GROUP BY f.supplier_id`, params),
    utcQuery(pool,
      `SELECT t.supplier_id, avg(c.cost)::float AS average_cost
       FROM maintenance_tickets t
       CROSS JOIN LATERAL (
         SELECT CASE WHEN coalesce(sum(f.total) FILTER (WHERE f.type = 'invoice'), 0) > 0 THEN sum(f.total) FILTER (WHERE f.type = 'invoice')
                     ELSE sum(f.total) FILTER (WHERE f.type = 'expense') END AS cost
         FROM finance_records f WHERE f.ticket_id = t.id AND f.supplier_id = t.supplier_id AND f.status NOT IN ('void', 'rejected', 'expired', 'cancelled')
       ) c
       WHERE t.user_id = $1 AND t.supplier_id IS NOT NULL AND t.status IN ${DONE} AND c.cost > 0${one}
       GROUP BY t.supplier_id`, params),
  ]);

  const out = new Map<string, SupplierStats>();
  const get = (id: string) => out.get(id) ?? out.set(id, { ...EMPTY_STATS }).get(id)!;
  for (const r of jobs) {
    Object.assign(get(r.supplier_id), {
      jobs: r.jobs, completed: r.completed, cancelled: r.cancelled, completionRate: pct(r.completed, r.completed + r.cancelled),
      avgArriveMinutes: num(r.arrive), avgFixMinutes: num(r.fix), rating: r.rating == null ? null : Math.round(r.rating * 10) / 10, ratings: r.ratings,
    });
  }
  for (const r of quotes) Object.assign(get(r.supplier_id), { quotes: r.quotes, quotesAccepted: r.accepted, quoteAcceptanceRate: pct(r.accepted, r.decided) });
  for (const r of costs) get(r.supplier_id).averageCost = Math.round(Number(r.average_cost) * 100) / 100;
  return out;
}
