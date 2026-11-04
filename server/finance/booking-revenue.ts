/**
 * FIN-04: bookings are revenue in the ledger. Each confirmed booking with an amount (from the PMS,
 * HHO-03, or typed in) has one revenue record ("Booking income"): the payout received when known,
 * else the booking total; dated on the check-in day; linked to the property, its owner and the
 * reservation; no tax added (prices from channels already include it). When the booking changes,
 * the record follows: a different amount, date or currency voids it and records it again;
 * a cancelled booking voids it. Records are never edited (FIN-01).
 *
 * Runs right after a booking changes and as a sweep every 5 minutes (server/holiday-homes/jobs.ts).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getWorkspaceSettings, isModuleEnabled } from "../services/workspace";
import { reservationEvents, type ReservationChange } from "../holiday-homes/reservations";
import { createRecord, setStatus, type FinanceActor } from "./records";

const SYSTEM: FinanceActor = { type: "system" };
const CHANNEL: Record<string, string> = { airbnb: "Airbnb", booking_com: "Booking.com", vrbo: "Vrbo", direct: "direct", other: "other" };

/** Brings one reservation's revenue record in line with the booking. Returns what changed. */
export async function syncBookingRevenue(userId: string, reservationId: string): Promise<"created" | "replaced" | "voided" | "unchanged"> {
  const { rows } = await utcQuery(pool,
    `SELECT r.id, r.property_id, r.status, r.kind, r.guest_name, r.channel, r.check_in::text AS check_in, r.check_out::text AS check_out,
            r.total_amount, r.payout_amount, r.currency
     FROM reservations r WHERE r.id = $1 AND r.user_id = $2`, [reservationId, userId]);
  const r = rows[0];
  const { rows: existing } = await utcQuery(pool,
    `SELECT id, total, currency, record_date::text AS record_date FROM finance_records
     WHERE user_id = $1 AND reservation_id = $2 AND type = 'revenue' AND status = 'recorded' AND category = 'booking_income'`, [userId, reservationId]);
  const current = existing[0];
  const amount = r ? Number(r.payout_amount ?? r.total_amount ?? 0) : 0;
  const wanted = r && r.kind === "booking" && r.status === "confirmed" && amount > 0;

  if (!wanted) {
    if (!current) return "unchanged";
    await setStatus(userId, current.id, { status: "void", note: r ? `Booking ${r.status === "cancelled" ? "cancelled" : "no longer has an amount"}` : "Booking removed" }, SYSTEM);
    return "voided";
  }
  const currency = (r.currency || (await getWorkspaceSettings(userId)).currency || "USD").toUpperCase();
  if (current && Number(current.total) === amount && current.currency === currency && current.record_date === r.check_in) return "unchanged";
  if (current) await setStatus(userId, current.id, { status: "void", note: "The booking changed; recorded again" }, SYSTEM);
  await createRecord(userId, {
    type: "revenue", category: "booking_income", amount, taxRate: 0, currency, recordDate: r.check_in,
    description: `Booking: ${r.guest_name || "guest"} (${CHANNEL[r.channel] ?? r.channel}) ${r.check_in} → ${r.check_out}`.slice(0, 500),
    notes: r.payout_amount != null && r.total_amount != null && Number(r.total_amount) !== amount ? `Guest paid ${currency} ${Number(r.total_amount)}; payout ${currency} ${amount}` : null,
    propertyId: r.property_id, reservationId: r.id,
  }, SYSTEM);
  return current ? "replaced" : "created";
}

/** Every booking changed in the last day, or with no revenue record yet (accounts with Finance on). */
export async function sweepBookingRevenue() {
  const { rows } = await utcQuery(pool,
    `SELECT r.id, r.user_id FROM reservations r
     WHERE r.kind = 'booking' AND (r.updated_at > now() - interval '1 day'
       OR (r.status = 'confirmed' AND coalesce(r.payout_amount, r.total_amount, 0) > 0
           AND NOT EXISTS (SELECT 1 FROM finance_records f WHERE f.reservation_id = r.id AND f.type = 'revenue' AND f.category = 'booking_income')))
     ORDER BY r.updated_at DESC LIMIT 500`);
  const enabled = new Map<string, boolean>();
  let changed = 0;
  for (const r of rows) {
    try {
      if (!enabled.has(r.user_id)) enabled.set(r.user_id, await isModuleEnabled(r.user_id, "finance"));
      if (!enabled.get(r.user_id)) continue;
      if ((await syncBookingRevenue(r.user_id, r.id)) !== "unchanged") changed++;
    } catch (e: any) {
      console.error("[Finance] booking revenue sync failed:", e?.message ?? e);
    }
  }
  return changed;
}

let listening = false;
export function listenForBookingRevenue() {
  if (listening) return;
  listening = true;
  reservationEvents.on("change", (c: ReservationChange) => {
    (async () => {
      if (!(await isModuleEnabled(c.userId, "finance"))) return;
      await syncBookingRevenue(c.userId, c.reservationId);
    })().catch((e) => console.error("[Finance] booking revenue failed:", e?.message ?? e));
  });
}
