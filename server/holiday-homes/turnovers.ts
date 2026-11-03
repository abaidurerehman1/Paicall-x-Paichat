/**
 * OPS-01: holiday-home turnovers on the task engine. Every booking that checks out (from today -1
 * to 60 days ahead) has one "Turnover clean" task, due at the property's check-out time in its
 * time zone, linked to the property and the booking, with the account's turnover checklist and
 * cleaner (Properties → Turnovers) — or the best available cleaner: cleaning skill, covers the
 * area, working and not on leave then (OPS-02 suggestions).
 *
 * Kept in step with the bookings: a new booking gets its task, a moved checkout moves the task's
 * due time, a next arrival on the same day makes it high priority, a cancelled booking cancels its
 * task — unless work has started (then staff decide). The next guests' check-in (property
 * check-in time, default 15:00) is the task's hard deadline (OPS-04: priority rises as it nears,
 * the owner is alerted if the clean is unfinished shortly before).
 * Runs shortly after any booking change (manual, PMS, iCal) and every 5 minutes.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { isModuleEnabled } from "../services/workspace";
import { TaskError, createTask, setTaskStatus, updateTask, type TaskActor } from "../tasks/service";
import { getHolidayHomesSettings } from "./settings";
import { reservationEvents } from "./reservations";
import { suggestAssignees } from "../staff/service";
import { alertNoCleaner } from "./cleaning";

const SYSTEM: TaskActor = { type: "system", label: "Booking sync" };
const WINDOW_DAYS = 60;

/** The task's due time: checkout date + the guest's departure time (HHO-06 late checkout), else the property's check-out time (default 11:00), in the property's zone, as UTC. */
const DUE_SQL = `((r.check_out + coalesce(nullif(r.departure_time, ''), nullif(p.check_out_time, ''), '11:00')::time) AT TIME ZONE coalesce(nullif(p.timezone, ''), 'UTC')) AT TIME ZONE 'UTC'`;
/** The property's next arrival on or after this booking's checkout. */
const NEXT_ARRIVAL_SQL = `(SELECT min(n.check_in) FROM reservations n
  WHERE n.property_id = r.property_id AND n.id <> r.id AND n.kind = 'booking' AND n.status IN ('confirmed', 'pending') AND n.check_in >= r.check_out)`;

/** The next guests' check-in on or after this booking's checkout (their own arrival time when set — an early check-in), as UTC (NULL when none is booked). */
const ARRIVAL_SQL = `(SELECT ((n.check_in + coalesce(nullif(n.arrival_time, ''), nullif(p.check_in_time, ''), '15:00')::time) AT TIME ZONE coalesce(nullif(p.timezone, ''), 'UTC')) AT TIME ZONE 'UTC'
  FROM reservations n WHERE n.property_id = r.property_id AND n.id <> r.id AND n.kind = 'booking' AND n.status IN ('confirmed', 'pending') AND n.check_in >= r.check_out
  ORDER BY n.check_in LIMIT 1)`;
const ARRIVAL_LABEL = "Next guests arrive";

function describeTurnover(guest: string | null, checkOut: string, nextCheckIn: string | null) {
  return [
    `${guest ? `${guest} checks` : "Guests check"} out on ${checkOut}.`,
    nextCheckIn ? `Next arrival: ${nextCheckIn}${nextCheckIn === checkOut ? " (same day: must be ready for check-in)" : ""}.` : "No next arrival booked yet.",
  ].join(" ");
}

export async function syncTurnovers(userId: string) {
  const result = { created: 0, moved: 0, cancelled: 0, assigned: 0 };
  if (!(await isModuleEnabled(userId, "tasks")) || !(await isModuleEnabled(userId, "holiday_homes"))) return result;
  const settings = (await getHolidayHomesSettings(userId)).turnoverTasks;
  if (!settings.enabled) return result;

  // 1. Bookings checking out soon without a live turnover task
  const { rows: missing } = await utcQuery(pool,
    `SELECT r.id, r.property_id, r.check_out, r.guest_name, p.name AS property_name, ${DUE_SQL} AS due_at, ${NEXT_ARRIVAL_SQL} AS next_check_in,
            ${ARRIVAL_SQL} AS next_arrival_at
     FROM reservations r JOIN properties p ON p.id = r.property_id
     WHERE r.user_id = $1 AND r.kind = 'booking' AND r.status IN ('confirmed', 'pending') AND p.archived_at IS NULL
       AND r.check_out BETWEEN current_date - 1 AND current_date + ${WINDOW_DAYS}
       AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.reservation_id = r.id AND t.type = 'turnover' AND t.status <> 'cancelled')
     ORDER BY r.check_out`, [userId]);
  for (const r of missing) {
    const input = {
      type: "turnover", title: `Turnover clean: ${r.property_name}`,
      description: describeTurnover(r.guest_name, r.check_out, r.next_check_in),
      priority: r.next_check_in === r.check_out ? "high" : "normal",
      dueAt: new Date(r.due_at).toISOString(),
      deadlineAt: r.next_arrival_at ? new Date(r.next_arrival_at).toISOString() : null,
      deadlineLabel: r.next_arrival_at ? ARRIVAL_LABEL : null,
      propertyId: r.property_id, reservationId: r.id,
      checklist: settings.checklist,
      assignee: settings.assignee ?? (settings.autoAssign ? await bestCleaner(userId, r.property_id, new Date(r.due_at).toISOString()) : null),
    };
    try {
      await createTask(userId, input, SYSTEM);
    } catch (e) {
      if (!(e instanceof TaskError)) throw e;
      if (e.status === 409) continue; // made meanwhile by another run
      await createTask(userId, { ...input, assignee: null }, SYSTEM); // the cleaner left the team: unassigned
    }
    result.created++;
  }

  // 2. Live turnover tasks not started yet: booking cancelled, checkout moved, or a same-day arrival booked
  const { rows: live } = await utcQuery(pool,
    `SELECT t.id, t.due_at, t.deadline_at, t.priority, t.description, r.status AS booking_status, r.kind, r.guest_name, r.check_out,
            ${DUE_SQL} AS booking_due, ${NEXT_ARRIVAL_SQL} AS next_check_in, ${ARRIVAL_SQL} AS next_arrival_at
     FROM tasks t JOIN reservations r ON r.id = t.reservation_id JOIN properties p ON p.id = r.property_id
     WHERE t.user_id = $1 AND t.type = 'turnover' AND t.status IN ('pending', 'accepted', 'delayed', 'blocked')`, [userId]);
  for (const t of live) {
    if (t.booking_status === "cancelled" || t.kind !== "booking") {
      await setTaskStatus(userId, t.id, { status: "cancelled", reason: "The booking was cancelled" }, SYSTEM);
      result.cancelled++;
      continue;
    }
    const changes: Record<string, string | null> = {};
    if (new Date(t.booking_due).getTime() !== new Date(t.due_at).getTime()) changes.dueAt = new Date(t.booking_due).toISOString();
    const arrival = t.next_arrival_at ? new Date(t.next_arrival_at).getTime() : null;
    if (arrival !== (t.deadline_at ? new Date(t.deadline_at).getTime() : null)) {
      changes.deadlineAt = arrival ? new Date(arrival).toISOString() : null;
      changes.deadlineLabel = arrival ? ARRIVAL_LABEL : null;
    }
    const description = describeTurnover(t.guest_name, t.check_out, t.next_check_in);
    if (description !== t.description) changes.description = description;
    if (t.next_check_in === t.check_out && (t.priority === "low" || t.priority === "normal")) changes.priority = "high";
    if (Object.keys(changes).length) {
      await updateTask(userId, t.id, changes, SYSTEM);
      result.moved++;
    }
  }

  // 3. HHO-15: every checkout gets a cleaner — turnovers still without one are tried again (a cleaner
  //    added, back from leave…); none within a day of the checkout → the host is told once.
  if (!settings.assignee && settings.autoAssign) {
    const { rows: unassigned } = await utcQuery(pool,
      `SELECT t.id, t.number, t.due_at, t.property_id FROM tasks t
       WHERE t.user_id = $1 AND t.type = 'turnover' AND t.status = 'pending' AND t.assignee_id IS NULL AND t.property_id IS NOT NULL
         AND t.due_at > (now() AT TIME ZONE 'UTC') - interval '1 day'
       ORDER BY t.due_at LIMIT 100`, [userId]);
    for (const t of unassigned) {
      const due = new Date(t.due_at);
      const cleaner = await bestCleaner(userId, t.property_id, due.toISOString());
      if (cleaner) {
        await updateTask(userId, t.id, { assignee: cleaner }, SYSTEM).catch((e) => { if (!(e instanceof TaskError)) throw e; });
        result.assigned++;
      } else if (due.getTime() - Date.now() < 24 * 3_600_000) {
        await alertNoCleaner(userId, t.id);
      }
    }
  }
  return result;
}

/** The best suggestion that clearly fits (has the cleaning skill, not outside their area, available); otherwise nobody. */
async function bestCleaner(userId: string, propertyId: string, dueAt: string) {
  const { suggestions } = await suggestAssignees(userId, { type: "turnover", propertyId, dueAt });
  const best = suggestions.find((s) => s.type === "staff" && s.strong);
  return best ? { type: "staff" as const, id: best.id } : null;
}

// ── When it runs ─────────────────────────────────────────────────────────────────────

const pending = new Map<string, NodeJS.Timeout>();

/** Runs a sync for the account soon, once for a burst of booking changes (a PMS import, say). */
export function scheduleTurnoverSync(userId: string, delayMs = 2_000) {
  if (pending.has(userId)) return;
  pending.set(userId, setTimeout(() => {
    pending.delete(userId);
    syncTurnovers(userId).catch((e) => console.error("[Turnovers] sync failed:", e?.message ?? e));
  }, delayMs));
}

/** Every account with a booking checking out in the window. */
export async function syncAllTurnovers() {
  const { rows } = await utcQuery(pool,
    `SELECT DISTINCT user_id FROM reservations WHERE kind = 'booking' AND check_out BETWEEN current_date - 1 AND current_date + ${WINDOW_DAYS}`);
  let created = 0;
  for (const { user_id } of rows) {
    try {
      created += (await syncTurnovers(user_id)).created;
    } catch (e: any) {
      console.error(`[Turnovers] sync failed for ${user_id}:`, e?.message ?? e);
    }
  }
  return created;
}

let listening = false;
export function listenForBookingChanges() {
  if (listening) return;
  listening = true;
  reservationEvents.on("change", (c: { userId: string }) => scheduleTurnoverSync(c.userId));
}
