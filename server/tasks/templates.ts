/**
 * OPS-06: task templates and repeating schedules.
 *
 *   Template   a standard procedure: type, title ("AC service: {property}"), description,
 *              priority, checklist, due time of day, and who gets it — nobody, a fixed person, or
 *              the best available staff member for that property (OPS-02 suggestions).
 *   Schedule   repeats a template (RRULE, shared/recurrence.ts) for every property (new ones
 *              included, archived ones left out), chosen properties, chosen customers or once;
 *              each occurrence is made leadDays ahead, exactly once per property / customer
 *              (unique index), due at the template's time in the property's time zone.
 *   Bulk       "create now" from a template for a group of properties or customers.
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getWorkspaceSettings, isModuleEnabled } from "../services/workspace";
import { addDays, todayIn, zonedToUtc } from "../utils/zoned-time";
import { RecurrenceError, describeRule, occurrences, parseRRule } from "@shared/recurrence";
import { TASK_PRIORITIES, TASK_TYPES, MAX_CHECKLIST_ITEMS } from "@shared/tasks";
import { TaskError, createTask, listAssignees, type TaskActor } from "./service";
import { suggestAssignees } from "../staff/service";

const ID = /^[0-9a-f-]{36}$/i;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// ── Templates ────────────────────────────────────────────────────────────────────────

export const templateInput = z.object({
  name: z.string().trim().min(1).max(120),
  type: z.enum(TASK_TYPES).default("general"),
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().max(5000).nullable().optional(),
  priority: z.enum(TASK_PRIORITIES).default("normal"),
  checklist: z.array(z.string().trim().min(1).max(300)).max(MAX_CHECKLIST_ITEMS).default([]),
  assigneeRule: z.enum(["none", "fixed", "best"]).default("none"),
  assignee: z.object({ type: z.enum(["user", "team_member", "staff"]), id: z.string().min(1).max(64) }).nullable().optional(),
  dueTime: z.string().regex(HHMM, "Use HH:MM").default("10:00"),
}).refine((t) => t.assigneeRule !== "fixed" || t.assignee, { message: "Choose who gets these tasks", path: ["assignee"] });

function templateRow(r: any) {
  return {
    id: r.id as string, name: r.name as string, type: r.type as string, title: r.title as string, description: r.description as string | null,
    priority: r.priority as string, checklist: (r.checklist ?? []) as string[], assigneeRule: r.assignee_rule as "none" | "fixed" | "best",
    assignee: r.assignee_id ? { type: r.assignee_type as string, id: r.assignee_id as string } : null, dueTime: r.due_time as string,
    archivedAt: r.archived_at as Date | null, createdAt: r.created_at as Date,
  };
}
export type TemplateView = ReturnType<typeof templateRow>;

function scheduleRow(r: any) {
  let description = r.rrule as string;
  try { description = describeRule(parseRRule(r.rrule), r.starts_on); } catch { /* shown as stored */ }
  return {
    id: r.id as string, templateId: r.template_id as string, rrule: r.rrule as string, description, startsOn: r.starts_on as string,
    scope: r.scope as "all_properties" | "properties" | "contacts" | "none", propertyIds: (r.property_ids ?? []) as string[], contactIds: (r.contact_ids ?? []) as string[],
    leadDays: r.lead_days as number, active: r.active as boolean, lastRunAt: r.last_run_at as Date | null,
    tasksMade: Number(r.tasks_made ?? 0),
  };
}
export type ScheduleView = ReturnType<typeof scheduleRow>;

export async function getTemplate(userId: string, id: string) {
  if (!ID.test(id)) throw new TaskError(404, "Template not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM task_templates WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new TaskError(404, "Template not found");
  return templateRow(rows[0]);
}

export async function listTemplates(userId: string, opts: { includeArchived?: boolean } = {}) {
  const [{ rows: t }, { rows: s }] = await Promise.all([
    utcQuery(pool, `SELECT * FROM task_templates WHERE user_id = $1 ${opts.includeArchived ? "" : "AND archived_at IS NULL"} ORDER BY lower(name)`, [userId]),
    utcQuery(pool,
      `SELECT s.*, (SELECT count(*) FROM tasks k WHERE k.schedule_id = s.id) AS tasks_made FROM task_schedules s WHERE s.user_id = $1 ORDER BY s.created_at`, [userId]),
  ]);
  const schedules = s.map(scheduleRow);
  return t.map((r) => ({ ...templateRow(r), schedules: schedules.filter((x) => x.templateId === r.id) }));
}

async function assertAssignee(userId: string, a: { type: string; id: string }) {
  if (!(await listAssignees(userId)).some((p) => p.type === a.type && p.id === a.id)) throw new TaskError(400, "That person is not in this account's team");
}

export async function saveTemplate(userId: string, id: string | null, raw: unknown) {
  const t = templateInput.parse(raw);
  if (t.assigneeRule === "fixed" && t.assignee) await assertAssignee(userId, t.assignee);
  const values = [t.name, t.type, t.title, t.description ?? null, t.priority, JSON.stringify(t.checklist), t.assigneeRule,
    t.assigneeRule === "fixed" ? t.assignee!.type : null, t.assigneeRule === "fixed" ? t.assignee!.id : null, t.dueTime];
  if (id) {
    await getTemplate(userId, id);
    await utcQuery(pool,
      `UPDATE task_templates SET name = $3, type = $4, title = $5, description = $6, priority = $7, checklist = $8::jsonb, assignee_rule = $9,
         assignee_type = $10, assignee_id = $11, due_time = $12, updated_at = now() WHERE id = $1 AND user_id = $2`, [id, userId, ...values]);
    return getTemplate(userId, id);
  }
  const { rows } = await utcQuery(pool,
    `INSERT INTO task_templates (user_id, name, type, title, description, priority, checklist, assignee_rule, assignee_type, assignee_id, due_time)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11) RETURNING id`, [userId, ...values]);
  return getTemplate(userId, rows[0].id);
}

/** Archiving a template stops its schedules; tasks already made stay. */
export async function archiveTemplate(userId: string, id: string, archived: boolean) {
  await getTemplate(userId, id);
  await utcQuery(pool, `UPDATE task_templates SET archived_at = ${archived ? "now()" : "NULL"}, updated_at = now() WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (archived) await utcQuery(pool, `UPDATE task_schedules SET active = false, updated_at = now() WHERE template_id = $1 AND user_id = $2`, [id, userId]);
  return getTemplate(userId, id);
}

// ── Schedules ────────────────────────────────────────────────────────────────────────

const rruleField = z.string().trim().min(5).max(300).transform((v, ctx) => {
  try {
    parseRRule(v);
    return v.replace(/^RRULE:/i, "").toUpperCase();
  } catch (e) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: e instanceof RecurrenceError ? e.message : "Not a valid repeat rule" });
    return z.NEVER;
  }
});

export const scheduleInput = z.object({
  rrule: rruleField,
  startsOn: z.string().regex(DATE, "Use YYYY-MM-DD"),
  scope: z.enum(["all_properties", "properties", "contacts", "none"]),
  propertyIds: z.array(z.string().regex(ID)).max(500).default([]),
  contactIds: z.array(z.string().regex(ID)).max(2000).default([]),
  leadDays: z.number().int().min(0).max(90).default(7),
  active: z.boolean().default(true),
}).refine((s) => s.scope !== "properties" || s.propertyIds.length, { message: "Choose the properties", path: ["propertyIds"] })
  .refine((s) => s.scope !== "contacts" || s.contactIds.length, { message: "Choose the customers", path: ["contactIds"] });

async function assertOwned(userId: string, table: "properties" | "global_contacts", ids: string[], what: string) {
  if (!ids.length) return;
  const { rows } = await utcQuery(pool, `SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1 AND id = ANY($2::varchar[])`, [userId, ids]);
  if (rows[0].n !== new Set(ids).size) throw new TaskError(400, `Some of those ${what} are not in this account`);
}

export async function getSchedule(userId: string, id: string) {
  if (!ID.test(id)) throw new TaskError(404, "Schedule not found");
  const { rows } = await utcQuery(pool,
    `SELECT s.*, (SELECT count(*) FROM tasks k WHERE k.schedule_id = s.id) AS tasks_made FROM task_schedules s WHERE s.id = $1 AND s.user_id = $2`, [id, userId]);
  if (!rows[0]) throw new TaskError(404, "Schedule not found");
  return scheduleRow(rows[0]);
}

export async function saveSchedule(userId: string, templateId: string, id: string | null, raw: unknown) {
  const s = scheduleInput.parse(raw);
  const template = await getTemplate(userId, templateId);
  if (template.archivedAt && s.active) throw new TaskError(409, "Restore the template first");
  await assertOwned(userId, "properties", s.scope === "properties" ? s.propertyIds : [], "properties");
  await assertOwned(userId, "global_contacts", s.scope === "contacts" ? s.contactIds : [], "customers");
  const values = [s.rrule, s.startsOn, s.scope, s.scope === "properties" ? s.propertyIds : [], s.scope === "contacts" ? s.contactIds : [], s.leadDays, s.active];
  let scheduleId = id;
  if (id) {
    const current = await getSchedule(userId, id);
    if (current.templateId !== templateId) throw new TaskError(404, "Schedule not found");
    await utcQuery(pool,
      `UPDATE task_schedules SET rrule = $3, starts_on = $4, scope = $5, property_ids = $6, contact_ids = $7, lead_days = $8, active = $9, updated_at = now()
       WHERE id = $1 AND user_id = $2`, [id, userId, ...values]);
  } else {
    const { rows } = await utcQuery(pool,
      `INSERT INTO task_schedules (user_id, template_id, rrule, starts_on, scope, property_ids, contact_ids, lead_days, active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`, [userId, templateId, ...values]);
    scheduleId = rows[0].id;
  }
  // Make what is already due within the lead time now, rather than at the next run.
  if (s.active) await runSchedule(userId, scheduleId!).catch((e) => console.error("[Schedules] first run failed:", e?.message ?? e));
  return getSchedule(userId, scheduleId!);
}

export async function deleteSchedule(userId: string, id: string) {
  await getSchedule(userId, id);
  await utcQuery(pool, `DELETE FROM task_schedules WHERE id = $1 AND user_id = $2`, [id, userId]);
}

/** The next dates a rule gives, for the editor. */
export function previewRule(raw: unknown) {
  const { rrule, startsOn } = z.object({ rrule: rruleField, startsOn: z.string().regex(DATE) }).parse(raw);
  const rule = parseRRule(rrule);
  return { description: describeRule(rule, startsOn), next: occurrences(rule, startsOn, startsOn, addDays(startsOn, 3 * 366), 5) };
}

// ── Making tasks ─────────────────────────────────────────────────────────────────────

type Target = { propertyId: string | null; contactId: string | null; name: string | null; zone: string; city?: string | null };

async function targetsFor(userId: string, scope: string, propertyIds: string[], contactIds: string[], fallbackZone: string): Promise<Target[]> {
  if (scope === "all_properties" || scope === "properties") {
    const { rows } = await utcQuery(pool,
      `SELECT id, name, timezone FROM properties WHERE user_id = $1 AND archived_at IS NULL ${scope === "properties" ? "AND id = ANY($2::varchar[])" : ""} ORDER BY name`,
      scope === "properties" ? [userId, propertyIds] : [userId]);
    return rows.map((r) => ({ propertyId: r.id, contactId: null, name: r.name, zone: r.timezone || fallbackZone }));
  }
  if (scope === "contacts") {
    const { rows } = await utcQuery(pool,
      `SELECT id, coalesce(display_name, nullif(btrim(concat_ws(' ', first_name, last_name)), ''), primary_email, primary_phone) AS name
       FROM global_contacts WHERE user_id = $1 AND id = ANY($2::varchar[]) AND merged_into_id IS NULL`, [userId, contactIds]);
    return rows.map((r) => ({ propertyId: null, contactId: r.id, name: r.name, zone: fallbackZone }));
  }
  return [{ propertyId: null, contactId: null, name: null, zone: fallbackZone }];
}

/** "AC service: {property}" → "AC service: Palm Villa 4"; without a property → "AC service". */
export const renderTemplateText = (text: string, t: { propertyId?: string | null; contactId?: string | null; name?: string | null }) =>
  text.replace(/\{property\}/g, t.propertyId ? t.name ?? "" : "").replace(/\{customer\}/g, t.contactId ? t.name ?? "" : "").trim().replace(/[\s:,-]+$/, "");
const render = renderTemplateText;

async function makeTask(userId: string, template: TemplateView, target: Target, date: string, origin: { scheduleId?: string; occurrenceOn?: string }, actor: TaskActor) {
  const dueAt = zonedToUtc(date, template.dueTime, target.zone).toISOString();
  let assignee = template.assigneeRule === "fixed" ? template.assignee : null;
  if (template.assigneeRule === "best") {
    const { suggestions } = await suggestAssignees(userId, { type: template.type, propertyId: target.propertyId, dueAt });
    const best = suggestions.find((s) => s.type === "staff" && s.strong);
    assignee = best ? { type: "staff", id: best.id } : null;
  }
  const input = {
    type: template.type, title: render(template.title, target) || template.name, description: template.description ? render(template.description, target) : null,
    priority: template.priority, dueAt, propertyId: target.propertyId, contactId: target.contactId, checklist: template.checklist, assignee,
  };
  try {
    return await createTask(userId, input, actor, { templateId: template.id, ...origin });
  } catch (e) {
    if (e instanceof TaskError && e.status === 400 && assignee) return createTask(userId, { ...input, assignee: null }, actor, { templateId: template.id, ...origin }); // the person left
    throw e;
  }
}

/** Makes a schedule's occurrences from today (local) to today + leadDays that are not made yet. */
export async function runSchedule(userId: string, scheduleId: string) {
  const s = await getSchedule(userId, scheduleId);
  if (!s.active) return 0;
  const template = await getTemplate(userId, s.templateId);
  if (template.archivedAt) return 0;
  const { timezone } = await getWorkspaceSettings(userId);
  const zone = timezone || "UTC";
  const today = todayIn(zone);
  const dates = occurrences(parseRRule(s.rrule), s.startsOn, today, addDays(today, s.leadDays), 120);
  const actor: TaskActor = { type: "system", label: `Schedule: ${template.name}` };
  let made = 0;
  if (dates.length) {
    const targets = await targetsFor(userId, s.scope, s.propertyIds, s.contactIds, zone);
    for (const date of dates) {
      for (const target of targets) {
        try {
          await makeTask(userId, template, target, date, { scheduleId: s.id, occurrenceOn: date }, actor);
          made++;
        } catch (e) {
          if (!(e instanceof TaskError && e.status === 409)) throw e; // 409: already made (another run, or before)
        }
      }
    }
  }
  await utcQuery(pool, `UPDATE task_schedules SET last_run_at = now() WHERE id = $1`, [s.id]);
  return made;
}

/** Every active schedule of every account with Tasks on (the background job, every 10 minutes). */
export async function runAllSchedules() {
  const { rows } = await utcQuery(pool,
    `SELECT s.id, s.user_id FROM task_schedules s JOIN task_templates t ON t.id = s.template_id WHERE s.active AND t.archived_at IS NULL ORDER BY s.user_id`);
  const on = new Map<string, boolean>();
  let made = 0;
  for (const r of rows) {
    if (!on.has(r.user_id)) on.set(r.user_id, await isModuleEnabled(r.user_id, "tasks"));
    if (!on.get(r.user_id)) continue;
    try {
      made += await runSchedule(r.user_id, r.id);
    } catch (e: any) {
      console.error(`[Schedules] schedule ${r.id} failed:`, e?.message ?? e);
    }
  }
  return made;
}

/** "Create now": one task from the template per chosen property / customer (or one), due on `date`. */
export async function createFromTemplate(userId: string, templateId: string, raw: unknown, actor: TaskActor) {
  const b = z.object({
    scope: z.enum(["all_properties", "properties", "contacts", "none"]),
    propertyIds: z.array(z.string().regex(ID)).max(500).default([]),
    contactIds: z.array(z.string().regex(ID)).max(2000).default([]),
    date: z.string().regex(DATE, "Use YYYY-MM-DD"),
  }).parse(raw);
  const template = await getTemplate(userId, templateId);
  if (template.archivedAt) throw new TaskError(409, "This template is archived");
  await assertOwned(userId, "properties", b.scope === "properties" ? b.propertyIds : [], "properties");
  await assertOwned(userId, "global_contacts", b.scope === "contacts" ? b.contactIds : [], "customers");
  const { timezone } = await getWorkspaceSettings(userId);
  const targets = await targetsFor(userId, b.scope, b.propertyIds, b.contactIds, timezone || "UTC");
  if (targets.length > 500) throw new TaskError(400, "At most 500 tasks at once");
  const tasks = [];
  for (const t of targets) tasks.push(await makeTask(userId, template, t, b.date, {}, actor));
  return { created: tasks.length, tasks: tasks.map((t) => ({ id: t.id, number: t.number, title: t.title })) };
}
