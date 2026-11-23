/**
 * HHO-03: booking guests' messages (Airbnb, Booking.com … through the PMS) in the unified inbox,
 * answered by the AI with the booking and the property's details, or by staff from the inbox.
 *
 *   - Each PMS conversation is one inbox thread on channel "pms"
 *     (thread key "<provider>:<connection id>:<PMS conversation id>").
 *   - The PMS adapter records messages here (webhook or polling; repeated deliveries are ignored)
 *     and registers how to send a reply (registerPmsSender), so this file never imports adapters.
 *   - The AI answers only when the account switched it on and no person handles the thread
 *     (CHT-04 handover rules apply); door codes are given only for a confirmed stay close to check-in.
 *   - A reported problem (HHO-07, ./issues/triage.ts) is handled before the AI: troubleshooting,
 *     maintenance ticket, host alert for emergencies.
 *   - HHO-05 (./concierge.ts): Wi-Fi questions and out-of-policy requests are answered / escalated
 *     before the AI; in approval mode the AI's replies wait for the host.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { recordMessage } from "../services/conversations";
import { runChat } from "../modules/chat/chat-engine";
import { forCustomer, isNoAnswerReply, noAnswerStreak } from "../modules/chat/chat-text";
import { formatReply } from "@shared/chat-format";
import { detectHandover } from "../handover/detect";
import { getHandoverSettings, isAiPaused, startHandover } from "../handover/service";
import { propertyKnowledge } from "./properties";
import { guestDoorCode } from "./locks/service";
import { getHolidayHomesSettings } from "./settings";

export const PMS_CHANNEL = "pms" as const;
const DEBOUNCE_MS = Number(process.env.PMS_AI_DEBOUNCE_MS) || 1500;

/** Sends a text into a PMS conversation; returns the PMS message id. */
export type PmsSender = (connectionId: string, pmsConversationId: string, text: string) => Promise<string>;
const senders = new Map<string, PmsSender>();
export function registerPmsSender(provider: string, send: PmsSender) {
  senders.set(provider, send);
}

export class GuestMessageError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type GuestMessageInput = {
  userId: string;
  provider: string;
  connectionId: string;
  pmsConversationId: string;
  pmsMessageId: string;
  direction: "inbound" | "outbound";
  body: string;
  at?: Date;
  /** Our reservation, when the PMS says which booking the conversation is about. */
  reservationId?: string | null;
  guestName?: string | null;
  /** false for old messages found by a first import or a late poll: stored, but not answered now. */
  allowAutoReply?: boolean;
};

export const threadKeyOf = (provider: string, connectionId: string, pmsConversationId: string) => `${provider}:${connectionId}:${pmsConversationId}`;

function parseThreadKey(key: string) {
  const [provider, connectionId, ...rest] = String(key).split(":");
  return provider && connectionId && rest.length ? { provider, connectionId, pmsConversationId: rest.join(":") } : null;
}

async function reservationFacts(userId: string, reservationId: string | null | undefined) {
  if (!reservationId) return null;
  const { rows } = await utcQuery(pool,
    `SELECT r.id, r.property_id, r.status, r.check_in, r.check_out, r.guest_name, r.guest_email, r.guest_phone, r.guests_count, r.channel,
            coalesce(p.timezone, 'UTC') AS tz
     FROM reservations r JOIN properties p ON p.id = r.property_id WHERE r.id = $1 AND r.user_id = $2`,
    [reservationId, userId]);
  return rows[0] ?? null;
}

/**
 * Stores one message of a PMS conversation (idempotent per PMS message id) and, for a guest's
 * message, lets the AI answer when it may. Returns the inbox conversation id.
 */
export async function recordGuestMessage(m: GuestMessageInput): Promise<{ conversationId: string; isNew: boolean }> {
  const body = String(m.body ?? "").trim();
  const providerMessageId = `${m.connectionId}:${m.pmsMessageId}`;
  // Webhook and polling may both deliver a message: the first one wins (an AI reply stays an AI reply).
  const { rows: seen } = await utcQuery(pool,
    `SELECT conversation_id FROM conversation_messages WHERE source_type = 'pms_message' AND source_id = $1 LIMIT 1`, [`${m.provider}:${providerMessageId}`]);
  if (seen[0]) return { conversationId: seen[0].conversation_id, isNew: false };
  const res = await reservationFacts(m.userId, m.reservationId);
  const { conversationId } = await recordMessage({
    userId: m.userId, channel: PMS_CHANNEL, threadKey: threadKeyOf(m.provider, m.connectionId, m.pmsConversationId),
    direction: m.direction, senderType: m.direction === "inbound" ? "contact" : "staff",
    body, provider: m.provider, providerMessageId, deliveryStatus: m.direction === "outbound" ? "sent" : null, occurredAt: m.at,
    metadata: { source: m.provider, reservationId: m.reservationId ?? null, propertyId: res?.property_id ?? null, bookingChannel: res?.channel ?? null },
    contact: { name: m.guestName ?? res?.guest_name ?? null, email: res?.guest_email ?? null, phone: res?.guest_phone ?? null },
  });
  if (m.direction === "inbound" && body && m.allowAutoReply !== false) {
    // HHO-07: a problem report is handled first (troubleshooting, ticket, host alert); the AI answers the rest.
    let handled = false;
    if (res?.property_id) {
      const { triageGuestMessage } = await import("./issues/triage");
      handled = (await triageGuestMessage({ userId: m.userId, conversationId, propertyId: res.property_id, reservationId: res.id, text: body })
        .catch((e) => { console.error("[Guest messages] issue triage failed:", e?.message ?? e); return { handled: false }; })).handled;
    }
    // HHO-05: Wi-Fi questions and out-of-policy requests are the concierge's (before the AI).
    if (!handled && res?.property_id) {
      const { conciergeReply } = await import("./concierge");
      handled = await conciergeReply({ userId: m.userId, conversationId, reservationId: res.id, propertyId: res.property_id, text: body })
        .catch((e) => { console.error("[Guest messages] concierge step failed:", e?.message ?? e); return false; });
    }
    if (!handled) await maybeAnswer(m.userId, conversationId, body).catch((e) => console.error("[Guest messages] AI step failed:", e?.message ?? e));
  }
  return { conversationId, isNew: true };
}

// ── Sending ──────────────────────────────────────────────────────────────────────────

async function loadThread(userId: string, conversationId: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM conversations WHERE id = $1 AND user_id = $2 AND channel = $3`, [conversationId, userId, PMS_CHANNEL]);
  if (!rows[0]) throw new GuestMessageError(404, "Conversation not found");
  const key = parseThreadKey(rows[0].source_id);
  if (!key) throw new GuestMessageError(400, "This conversation cannot be answered from here");
  return { conv: rows[0], key };
}

/** Sends a reply into the PMS conversation (the guest sees it on Airbnb / Booking.com …) and stores it. */
export async function sendGuestMessage(userId: string, conversationId: string, text: string, by: { senderType: "staff" | "ai" | "system"; senderId?: string | null; metadata?: Record<string, unknown> }) {
  const { conv, key } = await loadThread(userId, conversationId);
  const send = senders.get(key.provider);
  if (!send) throw new GuestMessageError(503, "This booking platform connection is not available");
  const { rows: c } = await utcQuery(pool, `SELECT status FROM integration_connections WHERE id = $1 AND user_id = $2`, [key.connectionId, userId]);
  if (c[0]?.status !== "connected") throw new GuestMessageError(409, "The booking platform connection is not working. Reconnect it in Integrations.");
  let pmsMessageId: string;
  try {
    pmsMessageId = await send(key.connectionId, key.pmsConversationId, text);
  } catch (e: any) {
    throw new GuestMessageError(502, `Not sent: ${e?.message ?? e}`);
  }
  await recordMessage({
    userId, channel: PMS_CHANNEL, threadKey: conv.source_id, direction: "outbound", senderType: by.senderType, senderId: by.senderId ?? null,
    body: text, provider: key.provider, providerMessageId: `${key.connectionId}:${pmsMessageId}`, deliveryStatus: "sent", metadata: by.metadata ?? {},
  });
}

// ── AI ───────────────────────────────────────────────────────────────────────────────

const timers = new Map<string, NodeJS.Timeout>();
const running = new Map<string, Promise<void>>();

async function maybeAnswer(userId: string, conversationId: string, text: string) {
  const settings = await getHolidayHomesSettings(userId);
  if (!settings.aiGuestReplies.enabled || !settings.aiGuestReplies.chatbotId) return;
  const { rows } = await utcQuery(pool, `SELECT handled_by FROM conversations WHERE id = $1`, [conversationId]);
  if (isAiPaused(rows[0])) return;
  const handover = await getHandoverSettings(userId);
  const hit = detectHandover(text, handover);
  if (hit) {
    await sendGuestMessage(userId, conversationId, handover.message, { senderType: "system", metadata: { source: "handover", event: "started", reason: hit.reason } })
      .catch((e) => console.warn("[Guest messages] handover notice not sent:", e?.message ?? e));
    await startHandover({ userId, conversationId, reason: hit.reason, detail: hit.detail });
    return;
  }
  // Guests often send several lines in a row: answer once, one conversation at a time.
  const prev = timers.get(conversationId);
  if (prev) clearTimeout(prev);
  timers.set(conversationId, setTimeout(() => {
    timers.delete(conversationId);
    const before = running.get(conversationId) ?? Promise.resolve();
    const next = before.then(() => answer(userId, conversationId, settings.aiGuestReplies.chatbotId!, settings.shareAccessDays))
      .catch((e) => console.error("[Guest messages] AI reply failed:", e?.message ?? e))
      .finally(() => { if (running.get(conversationId) === next) running.delete(conversationId); });
    running.set(conversationId, next);
  }, DEBOUNCE_MS));
}

function localToday(zone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

/** What the AI is told about this guest's stay. Codes only for a confirmed stay that starts within shareAccessDays. */
export async function bookingContext(userId: string, reservationId: string | null, shareAccessDays: number): Promise<string | null> {
  const r = await reservationFacts(userId, reservationId);
  if (!r) return null;
  const today = localToday(r.tz);
  const daysToArrival = Math.round((Date.parse(r.check_in) - Date.parse(today)) / 86_400_000);
  const staying = r.status === "confirmed" && daysToArrival <= shareAccessDays && r.check_out >= today;
  const stay = [
    `Guest: ${r.guest_name ?? "unknown"}`,
    `Booking: ${r.status}, check-in ${r.check_in}, check-out ${r.check_out}${r.guests_count ? `, ${r.guests_count} guests` : ""}`,
    `Today at the property: ${today}`,
  ].join("\n");
  // HHO-14: the guest's own door code (smart lock), when it is time to share access.
  const door = staying ? await guestDoorCode(reservationId).catch(() => null) : null;
  const code = door ? `\nYour door code: ${door.code} (works from ${door.from} until ${door.until})` : "";
  return `${stay}${code}\n${await propertyKnowledge(userId, r.property_id, { includeAccess: staying })}`;
}

async function answer(userId: string, conversationId: string, chatbotId: string, shareAccessDays: number) {
  const { rows: conv } = await utcQuery(pool, `SELECT handled_by FROM conversations WHERE id = $1`, [conversationId]);
  if (isAiPaused(conv[0])) return;
  const { rows } = await utcQuery(pool,
    `SELECT direction, sender_type, body, metadata FROM (
       SELECT direction, sender_type, body, metadata, occurred_at, id FROM conversation_messages
       WHERE conversation_id = $1 AND direction IN ('inbound', 'outbound') AND sender_type <> 'system' AND body IS NOT NULL
       ORDER BY occurred_at DESC, id DESC LIMIT 20) m ORDER BY occurred_at, id`,
    [conversationId]);
  if (!rows.length || rows[rows.length - 1].direction !== "inbound") return; // already answered
  const reservationId = [...rows].reverse().find((m: any) => m.metadata?.reservationId)?.metadata?.reservationId ?? null;
  const settings = await getHolidayHomesSettings(userId);
  const { CONCIERGE_GUARD, holdReply } = await import("./concierge");
  const booking = await bookingContext(userId, reservationId, shareAccessDays);
  const extraContext = settings.concierge.enabled ? [booking, CONCIERGE_GUARD].filter(Boolean).join("\n") : booking;
  const hasStaff = rows.some((m: any) => m.sender_type === "staff");
  const messages = rows.map((m: any) => ({
    role: m.direction === "inbound" ? "user" : "assistant",
    content: m.sender_type === "staff" ? `[Team member]: ${String(m.body)}` : String(m.body),
  }));
  const result: any = await runChat({ chatbotId, messages, trustedChannel: true, stream: false, conversationHasStaff: hasStaff, extraContext });
  const text = String(result?.response ?? "").trim();
  if (!text) return;
  if (isNoAnswerReply(text)) {
    const handover = await getHandoverSettings(userId);
    if (handover.enabled && handover.onLowConfidence && noAnswerStreak(rows) + 1 >= handover.lowConfidenceAfter) {
      await sendGuestMessage(userId, conversationId, handover.message, { senderType: "system", metadata: { source: "handover", event: "started", reason: "low_confidence" } })
        .catch((e) => console.warn("[Guest messages] handover notice not sent:", e?.message ?? e));
      await startHandover({ userId, conversationId, reason: "low_confidence", detail: "The AI could not answer" });
      return;
    }
  }
  // Booking platforms show plain text: no Markdown markers reach the guest.
  const guestText = formatReply(forCustomer(text), "plain");
  // Staff may have taken over while the AI was thinking.
  const { rows: fresh } = await utcQuery(pool, `SELECT handled_by FROM conversations WHERE id = $1`, [conversationId]);
  if (isAiPaused(fresh[0])) return;
  // HHO-05 approval mode: the host checks the AI's reply before the guest sees it.
  if (settings.concierge.enabled && settings.concierge.approvalMode) {
    await holdReply(userId, conversationId, reservationId, guestText);
    return;
  }
  await sendGuestMessage(userId, conversationId, guestText, { senderType: "ai", metadata: { source: "ai", chatbotId } });
}
