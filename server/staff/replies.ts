/**
 * OPS-03: messages from field staff (WhatsApp, SMS). A number in the staff list is staff, not a
 * customer: the message goes to their task — never to the customer AI.
 *
 *   button taps  "tsk:<dispatch>:<action>", accepted only from the number the task was sent to;
 *   free text    read by rules ("running 30 min late", "stuck, no key", "done") and, when they
 *                find nothing, by the AI; otherwise kept as a comment;
 *   photos       kept on the task; a caption is kept as their reply but changes nothing ("bathroom
 *                done" under a photo is about that photo, not the whole task).
 *   damage       HHO-15: "broken …" / "missing …" during a clean or inspection opens a maintenance ticket.
 * Every message is on the task's history ("staff_reply"), and the staff member gets an answer.
 */
import fs from "fs/promises";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { classifyStaffReply, type StaffIntent } from "@shared/staff";
import { addEvent, getTask } from "../tasks/service";
import { keepTaskFile } from "../tasks/files";
import { getOpenAIBaseUrl } from "../modules/chat/chat-text";
import { answerStaff, applyAction, digitsOf, getDispatch, messageStaff, type DispatchRow, type StaffAction } from "./dispatch";
import { DAMAGE_REPORT, reportDamage } from "../holiday-homes/cleaning";

import { openAiKey } from "../services/platform-keys";
export type StaffMessage = {
  userId: string;
  channel: "whatsapp" | "sms";
  from: string;
  text: string;
  buttonId?: string | null;
  media?: { path: string; mimeType: string; name: string } | null;
};

/** The active staff member with this number, if any. */
async function staffByPhone(userId: string, from: string) {
  const digits = digitsOf(from);
  if (digits.length < 8) return null;
  const { rows } = await utcQuery(pool,
    `SELECT id, name FROM field_staff WHERE user_id = $1 AND archived_at IS NULL AND regexp_replace(coalesce(phone, ''), '\\D', '', 'g') = $2 LIMIT 1`, [userId, digits]);
  return (rows[0] as { id: string; name: string } | undefined) ?? null;
}

/** Which of their open tasks a message is about: the "#12" it names, else the one most recently in play. */
async function dispatchFor(userId: string, staffId: string, text: string) {
  const { rows } = await utcQuery(pool,
    `SELECT d.*, t.number FROM task_dispatches d JOIN tasks t ON t.id = d.task_id
     WHERE d.user_id = $1 AND d.staff_id = $2 AND d.status = 'sent' AND t.status IN ('pending', 'accepted', 'in_progress', 'delayed', 'blocked')
     ORDER BY greatest(coalesce(d.last_reply_at, d.sent_at), d.sent_at) DESC NULLS LAST, d.created_at DESC`, [userId, staffId]);
  const named = /#(\d+)/.exec(text)?.[1];
  return ((named && rows.find((r) => String(r.number) === named)) || rows[0] || null) as DispatchRow | null;
}

/** When the rules find nothing: ask the AI what the message means for the task (null if unsure / unavailable). */
async function aiRead(text: string): Promise<{ intent: StaffIntent; minutesLate: number | null } | null> {
  const key = openAiKey();
  if (!key || text.trim().length < 4) return null;
  try {
    const res = await fetch(`${getOpenAIBaseUrl()}/v1/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "A cleaner or technician replied about the job they were sent. Classify the reply. Answer JSON {\"intent\": one of accept|decline|start|done|delayed|blocked|comment, \"minutesLate\": number or null}. blocked = cannot continue (no key, no access, something missing or broken). delayed = will be late. comment = anything else." },
          { role: "user", content: text.slice(0, 1000) },
        ],
      }),
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    const out = JSON.parse(json?.choices?.[0]?.message?.content ?? "{}");
    const intents: StaffIntent[] = ["accept", "decline", "start", "done", "delayed", "blocked", "comment"];
    if (!intents.includes(out.intent)) return null;
    return { intent: out.intent, minutesLate: Number.isFinite(out.minutesLate) ? Number(out.minutesLate) : null };
  } catch {
    return null;
  }
}

const BUTTON = /^tsk:([0-9a-f-]{36}):(accept|decline|start|done|problem)$/;

/** Returns true when the message was from staff (handled here, nothing else should answer it). */
export async function handleStaffMessage(m: StaffMessage): Promise<boolean> {
  const staff = await staffByPhone(m.userId, m.from);
  if (!staff) return false;
  const actor = { type: "staff" as const, id: staff.id, label: staff.name };

  // A button tap: only from the number the task was sent to.
  const tap = m.buttonId ? BUTTON.exec(m.buttonId) : null;
  if (m.buttonId?.startsWith("tsk:")) {
    const d = tap ? await getDispatch(tap[1]) : null;
    if (!d || d.user_id !== m.userId || digitsOf(d.to_address) !== digitsOf(m.from)) {
      console.warn(`[Dispatch] ignored a task button from ${m.from} that is not theirs`);
      return true;
    }
    if (d.status !== "sent") {
      const task = await getTask(d.user_id, d.task_id);
      await answerStaff(d, { reply: `Task #${task.number} is no longer open for you.`, buttons: [] });
      return true;
    }
    await addEvent(m.userId, d.task_id, { kind: "staff_reply", message: `Tapped "${m.text || tap![2]}"`, data: { channel: m.channel, button: tap![2] } }, actor);
    await utcQuery(pool, `UPDATE task_dispatches SET last_reply_at = now(), updated_at = now() WHERE id = $1`, [d.id]);
    await answerStaff(d, await applyAction(d, tap![2] as StaffAction));
    return true;
  }

  const d = await dispatchFor(m.userId, staff.id, m.text);
  if (!d) {
    await messageStaff(m.userId, m.channel, m.from, "Thanks! You have no open tasks with us right now.");
    return true;
  }
  await utcQuery(pool, `UPDATE task_dispatches SET last_reply_at = now(), updated_at = now() WHERE id = $1`, [d.id]);

  // A photo / document: kept on the task.
  if (m.media) {
    try {
      const data = await fs.readFile(m.media.path);
      const kept = await keepTaskFile(m.userId, d.task_id, data, m.media.mimeType, m.media.name, actor);
      if (!kept) await addEvent(m.userId, d.task_id, { kind: "staff_reply", message: "Sent a file, but the task already has the most files it can keep" }, actor);
    } catch (e: any) {
      await addEvent(m.userId, d.task_id, { kind: "staff_reply", message: `Sent a file that could not be kept (${e?.message ?? e})` }, actor);
    }
  }
  const text = m.text.trim();
  if (text) await addEvent(m.userId, d.task_id, { kind: "staff_reply", message: text, data: { channel: m.channel } }, actor);
  if (!text) {
    await answerStaff(d, { reply: "Photo received, thank you!", buttons: [] });
    return true;
  }

  // HHO-15: "broken lamp", "missing: 2 towels" during a clean / inspection → a maintenance ticket.
  if (DAMAGE_REPORT.test(text)) {
    const task = await getTask(m.userId, d.task_id);
    if ((task.type === "turnover" || task.type === "inspection") && task.propertyId) {
      const ticket = await reportDamage(m.userId, task, text, staff).catch((e) => { console.error("[Dispatch] damage report failed:", e?.message ?? e); return null; });
      await answerStaff(d, { reply: ticket ? `Thanks, reported to the host (ticket #${ticket.number}). A photo helps: just send it here.` : "Thanks, noted on the task.", buttons: [] });
      return true;
    }
  }

  // What it means: a problem they were asked to describe, else (not for photo captions) rules, else the AI.
  let read: { intent: StaffIntent; minutesLate: number | null } = d.awaiting === "problem" ? { intent: "blocked", minutesLate: null }
    : m.media ? { intent: "comment", minutesLate: null } : classifyStaffReply(text);
  if (read.intent === "comment" && !m.media && d.awaiting !== "problem") read = (await aiRead(text)) ?? read;
  await answerStaff(d, await applyAction(d, read.intent, { text, minutesLate: read.minutesLate }));
  return true;
}
