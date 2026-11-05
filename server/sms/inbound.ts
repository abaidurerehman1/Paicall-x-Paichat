/**
 * CHT-02: an SMS to one of the account's numbers (Twilio or Plivo).
 *
 *   STOP / START / HELP   suppression for every SMS at once (CMP), lifted by START; HELP gets the business's help text
 *   field staff           OPS-03 replies about their task (never the customer AI)
 *   everyone else         the message goes in the Inbox (one thread per phone), is metered, and — with AI replies on —
 *                         the chatbot answers (same rules as WhatsApp: knowledge, handover to staff, qualification),
 *                         after a short pause so several texts get one answer, from the number they texted.
 *
 * Twilio answers STOP / HELP itself on US / Canadian numbers (Advanced Opt-Out), so confirmations are only sent
 * where the provider does not (Plivo, and Twilio numbers outside the US / Canada).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { recordMessage } from "../services/conversations";
import { runChat } from "../modules/chat/chat-engine";
import { NO_CONTEXT_REPLY } from "../modules/chat/chat-text";
import { detectHandover } from "../handover/detect";
import { getHandoverSettings, isAiPaused, startHandover } from "../handover/service";
import { resubscribe, suppress } from "../messaging-compliance/suppressions";
import { HELP_WORDS, START_WORDS, STOP_WORDS } from "../messaging-compliance/addresses";
import { handleStaffMessage } from "../staff/replies";
import { normalizeSmsSettings, toSmsText, DEFAULT_SMS_SETTINGS, type SmsSettings } from "@shared/sms";
import { numberByPhone, sendSms, type SmsNumber } from "./send";
import { meterSms } from "./usage";

const DEBOUNCE_MS = Number(process.env.SMS_AI_DEBOUNCE_MS) || 1500;

export interface InboundSms { provider: "twilio" | "plivo"; from: string; to: string; body: string; messageId: string }

export async function getSmsSettings(userId: string): Promise<SmsSettings> {
  const { rows } = await utcQuery(pool, `SELECT sms_settings FROM workspaces WHERE user_id = $1`, [userId]);
  try {
    return normalizeSmsSettings(rows[0]?.sms_settings ?? {});
  } catch {
    return DEFAULT_SMS_SETTINGS;
  }
}

const e164 = (s: string) => (s.startsWith("+") ? s : `+${s.replace(/\D/g, "")}`);
/** The provider confirms STOP / HELP itself (Twilio Advanced Opt-Out on US / Canadian numbers). */
const providerConfirms = (n: SmsNumber) => n.provider === "twilio" && n.phone.startsWith("+1");

async function businessName(userId: string) {
  const { rows } = await utcQuery(pool, `SELECT coalesce(w.legal_name, u.name, 'Us') AS name FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]);
  return String(rows[0]?.name ?? "Us");
}

/** Handles one inbound SMS. Returns quickly; the AI answer follows in the background. */
export async function handleInboundSms(m: InboundSms): Promise<{ handled: boolean; reason?: string }> {
  const number = await numberByPhone(e164(m.to));
  if (!number) return { handled: false, reason: "unknown number" };
  const userId = number.userId;
  const from = e164(m.from);
  const text = m.body ?? "";

  // In the Inbox and metered, whatever it says (STOP included: it is part of the thread's history).
  const recorded = await recordMessage({
    userId, channel: "sms", threadKey: from, direction: "inbound", senderType: "contact", body: text,
    provider: m.provider, providerMessageId: m.messageId, deliveryStatus: "received", contact: { phone: from },
    metadata: { numberId: number.id, to: number.phone },
  });
  await meterSms(userId, { direction: "inbound", provider: m.provider, providerMessageId: m.messageId, ourNumber: number.phone, otherNumber: from, body: text, category: "conversation" })
    .catch((e) => console.error("[SMS] inbound usage not recorded:", e?.message ?? e));

  const confirm = async (body: string, source: string) => {
    if (providerConfirms(number)) return;
    // Opt-out confirmations go to a suppressed number by design: sent directly, not through the precheck.
    await sendSms(userId, { to: from, body, category: "transactional", numberId: number.id, senderType: "system", metadata: { source }, bypassSuppression: true })
      .catch((e) => console.warn(`[SMS] ${source} confirmation not sent:`, e?.message ?? e));
  };

  if (STOP_WORDS.test(text)) {
    await suppress(userId, { channel: "sms", address: from, reason: "stop", source: "SMS reply", detail: text.trim().slice(0, 40) });
    await confirm(`${await businessName(userId)}: you are unsubscribed and will not get more texts. Reply START to subscribe again.`, "opt_out");
    return { handled: true, reason: "stop" };
  }
  if (START_WORDS.test(text)) {
    await resubscribe(userId, "sms", from, { method: "start", source: "SMS reply", proof: text.trim().slice(0, 40) });
    await confirm(`${await businessName(userId)}: you are subscribed again. Reply STOP to unsubscribe.`, "opt_in");
    return { handled: true, reason: "start" };
  }
  if (HELP_WORDS.test(text)) {
    await confirm(`${await businessName(userId)}: reply to this number and our team will help. Msg & data rates may apply. Reply STOP to unsubscribe.`, "help");
    return { handled: true, reason: "help" };
  }

  // OPS-03: field staff answering about their task by SMS.
  const staff = await handleStaffMessage({ userId, channel: "sms", from, text }).catch((e) => {
    console.error("[SMS] staff reply failed:", e?.message ?? e);
    return false;
  });
  if (staff) return { handled: true, reason: "staff" };

  const settings = await getSmsSettings(userId);
  if (settings.aiEnabled && settings.chatbotId) scheduleAnswer(userId, recorded.conversationId, number, from, settings);
  return { handled: true };
}

// ── AI reply ─────────────────────────────────────────────────────────────────────────

const timers = new Map<string, NodeJS.Timeout>();
const running = new Map<string, Promise<void>>();

function scheduleAnswer(userId: string, conversationId: string, number: SmsNumber, from: string, s: SmsSettings) {
  const prev = timers.get(conversationId);
  if (prev) clearTimeout(prev);
  timers.set(conversationId, setTimeout(() => {
    timers.delete(conversationId);
    const before = running.get(conversationId) ?? Promise.resolve();
    const next = before.then(() => answer(userId, conversationId, number, from, s)).catch((e) => console.error("[SMS] AI reply failed:", e?.message ?? e))
      .finally(() => { if (running.get(conversationId) === next) running.delete(conversationId); });
    running.set(conversationId, next);
  }, DEBOUNCE_MS));
}

const SMS_STYLE = "You are replying by SMS: plain text only (no markdown, lists or emojis), short and to the point, at most 2–3 sentences.";

async function conversation(id: string) {
  const { rows } = await pool.query(`SELECT id, user_id, handled_by, global_contact_id FROM conversations WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

async function answer(userId: string, conversationId: string, number: SmsNumber, from: string, s: SmsSettings) {
  const conv = await conversation(conversationId);
  if (!conv || isAiPaused(conv)) return;
  const { rows } = await pool.query(
    `SELECT direction, sender_type, body FROM (
       SELECT direction, sender_type, body, occurred_at, id FROM conversation_messages
       WHERE conversation_id = $1 AND direction IN ('inbound', 'outbound') AND sender_type <> 'system' AND body IS NOT NULL
       ORDER BY occurred_at DESC, id DESC LIMIT 20) m ORDER BY occurred_at, id`, [conversationId]);
  if (!rows.length || rows[rows.length - 1].direction !== "inbound") return; // already answered
  const last = String(rows[rows.length - 1].body);

  // CHT-04: the customer asks for a person, or sounds unhappy → staff take over.
  const handover = await getHandoverSettings(userId);
  const hit = handover.enabled ? detectHandover(last, handover) : null;
  if (hit) return handOver(userId, conversationId, number, from, hit, handover.message, s);

  const hasStaff = rows.some((r) => r.sender_type === "staff");
  const messages = rows.map((r) => ({
    role: r.direction === "inbound" ? "user" : "assistant",
    content: r.sender_type === "staff" ? `[Team member]: ${String(r.body)}` : String(r.body),
  })) as Array<{ role: "user" | "assistant"; content: string }>;
  const { qualificationPrompt } = await import("../inbound/qualification");
  const qualify = await qualificationPrompt(userId, conv.global_contact_id ?? null).catch(() => null);
  const result: any = await runChat({
    chatbotId: s.chatbotId!, messages, trustedChannel: true, stream: false, conversationHasStaff: hasStaff,
    instructions: [SMS_STYLE, qualify].filter(Boolean).join("\n\n"),
    toolContext: { channel: "sms", conversationId, contactPhone: from },
  });
  const raw = String(result?.response ?? "").trim();
  if (!raw) return;

  if (raw === NO_CONTEXT_REPLY && handover.enabled && handover.onLowConfidence) {
    let misses = 0;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].direction === "outbound") { if (rows[i].body === NO_CONTEXT_REPLY) misses++; else break; }
    }
    if (misses + 1 >= handover.lowConfidenceAfter) {
      return handOver(userId, conversationId, number, from, { reason: "low_confidence", detail: "The AI could not answer" }, handover.message, s);
    }
  }
  // Staff may have taken over while the AI was thinking.
  if (isAiPaused(await conversation(conversationId))) return;
  await sendSms(userId, {
    to: from, body: toSmsText(raw, s.maxReplySegments), category: "transactional", numberId: number.id, senderType: "ai",
    metadata: { source: "ai", chatbotId: s.chatbotId },
  });
}

async function handOver(userId: string, conversationId: string, number: SmsNumber, from: string, hit: { reason: any; detail: string }, notice: string, s: SmsSettings) {
  await sendSms(userId, {
    to: from, body: toSmsText(notice, s.maxReplySegments), category: "transactional", numberId: number.id, senderType: "system",
    metadata: { source: "handover", event: "started", reason: hit.reason },
  }).catch((e) => console.warn("[SMS] handover notice not sent:", e?.message ?? e));
  await startHandover({ userId, conversationId, reason: hit.reason, detail: hit.detail });
}
