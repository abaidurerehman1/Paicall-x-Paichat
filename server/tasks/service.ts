/**
 * OPS-01: the task engine (rules in shared/tasks.ts). One engine for every industry: turnover
 * cleans (holiday homes), technician visits, sales follow-ups, support to-dos.
 *
 *   createTask()     by staff (API / app), by automations (PLT-09 "create task"), by the AI (MCP)
 *                    and by the platform (turnovers). Linked to a property, reservation, ticket,
 *                    contact or campaign, it shows on that page.
 *   setTaskStatus()  pending → accepted → in progress → completed, plus delayed / blocked /
 *                    cancelled (with a reason) and reopening. Every change is a task_events row
 *                    with its time and actor; so are edits, assignments, comments, checklist ticks
 *                    and files.
 */
import { randomUUID } from "crypto";
import { EventEmitter } from "events";
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { markAccepted, moveAssignment, startAssignment } from "./assignments";
import { NotificationService } from "../services/notification-service";
import { isModuleEnabled } from "../services/workspace";
import {
  ASSIGNEE_TYPES, MAX_CHECKLIST_ITEMS, TASK_LINKS, TASK_PRIORITIES, TASK_STATUSES, TASK_STATUS_LABEL, TASK_TRANSITIONS, TASK_TYPES,
  canMoveTask, isOpen, needsReason, type AssigneeType, type ChecklistItem, type TaskLinkKey, type TaskSource, type TaskStatus,
} from "@shared/tasks";
import type { FinanceAttachment as StoredFile } from "@shared/schema";

export class TaskError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Who did something. label: shown in the history (an automation's name, say). staff = field staff (OPS-02). */
export type TaskActor = { type: "user" | "team_member" | "staff" | "ai" | "automation" | "system"; id?: string | null; label?: string | null };

/**
 * After a change is saved: "assigned" { userId, taskId, from, to } and "status" { userId, taskId, from, to }.
 * OPS-03 dispatch listens (sends the task to field staff, tells them when it is cancelled).
 */
export const taskChanges = new EventEmitter();
const emitChange = (event: "assigned" | "status", payload: Record<string, unknown>) => setImmediate(() => taskChanges.emit(event, payload));
export type Assignee = { type: AssigneeType; id: string };

const ID = /^[0-9a-f-]{36}$/i;
export const MAX_TASK_FILES = 10;

// ── Rows ─────────────────────────────────────────────────────────────────────────────

/** The assignee's display name for a task aliased `t` (also used by DSH-03's briefing). */
export const ASSIGNEE_NAME_SQL = `CASE t.assignee_type
         WHEN 'user' THEN (SELECT u.name FROM users u WHERE u.id = t.assignee_id)
         WHEN 'team_member' THEN (SELECT coalesce(nullif(btrim(concat_ws(' ', tm.first_name, tm.last_name)), ''), tm.email) FROM team_members tm WHERE tm.id::text = t.assignee_id)
         WHEN 'staff' THEN (SELECT fs.name FROM field_staff fs WHERE fs.id = t.assignee_id)
       END`;

const SELECT = `SELECT t.*, p.name AS property_name, tk.number AS ticket_number, cp.name AS campaign_name,
       r.check_in AS reservation_check_in, r.check_out AS reservation_check_out, r.guest_name AS reservation_guest,
       coalesce(c.display_name, nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), c.primary_phone, c.primary_email) AS contact_name,
       ${ASSIGNEE_NAME_SQL} AS assignee_name
  FROM tasks t
  LEFT JOIN properties p ON p.id = t.property_id
  LEFT JOIN maintenance_tickets tk ON tk.id = t.ticket_id
  LEFT JOIN campaigns cp ON cp.id = t.campaign_id
  LEFT JOIN reservations r ON r.id = t.reservation_id
  LEFT JOIN global_contacts c ON c.id = t.contact_id`;

export function taskRow(r: any) {
  return {
    id: r.id as string, number: r.number as number, type: r.type as string, title: r.title as string, description: r.description as string | null,
    status: r.status as TaskStatus, statusReason: r.status_reason as string | null, priority: r.priority as string, source: r.source as TaskSource,
    assignee: r.assignee_type ? { type: r.assignee_type as AssigneeType, id: r.assignee_id as string, name: (r.assignee_name ?? null) as string | null } : null,
    dueAt: r.due_at as Date | null, deadlineAt: r.deadline_at as Date | null, deadlineLabel: r.deadline_label as string | null,
    startedAt: r.started_at as Date | null, completedAt: r.completed_at as Date | null,
    propertyId: r.property_id as string | null, propertyName: (r.property_name ?? null) as string | null,
    reservationId: r.reservation_id as string | null,
    reservation: r.reservation_id ? { checkIn: r.reservation_check_in as string, checkOut: r.reservation_check_out as string, guestName: r.reservation_guest as string | null } : null,
    ticketId: r.ticket_id as string | null, ticketNumber: (r.ticket_number ?? null) as number | null,
    contactId: r.contact_id as string | null, contactName: (r.contact_name ?? null) as string | null,
    campaignId: r.campaign_id as string | null, campaignName: (r.campaign_name ?? null) as string | null,
    location: r.location as string | null, latitude: r.latitude as number | null, longitude: r.longitude as number | null,
    checklist: (r.checklist ?? []) as ChecklistItem[], attachments: (r.attachments ?? []) as StoredFile[],
    createdByType: r.created_by_type as string, createdById: r.created_by_id as string | null,
    templateId: r.template_id as string | null, scheduleId: r.schedule_id as string | null, occurrenceOn: r.occurrence_on as string | null,
    createdAt: r.created_at as Date, updatedAt: r.updated_at as Date,
  };
}
export type TaskView = ReturnType<typeof taskRow>;

export function eventRow(r: any) {
  return {
    id: r.id as string, kind: r.kind as string, fromStatus: r.from_status as string | null, toStatus: r.to_status as string | null,
    message: r.message as string, data: (r.data ?? {}) as Record<string, unknown>,
    actorType: r.actor_type as string, actorId: r.actor_id as string | null, actorLabel: r.actor_label as string | null, createdAt: r.created_at as Date,
  };
}

// ── People ───────────────────────────────────────────────────────────────────────────

/** Who can be given tasks: the account owner, active team members and active field staff (OPS-02). */
export async function listAssignees(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT 'user' AS type, u.id::text AS id, u.name AS name, u.email AS email, NULL AS role FROM users u WHERE u.id = $1
     UNION ALL
     SELECT 'team_member', tm.id::text, coalesce(nullif(btrim(concat_ws(' ', tm.first_name, tm.last_name)), ''), tm.email), tm.email, NULL
     FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE t.user_id = $1 AND tm.status = 'active'
     UNION ALL
     SELECT 'staff', fs.id, fs.name, fs.email, fs.role FROM field_staff fs WHERE fs.user_id = $1 AND fs.archived_at IS NULL`, [userId]);
  return rows.map((r) => ({ type: r.type as AssigneeType, id: r.id as string, name: r.name as string, email: r.email as string | null, role: r.role as string | null }));
}

/** Everyone who can hold or ever held a task here — archived staff and former team members too (gone) — by "<type>:<id>". */
export async function assigneeDirectory(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT 'user' AS type, u.id::text AS id, coalesce(nullif(u.name, ''), u.email) AS name, NULL AS role, false AS gone FROM users u WHERE u.id = $1
     UNION ALL
     SELECT 'team_member', tm.id::text, coalesce(nullif(btrim(concat_ws(' ', tm.first_name, tm.last_name)), ''), tm.email), NULL, tm.status <> 'active'
     FROM team_members tm JOIN teams tt ON tt.id = tm.team_id WHERE tt.user_id = $1
     UNION ALL
     SELECT 'staff', fs.id, fs.name, fs.role, fs.archived_at IS NOT NULL FROM field_staff fs WHERE fs.user_id = $1`, [userId]);
  return new Map(rows.map((r) => [`${r.type}:${r.id}`, { type: r.type as AssigneeType, id: r.id as string, name: r.name as string, role: r.role as string | null, gone: r.gone as boolean }]));
}

async function assertAssignee(userId: string, a: Assignee) {
  const ok = a.type === "user"
    ? a.id === userId
    : a.type === "staff"
      ? (await utcQuery(pool, `SELECT 1 FROM field_staff WHERE id = $1 AND user_id = $2 AND archived_at IS NULL`, [a.id, userId])).rows.length > 0
      : (await utcQuery(pool, `SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.id::text = $1 AND t.user_id = $2 AND tm.status = 'active'`, [a.id, userId])).rows.length > 0;
  if (!ok) throw new TaskError(400, "That person is not in this account's team");
}

async function actorLabel(userId: string, a: TaskActor): Promise<string> {
  if (a.label) return a.label;
  if (a.type === "ai") return "AI";
  if (a.type === "system") return "Automatic";
  if (a.type === "automation") return "Automation";
  const match = (await listAssignees(userId)).find((x) => x.type === a.type && x.id === a.id);
  return match?.name ?? (a.type === "user" ? "Account owner" : a.type === "staff" ? "Field staff" : "Team member");
}

/** The tasks module can be switched off per account (Settings → Business). */
export async function assertTasksOn(userId: string) {
  if (!(await isModuleEnabled(userId, "tasks"))) throw new TaskError(403, "Tasks are switched off for this account");
}

// ── History ──────────────────────────────────────────────────────────────────────────

export async function addEvent(userId: string, taskId: string, e: { kind: string; message: string; from?: string | null; to?: string | null; data?: Record<string, unknown> }, actor: TaskActor) {
  await utcQuery(pool,
    `INSERT INTO task_events (task_id, user_id, kind, from_status, to_status, message, data, actor_type, actor_id, actor_label)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [taskId, userId, e.kind, e.from ?? null, e.to ?? null, e.message.slice(0, 2000), JSON.stringify(e.data ?? {}), actor.type, actor.id ?? null, await actorLabel(userId, actor)]);
}

export async function taskHistory(userId: string, taskId: string) {
  await getTask(userId, taskId);
  const { rows } = await utcQuery(pool, `SELECT * FROM task_events WHERE task_id = $1 AND user_id = $2 ORDER BY created_at DESC, id DESC LIMIT 300`, [taskId, userId]);
  return rows.map(eventRow);
}

// ── Reading ──────────────────────────────────────────────────────────────────────────

export async function getTask(userId: string, id: string) {
  if (!ID.test(id)) throw new TaskError(404, "Task not found");
  const { rows } = await utcQuery(pool, `${SELECT} WHERE t.id = $1 AND t.user_id = $2`, [id, userId]);
  if (!rows[0]) throw new TaskError(404, "Task not found");
  return taskRow(rows[0]);
}

export type TaskFilters = {
  status?: string; // "open" (default) | "all" | "done" | a status | comma list
  type?: string; assignee?: Assignee | "unassigned"; overdue?: boolean;
  propertyId?: string; reservationId?: string; ticketId?: string; contactId?: string; campaignId?: string;
  dueFrom?: string; dueTo?: string; q?: string; limit?: number; offset?: number;
};

export async function listTasks(userId: string, f: TaskFilters = {}) {
  const params: unknown[] = [userId];
  const where = ["t.user_id = $1"];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const status = f.status ?? "open";
  if (status === "open") where.push(`t.status = ANY(${p(TASK_STATUSES.filter(isOpen))}::text[])`);
  else if (status === "done") where.push(`t.status IN ('completed', 'cancelled')`);
  else if (status !== "all") where.push(`t.status = ANY(${p(status.split(",").filter((s) => (TASK_STATUSES as readonly string[]).includes(s)))}::text[])`);
  if (f.type) where.push(`t.type = ANY(${p(f.type.split(",").filter((s) => (TASK_TYPES as readonly string[]).includes(s)))}::text[])`);
  if (f.assignee === "unassigned") where.push("t.assignee_id IS NULL");
  else if (f.assignee) where.push(`t.assignee_type = ${p(f.assignee.type)} AND t.assignee_id = ${p(f.assignee.id)}`);
  if (f.overdue) where.push(`t.due_at < (now() AT TIME ZONE 'UTC') AND t.status = ANY(${p(TASK_STATUSES.filter(isOpen))}::text[])`);
  const cols: Record<TaskLinkKey, string> = { propertyId: "property_id", reservationId: "reservation_id", ticketId: "ticket_id", contactId: "contact_id", campaignId: "campaign_id" };
  for (const k of TASK_LINKS) {
    const v = f[k];
    if (v) where.push(ID.test(v) ? `t.${cols[k]} = ${p(v)}` : "false");
  }
  const isTime = (v?: string): v is string => Boolean(v && !Number.isNaN(Date.parse(v)));
  if (isTime(f.dueFrom)) where.push(`t.due_at >= ${p(new Date(f.dueFrom))}`);
  if (isTime(f.dueTo)) where.push(`t.due_at < ${p(new Date(f.dueTo))}`);
  const q = f.q?.trim();
  if (q) { const like = p(`%${q}%`); where.push(`(t.title ILIKE ${like} OR t.description ILIKE ${like} OR t.number::text = ${p(q.replace(/^#/, ""))})`); }
  const limit = Math.min(Math.max(Number(f.limit) || 200, 1), 500);
  const offset = Math.max(Number(f.offset) || 0, 0);
  const { rows } = await utcQuery(pool,
    `${SELECT} WHERE ${where.join(" AND ")}
     ORDER BY (t.status IN ('completed', 'cancelled')), t.due_at ASC NULLS LAST,
              CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, t.number DESC
     LIMIT ${limit + 1} OFFSET ${offset}`, params);
  return { tasks: rows.slice(0, limit).map(taskRow), hasMore: rows.length > limit };
}

// ── Writing ──────────────────────────────────────────────────────────────────────────

const optId = z.string().regex(ID, "must be an id").nullable().optional();
const assigneeSchema = z.object({ type: z.enum(ASSIGNEE_TYPES), id: z.string().min(1).max(64) });
const dueAtSchema = z.string().refine((v) => !Number.isNaN(Date.parse(v)), "must be a date and time").nullable().optional();

export const taskInput = z.object({
  type: z.enum(TASK_TYPES).default("general"),
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().max(5000).nullable().optional(),
  priority: z.enum(TASK_PRIORITIES).default("normal"),
  assignee: assigneeSchema.nullable().optional(),
  dueAt: dueAtSchema,
  deadlineAt: dueAtSchema,
  deadlineLabel: z.string().trim().max(120).nullable().optional(),
  propertyId: optId, reservationId: optId, ticketId: optId, contactId: optId, campaignId: optId,
  location: z.string().trim().max(300).nullable().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  checklist: z.array(z.string().trim().min(1).max(300)).max(MAX_CHECKLIST_ITEMS).optional(),
});
export type TaskInput = z.input<typeof taskInput>;

const LINK_TABLES: Record<TaskLinkKey, { table: string; label: string }> = {
  propertyId: { table: "properties", label: "property" },
  reservationId: { table: "reservations", label: "reservation" },
  ticketId: { table: "maintenance_tickets", label: "ticket" },
  contactId: { table: "global_contacts", label: "contact" },
  campaignId: { table: "campaigns", label: "campaign" },
};

async function assertLinks(userId: string, links: Partial<Record<TaskLinkKey, string | null | undefined>>) {
  for (const k of TASK_LINKS) {
    const id = links[k];
    if (!id) continue;
    const { rows } = await utcQuery(pool, `SELECT 1 FROM ${LINK_TABLES[k].table} WHERE id = $1 AND user_id = $2`, [id, userId]);
    if (!rows.length) throw new TaskError(400, `That ${LINK_TABLES[k].label} was not found`);
  }
}

/** A ticket or reservation implies its property; a property gives the default location. */
async function fillFromLinks(links: Record<TaskLinkKey, string | null>) {
  if (!links.propertyId && (links.ticketId || links.reservationId)) {
    const { rows } = await utcQuery(pool,
      links.ticketId ? `SELECT property_id FROM maintenance_tickets WHERE id = $1` : `SELECT property_id FROM reservations WHERE id = $1`,
      [links.ticketId ?? links.reservationId]);
    links.propertyId = rows[0]?.property_id ?? null;
  }
  if (!links.propertyId) return null;
  const { rows } = await utcQuery(pool, `SELECT name, address_line, city, latitude, longitude FROM properties WHERE id = $1`, [links.propertyId]);
  const p = rows[0];
  return p ? { location: [p.address_line, p.city].filter(Boolean).join(", ") || p.name, latitude: p.latitude ?? null, longitude: p.longitude ?? null } : null;
}

const SOURCE_OF: Record<TaskActor["type"], TaskSource> = { user: "user", team_member: "user", staff: "user", ai: "ai", automation: "automation", system: "system" };

/** Where a task came from, set by the platform only: an automation run, a template / repeating schedule (OPS-06). */
export type TaskOrigin = { automationRunId?: string | null; templateId?: string | null; scheduleId?: string | null; occurrenceOn?: string | null };

export async function createTask(userId: string, raw: unknown, actor: TaskActor, opts: TaskOrigin = {}) {
  const input = taskInput.parse(raw);
  const links = Object.fromEntries(TASK_LINKS.map((k) => [k, input[k] ?? null])) as Record<TaskLinkKey, string | null>;
  await assertLinks(userId, links);
  if (input.assignee) await assertAssignee(userId, input.assignee);
  const place = await fillFromLinks(links);
  const checklist: ChecklistItem[] = (input.checklist ?? []).map((text) => ({ id: randomUUID(), text, done: false }));
  const source = SOURCE_OF[actor.type];

  const row: Record<string, unknown> = {
    type: input.type, title: input.title, description: input.description ?? null, status: "pending", priority: input.priority, source,
    assignee_type: input.assignee?.type ?? null, assignee_id: input.assignee?.id ?? null,
    due_at: input.dueAt ? new Date(input.dueAt) : null,
    deadline_at: input.deadlineAt ? new Date(input.deadlineAt) : null, deadline_label: input.deadlineAt ? input.deadlineLabel ?? null : null,
    property_id: links.propertyId, reservation_id: links.reservationId, ticket_id: links.ticketId, contact_id: links.contactId, campaign_id: links.campaignId,
    location: input.location ?? place?.location ?? null, latitude: input.latitude ?? place?.latitude ?? null, longitude: input.longitude ?? place?.longitude ?? null,
    checklist: JSON.stringify(checklist), created_by_type: actor.type, created_by_id: actor.id ?? null, automation_run_id: opts.automationRunId ?? null,
    template_id: opts.templateId ?? null, schedule_id: opts.scheduleId ?? null, occurrence_on: opts.occurrenceOn ?? null,
  };
  const cols = Object.keys(row);
  let id = "";
  for (let attempt = 0; ; attempt++) {
    try {
      const { rows } = await utcQuery(pool,
        `INSERT INTO tasks (user_id, number, ${cols.join(", ")})
         VALUES ($1::varchar, (SELECT coalesce(max(number), 0) + 1 FROM tasks WHERE user_id = $1::varchar), ${cols.map((_, i) => `$${i + 2}`).join(", ")})
         RETURNING id`, [userId, ...Object.values(row)]);
      id = rows[0].id;
      break;
    } catch (e: any) {
      if (e?.code === "23505" && e?.constraint === "uq_tasks_number" && attempt < 4) continue; // another task took the number
      if (e?.code === "23505" && e?.constraint === "uq_tasks_turnover_reservation") throw new TaskError(409, "This booking already has a turnover task");
      if (e?.code === "23505" && e?.constraint === "uq_tasks_inspection_reservation") throw new TaskError(409, "This booking already has an inspection task");
      if (e?.code === "23505" && e?.constraint === "uq_tasks_schedule_occurrence") throw new TaskError(409, "This occurrence was already made");
      throw e;
    }
  }
  const task = await getTask(userId, id);
  if (input.assignee) await startAssignment(userId, id, input.assignee);
  await addEvent(userId, id, { kind: "created", to: "pending", message: `Task #${task.number} created${task.assignee ? `, assigned to ${task.assignee.name}` : ""}`, data: { source } }, actor);
  if (task.assignee) emitChange("assigned", { userId, taskId: id, from: null, to: task.assignee });
  if (source === "ai" || source === "automation") {
    await NotificationService.create({
      userId, type: "task_created", title: `New task: ${task.title}`.slice(0, 200),
      message: `${actor.type === "ai" ? "Added by the AI" : `From ${await actorLabel(userId, actor)}`}${task.dueAt ? ` · due ${new Date(task.dueAt).toUTCString()}` : ""}`,
      link: `/app/tasks/${id}`,
    });
  }
  return task;
}

export async function setTaskStatus(userId: string, id: string, raw: unknown, actor: TaskActor) {
  const { status: to, reason } = z.object({ status: z.enum(TASK_STATUSES), reason: z.string().trim().max(1000).nullable().optional() }).parse(raw);
  const task = await getTask(userId, id);
  const from = task.status;
  if (from === to) return task;
  if (!canMoveTask(from, to)) throw new TaskError(409, `A ${TASK_STATUS_LABEL[from].toLowerCase()} task cannot become ${TASK_STATUS_LABEL[to].toLowerCase()}`);
  if (needsReason(from, to) && !reason) throw new TaskError(400, from === "completed" || from === "cancelled" ? "Say why it is reopened" : `Say why it is ${TASK_STATUS_LABEL[to].toLowerCase()}`);
  const { rowCount } = await utcQuery(pool,
    `UPDATE tasks SET status = $3, status_reason = $4,
            started_at = CASE WHEN $3 = 'in_progress' THEN coalesce(started_at, now()) ELSE started_at END,
            completed_at = CASE WHEN $3 = 'completed' THEN now() WHEN $3 IN ('pending', 'in_progress') THEN NULL ELSE completed_at END,
            updated_at = now()
     WHERE id = $1 AND user_id = $2 AND status = $5`,
    [id, userId, to, reason ?? null, from]);
  if (!rowCount) throw new TaskError(409, "The task changed meanwhile. Reload and try again.");
  if (to === "accepted" || to === "in_progress" || to === "completed") await markAccepted(id);
  await addEvent(userId, id, {
    kind: "status", from, to, data: reason ? { reason } : {},
    message: `${TASK_STATUS_LABEL[from]} → ${TASK_STATUS_LABEL[to]}${reason ? `: ${reason}` : ""}`,
  }, actor);
  emitChange("status", { userId, taskId: id, from, to, actor });
  return getTask(userId, id);
}

const updateSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  type: z.enum(TASK_TYPES).optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  assignee: assigneeSchema.nullable().optional(),
  dueAt: dueAtSchema,
  deadlineAt: dueAtSchema,
  deadlineLabel: z.string().trim().max(120).nullable().optional(),
  location: z.string().trim().max(300).nullable().optional(),
  propertyId: optId, reservationId: optId, ticketId: optId, contactId: optId, campaignId: optId,
}).strict();

const FIELD_LABEL: Record<string, string> = {
  title: "title", description: "description", type: "type", priority: "priority", dueAt: "due time", deadlineAt: "deadline", deadlineLabel: "deadline", location: "location",
  propertyId: "property", reservationId: "booking", ticketId: "ticket", contactId: "contact", campaignId: "campaign",
};

export async function updateTask(userId: string, id: string, raw: unknown, actor: TaskActor) {
  const input = updateSchema.parse(raw);
  const task = await getTask(userId, id);
  await assertLinks(userId, input);
  if (input.assignee) await assertAssignee(userId, input.assignee);

  const sets: string[] = [];
  const params: unknown[] = [id, userId];
  const set = (col: string, v: unknown) => { params.push(v); sets.push(`${col} = $${params.length}`); };
  const changed: string[] = [];
  const cols: Record<string, string> = {
    title: "title", description: "description", type: "type", priority: "priority", location: "location", deadlineLabel: "deadline_label",
    propertyId: "property_id", reservationId: "reservation_id", ticketId: "ticket_id", contactId: "contact_id", campaignId: "campaign_id",
  };
  for (const [k, col] of Object.entries(cols)) {
    const v = (input as any)[k];
    if (v === undefined || v === (task as any)[k]) continue;
    set(col, v);
    changed.push(k);
  }
  if (input.dueAt !== undefined) {
    const next = input.dueAt ? new Date(input.dueAt) : null;
    if ((next?.getTime() ?? null) !== (task.dueAt ? new Date(task.dueAt).getTime() : null)) {
      set("due_at", next);
      sets.push("overdue_notified_at = NULL"); // a new due time can be missed again
      changed.push("dueAt");
    }
  }
  if (input.deadlineAt !== undefined) {
    const next = input.deadlineAt ? new Date(input.deadlineAt) : null;
    if ((next?.getTime() ?? null) !== (task.deadlineAt ? new Date(task.deadlineAt).getTime() : null)) {
      set("deadline_at", next);
      changed.push("deadlineAt");
    }
  }
  const assigneeChanged = input.assignee !== undefined
    && (input.assignee?.type ?? null) + ":" + (input.assignee?.id ?? null) !== (task.assignee?.type ?? null) + ":" + (task.assignee?.id ?? null);
  if (assigneeChanged) {
    set("assignee_type", input.assignee?.type ?? null);
    set("assignee_id", input.assignee?.id ?? null);
  }
  if (!sets.length) return task;
  await utcQuery(pool, `UPDATE tasks SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 AND user_id = $2`, params);
  const after = await getTask(userId, id);
  if (assigneeChanged) {
    await moveAssignment(userId, id, task.assignee ? { type: task.assignee.type, id: task.assignee.id } : null, input.assignee ?? null, actor);
    await addEvent(userId, id, { kind: "assigned", message: after.assignee ? `Assigned to ${after.assignee.name}` : "Unassigned", data: { from: task.assignee, to: after.assignee } }, actor);
    emitChange("assigned", { userId, taskId: id, from: task.assignee, to: after.assignee });
  }
  if (changed.length) {
    await addEvent(userId, id, { kind: "updated", message: `Changed ${[...new Set(changed.map((k) => FIELD_LABEL[k] ?? k))].join(", ")}`, data: { changed } }, actor);
  }
  return after;
}

export async function addComment(userId: string, id: string, raw: unknown, actor: TaskActor) {
  const { text } = z.object({ text: z.string().trim().min(1).max(4000) }).parse(raw);
  await getTask(userId, id);
  await addEvent(userId, id, { kind: "comment", message: text }, actor);
  await utcQuery(pool, `UPDATE tasks SET updated_at = now() WHERE id = $1`, [id]);
}

// ── Checklist ────────────────────────────────────────────────────────────────────────

export async function addChecklistItem(userId: string, id: string, raw: unknown, actor: TaskActor) {
  const { text } = z.object({ text: z.string().trim().min(1).max(300) }).parse(raw);
  const task = await getTask(userId, id);
  if (task.checklist.length >= MAX_CHECKLIST_ITEMS) throw new TaskError(400, `A checklist can have up to ${MAX_CHECKLIST_ITEMS} items`);
  const item: ChecklistItem = { id: randomUUID(), text, done: false };
  await utcQuery(pool, `UPDATE tasks SET checklist = checklist || $3::jsonb, updated_at = now() WHERE id = $1 AND user_id = $2`, [id, userId, JSON.stringify([item])]);
  await addEvent(userId, id, { kind: "checklist", message: `Checklist item added: ${text}`, data: { itemId: item.id } }, actor);
  return getTask(userId, id);
}

export async function setChecklistItem(userId: string, id: string, itemId: string, raw: unknown, actor: TaskActor) {
  const { done } = z.object({ done: z.boolean() }).parse(raw);
  const task = await getTask(userId, id);
  const item = task.checklist.find((i) => i.id === itemId);
  if (!item) throw new TaskError(404, "Checklist item not found");
  if (item.done === done) return task;
  const label = await actorLabel(userId, actor);
  const next = task.checklist.map((i) => (i.id === itemId ? { ...i, done, doneAt: done ? new Date().toISOString() : null, doneBy: done ? label : null } : i));
  await utcQuery(pool, `UPDATE tasks SET checklist = $3::jsonb, updated_at = now() WHERE id = $1 AND user_id = $2`, [id, userId, JSON.stringify(next)]);
  await addEvent(userId, id, { kind: "checklist", message: `${done ? "Done" : "Not done"}: ${item.text}`, data: { itemId, done } }, actor);
  return getTask(userId, id);
}

export async function removeChecklistItem(userId: string, id: string, itemId: string, actor: TaskActor) {
  const task = await getTask(userId, id);
  const item = task.checklist.find((i) => i.id === itemId);
  if (!item) throw new TaskError(404, "Checklist item not found");
  await utcQuery(pool, `UPDATE tasks SET checklist = $3::jsonb, updated_at = now() WHERE id = $1 AND user_id = $2`,
    [id, userId, JSON.stringify(task.checklist.filter((i) => i.id !== itemId))]);
  await addEvent(userId, id, { kind: "checklist", message: `Checklist item removed: ${item.text}`, data: { itemId } }, actor);
  return getTask(userId, id);
}

// ── Files (the store is in ./files.ts) ───────────────────────────────────────────────

export async function recordAttachment(userId: string, id: string, file: StoredFile, actor: TaskActor) {
  const { rowCount } = await utcQuery(pool,
    `UPDATE tasks SET attachments = attachments || $3::jsonb, updated_at = now() WHERE id = $1 AND user_id = $2 AND jsonb_array_length(attachments) < $4`,
    [id, userId, JSON.stringify([file]), MAX_TASK_FILES]);
  if (!rowCount) return false;
  await addEvent(userId, id, { kind: "attachment", message: `File attached: ${file.name}`, data: { fileId: file.id } }, actor);
  return true;
}

export async function forgetAttachment(userId: string, id: string, fileId: string, actor: TaskActor) {
  const task = await getTask(userId, id);
  const file = task.attachments.find((a) => a.id === fileId);
  if (!file) throw new TaskError(404, "File not found");
  await utcQuery(pool,
    `UPDATE tasks SET attachments = (SELECT coalesce(jsonb_agg(a), '[]'::jsonb) FROM jsonb_array_elements(attachments) a WHERE a->>'id' <> $3), updated_at = now()
     WHERE id = $1 AND user_id = $2`, [id, userId, fileId]);
  await addEvent(userId, id, { kind: "attachment", message: `File removed: ${file.name}`, data: { fileId } }, actor);
  return file;
}

/** For the client: which statuses a task can move to now. */
export function nextStatuses(status: TaskStatus) {
  return TASK_TRANSITIONS[status] ?? [];
}

