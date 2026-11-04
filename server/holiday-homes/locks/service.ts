/**
 * HHO-14: smart locks on properties and their time-limited codes.
 *
 *   reservation codes   every confirmed booking at a property with a lock gets its own code, valid
 *                       from check-in to check-out (shared/locks.ts stayWindow). Kept in step with the
 *                       booking: new dates → a new code; cancelled → revoked. (Booking changes and a
 *                       sweep every 5 minutes.)
 *   supplier codes      a booked supplier gets a code for the visit window (30 min before → 4 h after);
 *                       it is revoked as soon as they report the job done, or when the job is given to
 *                       someone else (server/holiday-homes/maintenance/job.ts)
 *   expiry              codes past their window are taken off the lock (every minute)
 *   events              battery low → a maintenance task "Replace the batteries" (one at a time);
 *                       repeated failed attempts or the lock going offline → the host is alerted
 *   lost key            the guest's own code is what the AI gives a locked-out guest first (issue triage)
 * Codes are stored encrypted; only the host (and the guest / supplier they are for) see them.
 */
import { z } from "zod";
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { decrypt, encrypt } from "../../integrations/crypto";
import { NotificationService } from "../../services/notification-service";
import { createTask, getTask } from "../../tasks/service";
import { HolidayHomesError, getProperty } from "../properties";
import { reservationEvents, type ReservationChange } from "../reservations";
import { LOCK_PROVIDERS, LOW_BATTERY, codeOpens, codeState, newCode, stayWindow, visitWindow } from "@shared/locks";
import { formatWhen } from "@shared/maintenance-quotes";
import { providerFor, type LockDevice } from "./providers";

const ID = /^[0-9a-f-]{36}$/i;
const FAILED_ATTEMPTS_ALERT = 3;

type LockRow = {
  id: string; user_id: string; property_id: string; provider: string; name: string; external_id: string | null; credentials_enc: string | null;
  battery_level: number | null; online: boolean; battery_task_id: string | null; last_event_at: Date | null; archived_at: Date | null; created_at: Date;
};
type CodeRow = {
  id: string; user_id: string; lock_id: string; kind: string; reservation_id: string | null; ticket_id: string | null; supplier_request_id: string | null;
  label: string; code_enc: string; external_code_id: string | null; starts_at: Date; ends_at: Date; status: string; error: string | null; revoked_at: Date | null; created_at: Date;
};

const device = (l: LockRow): LockDevice => ({ id: l.id, provider: l.provider, externalId: l.external_id, credentials: l.credentials_enc ? JSON.parse(decrypt(l.credentials_enc) ?? "{}") : null });

function lockView(l: LockRow) {
  return {
    id: l.id, propertyId: l.property_id, provider: l.provider, name: l.name, externalId: l.external_id, batteryLevel: l.battery_level, online: l.online,
    batteryTaskId: l.battery_task_id, lastEventAt: l.last_event_at, createdAt: l.created_at,
  };
}
function codeView(c: CodeRow, reveal = false) {
  return {
    id: c.id, lockId: c.lock_id, kind: c.kind, reservationId: c.reservation_id, ticketId: c.ticket_id, label: c.label,
    code: reveal ? decrypt(c.code_enc) : null, startsAt: c.starts_at, endsAt: c.ends_at, status: c.status, state: codeState({ status: c.status, startsAt: c.starts_at, endsAt: c.ends_at }),
    error: c.error, revokedAt: c.revoked_at, createdAt: c.created_at,
  };
}

// ── Locks ────────────────────────────────────────────────────────────────────────────

export const lockInput = z.object({
  provider: z.enum(LOCK_PROVIDERS),
  name: z.string().trim().min(1).max(120),
  externalId: z.string().trim().max(200).nullable().optional(),
});

export async function getLock(userId: string, id: string) {
  if (!ID.test(id)) throw new HolidayHomesError(404, "Lock not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM smart_locks WHERE id = $1 AND user_id = $2 AND archived_at IS NULL`, [id, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "Lock not found");
  return rows[0] as LockRow;
}

/** The property's lock (one per property). */
async function lockOf(propertyId: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM smart_locks WHERE property_id = $1 AND archived_at IS NULL ORDER BY created_at LIMIT 1`, [propertyId]);
  return (rows[0] as LockRow | undefined) ?? null;
}

export async function addLock(userId: string, propertyId: string, raw: unknown) {
  const input = lockInput.parse(raw);
  await getProperty(userId, propertyId);
  if (await lockOf(propertyId)) throw new HolidayHomesError(409, "This property already has a lock");
  const { rows } = await utcQuery(pool,
    `INSERT INTO smart_locks (user_id, property_id, provider, name, external_id) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [userId, propertyId, input.provider, input.name, input.externalId ?? null]);
  await utcQuery(pool, `UPDATE properties SET access_method = 'smart_lock', updated_at = now() WHERE id = $1 AND access_method IS NULL`, [propertyId]);
  await syncPropertyCodes(userId, propertyId);
  return lockView(rows[0]);
}

export async function removeLock(userId: string, id: string) {
  const lock = await getLock(userId, id);
  for (const c of await liveCodes(lock.id)) await revoke(lock, c, "lock removed");
  await utcQuery(pool, `UPDATE smart_locks SET archived_at = now(), updated_at = now() WHERE id = $1`, [lock.id]);
}

export async function lockDetail(userId: string, id: string) {
  const lock = await getLock(userId, id);
  const [{ rows: codes }, { rows: events }] = await Promise.all([
    utcQuery(pool, `SELECT * FROM lock_access_codes WHERE lock_id = $1 AND (status = 'active' OR created_at > now() - interval '30 days') ORDER BY starts_at DESC LIMIT 200`, [lock.id]),
    utcQuery(pool, `SELECT id, type, data, created_at FROM lock_events WHERE lock_id = $1 ORDER BY created_at DESC LIMIT 50`, [lock.id]),
  ]);
  return { ...lockView(lock), codes: (codes as CodeRow[]).map((c) => codeView(c)), events };
}

export async function propertyLocks(userId: string, propertyId: string) {
  await getProperty(userId, propertyId);
  const lock = await lockOf(propertyId);
  return lock ? [await lockDetail(userId, lock.id)] : [];
}

export async function revealCode(userId: string, codeId: string) {
  if (!ID.test(codeId)) throw new HolidayHomesError(404, "Code not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM lock_access_codes WHERE id = $1 AND user_id = $2`, [codeId, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "Code not found");
  return codeView(rows[0], true);
}

// ── Codes ────────────────────────────────────────────────────────────────────────────

async function liveCodes(lockId: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM lock_access_codes WHERE lock_id = $1 AND status = 'active'`, [lockId]);
  return rows as CodeRow[];
}

async function issue(lock: LockRow, spec: { kind: string; label: string; startsAt: Date; endsAt: Date; reservationId?: string | null; ticketId?: string | null; supplierRequestId?: string | null }) {
  const inUse = (await liveCodes(lock.id)).map((c) => decrypt(c.code_enc) ?? "");
  const code = newCode(inUse);
  let externalCodeId: string | null = null;
  let status = "active";
  let error: string | null = null;
  try {
    externalCodeId = (await providerFor(lock.provider).createCode(device(lock), { code, name: spec.label, startsAt: spec.startsAt, endsAt: spec.endsAt })).externalCodeId;
  } catch (e: any) {
    status = "failed";
    error = String(e?.message ?? e).slice(0, 300);
  }
  const { rows } = await utcQuery(pool,
    `INSERT INTO lock_access_codes (user_id, lock_id, kind, reservation_id, ticket_id, supplier_request_id, label, code_enc, external_code_id, starts_at, ends_at, status, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz::timestamp, $11::timestamptz::timestamp, $12, $13) RETURNING *`,
    [lock.user_id, lock.id, spec.kind, spec.reservationId ?? null, spec.ticketId ?? null, spec.supplierRequestId ?? null, spec.label.slice(0, 200), encrypt(code),
      externalCodeId, spec.startsAt.toISOString(), spec.endsAt.toISOString(), status, error]);
  if (status === "failed") {
    await NotificationService.create({ userId: lock.user_id, type: "smart_lock", priority: 1, title: `Door code not set on ${lock.name}`, message: `${spec.label}: ${error}`, link: `/app/properties/${lock.property_id}` }).catch(() => {});
  }
  return { row: rows[0] as CodeRow, code };
}

async function revoke(lock: LockRow, c: CodeRow, why: string, status: "revoked" | "expired" = "revoked") {
  if (c.external_code_id) {
    try {
      await providerFor(lock.provider).deleteCode(device(lock), c.external_code_id);
    } catch (e: any) {
      // Still marked: the provider is retried by nobody, so tell the host to check the lock.
      await NotificationService.create({ userId: lock.user_id, type: "smart_lock", priority: 1, title: `Remove a door code on ${lock.name}`, message: `${c.label}: ${e?.message ?? e}`, link: `/app/properties/${lock.property_id}` }).catch(() => {});
    }
  }
  await utcQuery(pool, `UPDATE lock_access_codes SET status = $2, revoked_at = now(), error = coalesce(error, $3) WHERE id = $1 AND status = 'active'`,
    [c.id, status, status === "revoked" ? why : null]);
}

/** A reservation's code, in line with the booking: issued, replaced (new dates) or revoked (cancelled / gone). */
export async function syncReservationCode(userId: string, reservationId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT r.id, r.property_id, r.status, r.kind, r.guest_name, r.check_in::text AS check_in, r.check_out::text AS check_out, r.arrival_time, r.departure_time,
            p.check_in_time, p.check_out_time, coalesce(nullif(p.timezone, ''), 'UTC') AS timezone
     FROM reservations r JOIN properties p ON p.id = r.property_id WHERE r.id = $1 AND r.user_id = $2`, [reservationId, userId]);
  const r = rows[0];
  const { rows: existing } = await utcQuery(pool, `SELECT * FROM lock_access_codes WHERE reservation_id = $1 AND status = 'active'`, [reservationId]);
  const lock = r ? await lockOf(r.property_id) : null;
  const wanted = r && lock && r.kind === "booking" && r.status === "confirmed";
  const win = wanted ? stayWindow({ checkIn: r.check_in, checkOut: r.check_out, arrivalTime: r.arrival_time, departureTime: r.departure_time },
    { checkInTime: r.check_in_time, checkOutTime: r.check_out_time, timezone: r.timezone }) : null;
  if (win && win.endsAt.getTime() < Date.now()) return "past";
  for (const c of existing as CodeRow[]) {
    const same = win && c.lock_id === lock!.id && new Date(c.starts_at).getTime() === win.startsAt.getTime() && new Date(c.ends_at).getTime() === win.endsAt.getTime();
    if (same) return "unchanged";
    const owner = await getLock(userId, c.lock_id).catch(() => null);
    if (owner) await revoke(owner, c, wanted ? "booking dates changed" : "booking cancelled");
  }
  if (!wanted || !win) return existing.length ? "revoked" : "none";
  await issue(lock!, { kind: "reservation", label: `${r.guest_name || "Guest"} (stay ${r.check_in} → ${r.check_out})`, startsAt: win.startsAt, endsAt: win.endsAt, reservationId: r.id });
  return existing.length ? "replaced" : "issued";
}

/** Codes for every current / upcoming booking at the property (after a lock is added, and in the sweep). */
export async function syncPropertyCodes(userId: string, propertyId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT id FROM reservations WHERE user_id = $1 AND property_id = $2 AND kind = 'booking' AND check_out >= (now() - interval '1 day')::date
       AND check_in <= (now() + interval '60 days')::date`, [userId, propertyId]);
  for (const r of rows) await syncReservationCode(userId, r.id);
}

/** The guest's code while it is valid or about to be (for the AI and a locked-out guest). */
export async function guestDoorCode(reservationId: string | null) {
  if (!reservationId) return null;
  const { rows } = await utcQuery(pool,
    `SELECT c.*, coalesce(nullif(p.timezone, ''), 'UTC') AS timezone FROM lock_access_codes c JOIN smart_locks l ON l.id = c.lock_id JOIN properties p ON p.id = l.property_id
     WHERE c.reservation_id = $1 AND c.status = 'active' AND c.ends_at > now() ORDER BY c.created_at DESC LIMIT 1`, [reservationId]);
  const c = rows[0];
  if (!c) return null;
  const now = new Date();
  return { code: decrypt(c.code_enc)!, from: formatWhen(new Date(c.starts_at), now, c.timezone), until: formatWhen(new Date(c.ends_at), now, c.timezone) };
}

/**
 * HHO-13: a supplier's code for the visit. Null when the property has no lock or there is no visit
 * time (then access is arranged as before).
 */
export async function issueSupplierCode(userId: string, t: { id: string; number: number; propertyId: string; scheduledFor: Date | string | null }, supplierName: string, requestId: string) {
  if (!t.scheduledFor) return null;
  const lock = await lockOf(t.propertyId);
  if (!lock) return null;
  await revokeTicketCodes(userId, t.id, "a new supplier code was issued");
  const win = visitWindow(new Date(t.scheduledFor));
  if (win.endsAt.getTime() < Date.now()) return null;
  const { row, code } = await issue(lock, { kind: "supplier", label: `${supplierName} (job #${t.number})`, startsAt: win.startsAt, endsAt: win.endsAt, ticketId: t.id, supplierRequestId: requestId });
  if (row.status !== "active") return null;
  const zone = (await getProperty(userId, t.propertyId)).timezone || "UTC";
  return { code, from: formatWhen(win.startsAt, new Date(), zone), until: formatWhen(win.endsAt, new Date(), zone) };
}

/** Revokes a ticket's supplier codes (job done, or given to someone else). */
export async function revokeTicketCodes(userId: string, ticketId: string, why: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM lock_access_codes WHERE user_id = $1 AND ticket_id = $2 AND status = 'active'`, [userId, ticketId]);
  for (const c of rows as CodeRow[]) {
    const lock = await getLock(userId, c.lock_id).catch(() => null);
    if (lock) await revoke(lock, c, why);
  }
  return rows.length;
}

export const manualCodeInput = z.object({
  label: z.string().trim().min(1).max(120),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
}).refine((c) => c.startsAt < c.endsAt, { message: "The code must end after it starts", path: ["endsAt"] });

export async function addManualCode(userId: string, lockId: string, raw: unknown) {
  const input = manualCodeInput.parse(raw);
  const lock = await getLock(userId, lockId);
  const { row, code } = await issue(lock, { kind: "manual", label: input.label, startsAt: new Date(input.startsAt), endsAt: new Date(input.endsAt) });
  return { ...codeView(row), code };
}

export async function revokeCodeById(userId: string, codeId: string) {
  const c = await revealCode(userId, codeId);
  if (c.status !== "active") throw new HolidayHomesError(409, "This code is no longer active");
  const { rows } = await utcQuery(pool, `SELECT * FROM lock_access_codes WHERE id = $1`, [codeId]);
  await revoke(await getLock(userId, c.lockId), rows[0], "revoked by the host");
}

// ── Events ───────────────────────────────────────────────────────────────────────────

export type LockEvent =
  | { type: "battery"; level: number }
  | { type: "failed_attempts"; count: number }
  | { type: "offline" } | { type: "online" }
  | { type: "code_used" | "code_rejected"; codeId?: string | null; label?: string | null };

/** What a lock reported (provider webhook or the test lock's simulator). */
export async function handleLockEvent(lock: LockRow, e: LockEvent) {
  await utcQuery(pool, `INSERT INTO lock_events (lock_id, user_id, type, data) VALUES ($1, $2, $3, $4)`, [lock.id, lock.user_id, e.type, JSON.stringify(e)]);
  await utcQuery(pool, `UPDATE smart_locks SET last_event_at = now(), updated_at = now() WHERE id = $1`, [lock.id]);
  const property = await getProperty(lock.user_id, lock.property_id);
  if (e.type === "battery") {
    await utcQuery(pool, `UPDATE smart_locks SET battery_level = $2 WHERE id = $1`, [lock.id, e.level]);
    if (e.level <= LOW_BATTERY) {
      const open = lock.battery_task_id ? await getTask(lock.user_id, lock.battery_task_id).catch(() => null) : null;
      if (!open || ["completed", "cancelled"].includes(open.status)) {
        const task = await createTask(lock.user_id, {
          type: "maintenance", priority: e.level <= 10 ? "urgent" : "high", propertyId: lock.property_id,
          title: `Replace the batteries: ${lock.name} (${property.name})`,
          description: `The smart lock reported ${e.level}% battery. Replace the batteries before it stops opening for guests.`,
          checklist: ["Replace the batteries", "Test a door code"],
        }, { type: "system", label: "Smart lock" });
        await utcQuery(pool, `UPDATE smart_locks SET battery_task_id = $2 WHERE id = $1`, [lock.id, task.id]);
      }
    } else if (e.level >= 50) {
      await utcQuery(pool, `UPDATE smart_locks SET battery_task_id = NULL WHERE id = $1`, [lock.id]);
    }
  } else if (e.type === "failed_attempts" && e.count >= FAILED_ATTEMPTS_ALERT) {
    await NotificationService.create({ userId: lock.user_id, type: "smart_lock", priority: 1, displayType: "both", title: `${e.count} wrong codes at ${property.name}`,
      message: `${lock.name}: someone entered a wrong code ${e.count} times.`, link: `/app/properties/${lock.property_id}` }).catch(() => {});
  } else if (e.type === "offline" || e.type === "online") {
    await utcQuery(pool, `UPDATE smart_locks SET online = $2 WHERE id = $1`, [lock.id, e.type === "online"]);
    if (e.type === "offline") {
      await NotificationService.create({ userId: lock.user_id, type: "smart_lock", priority: 1, title: `${lock.name} is offline`, message: `${property.name}: new door codes can't reach the lock until it is back online.`,
        link: `/app/properties/${lock.property_id}` }).catch(() => {});
    }
  }
}

/** The test lock: someone types a code at a moment — does the door open? (Recorded like a real lock's event.) */
export async function tryCode(userId: string, lockId: string, code: string, at?: string | null) {
  const lock = await getLock(userId, lockId);
  if (lock.provider !== "test") throw new HolidayHomesError(400, "Only the test lock can be tried here");
  const when = at ? new Date(at) : new Date();
  if (Number.isNaN(when.getTime())) throw new HolidayHomesError(400, "Invalid time");
  const { rows } = await utcQuery(pool, `SELECT * FROM lock_access_codes WHERE lock_id = $1`, [lock.id]);
  const match = (rows as CodeRow[]).find((c) => decrypt(c.code_enc) === code && codeOpens({ status: c.status, startsAt: c.starts_at, endsAt: c.ends_at }, when));
  await handleLockEvent(lock, match ? { type: "code_used", codeId: match.id, label: match.label } : { type: "code_rejected" });
  return { opens: Boolean(match), label: match?.label ?? null };
}

export const simulateInput = z.discriminatedUnion("event", [
  z.object({ event: z.literal("battery"), level: z.number().int().min(0).max(100) }),
  z.object({ event: z.literal("failed_attempts"), count: z.number().int().min(1).max(100) }),
  z.object({ event: z.literal("offline") }),
  z.object({ event: z.literal("online") }),
]);

export async function simulate(userId: string, lockId: string, raw: unknown) {
  const lock = await getLock(userId, lockId);
  if (lock.provider !== "test") throw new HolidayHomesError(400, "Only the test lock can simulate events");
  const e = simulateInput.parse(raw);
  await handleLockEvent(lock, e.event === "battery" ? { type: "battery", level: e.level } : e.event === "failed_attempts" ? { type: "failed_attempts", count: e.count } : { type: e.event });
  return lockDetail(userId, lock.id);
}

// ── Background ───────────────────────────────────────────────────────────────────────

/** Takes codes past their window off the lock. */
export async function expireCodes() {
  const { rows } = await utcQuery(pool, `SELECT * FROM lock_access_codes WHERE status = 'active' AND ends_at <= now() LIMIT 200`);
  for (const c of rows as CodeRow[]) {
    const { rows: l } = await utcQuery(pool, `SELECT * FROM smart_locks WHERE id = $1`, [c.lock_id]);
    if (l[0]) await revoke(l[0], c, "window ended", "expired").catch((e) => console.error("[Locks] expiry failed:", e?.message ?? e));
  }
  return rows.length;
}

/** Codes for upcoming bookings at every property with a lock (catches anything the events missed). */
export async function sweepLockCodes() {
  const { rows } = await utcQuery(pool, `SELECT user_id, property_id FROM smart_locks WHERE archived_at IS NULL`);
  for (const l of rows) await syncPropertyCodes(l.user_id, l.property_id).catch((e) => console.error("[Locks] code sweep failed:", e?.message ?? e));
}

let listening = false;
export function listenForLockBookings() {
  if (listening) return;
  listening = true;
  reservationEvents.on("change", (c: ReservationChange) => {
    syncReservationCode(c.userId, c.reservationId).catch((e) => console.error("[Locks] reservation code failed:", e?.message ?? e));
  });
}
