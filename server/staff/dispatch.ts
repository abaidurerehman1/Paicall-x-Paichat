/**
 * OPS-03: tasks reach field staff on WhatsApp (or SMS) and staff answer there — no app.
 *
 *   dispatchTask()   on assignment: the task's details, a private link (/t/<token>: checklist,
 *                    photos) and buttons for the next step (Accept / Decline / Problem → Start →
 *                    Done). WhatsApp only allows free-form messages within 24 h of the person's
 *                    last message: outside it the account's approved template is used, else SMS,
 *                    else the task says why it could not be sent.
 *   applyAction()    one place for what staff do — by button, by free text (replies.ts) or on the
 *                    link page (link.ts): accept, start, done, delayed, blocked (the coordinator is
 *                    alerted), decline (unassigned, coordinator alerted).
 *   Reassigned / cancelled tasks are withdrawn from staff; an unconfirmed task gets one reminder,
 *   then the coordinator is told (runDispatchReminders).
 */
import crypto from "crypto";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getDomain } from "../utils/domain";
import { importPlugin } from "../utils/plugin-import";
import { NotificationService } from "../services/notification-service";
import { getWorkspaceSettings } from "../services/workspace";
import { getTwilioClientForPhoneNumberId } from "../services/twilio-connector";
import { recordMessage } from "../services/conversations";
import { canMoveTask, isOpen, TASK_STATUS_LABEL, type TaskStatus } from "@shared/tasks";
import type { DispatchSettings, StaffIntent } from "@shared/staff";
import { TaskError, addEvent, getTask, setTaskStatus, taskChanges, updateTask, type TaskActor, type TaskView } from "../tasks/service";
import { markAccepted, markAcceptMissed } from "../tasks/assignments";
import { photosMessage, photosStillNeeded } from "../holiday-homes/cleaning-rules";
import { getStaff, type StaffView } from "./service";
import { getDispatchSettings } from "./settings";
import { alertCoordinator } from "./coordinator";
import { reassignNext } from "./escalation";
import { pushToStaff } from "./push";

export const LINK_DAYS = 14;
const SYSTEM: TaskActor = { type: "system", label: "Dispatch" };

type ButtonAction = "accept" | "decline" | "start" | "done" | "problem";
const NEXT_BUTTONS: Partial<Record<TaskStatus, ButtonAction[]>> = {
  pending: ["accept", "decline", "problem"],
  accepted: ["start", "problem"],
  delayed: ["start", "problem"],
  blocked: ["start", "problem"],
  in_progress: ["done", "problem"],
};
const BUTTON_TITLE: Record<ButtonAction, string> = { accept: "Accept", decline: "Decline", start: "Start", done: "Done", problem: "Problem" };

export class DispatchError extends Error {}

export type DispatchRow = {
  id: string; user_id: string; task_id: string; staff_id: string; channel: "whatsapp" | "sms"; to_address: string; status: string;
  message_id: string | null; awaiting: string | null; error: string | null; sent_at: Date | null; confirmed_at: Date | null;
  last_reply_at: Date | null; reminded_at: Date | null; escalated_at: Date | null; expires_at: Date; created_at: Date;
};

export const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
export const digitsOf = (phone: string | null | undefined) => String(phone ?? "").replace(/\D/g, "");
const staffActor = (s: Pick<StaffView, "id" | "name">): TaskActor => ({ type: "staff", id: s.id, label: s.name });

/** Keeps a sent WhatsApp message in the staff member's thread: it shows in the inbox, and Meta's delivered / read updates land on it. */
async function keepInThread(userId: string, to: string, text: string, messageType: string, messageId: string, metadata: Record<string, unknown>) {
  try {
    const { whatsAppConversationService: store } = await importPlugin("plugins/messaging/services/whatsapp-conversation.service.ts");
    const conv = await store.getOrCreateConversation(userId, to, null);
    await store.addMessage({ conversationId: conv.id, userId, direction: "outbound", senderType: "system", messageType, content: text, metaMessageId: messageId, status: "sent", metadata });
  } catch (e: any) {
    console.warn("[Dispatch] message not kept in the WhatsApp thread:", e?.message ?? e);
  }
}

const meta = async () => (await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts")) as {
  metaWhatsAppService: {
    sendText: (u: string, to: string, text: string) => Promise<{ messageId: string }>;
    sendButtons: (u: string, to: string, text: string, b: Array<{ id: string; title: string }>) => Promise<{ messageId: string }>;
    sendTemplate: (u: string, to: string, name: string, lang: string, components: any[]) => Promise<{ messageId: string }>;
  };
  WINDOW_CLOSED_CODE: number;
};

// ── Wording ──────────────────────────────────────────────────────────────────────────

async function zoneFor(userId: string, task: TaskView) {
  if (task.propertyId) {
    const { rows } = await utcQuery(pool, `SELECT timezone FROM properties WHERE id = $1`, [task.propertyId]);
    if (rows[0]?.timezone) return rows[0].timezone as string;
  }
  return (await getWorkspaceSettings(userId)).timezone || "UTC";
}

function dueText(task: TaskView, zone: string) {
  if (!task.dueAt) return "no fixed time";
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(task.dueAt));
}

async function businessName(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT coalesce(nullif(w.legal_name, ''), nullif(u.company, ''), u.name) AS name FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]);
  return (rows[0]?.name as string) ?? "Your team";
}

export const linkFor = (token: string) => `${getDomain().replace(/\/$/, "")}/t/${token}`;

function taskMessage(task: TaskView, staff: StaffView, from: string, when: string, link: string, channel: "whatsapp" | "sms") {
  return [
    `Hi ${staff.name.split(" ")[0]}, a task from ${from}:`,
    `#${task.number} ${task.title}`,
    task.location ? `Where: ${task.location}` : null,
    `When: ${when}`,
    task.description ? task.description.slice(0, 300) : null,
    task.checklist.length ? `Checklist: ${task.checklist.length} items` : null,
    `Details, checklist and photos: ${link}`,
    channel === "whatsapp" ? "Tap Accept to confirm, or reply here." : "Reply ACCEPT, START, DONE, or describe a problem.",
  ].filter(Boolean).join("\n");
}

// ── Sending ──────────────────────────────────────────────────────────────────────────

type SendResult = { channel: "whatsapp" | "sms"; messageId: string };

async function sendSms(userId: string, settings: DispatchSettings, to: string, text: string): Promise<SendResult> {
  if (!settings.smsFromPhoneNumberId) throw new DispatchError("No SMS number is set (Staff → Dispatch)");
  const { rows } = await utcQuery(pool, `SELECT id, phone_number FROM phone_numbers WHERE id = $1 AND user_id = $2`, [settings.smsFromPhoneNumberId, userId]);
  if (!rows[0]) throw new DispatchError("The SMS number is no longer in this account");
  const client = await getTwilioClientForPhoneNumberId(rows[0].id);
  if (!client) throw new DispatchError("Twilio is not set up for the SMS number");
  const msg = await client.messages.create({ from: rows[0].phone_number, to, body: text });
  await recordMessage({
    userId, channel: "sms", threadKey: to, direction: "outbound", senderType: "system", body: text,
    provider: "twilio", providerMessageId: msg.sid, deliveryStatus: msg.status ?? "queued", contact: { phone: to },
  }).catch((e) => console.warn("[Dispatch] SMS not recorded in conversations:", e?.message ?? e));
  return { channel: "sms", messageId: msg.sid };
}

/**
 * One message to a staff member. WhatsApp: with reply buttons when given; outside the 24-hour
 * window the approved template (params: name, task, when, link) or SMS takes over.
 */
async function sendToStaff(userId: string, settings: DispatchSettings, d: { id: string; channel: "whatsapp" | "sms"; to: string },
  text: string, buttons: ButtonAction[], template?: { name: string; task: string; when: string; link: string }): Promise<SendResult> {
  if (d.channel === "sms") return sendSms(userId, settings, d.to, text);
  const { metaWhatsAppService: wa, WINDOW_CLOSED_CODE } = await meta();
  const kept = { source: "task_dispatch", dispatchId: d.id || null };
  try {
    const r = buttons.length
      ? await wa.sendButtons(userId, d.to, text, buttons.map((b) => ({ id: `tsk:${d.id}:${b}`, title: BUTTON_TITLE[b] })))
      : await wa.sendText(userId, d.to, text);
    await keepInThread(userId, d.to, text, buttons.length ? "interactive" : "text", r.messageId, kept);
    return { channel: "whatsapp", messageId: r.messageId };
  } catch (e: any) {
    if (e?.code !== WINDOW_CLOSED_CODE) throw e;
    if (template && settings.whatsappTemplate) {
      const params = [template.name, template.task, template.when, template.link].map((t) => ({ type: "text", text: t.slice(0, 1000) }));
      const r = await wa.sendTemplate(userId, d.to, settings.whatsappTemplate.name, settings.whatsappTemplate.language, [{ type: "body", parameters: params }]);
      await keepInThread(userId, d.to, `[Template ${settings.whatsappTemplate.name}] ${template.task}, ${template.when}`, "template", r.messageId, kept);
      return { channel: "whatsapp", messageId: r.messageId };
    }
    if (settings.smsFromPhoneNumberId) return sendSms(userId, settings, d.to, text.replace("Tap Accept to confirm, or reply here.", "Reply ACCEPT, START, DONE, or describe a problem."));
    throw new DispatchError(`${template ? "They have not written to your WhatsApp number in the last 24 hours, so" : "Outside WhatsApp's 24-hour window,"} only an approved template can reach them: add one in Staff → Dispatch (or an SMS number)`);
  }
}

/** OPS-05: the same news as a push notification to the staff app, if they turned notifications on. */
async function notifyApp(staffId: string, task: TaskView, title: string, body: string) {
  // Relative: the service worker opens it inside the staff member's own app (its scope is their /s/<token> link).
  return pushToStaff(staffId, { title, body, url: `?task=${task.id}`, tag: `task-${task.id}` })
    .catch((e) => { console.warn("[Dispatch] push not sent:", e?.message ?? e); return 0; });
}

// ── Dispatching ──────────────────────────────────────────────────────────────────────

async function openDispatches(taskId: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM task_dispatches WHERE task_id = $1 AND status = 'sent' ORDER BY created_at DESC`, [taskId]);
  return rows as DispatchRow[];
}

/** Sends the task to its field-staff assignee with a fresh private link. Safe to call again ("Send again"). */
export async function dispatchTask(userId: string, taskId: string, actor: TaskActor = SYSTEM) {
  const task = await getTask(userId, taskId);
  if (task.assignee?.type !== "staff") throw new TaskError(400, "Only tasks for field staff are sent by WhatsApp / SMS");
  if (!isOpen(task.status)) throw new TaskError(409, `This task is ${TASK_STATUS_LABEL[task.status].toLowerCase()}`);
  const settings = await getDispatchSettings(userId);
  if (!settings.enabled) {
    await addEvent(userId, taskId, { kind: "dispatch", message: "Not sent: sending tasks to staff is switched off (Staff → Dispatch)" }, actor);
    return null;
  }
  const staff = await getStaff(userId, task.assignee.id);
  if (!staff.phone) {
    await addEvent(userId, taskId, { kind: "dispatch", message: `Not sent: ${staff.name} has no phone number` }, actor);
    return null;
  }
  await utcQuery(pool, `UPDATE task_dispatches SET status = 'closed', updated_at = now() WHERE task_id = $1 AND status IN ('sent', 'failed')`, [taskId]);

  const token = crypto.randomBytes(24).toString("base64url");
  const channel = settings.channel === "sms" && settings.smsFromPhoneNumberId ? "sms" : staff.channel;
  const { rows } = await utcQuery(pool,
    `INSERT INTO task_dispatches (user_id, task_id, staff_id, channel, to_address, token_hash, expires_at, status)
     VALUES ($1, $2, $3, $4, $5, $6, now() + interval '${LINK_DAYS} days', 'sent') RETURNING id`,
    [userId, taskId, staff.id, channel, staff.phone, hashToken(token)]);
  const dispatchId: string = rows[0].id;
  const zone = await zoneFor(userId, task);
  const when = dueText(task, zone);
  const link = linkFor(token);
  const text = taskMessage(task, staff, await businessName(userId), when, link, channel);
  try {
    const sent = await sendToStaff(userId, settings, { id: dispatchId, channel, to: staff.phone }, text, NEXT_BUTTONS[task.status] ?? [],
      { name: staff.name.split(" ")[0], task: `#${task.number} ${task.title}`, when, link });
    await utcQuery(pool, `UPDATE task_dispatches SET channel = $2, message_id = $3, sent_at = now(), updated_at = now() WHERE id = $1`, [dispatchId, sent.channel, sent.messageId]);
    await addEvent(userId, taskId, { kind: "dispatch", message: `Sent to ${staff.name} on ${sent.channel === "sms" ? "SMS" : "WhatsApp"}`, data: { dispatchId, channel: sent.channel } }, actor);
    await notifyApp(staff.id, task, `New task: #${task.number} ${task.title}`, `${when}${task.location ? ` · ${task.location}` : ""}`);
  } catch (e: any) {
    const error = String(e?.message ?? e).slice(0, 500);
    await utcQuery(pool, `UPDATE task_dispatches SET status = 'failed', error = $2, updated_at = now() WHERE id = $1`, [dispatchId, error]);
    await addEvent(userId, taskId, { kind: "dispatch", message: `Not sent to ${staff.name}: ${error}`, data: { dispatchId } }, actor);
    await NotificationService.create({
      userId, type: "task_dispatch_failed", title: `Task #${task.number} not sent to ${staff.name}`, message: error, link: `/app/tasks/${taskId}`, priority: 1,
    });
  }
  return dispatchView(userId, taskId);
}

/** What the task page shows: the latest dispatch, with WhatsApp's delivered / read status. */
export async function dispatchView(userId: string, taskId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT d.*, s.name AS staff_name,
            (SELECT m.status FROM messaging_messages m WHERE m.meta_message_id = d.message_id LIMIT 1) AS whatsapp_status
     FROM task_dispatches d JOIN field_staff s ON s.id = d.staff_id
     WHERE d.task_id = $1 AND d.user_id = $2 ORDER BY d.created_at DESC LIMIT 1`, [taskId, userId]);
  const d = rows[0];
  if (!d) return null;
  return {
    id: d.id as string, staffName: d.staff_name as string, channel: d.channel as string, to: d.to_address as string, status: d.status as string,
    delivery: (d.whatsapp_status ?? (d.sent_at ? "sent" : null)) as string | null, error: d.error as string | null,
    sentAt: d.sent_at as Date | null, confirmedAt: d.confirmed_at as Date | null, lastReplyAt: d.last_reply_at as Date | null,
    remindedAt: d.reminded_at as Date | null, escalatedAt: d.escalated_at as Date | null,
  };
}

/** Tells staff a task is no longer theirs and closes its link. */
async function withdraw(userId: string, taskId: string, staffId: string, why: string) {
  const rows = (await openDispatches(taskId)).filter((d) => d.staff_id === staffId);
  if (!rows.length) return;
  await utcQuery(pool, `UPDATE task_dispatches SET status = 'closed', updated_at = now() WHERE id = ANY($1::varchar[])`, [rows.map((d) => d.id)]);
  const task = await getTask(userId, taskId);
  const settings = await getDispatchSettings(userId);
  for (const d of rows) {
    await sendToStaff(userId, settings, { id: d.id, channel: d.channel, to: d.to_address }, `Task #${task.number} ${task.title} ${why}. No need to do it.`, [])
      .catch((e) => console.warn("[Dispatch] withdrawal not sent:", e?.message ?? e));
  }
}

// ── What staff do ────────────────────────────────────────────────────────────────────

export type StaffAction = StaffIntent | "problem";

/**
 * Applies one staff action to the task (from a button, a reply or the link page) and returns
 * the answer for them. Status changes go through the task engine (history, rules).
 */
/** Who acts on which task; `id` = the dispatch it came through (WhatsApp / SMS / link), absent from the staff app (OPS-05). */
export type ActionContext = Pick<DispatchRow, "user_id" | "task_id" | "staff_id"> & { id?: string | null };

export async function applyAction(d: ActionContext, action: StaffAction, detail: { text?: string | null; minutesLate?: number | null } = {}) {
  const staff = await getStaff(d.user_id, d.staff_id);
  const actor = staffActor(staff);
  let task = await getTask(d.user_id, d.task_id);
  const move = async (to: TaskStatus, reason?: string | null) => {
    task = await setTaskStatus(d.user_id, task.id, { status: to, reason: reason ?? null }, actor);
  };
  // The task's open dispatch records confirmation / closing too, also when staff act in the app.
  const dispatchId = d.id ?? (await openDispatches(d.task_id)).find((x) => x.staff_id === d.staff_id)?.id ?? null;
  const stamp = (cols: string) => (dispatchId ? utcQuery(pool, `UPDATE task_dispatches SET ${cols}, updated_at = now() WHERE id = $1`, [dispatchId]) : Promise.resolve());

  if (!isOpen(task.status)) return { reply: `Task #${task.number} is already ${TASK_STATUS_LABEL[task.status].toLowerCase()}. Thank you!`, buttons: [] as ButtonAction[] };
  try {
    switch (action) {
      case "accept":
        if (canMoveTask(task.status, "accepted")) await move("accepted");
        else await markAccepted(task.id); // already accepted (by the previous holder): it counts for them now
        await stamp("confirmed_at = coalesce(confirmed_at, now())");
        return { reply: `Thanks ${staff.name.split(" ")[0]}! Task #${task.number} is yours. Tap Start when you begin.`, buttons: NEXT_BUTTONS[task.status] ?? [] };
      case "start":
        if (task.status !== "in_progress") await move("in_progress");
        await stamp("confirmed_at = coalesce(confirmed_at, now())");
        return { reply: `Started #${task.number}. Tick the checklist and add photos on your link; tap Done when finished.`, buttons: NEXT_BUTTONS.in_progress! };
      case "done": {
        // HHO-15: a turnover clean is done only with photos of the result.
        const missing = await photosStillNeeded(d.user_id, task);
        if (missing) {
          if (canMoveTask(task.status, "in_progress") && task.status !== "in_progress") await move("in_progress");
          return { reply: photosMessage(missing), buttons: NEXT_BUTTONS[task.status] ?? [] };
        }
        if (!canMoveTask(task.status, "completed") && canMoveTask(task.status, "in_progress")) await move("in_progress");
        await move("completed");
        await stamp("confirmed_at = coalesce(confirmed_at, now()), status = 'closed'");
        return { reply: `Task #${task.number} is done. Thank you!`, buttons: [] };
      }
      case "delayed": {
        const reason = detail.text?.trim() || (detail.minutesLate ? `Running ${detail.minutesLate} min late` : "Running late");
        if (canMoveTask(task.status, "delayed")) await move("delayed", reason);
        await stamp("confirmed_at = coalesce(confirmed_at, now())");
        return { reply: `Noted, #${task.number} is marked delayed${detail.minutesLate ? ` (${detail.minutesLate} min)` : ""}. Tap Start when you begin.`, buttons: NEXT_BUTTONS.delayed! };
      }
      case "blocked": {
        const reason = detail.text?.trim() || "Problem reported";
        if (canMoveTask(task.status, "blocked")) await move("blocked", reason);
        await stamp("confirmed_at = coalesce(confirmed_at, now()), awaiting = NULL");
        await alertCoordinator(d.user_id, task, `${staff.name} is stuck on task #${task.number}`, `${task.title}: "${reason}"`);
        return { reply: `Sorry about that. #${task.number} is marked blocked and your coordinator has been told. Tap Start when you can continue.`, buttons: NEXT_BUTTONS.blocked! };
      }
      case "decline":
        await stamp("status = 'closed'"); // before unassigning, so they are not also told it went to someone else
        await updateTask(d.user_id, task.id, { assignee: null }, actor);
        if (task.status === "accepted") await move("pending");
        // OPS-04: offered to the next suitable person, else the coordinator decides.
        await reassignNext(d.user_id, task.id, `${staff.name} declined${detail.text ? `: "${detail.text}"` : ""}`);
        return { reply: `No problem, #${task.number} goes to someone else.`, buttons: [] };
      case "problem":
        await stamp("awaiting = 'problem'");
        return { reply: `What is the problem with #${task.number}? Reply with a short message (a photo helps too).`, buttons: [] };
      default:
        return { reply: `Thanks, added to task #${task.number}.`, buttons: NEXT_BUTTONS[task.status] ?? [] };
    }
  } catch (e) {
    if (e instanceof TaskError) return { reply: `Task #${task.number}: ${e.message}.`, buttons: NEXT_BUTTONS[task.status] ?? [] };
    throw e;
  }
}

/** Answers a staff member on the channel the dispatch uses (inside the 24-hour window: they just wrote). */
export async function answerStaff(d: DispatchRow, reply: { reply: string; buttons: ButtonAction[] }) {
  const settings = await getDispatchSettings(d.user_id);
  const sent = await sendToStaff(d.user_id, settings, { id: d.id, channel: d.channel, to: d.to_address }, reply.reply, d.channel === "whatsapp" ? reply.buttons : [])
    .catch((e) => { console.warn("[Dispatch] answer to staff not sent:", e?.message ?? e); return null; });
  if (sent) await utcQuery(pool, `UPDATE task_dispatches SET message_id = $2, updated_at = now() WHERE id = $1`, [d.id, sent.messageId]);
}

/** A plain message to a staff member who has no task in play (e.g. "no open tasks"). */
export async function messageStaff(userId: string, channel: "whatsapp" | "sms", to: string, text: string) {
  const settings = await getDispatchSettings(userId);
  await sendToStaff(userId, settings, { id: "", channel, to }, text, []).catch((e) => console.warn("[Dispatch] message to staff not sent:", e?.message ?? e));
}

export async function getDispatch(id: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM task_dispatches WHERE id = $1`, [id]);
  return (rows[0] as DispatchRow | undefined) ?? null;
}

// ── Background: changes and reminders ────────────────────────────────────────────────

let listening = false;
export function listenForTaskChanges() {
  if (listening) return;
  listening = true;
  taskChanges.on("assigned", ({ userId, taskId, from, to }: any) => {
    (async () => {
      if (from?.type === "staff" && !(to?.type === "staff" && to.id === from.id)) await withdraw(userId, taskId, from.id, "was given to someone else");
      if (to?.type === "staff") await dispatchTask(userId, taskId);
    })().catch((e) => console.error("[Dispatch] assignment handling failed:", e?.message ?? e));
  });
  taskChanges.on("status", ({ userId, taskId, to, actor }: any) => {
    if (to !== "cancelled" && to !== "completed") return;
    (async () => {
      if (to === "cancelled" && actor?.type !== "staff") {
        for (const d of await openDispatches(taskId)) await withdraw(userId, taskId, d.staff_id, "was cancelled");
      }
      await utcQuery(pool, `UPDATE task_dispatches SET status = 'closed', updated_at = now() WHERE task_id = $1 AND status = 'sent'`, [taskId]);
    })().catch((e) => console.error("[Dispatch] status handling failed:", e?.message ?? e));
  });
}

/**
 * OPS-04: a task must be accepted within confirmWithinMinutes (default 30): a reminder half-way,
 * then it is offered to the next suitable staff member (escalation.ts); nobody → the coordinator.
 */
export async function runDispatchReminders() {
  const { rows } = await utcQuery(pool,
    `SELECT d.* FROM task_dispatches d JOIN tasks t ON t.id = d.task_id
     WHERE d.status = 'sent' AND d.confirmed_at IS NULL AND d.escalated_at IS NULL AND d.sent_at IS NOT NULL AND t.status = 'pending'
       AND t.assignee_type = 'staff' AND t.assignee_id = d.staff_id AND d.sent_at < now() - interval '1 minute'
     ORDER BY d.sent_at LIMIT 200`);
  let done = 0;
  for (const d of rows as DispatchRow[]) {
    try {
      const settings = await getDispatchSettings(d.user_id);
      const minutes = settings.confirmWithinMinutes;
      if (!minutes) continue;
      const age = (Date.now() - new Date(d.sent_at!).getTime()) / 60_000;
      if (age >= minutes) {
        const { rowCount } = await utcQuery(pool, `UPDATE task_dispatches SET escalated_at = now(), updated_at = now() WHERE id = $1 AND escalated_at IS NULL`, [d.id]);
        if (!rowCount) continue; // another run took it
        const staff = await getStaff(d.user_id, d.staff_id);
        await markAcceptMissed(d.task_id, d.staff_id);
        await reassignNext(d.user_id, d.task_id, `Not accepted by ${staff.name} within ${minutes} min`);
        done++;
      } else if (!d.reminded_at && age >= minutes / 2) {
        const { rowCount } = await utcQuery(pool, `UPDATE task_dispatches SET reminded_at = now(), updated_at = now() WHERE id = $1 AND reminded_at IS NULL`, [d.id]);
        if (!rowCount) continue;
        const task = await getTask(d.user_id, d.task_id);
        try {
          const sent = await sendToStaff(d.user_id, settings, { id: d.id, channel: d.channel, to: d.to_address },
            `Reminder: please accept task #${task.number} ${task.title} — otherwise it goes to someone else in ${Math.ceil(minutes - age)} min.`, NEXT_BUTTONS.pending!);
          await utcQuery(pool, `UPDATE task_dispatches SET message_id = $2 WHERE id = $1`, [d.id, sent.messageId]);
          await addEvent(d.user_id, d.task_id, { kind: "reminder", message: "Reminder sent: not accepted yet" }, SYSTEM);
        } catch (e: any) {
          await addEvent(d.user_id, d.task_id, { kind: "reminder", message: `Reminder not sent: ${e?.message ?? e}` }, SYSTEM);
        }
        done++;
      }
    } catch (e: any) {
      console.error("[Dispatch] acceptance check failed:", e?.message ?? e);
    }
  }
  return done;
}

/** OPS-04: a reminder to field staff before a task is due (the follow-up job decides when). */
export async function remindStaff(userId: string, taskId: string, text: string) {
  const task = await getTask(userId, taskId);
  if (task.assignee?.type !== "staff") return false;
  const pushed = await notifyApp(task.assignee.id, task, `Reminder: #${task.number} ${task.title}`, text);
  const d = (await openDispatches(taskId)).find((x) => x.staff_id === task.assignee!.id);
  if (!d) return pushed > 0;
  const settings = await getDispatchSettings(userId);
  const sent = await sendToStaff(userId, settings, { id: d.id, channel: d.channel, to: d.to_address }, text, NEXT_BUTTONS[task.status] ?? []);
  await utcQuery(pool, `UPDATE task_dispatches SET message_id = $2, updated_at = now() WHERE id = $1`, [d.id, sent.messageId]);
  return true;
}
