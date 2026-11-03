/**
 * HHO-06 / HHO-15: the clean between two stays.
 *
 *   Property status follows the work (after updateOccupancy has made it "vacant_dirty" at checkout):
 *     turnover started            → cleaning
 *     turnover completed          → inspecting, and an inspection task is made (Properties → Turnovers →
 *                                   inspection; by its inspector, else the best inspector, else the owner)
 *                                   — or ready, when inspection is switched off
 *     inspection completed        → ready
 *     inspection problem (blocked)→ the clean goes back to the cleaner (reopened, told on WhatsApp);
 *                                   the inspection waits for the clean again
 *     turnover reopened           → cleaning
 *   Occupied / blocked / maintenance are never overridden here.
 *
 *   Damage or missing items reported by staff open a maintenance ticket (HHO-08) linked to the task.
 *   Alerts to the host (coordinator): no cleaner for a turnover within a day of checkout, and a clean
 *   not done `alertBeforeCheckInMinutes` before the next guests arrive — each with the suggested backup
 *   cleaner and a WhatsApp button ("Give to Rita") that hands the task over in one tap.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { importPlugin } from "../utils/plugin-import";
import { NotificationService } from "../services/notification-service";
import { DEFAULT_INSPECTION_CHECKLIST, TASK_STATUS_LABEL, isOpen, type TaskStatus } from "@shared/tasks";
import { TaskError, addEvent, createTask, getTask, setTaskStatus, taskChanges, updateTask, type TaskActor, type TaskView } from "../tasks/service";
import { firstFollowup } from "../tasks/once";
import { suggestAssignees } from "../staff/service";
import { alternativesFor, describeAlternatives } from "../staff/escalation";
import { alertCoordinator, coordinatorPhone, type CoordinatorButton } from "../staff/coordinator";
import { dispatchTask, remindStaff } from "../staff/dispatch";
import { classifyIssue } from "./issues/classify";
import { createTicket } from "./maintenance/tickets";
import { getHolidayHomesSettings } from "./settings";

const CLEANING: TaskActor = { type: "system", label: "Cleaning" };
const BACKUP = /^tbk:([0-9a-f-]{36}):([0-9a-f-]{36})$/;

// ── Property status ──────────────────────────────────────────────────────────────────

/** Moves the property to `to` only from one of `from` (never over occupied / blocked / maintenance). */
async function moveProperty(propertyId: string, to: string, from: string[]) {
  const { rowCount } = await utcQuery(pool,
    `UPDATE properties SET status = $2, status_changed_at = now(), updated_at = now() WHERE id = $1 AND status = ANY($3::text[]) AND status <> $2`,
    [propertyId, to, from]);
  return (rowCount ?? 0) > 0;
}

async function bestStaff(userId: string, type: string, propertyId: string | null, dueAt: string | null) {
  const { suggestions } = await suggestAssignees(userId, { type, propertyId: propertyId ?? undefined, dueAt: dueAt ?? undefined });
  const best = suggestions.find((s) => s.type === "staff" && s.strong);
  return best ? { type: "staff" as const, id: best.id } : null;
}

/** The inspection of this turnover: made once; asked again when the clean is redone. */
async function ensureInspection(userId: string, turnover: TaskView) {
  if (!turnover.reservationId) return null;
  const { rows } = await utcQuery(pool,
    `SELECT id, status FROM tasks WHERE user_id = $1 AND reservation_id = $2 AND type = 'inspection' AND status <> 'cancelled' LIMIT 1`, [userId, turnover.reservationId]);
  if (rows[0]) {
    const status = rows[0].status as TaskStatus;
    if (status === "blocked") await setTaskStatus(userId, rows[0].id, { status: "pending" }, CLEANING);
    else if (status === "completed") await setTaskStatus(userId, rows[0].id, { status: "in_progress", reason: "Cleaned again: please check once more" }, CLEANING);
    const inspection = await getTask(userId, rows[0].id);
    if (status === "blocked" || status === "completed") {
      await remindStaff(userId, inspection.id, `#${turnover.number} has been cleaned again. Please inspect #${inspection.number} once more.`).catch(() => false);
    }
    return inspection;
  }
  const settings = (await getHolidayHomesSettings(userId)).turnoverTasks.inspection;
  const dueAt = turnover.deadlineAt ? new Date(turnover.deadlineAt) : new Date(Date.now() + 3 * 3_600_000);
  const input = {
    type: "inspection", title: `Inspection: ${turnover.propertyName ?? "property"}`, priority: turnover.priority,
    description: `Check the turnover clean (task #${turnover.number}${turnover.assignee ? ` by ${turnover.assignee.name}` : ""}) before the next guests. ` +
      "Complete this task when everything is right — the property is then marked ready. Found a problem? Report it (Problem): the clean goes back to the cleaner.",
    dueAt: dueAt.toISOString(), deadlineAt: turnover.deadlineAt ? new Date(turnover.deadlineAt).toISOString() : null, deadlineLabel: turnover.deadlineLabel,
    propertyId: turnover.propertyId, reservationId: turnover.reservationId, checklist: [...DEFAULT_INSPECTION_CHECKLIST],
    assignee: settings.assignee ?? (await bestStaff(userId, "inspection", turnover.propertyId, dueAt.toISOString())) ?? { type: "user" as const, id: userId },
  };
  try {
    const task = await createTask(userId, input, CLEANING);
    await addEvent(userId, turnover.id, { kind: "updated", message: `Inspection task #${task.number} made${task.assignee ? ` for ${task.assignee.name}` : ""}` }, CLEANING);
    return task;
  } catch (e) {
    if (e instanceof TaskError && e.status === 409) return null; // made meanwhile
    if (e instanceof TaskError && e.status === 400) return createTask(userId, { ...input, assignee: { type: "user", id: userId } }, CLEANING); // the inspector left
    throw e;
  }
}

/** The booking's turnover clean, for an inspection that found a problem. */
async function turnoverOf(userId: string, reservationId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT id FROM tasks WHERE user_id = $1 AND reservation_id = $2 AND type = 'turnover' AND status <> 'cancelled' LIMIT 1`, [userId, reservationId]);
  return rows[0] ? getTask(userId, rows[0].id) : null;
}

export async function onCleaningStatus(userId: string, taskId: string, from: TaskStatus, to: TaskStatus) {
  const task = await getTask(userId, taskId);
  if (!task.propertyId) return;
  if (task.type === "turnover") {
    if (to === "in_progress" && from !== "completed") await moveProperty(task.propertyId, "cleaning", ["vacant_dirty", "ready"]);
    else if (from === "completed" && isOpen(to)) await moveProperty(task.propertyId, "cleaning", ["vacant_dirty", "inspecting", "ready"]);
    else if (to === "completed") {
      const { inspection } = (await getHolidayHomesSettings(userId)).turnoverTasks;
      if (inspection.required && task.reservationId) {
        await ensureInspection(userId, task);
        await moveProperty(task.propertyId, "inspecting", ["vacant_dirty", "cleaning", "ready"]);
      } else {
        await moveProperty(task.propertyId, "ready", ["vacant_dirty", "cleaning", "inspecting"]);
      }
    }
    return;
  }
  if (task.type === "inspection" && task.reservationId) {
    if (to === "completed") await moveProperty(task.propertyId, "ready", ["vacant_dirty", "cleaning", "inspecting"]);
    else if (to === "blocked") await sendBackToCleaner(userId, task);
  }
}

/** The inspector found a problem: the clean is reopened for its cleaner, who is told what to fix. */
async function sendBackToCleaner(userId: string, inspection: TaskView) {
  const turnover = await turnoverOf(userId, inspection.reservationId!);
  if (!turnover || turnover.status !== "completed") return;
  const what = inspection.statusReason ?? "something needs another look";
  await setTaskStatus(userId, turnover.id, { status: "in_progress", reason: `Inspection found a problem: ${what}` }, CLEANING);
  if (turnover.assignee?.type === "staff") {
    await dispatchTask(userId, turnover.id, CLEANING).catch((e) => console.warn("[Cleaning] re-send failed:", e?.message ?? e));
    await remindStaff(userId, turnover.id, `The inspection of #${turnover.number} found a problem: ${what}. Please fix it, send a photo and tap Done.`).catch(() => false);
  }
}

let listening = false;
export function listenForCleaningChanges() {
  if (listening) return;
  listening = true;
  taskChanges.on("status", (c: { userId: string; taskId: string; from: TaskStatus; to: TaskStatus }) => {
    onCleaningStatus(c.userId, c.taskId, c.from, c.to).catch((e) => console.error("[Cleaning] status handling failed:", e?.message ?? e));
  });
}

// ── Damage / missing items ───────────────────────────────────────────────────────────

export const DAMAGE_REPORT = /^\s*(damage[sd]?|broken|missing|stolen)\b[\s:,-]*/i;

/** A staff member reports damage or a missing item during a clean / inspection: a maintenance ticket. */
export async function reportDamage(userId: string, task: TaskView, text: string, reporter: { id: string; name: string }) {
  if (!task.propertyId) throw new TaskError(400, "This task is not for a property");
  const said = text.trim().slice(0, 1000);
  if (said.length < 3) throw new TaskError(400, "Say what is damaged or missing");
  const missing = /\b(missing|stolen|gone|lost)\b/i.test(said);
  const c = classifyIssue(said);
  const ticket = await createTicket(userId, {
    propertyId: task.propertyId, reservationId: task.reservationId, source: "staff",
    category: c.isIssue ? c.category : "other", urgency: c.isIssue ? c.urgency : "can_wait", safetyFlags: c.isIssue ? c.safetyFlags : [],
    title: `${missing ? "Missing" : "Damage"}: ${said.replace(DAMAGE_REPORT, "") || said}`.slice(0, 200),
    description: `Reported by ${reporter.name} during ${task.type === "inspection" ? "the inspection" : "the turnover clean"} (task #${task.number}): "${said}". Photos are on the task.`,
  }, { type: "system" }, { taskId: task.id, staffId: reporter.id });
  await addEvent(userId, task.id, { kind: "damage", message: `Reported ${missing ? "missing" : "damage"}: "${said}" → maintenance ticket #${ticket.number}`, data: { ticketId: ticket.id } },
    { type: "staff", id: reporter.id, label: reporter.name });
  await NotificationService.create({
    userId, type: "task_problem", title: `${missing ? "Missing item" : "Damage"} at ${task.propertyName ?? "a property"}`.slice(0, 200),
    message: `${reporter.name}: "${said}" — ticket #${ticket.number}`.slice(0, 1000), link: "/app/maintenance", priority: 1, displayType: "both",
  });
  return ticket;
}

// ── Alerts with a backup cleaner ─────────────────────────────────────────────────────

const firstName = (name: string) => name.split(" ")[0];

function backupButtons(taskId: string, alts: Array<{ id: string; name: string; strong: boolean }>, max: number): CoordinatorButton[] {
  const pick = alts.filter((a) => a.strong).length ? alts.filter((a) => a.strong) : alts;
  return pick.slice(0, max).map((a) => ({ id: `tbk:${taskId}:${a.id}`, title: `Give to ${firstName(a.name)}` }));
}

function suggestion(alts: Array<{ name: string; strong: boolean; why: string }>) {
  const best = alts.find((a) => a.strong);
  return best ? `Suggested backup: ${best.name} (${best.why}). Tap below to hand it over.` : describeAlternatives(alts);
}

/** HHO-15: nobody suitable could be found for a turnover within a day of its checkout (told once). */
export async function alertNoCleaner(userId: string, taskId: string) {
  if (!(await firstFollowup(taskId, "no_cleaner"))) return;
  const task = await getTask(userId, taskId);
  const alts = await alternativesFor(userId, taskId, 3).catch(() => []);
  await alertCoordinator(userId, task, `Turnover #${task.number} has no cleaner`,
    `${task.title}: no cleaner with the skill, area and time free was found. ${describeAlternatives(alts)}`,
    { reason: "no_cleaner", alternatives: alts }, backupButtons(task.id, alts, 2));
}

/** HHO-15: the clean is not done `alertBeforeCheckInMinutes` before the next guests (from the every-minute follow-ups). */
export async function alertTurnoverAtRisk(userId: string, task: TaskView, deadlineText: string, leftText: string) {
  const alts = await alternativesFor(userId, task.id, 3).catch(() => []);
  await alertCoordinator(userId, task, `Turnover #${task.number} not finished — ${deadlineText}`,
    `${task.title} is ${TASK_STATUS_LABEL[task.status].toLowerCase()}${task.assignee ? ` (${task.assignee.name})` : " and unassigned"}${leftText ? `, ${leftText} left` : ""}. ${suggestion(alts)}`,
    { reason: "deadline", alternatives: alts, backup: alts.find((a) => a.strong)?.id ?? null }, backupButtons(task.id, alts, 2));
}

const digits = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "").slice(-10);

/** The host tapped "Give to <name>" on WhatsApp: the task goes to that cleaner. True when it was such a button. */
export async function handleBackupButton(userId: string, fromPhone: string, buttonId: string): Promise<boolean> {
  const m = BACKUP.exec(buttonId);
  if (!m) return false;
  const phone = await coordinatorPhone(userId);
  if (!phone || digits(phone).length < 8 || digits(phone) !== digits(fromPhone)) {
    console.warn("[Cleaning] a backup-cleaner button from a number that is not the coordinator's; ignored");
    return true;
  }
  const { metaWhatsAppService: wa } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts");
  const reply = (text: string) => wa.sendText(userId, phone, text).catch((e: any) => console.warn("[Cleaning] reply not sent:", e?.message ?? e));
  const task = await getTask(userId, m[1]).catch(() => null);
  if (!task) return true;
  if (!isOpen(task.status)) {
    await reply(`Task #${task.number} is already ${TASK_STATUS_LABEL[task.status].toLowerCase()}; nothing changed.`);
    return true;
  }
  if (task.assignee?.type === "staff" && task.assignee.id === m[2]) {
    await reply(`Task #${task.number} is already ${task.assignee.name}'s.`);
    return true;
  }
  try {
    const after = await updateTask(userId, task.id, { assignee: { type: "staff", id: m[2] } }, { type: "user", id: userId, label: "Coordinator (WhatsApp)" });
    await addEvent(userId, task.id, { kind: "escalation", message: `Backup chosen on WhatsApp: given to ${after.assignee?.name ?? "the backup"}`, data: { staffId: m[2] } }, CLEANING);
    await reply(`Done: #${task.number} ${task.title} is now ${after.assignee?.name ?? "the backup's"}${after.assignee ? ", who has been sent it" : ""}.`);
  } catch (e: any) {
    await reply(`Could not hand #${task.number} over: ${e?.message ?? e}`);
  }
  return true;
}
