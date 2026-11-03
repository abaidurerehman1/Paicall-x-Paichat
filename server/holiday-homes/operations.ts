/**
 * HHO-06: data for the operations calendar (/app/operations) — every property with its live status,
 * the stays around the period, and the turnover cleans (with cleaner, progress, photos and the
 * inspection) for checkouts in the period plus any still open from the week before. The page reads
 * it with shared/operations.ts (days, flags, gaps, risk).
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getWorkspaceSettings } from "../services/workspace";
import { assigneeDirectory } from "../tasks/service";
import { addDays, type OpsPerson, type OpsProperty, type OpsStay, type OpsTurnover } from "@shared/operations";
import { getHolidayHomesSettings } from "./settings";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
export const operationsQuery = z.object({
  from: z.string().regex(DATE, "from: use YYYY-MM-DD").optional(),
  days: z.coerce.number().int().min(1).max(14).default(7),
});

const todayIn = (zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

export async function operationsCalendar(userId: string, raw: unknown) {
  const q = operationsQuery.parse(raw);
  const zone = (await getWorkspaceSettings(userId)).timezone || "UTC";
  const today = todayIn(zone);
  const from = q.from ?? today;
  const to = addDays(from, q.days - 1);

  const { rows: props } = await utcQuery(pool,
    `SELECT id, name, city, status, status_changed_at, coalesce(nullif(check_in_time, ''), '15:00') AS cin, coalesce(nullif(check_out_time, ''), '11:00') AS cout,
            coalesce(nullif(timezone, ''), $2) AS tz
     FROM properties WHERE user_id = $1 AND archived_at IS NULL ORDER BY name`, [userId, zone]);
  const properties: OpsProperty[] = props.map((p) => ({
    id: p.id, name: p.name, city: p.city, status: p.status, statusChangedAt: iso(p.status_changed_at)!, checkInTime: p.cin, checkOutTime: p.cout, timeZone: p.tz,
  }));

  // Stays around the period (a month either side, for gaps and the next arrival).
  const { rows: res } = await utcQuery(pool,
    `SELECT r.id, r.property_id, r.kind, r.status, r.channel, r.guest_name, r.guests_count, r.check_in::text AS check_in, r.check_out::text AS check_out,
            r.arrival_time, r.departure_time
     FROM reservations r JOIN properties p ON p.id = r.property_id
     WHERE r.user_id = $1 AND p.archived_at IS NULL AND r.status IN ('confirmed', 'pending')
       AND r.check_in <= $3::date + 31 AND r.check_out >= $2::date - 31
     ORDER BY r.check_in`, [userId, from, to]);
  const stays: OpsStay[] = res.map((r) => ({
    id: r.id, propertyId: r.property_id, kind: r.kind, status: r.status, channel: r.channel, guestName: r.guest_name, guestsCount: r.guests_count,
    checkIn: r.check_in, checkOut: r.check_out, arrivalTime: r.arrival_time, departureTime: r.departure_time,
  }));

  // Turnovers for checkouts in the period, and any still open from the week before.
  const { rows: cleans } = await utcQuery(pool,
    `SELECT t.id, t.number, t.property_id, t.reservation_id, r.check_out::text AS check_out, t.status, t.due_at, t.deadline_at, t.assignee_type, t.assignee_id,
            (SELECT count(*) FROM jsonb_array_elements(coalesce(t.checklist, '[]'::jsonb)) i WHERE (i->>'done')::boolean)::int AS done,
            jsonb_array_length(coalesce(t.checklist, '[]'::jsonb)) AS total,
            (SELECT count(*) FROM jsonb_array_elements(coalesce(t.attachments, '[]'::jsonb)) a WHERE a->>'mime' LIKE 'image/%')::int AS photos,
            i.id AS i_id, i.number AS i_number, i.status AS i_status, i.assignee_type AS i_type, i.assignee_id AS i_assignee
     FROM tasks t JOIN reservations r ON r.id = t.reservation_id
     LEFT JOIN LATERAL (SELECT * FROM tasks x WHERE x.reservation_id = t.reservation_id AND x.type = 'inspection' AND x.status <> 'cancelled' LIMIT 1) i ON true
     WHERE t.user_id = $1 AND t.type = 'turnover' AND t.status <> 'cancelled'
       AND (r.check_out BETWEEN $2::date AND $3::date
            OR (r.check_out BETWEEN $2::date - 7 AND $2::date AND (t.status <> 'completed' OR (i.id IS NOT NULL AND i.status <> 'completed'))))
     ORDER BY t.due_at`, [userId, from, to]);
  const names = cleans.length ? await assigneeDirectory(userId) : new Map();
  const person = (type: string | null, id: string | null): OpsPerson => {
    if (!type || !id) return null;
    return { type, id, name: names.get(`${type}:${id}`)?.name ?? "Someone who left" };
  };
  const turnovers: OpsTurnover[] = cleans.map((t) => ({
    taskId: t.id, number: t.number, propertyId: t.property_id, reservationId: t.reservation_id, checkOut: t.check_out, status: t.status,
    dueAt: iso(t.due_at)!, deadlineAt: iso(t.deadline_at), assignee: person(t.assignee_type, t.assignee_id),
    checklistDone: t.done, checklistTotal: t.total, photos: t.photos,
    inspection: t.i_id ? { taskId: t.i_id, number: t.i_number, status: t.i_status, assignee: person(t.i_type, t.i_assignee) } : null,
  }));

  const settings = (await getHolidayHomesSettings(userId)).turnoverTasks;
  return {
    timeZone: zone, today, from, to, properties, stays, turnovers,
    alertMinutes: settings.alertBeforeCheckInMinutes, inspectionRequired: settings.inspection.required, photosRequired: settings.photosRequired,
  };
}
