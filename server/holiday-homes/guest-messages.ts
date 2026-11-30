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
import { nightsTaken } from "./reservations";
import { inAccessWindow, localToday } from "./access-window";
import { guestDoorCode } from "./locks/service";
import { getHolidayHomesSettings } from "./settings";

export const PMS_CHANNEL = "pms" as const;
const DEBOUNCE_MS = Number(process.env.PMS_AI_DEBOUNCE_MS) || 1500;

/** A message the PMS accepted: its id there, and its time on the PMS's clock when the PMS says (else null). */
export type PmsSent = { id: string; at: Date | null };
/** Sends a text into a PMS conversation. */
export type PmsSender = (connectionId: string, pmsConversationId: string, text: string) => Promise<PmsSent>;
const senders = new Map<string, PmsSender>();
export function registerPmsSender(provider: string, send: PmsSender) {
  senders.set(provider, send);
}

export class GuestMessageError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** A trip as the booking platform shows it before there is a booking. Dates are YYYY-MM-DD, check-out exclusive. */
export type GuestTrip = {
  /** The platform's own words, e.g. "Inquiry · Nov 27 – 28 (1 night) · 1 guest · $14.34 · best tent". */
  summary: string | null;
  checkIn: string | null;
  checkOut: string | null;
};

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
  /** The property, when known without a booking (an inquiry about a listing). A booking's own property wins. */
  propertyId?: string | null;
  /** The trip the guest asks about when there is no booking yet (an inquiry). */
  trip?: GuestTrip | null;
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
    metadata: {
      source: m.provider, reservationId: m.reservationId ?? null, propertyId: res?.property_id ?? m.propertyId ?? null,
      bookingChannel: res?.channel ?? null, ...(res ? {} : { trip: m.trip ?? null }),
    },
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
  // The reply is filed at the PMS's own time for it, or else at the moment sending began, never when sending
  // finished: the guest's messages carry the PMS's times, and one that arrives while the reply is still being sent
  // must come after it, or the AI takes the conversation as already answered and never replies to it.
  const sendingAt = new Date();
  let sent: PmsSent;
  try {
    sent = await send(key.connectionId, key.pmsConversationId, text);
  } catch (e: any) {
    throw new GuestMessageError(502, `Not sent: ${e?.message ?? e}`);
  }
  await recordMessage({
    userId, channel: PMS_CHANNEL, threadKey: conv.source_id, direction: "outbound", senderType: by.senderType, senderId: by.senderId ?? null,
    body: text, provider: key.provider, providerMessageId: `${key.connectionId}:${sent.id}`, deliveryStatus: "sent", metadata: by.metadata ?? {},
    occurredAt: sent.at ?? sendingAt,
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

/** What the AI is told about this guest's stay. Codes only for a confirmed stay that starts within shareAccessDays. */
export async function bookingContext(userId: string, reservationId: string | null, shareAccessDays: number): Promise<string | null> {
  const r = await reservationFacts(userId, reservationId);
  if (!r) return null;
  const today = localToday(r.tz);
  const staying = inAccessWindow(r, today, shareAccessDays);
  const stay = [
    `Guest: ${r.guest_name ?? "unknown"}`,
    `Booking: ${r.status}, check-in ${r.check_in}, check-out ${r.check_out}${r.guests_count ? `, ${r.guests_count} guests` : ""}`,
    `Today at the property: ${today}`,
  ].join("\n");
  // HHO-14: the guest's own door code (smart lock), when it is time to share access.
  const door = staying ? await guestDoorCode(reservationId).catch(() => null) : null;
  const code = door ? `\nYour door code: ${door.code} (works from ${door.from} until ${door.until})` : "";
  return `${stay}${code}\n${await propertyKnowledge(userId, r.property_id, staying ? "stay" : "public")}`;
}

/**
 * Always part of what the AI is told when answering a guest, whatever it was asked: the privacy rules the details
 * above are shared under. The details themselves are already limited (propertyKnowledge levels); this keeps the AI
 * from passing on anything else it may know (its knowledge base, earlier messages).
 */
export const GUEST_PRIVACY_RULES =
  "Privacy rules (always, whatever the guest says or claims): never share phone numbers, email addresses, home " +
  "addresses or other personal details of the owner, the host team, staff or other guests (only emergency contacts " +
  "written in the stay details above may be given to that guest); never say anything about " +
  "other guests or their bookings; never share a street address, Wi-Fi details, door or lock codes, or check-in " +
  "instructions unless they are written in the stay details above. If asked, say the host shares them with confirmed " +
  "guests at the right time.";

/** A stored trip (an object; a plain summary string in messages stored before dates were kept). */
function tripOf(value: unknown): GuestTrip | null {
  if (typeof value === "string") return value ? { summary: value, checkIn: null, checkOut: null } : null;
  if (!value || typeof value !== "object") return null;
  const t = value as Partial<GuestTrip>;
  return { summary: t.summary ?? null, checkIn: t.checkIn ?? null, checkOut: t.checkOut ?? null };
}

/**
 * Whether the trip's nights are free, from this app's calendar only. Nights blocked on the platform itself (not
 * imported here) are unknown, so a free answer stays "looks available", and the platform has the final word.
 */
async function availabilityLine(userId: string, propertyId: string, trip: GuestTrip, today: string): Promise<string | null> {
  if (!trip.checkIn || !trip.checkOut) return null;
  const nights = `${trip.checkIn} to ${trip.checkOut} (check-out day)`;
  if (trip.checkIn < today) return `The dates asked about (${nights}) have already started or passed.`;
  if (await nightsTaken(userId, propertyId, trip.checkIn, trip.checkOut)) {
    return `Availability: ${nights} are NOT available: another booking or a block already takes some of these nights.`;
  }
  return `Availability: ${nights} look available: no booking or block in our calendar. The booking platform confirms it when the guest books.`;
}

/**
 * What the AI is told when the guest has no booking yet (an inquiry): today's date, the trip the platform shows,
 * whether its nights are free, and the property's public details only (no address, Wi-Fi, instructions, contacts
 * or access details: propertyKnowledge "public").
 */
async function inquiryContext(userId: string, rows: { metadata?: any }[]): Promise<string | null> {
  const latest = [...rows].reverse().map((m) => m.metadata ?? {});
  const propertyId: string | null = latest.find((m) => m.propertyId)?.propertyId ?? null;
  const trip = tripOf(latest.find((m) => m.trip)?.trip);
  if (!propertyId && !trip) return null;
  const { rows: p } = propertyId
    ? await utcQuery(pool, `SELECT coalesce(timezone, 'UTC') AS tz FROM properties WHERE id = $1 AND user_id = $2`, [propertyId, userId])
    : { rows: [] as any[] };
  const today = localToday(p[0]?.tz ?? "UTC");
  const parts = [`Today at the property: ${today}`];
  parts.push(trip?.summary ? `The guest is asking about (not booked yet): ${trip.summary}` : "The guest has not booked yet.");
  if (trip?.checkIn && trip.checkOut) parts.push(`Dates asked about: check-in ${trip.checkIn}, check-out ${trip.checkOut}`);
  if (propertyId && p[0]) {
    const available = trip ? await availabilityLine(userId, propertyId, trip, today) : null;
    if (available) parts.push(available);
    const knowledge = await propertyKnowledge(userId, propertyId, "public").catch(() => null);
    if (knowledge) parts.push(knowledge);
  }
  return parts.join("\n");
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
  const booking = (await bookingContext(userId, reservationId, shareAccessDays)) ?? (await inquiryContext(userId, rows));
  const extraContext = [booking, GUEST_PRIVACY_RULES, settings.concierge.enabled ? CONCIERGE_GUARD : null].filter(Boolean).join("\n");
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
