/**
 * HHO-02: reservations. One write path for every source (manual, PMS sync, iCal), so the rules
 * are the same everywhere:
 *   - a source's reservation is matched on (source, external id) and updated in place;
 *   - an overlap with another active reservation of the property is flagged on both
 *     (conflict_with_id) and the owner is notified once (double booking);
 *   - every change is published on reservationEvents (cleaning tasks, HHO-15, listen there).
 * Dates are property-local calendar dates; check-out is exclusive (the night before is the last).
 */
import { EventEmitter } from "events";
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { NotificationService } from "../services/notification-service";
import { HolidayHomesError } from "./properties";

export const CHANNELS = ["airbnb", "booking_com", "vrbo", "direct", "other"] as const;
export const RESERVATION_STATUSES = ["inquiry", "pending", "confirmed", "cancelled"] as const;
/** Statuses that occupy the calendar. */
export const ACTIVE = ["pending", "confirmed"];

export type ReservationChange = { userId: string; reservationId: string; propertyId: string; change: "created" | "updated" | "cancelled" };
/** Published after every create / update / cancel. */
export const reservationEvents = new EventEmitter();
reservationEvents.setMaxListeners(50);

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Dates are YYYY-MM-DD");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Times are HH:MM").nullable().optional().or(z.literal("").transform(() => null));
export const reservationInput = z.object({
  propertyId: z.string().uuid(),
  channel: z.enum(CHANNELS).default("direct"),
  kind: z.enum(["booking", "block"]).default("booking"),
  status: z.enum(RESERVATION_STATUSES).default("confirmed"),
  guestName: z.string().trim().max(200).nullable().optional(),
  guestEmail: z.string().trim().email().max(200).nullable().optional().or(z.literal("").transform(() => null)),
  guestPhone: z.string().trim().max(40).nullable().optional(),
  guestsCount: z.number().int().min(0).max(500).nullable().optional(),
  checkIn: day,
  checkOut: day,
  /** HHO-06: this guest's own arrival / departure time (early check-in, late checkout); empty = the property's. */
  arrivalTime: hhmm,
  departureTime: hhmm,
  totalAmount: z.number().min(0).max(100_000_000).nullable().optional(),
  payoutAmount: z.number().min(0).max(100_000_000).nullable().optional(),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/, "Currency is a 3-letter code").nullable().optional(),
  notes: z.string().trim().max(5000).nullable().optional(),
}).refine((r) => r.checkOut > r.checkIn, { message: "Check-out must be after check-in", path: ["checkOut"] });
export type ReservationInput = z.infer<typeof reservationInput>;

export function reservationRow(r: any) {
  return {
    id: r.id, propertyId: r.property_id, propertyName: r.property_name ?? null, source: r.source, sourceRef: r.source_ref, externalId: r.external_id,
    channel: r.channel, kind: r.kind, status: r.status, guestContactId: r.guest_contact_id, guestName: r.guest_name, guestEmail: r.guest_email,
    guestPhone: r.guest_phone, guestsCount: r.guests_count, checkIn: r.check_in, checkOut: r.check_out,
    arrivalTime: (r.arrival_time ?? null) as string | null, departureTime: (r.departure_time ?? null) as string | null,
    nights: Math.round((Date.parse(r.check_out) - Date.parse(r.check_in)) / 86_400_000),
    totalAmount: r.total_amount == null ? null : Number(r.total_amount), payoutAmount: r.payout_amount == null ? null : Number(r.payout_amount),
    currency: r.currency, notes: r.notes, conflictWithId: r.conflict_with_id, cancelledAt: r.cancelled_at, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}
export type ReservationOut = ReturnType<typeof reservationRow>;

async function assertProperty(userId: string, propertyId: string) {
  const { rows } = await utcQuery(pool, `SELECT id, name FROM properties WHERE id = $1 AND user_id = $2`, [propertyId, userId]);
  if (!rows[0]) throw new HolidayHomesError(400, "That property is not in this account");
  return rows[0];
}

/**
 * Recomputes double-booking flags for a property and notifies the owner about overlaps that are
 * new. Two active guest bookings overlap when one starts before the other ends. Blocks are left
 * out: channels mirror each other's bookings as blocked nights, so a block over a booking is normal.
 */
export async function refreshConflicts(userId: string, propertyId: string): Promise<number> {
  const { rows } = await utcQuery(pool,
    `WITH clashes AS (
       SELECT a.id, (array_agg(b.id ORDER BY b.check_in, b.id))[1] AS other
       FROM reservations a JOIN reservations b
         ON b.property_id = a.property_id AND b.id <> a.id AND b.kind = 'booking' AND b.status = ANY($2::text[])
        AND b.check_in < a.check_out AND a.check_in < b.check_out
       WHERE a.property_id = $1 AND a.kind = 'booking' AND a.status = ANY($2::text[])
       GROUP BY a.id)
     UPDATE reservations r SET conflict_with_id = o.other
     FROM (SELECT r2.id, ov.other FROM reservations r2 LEFT JOIN clashes ov ON ov.id = r2.id WHERE r2.property_id = $1) o
     WHERE r.id = o.id AND r.conflict_with_id IS DISTINCT FROM o.other
     RETURNING r.id, r.conflict_with_id, r.check_in, r.check_out`,
    [propertyId, ACTIVE]);
  const newConflicts = rows.filter((r: any) => r.conflict_with_id);
  if (newConflicts.length) {
    const { rows: p } = await utcQuery(pool, `SELECT name FROM properties WHERE id = $1`, [propertyId]);
    const first = newConflicts[0];
    await NotificationService.create({
      userId, type: "reservation_conflict", priority: 1,
      title: `Possible double booking: ${p[0]?.name ?? "property"}`,
      message: `Two reservations overlap around ${first.check_in} – ${first.check_out}. Check the calendar and cancel or move one.`,
      link: `/app/reservations?property=${propertyId}`,
    }).catch((e: any) => console.warn("[Holiday homes] conflict notification failed:", e?.message ?? e));
  }
  return newConflicts.length;
}

/**
 * Whether any night from checkIn up to checkOut (exclusive) is already taken in the property's calendar: an active
 * booking or a block (an owner's block or another channel's booking both mean the nights can't be sold).
 */
export async function nightsTaken(userId: string, propertyId: string, checkIn: string, checkOut: string): Promise<boolean> {
  const { rows } = await pool.query(
    `SELECT 1 FROM reservations WHERE user_id = $1 AND property_id = $2 AND status = ANY($3::text[])
       AND check_in < $5::date AND check_out > $4::date LIMIT 1`,
    [userId, propertyId, ACTIVE, checkIn, checkOut]);
  return rows.length > 0;
}

function emit(change: ReservationChange) {
  setImmediate(() => reservationEvents.emit("change", change));
}

/** What the host receives can't be more than what the guest paid (manual bookings; PMS data is taken as sent). */
function assertPayout(r: ReservationInput) {
  if (r.payoutAmount != null && r.totalAmount != null && r.payoutAmount > r.totalAmount) {
    throw new HolidayHomesError(400, "The payout can't be more than the total");
  }
}

export async function createReservation(userId: string, raw: unknown) {
  const r = reservationInput.parse(raw);
  assertPayout(r);
  await assertProperty(userId, r.propertyId);
  const { rows } = await utcQuery(pool,
    `INSERT INTO reservations (user_id, property_id, source, channel, kind, status, guest_name, guest_email, guest_phone, guests_count,
                               check_in, check_out, total_amount, payout_amount, currency, notes, arrival_time, departure_time)
     VALUES ($1, $2, 'manual', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING id`,
    [userId, r.propertyId, r.channel, r.kind, r.status, r.guestName ?? null, r.guestEmail ?? null, r.guestPhone ?? null, r.guestsCount ?? null,
     r.checkIn, r.checkOut, r.totalAmount ?? null, r.payoutAmount ?? null, r.currency?.toUpperCase() ?? null, r.notes ?? null, r.arrivalTime ?? null, r.departureTime ?? null]);
  await refreshConflicts(userId, r.propertyId);
  emit({ userId, reservationId: rows[0].id, propertyId: r.propertyId, change: "created" });
  return getReservation(userId, rows[0].id);
}

export async function updateReservation(userId: string, id: string, raw: unknown) {
  const current = await getReservation(userId, id);
  if (current.source !== "manual") throw new HolidayHomesError(409, `This reservation is kept in step with ${current.source === "ical" ? "the iCal link" : current.source}; change it there.`);
  const r = reservationInput.parse({ ...current, ...(raw as object), propertyId: (raw as any)?.propertyId ?? current.propertyId });
  assertPayout(r);
  await assertProperty(userId, r.propertyId);
  await utcQuery(pool,
    `UPDATE reservations SET property_id = $3, channel = $4, kind = $5, status = $6, guest_name = $7, guest_email = $8, guest_phone = $9,
       guests_count = $10, check_in = $11, check_out = $12, total_amount = $13, payout_amount = $14, currency = $15, notes = $16,
       arrival_time = $17, departure_time = $18,
       cancelled_at = CASE WHEN $6 = 'cancelled' THEN coalesce(cancelled_at, now()) ELSE NULL END, updated_at = now()
     WHERE id = $1 AND user_id = $2`,
    [id, userId, r.propertyId, r.channel, r.kind, r.status, r.guestName ?? null, r.guestEmail ?? null, r.guestPhone ?? null, r.guestsCount ?? null,
     r.checkIn, r.checkOut, r.totalAmount ?? null, r.payoutAmount ?? null, r.currency?.toUpperCase() ?? null, r.notes ?? null, r.arrivalTime ?? null, r.departureTime ?? null]);
  await refreshConflicts(userId, r.propertyId);
  if (r.propertyId !== current.propertyId) await refreshConflicts(userId, current.propertyId);
  emit({ userId, reservationId: id, propertyId: r.propertyId, change: r.status === "cancelled" ? "cancelled" : "updated" });
  return getReservation(userId, id);
}

/** For sources (PMS / iCal): create or update by (source, external id). Returns what happened. */
export async function upsertExternalReservation(userId: string, input: ReservationInput & { source: "hostaway" | "ical" | string; sourceRef: string | null; externalId: string }): Promise<{ id: string; change: "created" | "updated" | "cancelled" | "unchanged" }> {
  const r = reservationInput.parse(input);
  const { rows: before } = await utcQuery(pool, `SELECT property_id FROM reservations WHERE user_id = $1 AND source = $2 AND external_id = $3`, [userId, input.source, input.externalId]);
  const { rows } = await utcQuery(pool,
    `INSERT INTO reservations AS t (user_id, property_id, source, source_ref, external_id, channel, kind, status, guest_name, guest_email, guest_phone,
                                guests_count, check_in, check_out, total_amount, payout_amount, currency, notes, arrival_time, departure_time, cancelled_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, CASE WHEN $8 = 'cancelled' THEN now() END)
     ON CONFLICT (user_id, source, external_id) WHERE external_id IS NOT NULL DO UPDATE SET
       property_id = EXCLUDED.property_id, source_ref = EXCLUDED.source_ref, channel = EXCLUDED.channel, kind = EXCLUDED.kind, status = EXCLUDED.status,
       guest_name = coalesce(EXCLUDED.guest_name, t.guest_name), guest_email = coalesce(EXCLUDED.guest_email, t.guest_email),
       guest_phone = coalesce(EXCLUDED.guest_phone, t.guest_phone), guests_count = coalesce(EXCLUDED.guests_count, t.guests_count),
       check_in = EXCLUDED.check_in, check_out = EXCLUDED.check_out, total_amount = coalesce(EXCLUDED.total_amount, t.total_amount),
       payout_amount = coalesce(EXCLUDED.payout_amount, t.payout_amount), currency = coalesce(EXCLUDED.currency, t.currency),
       notes = coalesce(EXCLUDED.notes, t.notes),
       arrival_time = coalesce(EXCLUDED.arrival_time, t.arrival_time), departure_time = coalesce(EXCLUDED.departure_time, t.departure_time),
       cancelled_at = CASE WHEN EXCLUDED.status = 'cancelled' THEN coalesce(t.cancelled_at, now()) ELSE NULL END,
       updated_at = now()
     WHERE (t.property_id, t.channel, t.kind, t.status, t.check_in, t.check_out, t.guest_name, t.guest_email, t.guest_phone, t.guests_count, t.total_amount, t.payout_amount, t.currency,
            t.arrival_time, t.departure_time)
       IS DISTINCT FROM (EXCLUDED.property_id, EXCLUDED.channel, EXCLUDED.kind, EXCLUDED.status, EXCLUDED.check_in, EXCLUDED.check_out,
         coalesce(EXCLUDED.guest_name, t.guest_name), coalesce(EXCLUDED.guest_email, t.guest_email), coalesce(EXCLUDED.guest_phone, t.guest_phone),
         coalesce(EXCLUDED.guests_count, t.guests_count), coalesce(EXCLUDED.total_amount, t.total_amount), coalesce(EXCLUDED.payout_amount, t.payout_amount),
         coalesce(EXCLUDED.currency, t.currency),
         coalesce(EXCLUDED.arrival_time, t.arrival_time), coalesce(EXCLUDED.departure_time, t.departure_time))
     RETURNING t.id, (xmax = 0) AS inserted`,
    [userId, r.propertyId, input.source, input.sourceRef, input.externalId, r.channel, r.kind, r.status, r.guestName ?? null, r.guestEmail ?? null,
     r.guestPhone ?? null, r.guestsCount ?? null, r.checkIn, r.checkOut, r.totalAmount ?? null, r.payoutAmount ?? null, r.currency?.toUpperCase() ?? null, r.notes ?? null,
     r.arrivalTime ?? null, r.departureTime ?? null]);
  if (!rows[0]) {
    const { rows: existing } = await utcQuery(pool, `SELECT id FROM reservations WHERE user_id = $1 AND source = $2 AND external_id = $3`, [userId, input.source, input.externalId]);
    return { id: existing[0].id, change: "unchanged" };
  }
  const change = rows[0].inserted ? "created" : r.status === "cancelled" ? "cancelled" : "updated";
  await refreshConflicts(userId, r.propertyId);
  if (before[0] && before[0].property_id !== r.propertyId) await refreshConflicts(userId, before[0].property_id);
  emit({ userId, reservationId: rows[0].id, propertyId: r.propertyId, change });
  return { id: rows[0].id, change };
}

/** For sources: reservations they no longer list are cancelled (e.g. an iCal event that disappeared). */
export async function cancelMissingExternal(userId: string, source: string, sourceRef: string, keepExternalIds: string[], opts: { fromDate?: string } = {}) {
  const { rows } = await utcQuery(pool,
    `UPDATE reservations SET status = 'cancelled', cancelled_at = now(), updated_at = now()
     WHERE user_id = $1 AND source = $2 AND source_ref = $3 AND status <> 'cancelled' AND NOT (external_id = ANY($4::text[]))
       AND ($5::date IS NULL OR check_out > $5::date)
     RETURNING id, property_id`,
    [userId, source, sourceRef, keepExternalIds, opts.fromDate ?? null]);
  const props = new Set<string>();
  for (const r of rows) {
    props.add(r.property_id);
    emit({ userId, reservationId: r.id, propertyId: r.property_id, change: "cancelled" });
  }
  for (const p of props) await refreshConflicts(userId, p);
  return rows.length;
}

const SELECT = `SELECT r.*, p.name AS property_name FROM reservations r JOIN properties p ON p.id = r.property_id`;

export async function getReservation(userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HolidayHomesError(404, "Reservation not found");
  const { rows } = await utcQuery(pool, `${SELECT} WHERE r.id = $1 AND r.user_id = $2`, [id, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "Reservation not found");
  return reservationRow(rows[0]);
}

export async function listReservations(userId: string, f: { propertyId?: string; from?: string; to?: string; includeCancelled?: boolean; limit?: number }) {
  const params: unknown[] = [userId];
  const where = ["r.user_id = $1"];
  if (f.propertyId) { params.push(f.propertyId); where.push(`r.property_id = $${params.length}`); }
  if (f.from) { params.push(f.from); where.push(`r.check_out > $${params.length}::date`); }
  if (f.to) { params.push(f.to); where.push(`r.check_in < $${params.length}::date`); }
  if (!f.includeCancelled) where.push(`r.status <> 'cancelled'`);
  const limit = Math.min(Math.max(f.limit ?? 500, 1), 2000);
  const { rows } = await utcQuery(pool, `${SELECT} WHERE ${where.join(" AND ")} ORDER BY r.check_in, p.name LIMIT ${limit}`, params);
  return rows.map(reservationRow);
}

// ── Occupancy status ────────────────────────────────────────────────────────────────

function localNow(zone: string | null, now: Date) {
  const tz = zone || "UTC";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(now).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

/**
 * Keeps property status in step with bookings: "occupied" from check-in time on the arrival day
 * until check-out time on the departure day (the guest's own times when set, HHO-06), then
 * "vacant_dirty"; the turnover clean and inspection take it on from there (cleaning → inspecting →
 * ready, server/holiday-homes/cleaning.ts). Guests arriving while it is still being cleaned make it
 * "occupied". Statuses set by hand for blocked / maintenance are left alone.
 */
export async function updateOccupancy(now = new Date()): Promise<number> {
  const { rows: props } = await utcQuery(pool,
    `SELECT p.id, p.user_id, p.status, p.timezone, coalesce(p.check_in_time, '15:00') AS cin, coalesce(p.check_out_time, '11:00') AS cout
     FROM properties p WHERE p.archived_at IS NULL AND p.status IN ('occupied', 'vacant_dirty', 'cleaning', 'inspecting', 'ready')`);
  let changed = 0;
  for (const p of props) {
    const t = localNow(p.timezone, now);
    // Occupied from check-in time on the arrival day until check-out time on the departure day.
    const { rows } = await utcQuery(pool,
      `SELECT 1 FROM reservations WHERE property_id = $1 AND kind = 'booking' AND status = ANY($2::text[])
         AND (check_in < $3::date OR (check_in = $3::date AND $4 >= coalesce(arrival_time, $5)))
         AND (check_out > $3::date OR (check_out = $3::date AND $4 < coalesce(departure_time, $6)))
       LIMIT 1`,
      [p.id, ACTIVE, t.date, t.time, p.cin, p.cout]);
    const occupied = rows.length > 0;
    const next = occupied ? "occupied" : p.status === "occupied" ? "vacant_dirty" : p.status;
    if (next !== p.status) {
      await utcQuery(pool, `UPDATE properties SET status = $2, status_changed_at = now(), updated_at = now() WHERE id = $1 AND status = $3`, [p.id, next, p.status]);
      changed++;
    }
  }
  return changed;
}
