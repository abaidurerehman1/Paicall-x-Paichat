/**
 * OPS-02: the field-staff directory and assignment suggestions (rules in shared/staff.ts).
 *
 *   saveStaff()        a cleaner needs only a name and a WhatsApp number; skills, areas,
 *                      languages, working hours and cost rate are optional.
 *   addLeave()         days off — with working hours, the availability calendar.
 *   suggestAssignees() who suits a task: right skill, covers the property's area, working and
 *                      not on leave at the due time, fewest tasks that day.
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getWorkspaceSettings } from "../services/workspace";
import { DISPATCH_CHANNELS, STAFF_ROLES, STAFF_SKILLS, coversArea, isAvailable, skillsForTask, type WorkingHours } from "@shared/staff";
import { listAssignees } from "../tasks/service";

export class StaffError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const ID = /^[0-9a-f-]{36}$/i;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "+971 50 123 4567" → "+971501234567"; null when it is not a plausible international number. */
export function normalizePhone(v: string | null | undefined) {
  const digits = String(v ?? "").replace(/[\s().-]/g, "");
  return /^\+?\d{8,15}$/.test(digits) ? `+${digits.replace(/^\+/, "")}` : null;
}

export function staffRow(r: any) {
  return {
    id: r.id as string, name: r.name as string, role: r.role as string, phone: r.phone as string | null, channel: r.channel as "whatsapp" | "sms",
    email: r.email as string | null, languages: (r.languages ?? []) as string[], skills: (r.skills ?? []) as string[], areas: (r.areas ?? []) as string[],
    workingHours: (r.working_hours ?? null) as WorkingHours | null, costRate: r.cost_rate == null ? null : Number(r.cost_rate), costUnit: r.cost_unit as string | null,
    notes: r.notes as string | null, archivedAt: r.archived_at as Date | null, openTasks: Number(r.open_tasks ?? 0),
    createdAt: r.created_at as Date, updatedAt: r.updated_at as Date,
  };
}
export type StaffView = ReturnType<typeof staffRow>;

const SELECT = `SELECT s.*, (SELECT count(*) FROM tasks t WHERE t.assignee_type = 'staff' AND t.assignee_id = s.id
                  AND t.status IN ('pending', 'accepted', 'in_progress', 'delayed', 'blocked')) AS open_tasks
                FROM field_staff s`;

const workingHoursSchema = z.object({
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  start: z.string().regex(HHMM, "Use HH:MM"),
  end: z.string().regex(HHMM, "Use HH:MM"),
}).refine((h) => h.start < h.end, "Working hours must end after they start");

const tags = (max: number) => z.array(z.string().trim().min(1).max(60)).max(max).transform((a) => [...new Set(a)]);

export const staffInput = z.object({
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(30).nullable().optional(),
  channel: z.enum(DISPATCH_CHANNELS).default("whatsapp"),
  role: z.enum(STAFF_ROLES).default("cleaner"),
  email: z.string().trim().email().max(200).nullable().optional().or(z.literal("").transform(() => null)),
  languages: tags(10).default([]),
  skills: z.array(z.enum(STAFF_SKILLS)).max(STAFF_SKILLS.length).default([]).transform((a) => [...new Set(a)]),
  areas: tags(30).default([]),
  workingHours: workingHoursSchema.nullable().optional(),
  costRate: z.number().min(0).max(1e7).nullable().optional(),
  costUnit: z.enum(["hour", "job"]).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

export async function listStaff(userId: string, opts: { includeArchived?: boolean } = {}) {
  const { rows } = await utcQuery(pool,
    `${SELECT} WHERE s.user_id = $1 ${opts.includeArchived ? "" : "AND s.archived_at IS NULL"} ORDER BY s.archived_at NULLS FIRST, lower(s.name)`, [userId]);
  return rows.map(staffRow);
}

export async function getStaff(userId: string, id: string) {
  if (!ID.test(id)) throw new StaffError(404, "Staff member not found");
  const { rows } = await utcQuery(pool, `${SELECT} WHERE s.id = $1 AND s.user_id = $2`, [id, userId]);
  if (!rows[0]) throw new StaffError(404, "Staff member not found");
  return staffRow(rows[0]);
}

export async function saveStaff(userId: string, id: string | null, raw: unknown) {
  const input = staffInput.parse(raw);
  const phone = input.phone ? normalizePhone(input.phone) : null;
  if (input.phone && !phone) throw new StaffError(400, "Enter the phone number with its country code, e.g. +971 50 123 4567");
  if (!phone && !input.email) throw new StaffError(400, "Add a WhatsApp / phone number so tasks can reach them");
  const values = [input.name, input.role, phone, input.channel, input.email ?? null, input.languages, input.skills, input.areas,
    input.workingHours ? JSON.stringify(input.workingHours) : null, input.costRate ?? null, input.costRate != null ? input.costUnit ?? "hour" : null, input.notes ?? null];
  try {
    if (id) {
      await getStaff(userId, id);
      await utcQuery(pool,
        `UPDATE field_staff SET name = $3, role = $4, phone = $5, channel = $6, email = $7, languages = $8, skills = $9, areas = $10,
           working_hours = $11::jsonb, cost_rate = $12, cost_unit = $13, notes = $14, updated_at = now()
         WHERE id = $1 AND user_id = $2`, [id, userId, ...values]);
      return getStaff(userId, id);
    }
    const { rows } = await utcQuery(pool,
      `INSERT INTO field_staff (user_id, name, role, phone, channel, email, languages, skills, areas, working_hours, cost_rate, cost_unit, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13) RETURNING id`, [userId, ...values]);
    return getStaff(userId, rows[0].id);
  } catch (e: any) {
    if (e?.code === "23505") throw new StaffError(409, "Someone in your staff list already has that number");
    throw e;
  }
}

/** Archived staff keep their history but get no new tasks; their open tasks are left for you to reassign. */
export async function archiveStaff(userId: string, id: string, archived: boolean) {
  await getStaff(userId, id);
  try {
    await utcQuery(pool, `UPDATE field_staff SET archived_at = ${archived ? "now()" : "NULL"}, updated_at = now() WHERE id = $1 AND user_id = $2`, [id, userId]);
  } catch (e: any) {
    if (e?.code === "23505") throw new StaffError(409, "Someone active already has that number");
    throw e;
  }
  return getStaff(userId, id);
}

// ── Leave and availability ───────────────────────────────────────────────────────────

const leaveInput = z.object({
  startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().trim().max(200).nullable().optional(),
}).refine((l) => l.endsOn >= l.startsOn, "The leave must end on or after its first day");

export async function addLeave(userId: string, staffId: string, raw: unknown) {
  const input = leaveInput.parse(raw);
  await getStaff(userId, staffId);
  const { rows } = await utcQuery(pool,
    `INSERT INTO staff_leave (user_id, staff_id, starts_on, ends_on, reason) VALUES ($1, $2, $3, $4, $5) RETURNING id, starts_on, ends_on, reason`,
    [userId, staffId, input.startsOn, input.endsOn, input.reason ?? null]);
  return { id: rows[0].id as string, startsOn: rows[0].starts_on as string, endsOn: rows[0].ends_on as string, reason: rows[0].reason as string | null };
}

export async function removeLeave(userId: string, leaveId: string) {
  if (!ID.test(leaveId)) throw new StaffError(404, "Leave not found");
  const { rowCount } = await utcQuery(pool, `DELETE FROM staff_leave WHERE id = $1 AND user_id = $2`, [leaveId, userId]);
  if (!rowCount) throw new StaffError(404, "Leave not found");
}

async function leaveBetween(userId: string, from: string, to: string) {
  const { rows } = await utcQuery(pool,
    `SELECT id, staff_id, starts_on, ends_on, reason FROM staff_leave WHERE user_id = $1 AND ends_on >= $2 AND starts_on <= $3 ORDER BY starts_on`, [userId, from, to]);
  return rows.map((r) => ({ id: r.id as string, staffId: r.staff_id as string, startsOn: r.starts_on as string, endsOn: r.ends_on as string, reason: r.reason as string | null }));
}

/** The availability calendar: each active person's working days, leave and task count per day. */
export async function availability(userId: string, from: string, days = 7) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new StaffError(400, "from must be a date (YYYY-MM-DD)");
  const span = Math.min(Math.max(days, 1), 31);
  const dates = Array.from({ length: span }, (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
  const to = dates[dates.length - 1];
  const { timezone } = await getWorkspaceSettings(userId);
  const [staff, leave, load] = await Promise.all([
    listStaff(userId),
    leaveBetween(userId, from, to),
    utcQuery(pool,
      `SELECT assignee_id, to_char(due_at AT TIME ZONE 'UTC' AT TIME ZONE $4, 'YYYY-MM-DD') AS day, count(*)::int AS n FROM tasks
       WHERE user_id = $1 AND assignee_type = 'staff' AND status IN ('pending', 'accepted', 'in_progress', 'delayed', 'blocked')
         AND (due_at AT TIME ZONE 'UTC' AT TIME ZONE $4)::date BETWEEN $2::date AND $3::date GROUP BY 1, 2`, [userId, from, to, timezone]),
  ]);
  return {
    dates,
    staff: staff.map((s) => ({
      id: s.id, name: s.name, role: s.role,
      days: dates.map((date) => {
        const day = new Date(`${date}T12:00:00Z`).getUTCDay();
        const onLeave = leave.find((l) => l.staffId === s.id && l.startsOn <= date && date <= l.endsOn) ?? null;
        const works = (s.workingHours?.days ?? [0, 1, 2, 3, 4, 5, 6]).includes(day);
        const tasks = load.rows.find((r) => r.assignee_id === s.id && r.day === date)?.n ?? 0;
        return { date, state: onLeave ? "leave" : works ? "working" : "off", leaveId: onLeave?.id ?? null, reason: onLeave?.reason ?? null, tasks };
      }),
    })),
  };
}

// ── Suggestions ──────────────────────────────────────────────────────────────────────

/** Local date, weekday and HH:MM of an instant in a time zone. */
function localParts(at: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" });
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { date: `${p.year}-${p.month}-${p.day}`, day, time: `${p.hour}:${p.minute}` };
}

export type SuggestionInput = { taskId?: string; type?: string; propertyId?: string | null; ticketId?: string | null; dueAt?: string | null };

/**
 * People ranked for a task: field staff by skill (40), area (30) and availability at the due time
 * (30) — a known match scores in full, "not recorded" half, a mismatch nothing — minus 5 per open
 * task that day, on leave last. `strong` = right skill (or none needed), not outside their area,
 * available: safe to assign without asking. Team members follow. Each comes with its reasons.
 */
export async function suggestAssignees(userId: string, input: SuggestionInput) {
  let { type, propertyId, ticketId, dueAt } = input;
  if (input.taskId) {
    if (!ID.test(input.taskId)) throw new StaffError(404, "Task not found");
    const { rows } = await utcQuery(pool, `SELECT type, property_id, ticket_id, due_at FROM tasks WHERE id = $1 AND user_id = $2`, [input.taskId, userId]);
    if (!rows[0]) throw new StaffError(404, "Task not found");
    type = rows[0].type; propertyId = rows[0].property_id; ticketId = rows[0].ticket_id; dueAt = rows[0].due_at ? new Date(rows[0].due_at).toISOString() : null;
  }
  const [{ rows: place }, { rows: ticket }, ws] = await Promise.all([
    propertyId && ID.test(propertyId)
      ? utcQuery(pool, `SELECT city, address_line, timezone FROM properties WHERE id = $1 AND user_id = $2`, [propertyId, userId])
      : Promise.resolve({ rows: [] as any[] }),
    ticketId && ID.test(ticketId) ? utcQuery(pool, `SELECT category FROM maintenance_tickets WHERE id = $1 AND user_id = $2`, [ticketId, userId]) : Promise.resolve({ rows: [] as any[] }),
    getWorkspaceSettings(userId),
  ]);
  const zone = place[0]?.timezone || ws.timezone || "UTC";
  const due = dueAt && !Number.isNaN(Date.parse(dueAt)) ? new Date(dueAt) : null;
  const local = due ? localParts(due, zone) : null;
  const needed = skillsForTask(type ?? "general", ticket[0]?.category ?? null);
  const staff = await listStaff(userId);
  const leave = local ? await leaveBetween(userId, local.date, local.date) : [];
  const { rows: load } = local
    ? await utcQuery(pool,
      `SELECT assignee_id, count(*)::int AS n FROM tasks WHERE user_id = $1 AND assignee_type = 'staff'
         AND status IN ('pending', 'accepted', 'in_progress', 'delayed', 'blocked') AND (due_at AT TIME ZONE 'UTC' AT TIME ZONE $3)::date = $2::date
         ${input.taskId ? "AND id <> $4" : ""} GROUP BY 1`, input.taskId ? [userId, local.date, zone, input.taskId] : [userId, local.date, zone])
    : { rows: [] as any[] };

  // true = known match, false = known mismatch, null = not recorded / not needed.
  const points = (v: boolean | null, full: number) => (v === true ? full : v === null ? full / 2 : 0);
  const ranked = staff.filter((s) => s.phone || s.email).map((s) => {
    const skill = needed.length === 0 || !s.skills.length ? (needed.length === 0 ? true : null) : needed.some((k) => s.skills.includes(k));
    const area = place[0] && s.areas.length ? coversArea(s.areas, { city: place[0].city, address: place[0].address_line }) : null;
    const avail = local ? isAvailable(s.workingHours, leave.filter((l) => l.staffId === s.id), local) : null;
    const tasksThatDay = load.find((r) => r.assignee_id === s.id)?.n ?? 0;
    const score = points(skill, 40) + points(area, 30) + points(avail ? avail.available : null, 30) - tasksThatDay * 5 - (avail?.why === "On leave" ? 100 : 0);
    return {
      type: "staff" as const, id: s.id, name: s.name, role: s.role, score,
      strong: skill === true && area !== false && avail?.available !== false,
      reasons: {
        skill: needed.length === 0 ? "Any skill" : skill === null ? "No skills recorded" : skill ? `Does ${needed[0]}` : `No ${needed[0]} skill`,
        skillOk: skill !== false,
        area: area === null ? "Area not recorded" : area ? `Covers ${place[0].city ?? "the area"}` : `Not ${place[0].city ?? "this area"}`,
        areaOk: area !== false,
        availability: avail?.why ?? "No due time",
        available: avail?.available !== false,
        tasksThatDay,
      },
    };
  }).sort((a, b) => b.score - a.score || a.reasons.tasksThatDay - b.reasons.tasksThatDay || a.name.localeCompare(b.name));

  const office = (await listAssignees(userId)).filter((a) => a.type !== "staff").map((a) => ({
    type: a.type, id: a.id, name: a.name, role: null as string | null, score: 0, strong: false,
    reasons: { skill: "Office team", skillOk: true, area: "", areaOk: true, availability: "", available: true, tasksThatDay: 0 },
  }));
  return { neededSkills: needed, dueLocal: local, suggestions: [...ranked, ...office] };
}
