/**
 * OPS-07: team performance report — per person, per team (field staff by role, "Office" for the
 * owner and team members) and in total, for a period and optional person / property / task type.
 * Definitions: shared/task-reports.ts. Times are stored in UTC; the period is in the account's zone.
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { escapeCSV } from "../utils/csv";
import { getWorkspaceSettings } from "../services/workspace";
import { STAFF_ROLES, type StaffRole } from "@shared/staff";
import { ASSIGNEE_TYPES, TASK_TYPES } from "@shared/tasks";
import { EMPTY_COUNTS, MAX_REPORT_DAYS, REPORT_COLUMNS, rollUp, type PerformanceCounts, type PerformanceRow, type PersonCounts } from "@shared/task-reports";
import { TaskError } from "./service";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[0-9a-f-]{36}$/i;

export const reportQuery = z.object({
  from: z.string().regex(DATE, "from: use YYYY-MM-DD"),
  to: z.string().regex(DATE, "to: use YYYY-MM-DD"),
  assignee: z.string().regex(new RegExp(`^(${ASSIGNEE_TYPES.join("|")}):[A-Za-z0-9-]{1,64}$`), "assignee: use <type>:<id>").optional(),
  propertyId: z.string().regex(ID).optional(),
  type: z.enum(TASK_TYPES).optional(),
}).refine((q) => q.from <= q.to, { message: "The period ends before it starts", path: ["to"] })
  .refine((q) => (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000 < MAX_REPORT_DAYS, { message: `Choose at most ${MAX_REPORT_DAYS} days`, path: ["to"] });
export type ReportQuery = z.infer<typeof reportQuery>;

const TEAM_OF_ROLE: Record<StaffRole, string> = {
  cleaner: "Cleaners", technician: "Technicians", inspector: "Inspectors", driver: "Drivers", gardener: "Gardeners", other: "Other field staff",
};
const OPEN = `('pending', 'accepted', 'in_progress', 'delayed', 'blocked')`;
const NOW = `(now() AT TIME ZONE 'UTC')`;
const localDate = (col: string) => `((${col}) AT TIME ZONE 'UTC' AT TIME ZONE $2)::date`;

/** Shared WHERE parts: $1 account, $2 zone, $3 from, $4 to, then the optional filters. */
function filters(q: ReportQuery, zone: string, userId: string, assigneeCols: { type: string; id: string } | null) {
  const params: unknown[] = [userId, zone, q.from, q.to];
  const where: string[] = [];
  const add = (sql: (n: number) => string, v: unknown) => { params.push(v); where.push(sql(params.length)); };
  if (q.type) add((n) => `t.type = $${n}`, q.type);
  if (q.propertyId) add((n) => `t.property_id = $${n}`, q.propertyId);
  if (q.assignee && assigneeCols) {
    const [type, id] = q.assignee.split(":");
    add((n) => `${assigneeCols.type} = $${n}`, type);
    add((n) => `${assigneeCols.id} = $${n}`, id);
  }
  return { params, extra: where.length ? ` AND ${where.join(" AND ")}` : "" };
}

const IN_PERIOD = `${localDate("coalesce(t.due_at, t.created_at)")} BETWEEN $3::date AND $4::date`;

async function taskOutcomes(userId: string, zone: string, q: ReportQuery) {
  const { params, extra } = filters(q, zone, userId, { type: "t.assignee_type", id: "t.assignee_id" });
  const { rows } = await utcQuery(pool,
    `SELECT t.assignee_type AS type, t.assignee_id AS id,
            count(*)::int AS tasks,
            count(*) FILTER (WHERE t.status = 'completed')::int AS completed,
            count(*) FILTER (WHERE t.status = 'completed' AND t.due_at IS NOT NULL AND t.completed_at <= t.due_at)::int AS on_time,
            count(*) FILTER (WHERE t.due_at IS NOT NULL AND ((t.status = 'completed' AND t.completed_at > t.due_at) OR (t.status IN ${OPEN} AND t.due_at < ${NOW})))::int AS late,
            count(*) FILTER (WHERE t.status IN ${OPEN} AND t.due_at < ${NOW})::int AS overdue_open,
            coalesce(sum(extract(epoch FROM t.completed_at - s.assigned_at) / 60) FILTER (WHERE t.status = 'completed' AND t.completed_at >= s.assigned_at), 0)::float AS complete_minutes,
            count(*) FILTER (WHERE t.status = 'completed' AND t.completed_at >= s.assigned_at)::int AS complete_count,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM task_events e WHERE e.task_id = t.id AND e.kind = 'status' AND e.from_status = 'completed'))::int AS reopened,
            count(*) FILTER (WHERE EXISTS (SELECT 1 FROM task_events e WHERE e.task_id = t.id AND e.kind = 'status' AND e.to_status = 'blocked'))::int AS problems,
            coalesce(sum(c.done) FILTER (WHERE t.status = 'completed'), 0)::int AS checklist_done,
            coalesce(sum(c.total) FILTER (WHERE t.status = 'completed'), 0)::int AS checklist_total,
            count(*) FILTER (WHERE t.status = 'completed' AND jsonb_array_length(coalesce(t.attachments, '[]'::jsonb)) > 0)::int AS with_photos
     FROM tasks t
     CROSS JOIN LATERAL (
       SELECT coalesce((SELECT max(a.assigned_at) FROM task_assignments a
                        WHERE a.task_id = t.id AND a.assignee_type = t.assignee_type AND a.assignee_id = t.assignee_id), t.created_at) AS assigned_at
     ) s
     CROSS JOIN LATERAL (
       SELECT count(*) FILTER (WHERE (i->>'done')::boolean) AS done, count(*) AS total FROM jsonb_array_elements(coalesce(t.checklist, '[]'::jsonb)) i
     ) c
     WHERE t.user_id = $1 AND t.assignee_id IS NOT NULL AND t.status <> 'cancelled' AND ${IN_PERIOD}${extra}
     GROUP BY 1, 2`, params);
  return rows;
}

async function offers(userId: string, zone: string, q: ReportQuery) {
  const { params, extra } = filters(q, zone, userId, { type: "a.assignee_type", id: "a.assignee_id" });
  const { rows } = await utcQuery(pool,
    `SELECT a.assignee_type AS type, a.assignee_id AS id,
            count(*)::int AS offered,
            count(a.accepted_at)::int AS accepted,
            coalesce(sum(extract(epoch FROM a.accepted_at - a.assigned_at) / 60), 0)::float AS accept_minutes,
            count(*) FILTER (WHERE a.end_reason = 'declined')::int AS declined,
            count(a.accept_missed_at)::int AS accept_missed
     FROM task_assignments a JOIN tasks t ON t.id = a.task_id
     WHERE a.user_id = $1 AND ${localDate("a.assigned_at")} BETWEEN $3::date AND $4::date${extra}
     GROUP BY 1, 2`, params);
  return rows;
}

async function timeOnSite(userId: string, zone: string, q: ReportQuery) {
  if (q.assignee && !q.assignee.startsWith("staff:")) return [];
  const { params, extra } = filters(q, zone, userId, { type: "'staff'", id: "e.staff_id" });
  const { rows } = await utcQuery(pool,
    `SELECT 'staff' AS type, e.staff_id AS id, coalesce(sum(extract(epoch FROM e.clock_out_at - e.clock_in_at) / 60), 0)::float AS site_minutes
     FROM task_time_entries e JOIN tasks t ON t.id = e.task_id
     WHERE e.user_id = $1 AND e.clock_out_at IS NOT NULL AND ${localDate("e.clock_in_at")} BETWEEN $3::date AND $4::date${extra}
     GROUP BY 2`, params);
  return rows;
}

/** Names and teams of everyone who ever held a task here (archived staff and former members too). */
async function people(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT 'user' AS type, u.id::text AS id, coalesce(nullif(u.name, ''), u.email) AS name, NULL AS role, false AS gone FROM users u WHERE u.id = $1
     UNION ALL
     SELECT 'team_member', tm.id::text, coalesce(nullif(btrim(concat_ws(' ', tm.first_name, tm.last_name)), ''), tm.email), NULL, tm.status <> 'active'
     FROM team_members tm JOIN teams tt ON tt.id = tm.team_id WHERE tt.user_id = $1
     UNION ALL
     SELECT 'staff', fs.id, fs.name, fs.role, fs.archived_at IS NOT NULL FROM field_staff fs WHERE fs.user_id = $1`, [userId]);
  const map = new Map<string, { name: string; team: string }>();
  for (const r of rows) {
    const team = r.type === "staff" ? TEAM_OF_ROLE[(STAFF_ROLES as readonly string[]).includes(r.role) ? r.role as StaffRole : "other"] : "Office";
    map.set(`${r.type}:${r.id}`, { name: `${r.name}${r.gone ? r.type === "staff" ? " (archived)" : " (left)" : ""}`, team });
  }
  return map;
}

const num = (v: unknown) => Math.round(Number(v ?? 0));

export async function teamPerformance(userId: string, raw: unknown) {
  const q = reportQuery.parse(raw);
  const zone = (await getWorkspaceSettings(userId)).timezone || "UTC";
  const [outcomes, offerRows, siteRows, names] = await Promise.all([taskOutcomes(userId, zone, q), offers(userId, zone, q), timeOnSite(userId, zone, q), people(userId)]);

  const counts = new Map<string, PerformanceCounts>();
  const at = (r: any) => {
    const key = `${r.type}:${r.id}`;
    if (!counts.has(key)) counts.set(key, { ...EMPTY_COUNTS });
    return counts.get(key)!;
  };
  for (const r of outcomes) {
    Object.assign(at(r), {
      tasks: r.tasks, completed: r.completed, onTime: r.on_time, late: r.late, overdueOpen: r.overdue_open,
      completeMinutes: num(r.complete_minutes), completeCount: r.complete_count, reopened: r.reopened, problems: r.problems,
      checklistDone: r.checklist_done, checklistTotal: r.checklist_total, withPhotos: r.with_photos,
    });
  }
  for (const r of offerRows) Object.assign(at(r), { offered: r.offered, accepted: r.accepted, acceptMinutes: num(r.accept_minutes), declined: r.declined, acceptMissed: r.accept_missed });
  for (const r of siteRows) Object.assign(at(r), { siteMinutes: num(r.site_minutes) });

  const list: PersonCounts[] = [...counts].map(([key, c]) => {
    const [type, ...rest] = key.split(":");
    const who = names.get(key) ?? { name: type === "staff" ? "Removed staff member" : "Former team member", team: type === "staff" ? "Other field staff" : "Office" };
    return { assignee: { type, id: rest.join(":") }, name: who.name, team: who.team, counts: c };
  });
  return { period: { from: q.from, to: q.to, timeZone: zone }, ...rollUp(list) };
}

export type TaskOutcome = "on_time" | "late" | "overdue" | "open" | "no_due_time";

/** The tasks behind one person's numbers, with how each turned out. */
export async function performanceTasks(userId: string, raw: unknown) {
  const q = reportQuery.parse(raw);
  if (!q.assignee) throw new TaskError(400, "Choose a person");
  const zone = (await getWorkspaceSettings(userId)).timezone || "UTC";
  const { params, extra } = filters(q, zone, userId, { type: "t.assignee_type", id: "t.assignee_id" });
  const { rows } = await utcQuery(pool,
    `SELECT t.id, t.number, t.title, t.type, t.status, t.due_at, t.completed_at, p.name AS property_name,
            EXISTS (SELECT 1 FROM task_events e WHERE e.task_id = t.id AND e.kind = 'status' AND e.from_status = 'completed') AS reopened
     FROM tasks t LEFT JOIN properties p ON p.id = t.property_id
     WHERE t.user_id = $1 AND t.assignee_id IS NOT NULL AND t.status <> 'cancelled' AND ${IN_PERIOD}${extra}
     ORDER BY coalesce(t.due_at, t.created_at) DESC LIMIT 500`, params);
  const now = Date.now();
  return rows.map((r) => {
    const due = r.due_at ? new Date(r.due_at).getTime() : null;
    const outcome: TaskOutcome = due == null ? "no_due_time"
      : r.status === "completed" ? (new Date(r.completed_at).getTime() <= due ? "on_time" : "late")
      : due < now ? "overdue" : "open";
    return {
      id: r.id as string, number: r.number as number, title: r.title as string, type: r.type as string, status: r.status as string,
      dueAt: r.due_at as Date | null, completedAt: r.completed_at as Date | null, propertyName: r.property_name as string | null,
      reopened: r.reopened as boolean, outcome,
    };
  });
}

/** The report as a spreadsheet: people, then teams, then the total. */
export function performanceCsv(report: Awaited<ReturnType<typeof teamPerformance>>) {
  const line = (r: PerformanceRow) => REPORT_COLUMNS.map((c) => {
    const v = r[c.key];
    return v == null ? "" : escapeCSV(typeof v === "number" || typeof v === "string" ? v : String(v));
  }).join(",");
  const title = `Team performance ${report.period.from} to ${report.period.to} (${report.period.timeZone})`;
  return [
    escapeCSV(title),
    REPORT_COLUMNS.map((c) => escapeCSV(c.label)).join(","),
    ...report.people.map(line),
    "",
    ...report.teams.map((t) => line({ ...t, name: `Team: ${t.name}`, team: "" })),
    line(report.total),
  ].join("\r\n") + "\r\n";
}
