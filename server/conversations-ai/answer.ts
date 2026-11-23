/**
 * The AI answering a conversation on a server-side channel (SMS, Messenger, Instagram, email) — one place for the
 * rules every channel shares:
 *   - a short pause first, so several messages in a row get one answer (one conversation at a time)
 *   - staff took over (CHT-04) → silent; the customer asks for a person / sounds upset → handover notice + staff
 *   - the chatbot answers with the conversation so far (team members' turns labelled), qualification questions
 *     (INB-06), memory (CHT-07) and its actions (CHT-06)
 *   - repeated "I couldn't find that" → a person takes over
 *   - staff may take over while the AI thinks → nothing is sent
 * The channel only says how to send (and may hold the text as a draft instead, e.g. email approval mode).
 */
import { pool } from "../db";
import { runChat } from "../modules/chat/chat-engine";
import { forCustomer, isNoAnswerReply, noAnswerStreak } from "../modules/chat/chat-text";
import { detectHandover } from "../handover/detect";
import { getHandoverSettings, isAiPaused, startHandover } from "../handover/service";
import { answerSources } from "@shared/knowledge";
import { withoutSubject } from "@shared/mail";
import { formatReply } from "@shared/chat-format";

export type AnswerChannel = "sms" | "messenger" | "instagram" | "email";

export interface AnswerInput {
  userId: string;
  conversationId: string;
  chatbotId: string;
  channel: AnswerChannel;
  /** Verified phone of the person (SMS), for the chatbot's actions. */
  contactPhone?: string | null;
  /** How to write on this channel (plain text, length, greeting…). */
  style: string;
  /** Sends (or stores) the text. kind "system" = a handover notice. */
  send: (text: string, kind: "ai" | "system", meta: Record<string, unknown>) => Promise<unknown>;
  debounceMs?: number;
}

const timers = new Map<string, NodeJS.Timeout>();
const running = new Map<string, Promise<void>>();

/** Answers after a short pause, one run at a time per conversation. */
export function scheduleAnswer(i: AnswerInput) {
  const key = i.conversationId;
  const prev = timers.get(key);
  if (prev) clearTimeout(prev);
  timers.set(key, setTimeout(() => {
    timers.delete(key);
    const before = running.get(key) ?? Promise.resolve();
    const next = before.then(() => answerNow(i)).catch((e) => console.error(`[AI reply ${i.channel}] failed:`, e?.message ?? e))
      .finally(() => { if (running.get(key) === next) running.delete(key); });
    running.set(key, next);
  }, i.debounceMs ?? 1500));
}

async function conversation(id: string) {
  const { rows } = await pool.query(`SELECT id, user_id, handled_by, global_contact_id FROM conversations WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function answerNow(i: AnswerInput) {
  const { withUsageUser } = await import("../usage/context");
  return withUsageUser(i.userId, () => answerFor(i));
}

async function answerFor(i: AnswerInput) {
  const conv = await conversation(i.conversationId);
  if (!conv || conv.user_id !== i.userId || isAiPaused(conv)) return;
  const { rows: stored } = await pool.query(
    // Arrival order (created_at), not the sender's Date header: an email's Date can be earlier than our last reply
    // (clock skew, slow delivery), which would make the new message look already answered.
    `SELECT direction, sender_type, body, subject FROM (
       SELECT direction, sender_type, body, metadata->>'subject' AS subject, created_at, id FROM conversation_messages
       WHERE conversation_id = $1 AND direction IN ('inbound', 'outbound') AND sender_type <> 'system' AND body IS NOT NULL
       ORDER BY created_at DESC, id DESC LIMIT 20) m ORDER BY created_at, id`, [i.conversationId]);
  // What each person wrote: an email's subject line ("Re: …") left out, so "Hi" reads as a greeting.
  const rows = stored.map((r) => ({ direction: r.direction as string, sender_type: r.sender_type as string, body: withoutSubject(String(r.body), r.subject) }));
  if (!rows.length || rows[rows.length - 1].direction !== "inbound") return; // already answered
  const last = String(rows[rows.length - 1].body);

  // CHT-04: the customer asks for a person or sounds unhappy → staff take over.
  const handover = await getHandoverSettings(i.userId);
  const hit = handover.enabled ? detectHandover(last, handover) : null;
  if (hit) return handOver(i, hit, handover.message);

  const hasStaff = rows.some((r) => r.sender_type === "staff");
  const messages = rows.map((r) => ({
    role: r.direction === "inbound" ? "user" : "assistant",
    content: r.sender_type === "staff" ? `[Team member]: ${String(r.body)}` : String(r.body),
  })) as Array<{ role: "user" | "assistant"; content: string }>;
  const { qualificationPrompt } = await import("../inbound/qualification");
  const qualify = await qualificationPrompt(i.userId, conv.global_contact_id ?? null).catch(() => null);
  const result: any = await runChat({
    chatbotId: i.chatbotId, messages, trustedChannel: true, stream: false, conversationHasStaff: hasStaff,
    instructions: [i.style, qualify].filter(Boolean).join("\n\n"),
    toolContext: { channel: i.channel, conversationId: i.conversationId, contactPhone: i.contactPhone ?? null },
  });
  const text = String(result?.response ?? "").trim();
  if (!text) return;

  const noAnswer = isNoAnswerReply(text);
  if (noAnswer && handover.enabled && handover.onLowConfidence && noAnswerStreak(rows) + 1 >= handover.lowConfidenceAfter) {
    return handOver(i, { reason: "low_confidence", detail: "The AI could not answer" }, handover.message);
  }
  // Staff may have taken over while the AI was thinking.
  if (isAiPaused(await conversation(i.conversationId))) return;
  // AGT-04: the knowledge documents the answer came from (shown in the Inbox); a "no answer" has none.
  const sources = noAnswer ? [] : answerSources(result?.sources);
  // These channels show plain text: no Markdown markers ("**", "###") reach the customer.
  await i.send(formatReply(forCustomer(text), "plain"), "ai", { source: "ai", chatbotId: i.chatbotId, ...(sources.length ? { sources } : {}) });
}

async function handOver(i: AnswerInput, hit: { reason: any; detail: string }, notice: string) {
  // The notice first: as an outgoing message it would otherwise move the status off "waiting on staff".
  await i.send(notice, "system", { source: "handover", event: "started", reason: hit.reason })
    .catch((e) => console.warn(`[AI reply ${i.channel}] handover notice not sent:`, e?.message ?? e));
  await startHandover({ userId: i.userId, conversationId: i.conversationId, reason: hit.reason, detail: hit.detail });
}
