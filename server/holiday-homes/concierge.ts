/**
 * HHO-05: the guest concierge — routine guest communication by the AI, on the channel the guest
 * uses, every message in the inbox.
 *
 *   scheduled    per confirmed booking, each once: booking confirmation, before arrival (3 days),
 *                check-in instructions (the day, with the door code / access details and Wi-Fi),
 *                mid-stay check, check-out reminder, review request — at the property's local
 *                time, from the host's templates with the property's details (shared/concierge.ts).
 *                Sent into the booking's PMS conversation (a booking from a platform waits up to 2 h
 *                for it), else the guest's WhatsApp thread, else by email — and translated into the
 *                guest's language when they wrote in another.
 *   replies      before the AI: "what's the Wi-Fi password?" is answered from the property's data;
 *                early check-in, late check-out, discounts, refunds, extra guests, pets, parties and
 *                date changes are escalated to the host (alert + handover) with a reply that
 *                promises nothing.
 *   approval     in approval mode (for new hosts) scheduled messages and the AI's replies wait in
 *                the outbox for the host's OK (edit, send or reject).
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { emailService } from "../services/email-service";
import { NotificationService } from "../services/notification-service";
import { recordMessage } from "../services/conversations";
import { getOpenAIBaseUrl, getOpenAIKey } from "../modules/chat/chat-text";
import { isAiPaused, startHandover } from "../handover/service";
import { getProperty, HolidayHomesError } from "./properties";
import { getHolidayHomesSettings } from "./settings";
import { sendToGuest } from "./guest-channel";
import { guestDoorCode } from "./locks/service";
import { inAccessWindow, localToday } from "./access-window";
import {
  CONCIERGE_MESSAGES, CONCIERGE_MESSAGE_LABEL, POLICY_TOPIC_LABEL, isDueNow, isWifiQuestion, looksEnglish, messageDueAt, policyRequest, renderTemplate,
  type ConciergeMessage,
} from "@shared/concierge";

const ID = /^[0-9a-f-]{36}$/i;
type Delivery = { channel: "pms" | "whatsapp" | "email"; conversationId: string | null };

async function businessName(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT coalesce(nullif(w.legal_name, ''), nullif(u.company, ''), u.name) AS name FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]);
  return (rows[0]?.name as string) ?? "your host";
}

async function reservation(userId: string, id: string) {
  const { rows } = await utcQuery(pool,
    `SELECT r.*, r.check_in::text AS check_in_s, r.check_out::text AS check_out_s FROM reservations r WHERE r.id = $1 AND r.user_id = $2`, [id, userId]);
  return rows[0] ?? null;
}

/** Where to reach the guest: the booking's PMS conversation, their WhatsApp thread, else email. */
async function deliveryFor(userId: string, r: any): Promise<Delivery | null> {
  const { rows: pms } = await utcQuery(pool,
    `SELECT m.conversation_id FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE c.user_id = $1 AND c.channel = 'pms' AND m.metadata->>'reservationId' = $2 ORDER BY m.occurred_at DESC LIMIT 1`, [userId, r.id]);
  if (pms[0]) return { channel: "pms", conversationId: pms[0].conversation_id };
  const digits = String(r.guest_phone ?? "").replace(/\D/g, "");
  if (digits.length >= 8) {
    const { rows: wa } = await utcQuery(pool,
      `SELECT c.id FROM conversations c JOIN messaging_conversations mc ON c.source_type = 'messaging_conversation' AND c.source_id = mc.id::text
       WHERE c.user_id = $1 AND c.channel = 'whatsapp' AND right(regexp_replace(mc.contact_phone, '\\D', '', 'g'), 9) = right($2, 9)
       ORDER BY c.last_message_at DESC NULLS LAST LIMIT 1`, [userId, digits]).catch(() => ({ rows: [] as any[] }));
    if (wa[0]) return { channel: "whatsapp", conversationId: wa[0].id };
  }
  if (r.guest_email) return { channel: "email", conversationId: null };
  return null;
}

/** The guest's last message in the conversation, to answer in their language. */
async function lastGuestText(conversationId: string | null) {
  if (!conversationId) return null;
  const { rows } = await utcQuery(pool,
    `SELECT body FROM conversation_messages WHERE conversation_id = $1 AND direction = 'inbound' AND body IS NOT NULL ORDER BY occurred_at DESC LIMIT 1`, [conversationId]);
  return (rows[0]?.body as string) ?? null;
}

/** Into the language of the guest's message (unchanged when it already is, or the AI is not available). */
export async function inGuestLanguage(text: string, guestText: string | null) {
  if (!guestText || looksEnglish(guestText)) return text;
  const key = getOpenAIKey();
  if (!key) return text;
  try {
    const res = await fetch(`${getOpenAIBaseUrl()}/v1/chat/completions`, {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({ model: "gpt-4o-mini", temperature: 0, messages: [
        { role: "system", content: "Translate the host's message into the language of the guest's message. Keep names, codes, numbers, times, addresses and links exactly as they are. Answer with the translated message only." },
        { role: "user", content: `Guest's message:\n${guestText.slice(0, 500)}\n\nHost's message:\n${text}` },
      ] }),
    });
    if (!res.ok) return text;
    const out = String((await res.json())?.choices?.[0]?.message?.content ?? "").trim();
    return out || text;
  } catch {
    return text;
  }
}

/** Sends to the guest and keeps it in the inbox. */
async function deliver(userId: string, r: any, d: Delivery, text: string, meta: Record<string, unknown>) {
  if (d.channel === "email") {
    const subject = meta.kind === "reply" ? "Your stay" : `${CONCIERGE_MESSAGE_LABEL[meta.kind as ConciergeMessage] ?? "Your stay"} — ${meta.propertyName ?? ""}`.replace(/ — $/, "");
    const sent = await emailService.sendEmail(r.guest_email, subject, `<div style="font-family:Arial,sans-serif;white-space:pre-wrap;line-height:1.5">${text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</div>`, undefined, { text });
    if (!sent.success) throw new Error(sent.error ?? "Email not sent");
    const { conversationId } = await recordMessage({
      userId, channel: "email", threadKey: r.guest_email, direction: "outbound", senderType: "ai", body: text, deliveryStatus: "sent",
      metadata: { source: "concierge", ...meta, reservationId: r.id }, contact: { name: r.guest_name, email: r.guest_email },
    });
    return conversationId;
  }
  await sendToGuest(userId, d.conversationId!, text, { sender: "ai", metadata: { source: "concierge", ...meta, reservationId: r.id } });
  return d.conversationId;
}

// ── Scheduled messages ───────────────────────────────────────────────────────────────

const dateText = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** The message for this booking, with the property's details filled in. */
export async function composeMessage(userId: string, r: any, kind: ConciergeMessage) {
  const settings = await getHolidayHomesSettings(userId);
  const p = await getProperty(userId, r.property_id, { secrets: true });
  const door = kind === "check_in" ? await guestDoorCode(r.id).catch(() => null) : null;
  const access = door ? `Door code: ${door.code} (works from ${door.from} until ${door.until})`
    : p.accessDetails ? `Access: ${p.accessDetails}` : null;
  const vars = {
    guest_name: String(r.guest_name ?? "").split(" ")[0] || "there", property_name: p.name,
    check_in_date: dateText(r.check_in_s), check_out_date: dateText(r.check_out_s),
    check_in_time: r.arrival_time || p.checkInTime || "15:00", check_out_time: r.departure_time || p.checkOutTime || "11:00",
    address: [p.addressLine, p.city].filter(Boolean).join(", ") || p.name,
    wifi_name: p.wifiName, wifi_password: p.wifiPassword ?? null, door_code: door?.code ?? null, access,
    check_in_instructions: p.checkInInstructions, check_out_instructions: p.checkOutInstructions, house_rules: p.houseRules,
    business: await businessName(userId),
  };
  return { text: renderTemplate(settings.concierge.messages[kind].template, vars), propertyName: p.name };
}

/** The message as this booking's guest would get it (settings page preview). */
export async function previewMessage(userId: string, reservationId: string, kind: ConciergeMessage) {
  if (!ID.test(reservationId)) throw new HolidayHomesError(404, "Reservation not found");
  const r = await reservation(userId, reservationId);
  if (!r) throw new HolidayHomesError(404, "Reservation not found");
  return composeMessage(userId, r, kind);
}

/** A booking from a booking platform is answered there: its conversation may show up a little after the booking. */
const PMS_WAIT_MS = 2 * 3_600_000;

/** One scheduled message for one booking: claimed once, then sent (or held for approval). */
async function sendScheduled(userId: string, r: any, kind: ConciergeMessage, dueAt: Date, approvalMode: boolean, now: Date) {
  const d = await deliveryFor(userId, r);
  // Not yet in the platform's conversation: try again on the next run, for up to 2 hours, before email.
  if (!["manual", "ical"].includes(r.source) && d?.channel !== "pms" && now.getTime() - Math.max(dueAt.getTime(), new Date(r.created_at).getTime()) < PMS_WAIT_MS) return false;
  const { text, propertyName } = await composeMessage(userId, r, kind);
  const { rows } = await utcQuery(pool,
    `INSERT INTO guest_message_outbox (user_id, reservation_id, conversation_id, kind, body, status, channel, due_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz::timestamp) ON CONFLICT DO NOTHING RETURNING id`,
    [userId, r.id, d?.conversationId ?? null, kind, text, d ? (approvalMode ? "pending_approval" : "sending") : "failed", d?.channel ?? null, dueAt.toISOString()]);
  const id = rows[0]?.id as string | undefined;
  if (!id) return false; // already sent (or claimed by another run)
  if (!d) {
    await utcQuery(pool, `UPDATE guest_message_outbox SET error = 'No way to reach the guest (no conversation, WhatsApp or email)', updated_at = now() WHERE id = $1`, [id]);
    return true;
  }
  if (approvalMode) {
    await NotificationService.create({ userId, type: "guest_message", title: `Message to ${r.guest_name ?? "a guest"} waiting for your OK`,
      message: `${CONCIERGE_MESSAGE_LABEL[kind]} — ${propertyName}`, link: "/app/properties?tab=concierge" }).catch(() => {});
    return true;
  }
  await sendOutbox(userId, id, null, null);
  return true;
}

/** Every minute: the scheduled messages due now for accounts with the concierge on. */
export async function runScheduledGuestMessages(now = new Date()) {
  const { rows: accounts } = await utcQuery(pool, `SELECT user_id FROM workspaces WHERE coalesce((holiday_homes->'concierge'->>'enabled')::boolean, false)`);
  let sent = 0;
  for (const { user_id: userId } of accounts) {
    try {
      const c = (await getHolidayHomesSettings(userId)).concierge;
      if (!c.enabled) continue;
      const enabledAt = c.enabledAt ? new Date(c.enabledAt) : now;
      const { rows: stays } = await utcQuery(pool,
        `SELECT r.*, r.check_in::text AS check_in_s, r.check_out::text AS check_out_s, coalesce(nullif(p.timezone, ''), 'UTC') AS zone
         FROM reservations r JOIN properties p ON p.id = r.property_id
         WHERE r.user_id = $1 AND r.kind = 'booking' AND r.status = 'confirmed' AND p.archived_at IS NULL
           AND r.check_out >= current_date - 32 AND r.check_in <= current_date + 32`, [userId]);
      for (const r of stays) {
        for (const kind of CONCIERGE_MESSAGES) {
          const cfg = c.messages[kind];
          if (!cfg.enabled) continue;
          if (kind === "confirmation" && new Date(r.created_at) < enabledAt) continue; // not for bookings made before the concierge
          const due = messageDueAt(kind, cfg, { checkIn: r.check_in_s, checkOut: r.check_out_s, createdAt: new Date(r.created_at) }, r.zone);
          if (!isDueNow(due, kind, new Date(r.created_at), now)) continue;
          if (await sendScheduled(userId, r, kind, due!, c.approvalMode, now)) sent++;
        }
      }
    } catch (e: any) {
      console.error("[Concierge] scheduled messages failed:", e?.message ?? e);
    }
  }
  return sent;
}

// ── Outbox ───────────────────────────────────────────────────────────────────────────

/** Sends an outbox message (approved by the host, possibly edited, or straight away). */
export async function sendOutbox(userId: string, id: string, editedBody: string | null, decidedBy: { type: string; id: string | null } | null) {
  const { rows } = await utcQuery(pool, `SELECT * FROM guest_message_outbox WHERE id = $1 AND user_id = $2`, [id, userId]);
  const m = rows[0];
  if (!m) throw new HolidayHomesError(404, "Message not found");
  if (!["pending_approval", "sending", "failed"].includes(m.status)) throw new HolidayHomesError(409, `This message is already ${m.status}`);
  const r = m.reservation_id ? await reservation(userId, m.reservation_id) : null;
  const body = (editedBody ?? m.body).trim();
  try {
    let conversationId = m.conversation_id as string | null;
    if (r) {
      const d = m.conversation_id ? { channel: m.channel, conversationId: m.conversation_id } as Delivery : await deliveryFor(userId, r);
      if (!d) throw new Error("No way to reach the guest");
      const guestText = await lastGuestText(d.conversationId);
      const text = m.kind === "reply" ? body : await inGuestLanguage(body, guestText);
      const { rows: p } = await utcQuery(pool, `SELECT name FROM properties WHERE id = $1`, [r.property_id]);
      conversationId = await deliver(userId, r, d, text, { kind: m.kind, propertyName: p[0]?.name ?? null, outboxId: id });
    } else if (conversationId) {
      await sendToGuest(userId, conversationId, body, { sender: "ai", metadata: { source: "concierge", kind: m.kind, outboxId: id } });
    } else {
      throw new Error("No conversation for this message");
    }
    await utcQuery(pool,
      `UPDATE guest_message_outbox SET status = 'sent', body = $3, conversation_id = coalesce($4, conversation_id), sent_at = now(), error = NULL,
         decided_by_type = $5, decided_by_id = $6, updated_at = now() WHERE id = $1 AND user_id = $2`,
      [id, userId, body, conversationId, decidedBy?.type ?? null, decidedBy?.id ?? null]);
  } catch (e: any) {
    await utcQuery(pool, `UPDATE guest_message_outbox SET status = 'failed', error = $3, updated_at = now() WHERE id = $1 AND user_id = $2`, [id, userId, String(e?.message ?? e).slice(0, 500)]);
    if (decidedBy) throw new HolidayHomesError(502, `Not sent: ${e?.message ?? e}`);
  }
}

export async function rejectOutbox(userId: string, id: string, decidedBy: { type: string; id: string | null }) {
  if (!ID.test(id)) throw new HolidayHomesError(404, "Message not found");
  const { rowCount } = await utcQuery(pool,
    `UPDATE guest_message_outbox SET status = 'rejected', decided_by_type = $3, decided_by_id = $4, updated_at = now() WHERE id = $1 AND user_id = $2 AND status IN ('pending_approval', 'failed')`,
    [id, userId, decidedBy.type, decidedBy.id]);
  if (!rowCount) throw new HolidayHomesError(409, "This message is not waiting");
}

export async function listOutbox(userId: string, status?: string) {
  const where = status === "all" ? "" : status ? "AND o.status = $2" : "AND o.status IN ('pending_approval', 'failed')";
  const { rows } = await utcQuery(pool,
    `SELECT o.*, r.guest_name, p.name AS property_name FROM guest_message_outbox o LEFT JOIN reservations r ON r.id = o.reservation_id
       LEFT JOIN properties p ON p.id = r.property_id
     WHERE o.user_id = $1 ${where} ORDER BY o.created_at DESC LIMIT 200`, status && status !== "all" ? [userId, status] : [userId]);
  return rows.map((o) => ({
    id: o.id, kind: o.kind, label: o.kind === "reply" ? "AI reply" : CONCIERGE_MESSAGE_LABEL[o.kind as ConciergeMessage] ?? o.kind, body: o.body, status: o.status,
    channel: o.channel, error: o.error, dueAt: o.due_at, sentAt: o.sent_at, reservationId: o.reservation_id, conversationId: o.conversation_id,
    guestName: o.guest_name, propertyName: o.property_name, createdAt: o.created_at,
  }));
}

export const decideInput = z.object({ body: z.string().trim().min(1).max(4000).optional() });

/** HHO-05 approval mode: an AI reply is held instead of sent. */
export async function holdReply(userId: string, conversationId: string, reservationId: string | null, text: string) {
  await utcQuery(pool,
    `INSERT INTO guest_message_outbox (user_id, reservation_id, conversation_id, kind, body, status, channel) VALUES ($1, $2, $3, 'reply', $4, 'pending_approval', 'pms')`,
    [userId, reservationId, conversationId, text]);
  await NotificationService.create({ userId, type: "guest_message", title: "An AI reply is waiting for your OK", message: text.slice(0, 200), link: "/app/properties?tab=concierge" }).catch(() => {});
}

// ── Replies before the AI ────────────────────────────────────────────────────────────

/**
 * Wi-Fi questions and out-of-policy requests, before the AI answers (guest messages from the PMS
 * and WhatsApp). Returns true when handled (the AI then stays quiet).
 */
export async function conciergeReply(input: { userId: string; conversationId: string; reservationId: string | null; propertyId: string; text: string }) {
  const settings = await getHolidayHomesSettings(input.userId);
  const c = settings.concierge;
  if (!c.enabled || !input.text.trim()) return false;
  // A person handles the conversation: the concierge stays quiet.
  const { rows: conv } = await utcQuery(pool, `SELECT handled_by FROM conversations WHERE id = $1`, [input.conversationId]);
  if (isAiPaused(conv[0])) return false;
  const r = input.reservationId ? await reservation(input.userId, input.reservationId) : null;
  const say = async (text: string, kind: string) => {
    const translated = await inGuestLanguage(text, input.text);
    await sendToGuest(input.userId, input.conversationId, translated, { sender: "ai", metadata: { source: "concierge", kind, reservationId: r?.id ?? null } });
  };

  const topic = c.escalate ? policyRequest(input.text) : null;
  if (topic) {
    const host = await businessName(input.userId);
    await say(`Thanks for asking! I've passed your request about ${POLICY_TOPIC_LABEL[topic]} to ${host} — they'll reply here shortly. I can't confirm it myself.`, "escalation");
    const p = await getProperty(input.userId, input.propertyId);
    await NotificationService.create({ userId: input.userId, type: "guest_message", priority: 1, displayType: "both",
      title: `${r?.guest_name ?? "A guest"} asks for ${POLICY_TOPIC_LABEL[topic]} — ${p.name}`, message: input.text.slice(0, 300), link: `/app/inbox?c=${input.conversationId}` }).catch(() => {});
    await startHandover({ userId: input.userId, conversationId: input.conversationId, reason: "keyword", detail: `Asks for ${POLICY_TOPIC_LABEL[topic]}` }).catch(() => {});
    return true;
  }

  if (isWifiQuestion(input.text) && r && ["confirmed", "pending"].includes(r.status)) {
    const p = await getProperty(input.userId, input.propertyId, { secrets: true });
    // The same rule as every private detail (access-window.ts): a confirmed stay that is close.
    const mayShare = inAccessWindow({ status: r.status, check_in: r.check_in_s, check_out: r.check_out_s }, localToday(p.timezone || "UTC"), settings.shareAccessDays);
    if (p.wifiName && p.wifiPassword && mayShare) {
      await say(`The Wi-Fi network is "${p.wifiName}" and the password is "${p.wifiPassword}".`, "wifi");
      return true;
    }
    if (p.wifiName && !mayShare) {
      await say(`We'll send the Wi-Fi details with your check-in instructions on the day you arrive.`, "wifi");
      return true;
    }
  }
  return false;
}

/** For the AI's own replies: what it must never promise, and to answer in the guest's language. */
export const CONCIERGE_GUARD =
  "Rules: never agree to or promise early check-in, late check-out, discounts, refunds, extra guests, pets, events or date changes — say you will ask the host. Always reply in the language the guest writes in.";
