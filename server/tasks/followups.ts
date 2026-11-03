/**
 * OPS-04: keeping work on time, every minute (settings: Staff → Dispatch).
 *
 *   Reminders     before a task is due (remindBeforeMinutes, e.g. 1 day and 1 hour): field staff
 *                 on WhatsApp / SMS, office users in the app.
 *   Overdue       still open overdueGraceMinutes after its due time → the coordinator, with the
 *                 best alternative staff.
 *   Deadlines     a task's hard deadline (a turnover: the next guests' arrival) raises its priority
 *                 as it nears (high within 24 h, urgent within 3 h) and alerts the owner when it is
 *                 unfinished deadlineAlertMinutes before — for a turnover, HHO-15's own
 *                 alertBeforeCheckInMinutes (default 3 h), with a backup cleaner to hand it to.
 * Each happens once (task_followups; a new due time / deadline can trigger it again) and is in the
 * task's history ("reminder" / "escalation").
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { NotificationService } from "../services/notification-service";
import { getWorkspaceSettings, isModuleEnabled } from "../services/workspace";
import { TASK_STATUS_LABEL } from "@shared/tasks";
import { deadlinePriority, isHigherPriority, type DispatchSettings } from "@shared/staff";
import { addEvent, getTask, updateTask, type TaskActor, type TaskView } from "./service";
import { getDispatchSettings } from "../staff/settings";
import { alertCoordinator } from "../staff/coordinator";
import { alternativesFor, describeAlternatives } from "../staff/escalation";
import { remindStaff } from "../staff/dispatch";
import { firstFollowup } from "./once";
import { getHolidayHomesSettings } from "../holiday-homes/settings";
import { alertTurnoverAtRisk } from "../holiday-homes/cleaning";

const WATCH: TaskActor = { type: "system", label: "Deadline watch" };
const REMINDERS: TaskActor = { type: "system", label: "Reminders" };
const OPEN_NOT_STARTED = `('pending', 'accepted', 'delayed')`;
const OPEN = `('pending', 'accepted', 'in_progress', 'delayed', 'blocked')`;

const once = firstFollowup;

function inZone(at: Date, zone: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(at);
}
const inHours = (ms: number) => (ms < 3_600_000 ? `${Math.max(1, Math.round(ms / 60_000))} min` : `${Math.round(ms / 3_600_000)} h`);

/** Per run: each account's settings, module switch and time zone, read once. */
function accountCache() {
  const cache = new Map<string, Promise<{ on: boolean; settings: DispatchSettings; zone: string; turnoverAlertMinutes: number }>>();
  return (userId: string) => {
    if (!cache.has(userId)) {
      cache.set(userId, (async () => ({
        on: await isModuleEnabled(userId, "tasks"),
        settings: await getDispatchSettings(userId),
        zone: (await getWorkspaceSettings(userId)).timezone || "UTC",
        // HHO-15: turnovers alert this long before the next guests arrive (Properties → Turnovers)
        turnoverAlertMinutes: (await getHolidayHomesSettings(userId)).turnoverTasks.alertBeforeCheckInMinutes,
      }))());
    }
    return cache.get(userId)!;
  };
}

async function zoneOf(task: TaskView, fallback: string) {
  if (!task.propertyId) return fallback;
  const { rows } = await utcQuery(pool, `SELECT timezone FROM properties WHERE id = $1`, [task.propertyId]);
  return (rows[0]?.timezone as string) || fallback;
}

// ── Reminders before the due time ────────────────────────────────────────────────────

async function dueReminders(account: ReturnType<typeof accountCache>) {
  const { rows } = await utcQuery(pool,
    `SELECT id, user_id, due_at FROM tasks WHERE status IN ${OPEN_NOT_STARTED} AND assignee_id IS NOT NULL
       AND due_at > (now() AT TIME ZONE 'UTC') AND due_at <= (now() AT TIME ZONE 'UTC') + interval '7 days'
     ORDER BY due_at LIMIT 500`);
  let n = 0;
  for (const r of rows) {
    const { on, settings, zone } = await account(r.user_id);
    if (!on || !settings.remindBeforeMinutes.length) continue;
    const due = new Date(r.due_at).getTime();
    const left = due - Date.now();
    const reached = settings.remindBeforeMinutes.filter((m) => left <= m * 60_000);
    if (!reached.length) continue;
    // Mark every reminder time already passed; send one reminder if any was new.
    let fresh = false;
    for (const m of reached) fresh = (await once(r.id, `remind:${m}:${new Date(due).toISOString()}`)) || fresh;
    if (!fresh) continue;
    const task = await getTask(r.user_id, r.id);
    const when = inZone(new Date(due), await zoneOf(task, zone));
    const text = `Reminder: task #${task.number} ${task.title} is due ${when} (in ${inHours(left)}).`;
    let sent = "";
    if (task.assignee?.type === "staff") {
      sent = (await remindStaff(r.user_id, task.id, text).catch((e) => { console.warn("[Follow-ups] staff reminder not sent:", e?.message ?? e); return false; }))
        ? `on ${task.assignee.name}'s phone` : "";
    }
    if (!sent) {
      await NotificationService.create({ userId: r.user_id, type: "task_due_soon", title: `Due ${when}: #${task.number} ${task.title}`.slice(0, 200),
        message: `${task.assignee?.name ?? "Unassigned"} · ${TASK_STATUS_LABEL[task.status]}`, link: `/app/tasks/${task.id}` });
      sent = "in the app";
    }
    await addEvent(r.user_id, task.id, { kind: "reminder", message: `Reminder sent ${sent}: due ${when} (in ${inHours(left)})` }, REMINDERS);
    n++;
  }
  return n;
}

// ── Overdue ──────────────────────────────────────────────────────────────────────────

async function overdue(account: ReturnType<typeof accountCache>) {
  const { rows } = await utcQuery(pool,
    `SELECT id, user_id, due_at FROM tasks WHERE status IN ${OPEN} AND due_at < (now() AT TIME ZONE 'UTC')
       AND due_at > (now() AT TIME ZONE 'UTC') - interval '7 days' ORDER BY due_at LIMIT 500`);
  let n = 0;
  for (const r of rows) {
    const { on, settings, zone } = await account(r.user_id);
    if (!on) continue;
    const due = new Date(r.due_at);
    if (Date.now() - due.getTime() < settings.overdueGraceMinutes * 60_000) continue;
    if (!(await once(r.id, `overdue:${due.toISOString()}`))) continue;
    const task = await getTask(r.user_id, r.id);
    const alts = await alternativesFor(r.user_id, task.id, 3).catch(() => []);
    await alertCoordinator(r.user_id, task, `Task #${task.number} is overdue`,
      `${task.title} was due ${inZone(due, await zoneOf(task, zone))} and is ${TASK_STATUS_LABEL[task.status].toLowerCase()}${task.assignee ? ` (${task.assignee.name})` : " and unassigned"}. ${describeAlternatives(alts)}`,
      { reason: "overdue", dueAt: due.toISOString(), alternatives: alts });
    n++;
  }
  return n;
}

// ── Hard deadlines (next arrival) ────────────────────────────────────────────────────

async function deadlines(account: ReturnType<typeof accountCache>) {
  const { rows } = await utcQuery(pool,
    `SELECT id, user_id, type, deadline_at, priority FROM tasks WHERE status IN ${OPEN} AND deadline_at IS NOT NULL
       AND deadline_at > (now() AT TIME ZONE 'UTC') - interval '1 day' AND deadline_at <= (now() AT TIME ZONE 'UTC') + interval '2 days'
     ORDER BY deadline_at LIMIT 500`);
  let n = 0;
  for (const r of rows) {
    const { on, settings, zone, turnoverAlertMinutes } = await account(r.user_id);
    if (!on) continue;
    const deadline = new Date(r.deadline_at);
    const alertMinutes = r.type === "turnover" ? turnoverAlertMinutes : settings.deadlineAlertMinutes;
    const left = deadline.getTime() - Date.now();
    const target = deadlinePriority(left);
    let task: TaskView | null = null;
    const label = async () => {
      task ??= await getTask(r.user_id, r.id);
      return `${task.deadlineLabel ?? "Deadline"} ${inZone(deadline, await zoneOf(task, zone))}`;
    };
    if (target && isHigherPriority(target, r.priority) && (await once(r.id, `priority:${target}:${deadline.toISOString()}`))) {
      await updateTask(r.user_id, r.id, { priority: target }, WATCH);
      await addEvent(r.user_id, r.id, { kind: "escalation", message: `Priority raised to ${target}: ${await label()} (${left > 0 ? `in ${inHours(left)}` : "passed"})`, data: { reason: "deadline", priority: target } }, WATCH);
      n++;
    }
    if (alertMinutes > 0 && left <= alertMinutes * 60_000 && (await once(r.id, `deadline_alert:${deadline.toISOString()}`))) {
      task ??= await getTask(r.user_id, r.id);
      if (task.type === "turnover") {
        await alertTurnoverAtRisk(r.user_id, task, await label(), left > 0 ? inHours(left) : "");
        n++;
        continue;
      }
      const alts = await alternativesFor(r.user_id, task.id, 3).catch(() => []);
      await alertCoordinator(r.user_id, task, `${task.type === "turnover" ? "Turnover" : "Task"} #${task.number} not finished — ${await label()}`,
        `${task.title} is ${TASK_STATUS_LABEL[task.status].toLowerCase()}${task.assignee ? ` (${task.assignee.name})` : " and unassigned"}${left > 0 ? `, ${inHours(left)} left` : ""}. ${describeAlternatives(alts)}`,
        { reason: "deadline", deadlineAt: deadline.toISOString(), alternatives: alts });
      n++;
    }
  }
  return n;
}

/** One pass over every account (the staff jobs run it every minute). */
export async function runTaskFollowups() {
  const account = accountCache();
  const parts = await Promise.allSettled([dueReminders(account), overdue(account), deadlines(account)]);
  for (const p of parts) if (p.status === "rejected") console.error("[Follow-ups] failed:", p.reason?.message ?? p.reason);
  return parts.reduce((s, p) => s + (p.status === "fulfilled" ? p.value : 0), 0);
}
