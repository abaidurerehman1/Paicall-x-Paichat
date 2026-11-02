/**
 * HHO-07: send a message to a guest in the conversation they wrote from — through the PMS
 * (Airbnb / Booking.com via Hostaway) or WhatsApp — and keep it in the inbox thread.
 * Used for troubleshooting steps, "we've reported it" and ticket status updates.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { importPlugin } from "../utils/plugin-import";
import { precheckRecipient } from "../messaging-compliance/precheck";
import { PMS_CHANNEL, sendGuestMessage } from "./guest-messages";

export type GuestSender = "ai" | "system";

/** Sends and stores; throws with a readable message when it can't be delivered. */
export async function sendToGuest(userId: string, conversationId: string, text: string, opts: { sender?: GuestSender; metadata?: Record<string, unknown> } = {}) {
  const { rows } = await utcQuery(pool, `SELECT id, channel, source_type, source_id, contact_address FROM conversations WHERE id = $1 AND user_id = $2`, [conversationId, userId]);
  const conv = rows[0];
  if (!conv) throw new Error("Conversation not found");
  const metadata = { source: "maintenance", ...(opts.metadata ?? {}) };
  if (conv.channel === PMS_CHANNEL) {
    await sendGuestMessage(userId, conversationId, text, { senderType: opts.sender ?? "ai", metadata });
    return;
  }
  if (conv.channel === "whatsapp" && conv.source_type === "messaging_conversation") {
    const { rows: mc } = await pool.query(`SELECT id, contact_phone FROM messaging_conversations WHERE id = $1::uuid AND user_id = $2`, [conv.source_id, userId]);
    if (!mc[0]) throw new Error("WhatsApp thread not found");
    const check = await precheckRecipient(userId, "whatsapp", mc[0].contact_phone, "transactional");
    if (!check.allowed) throw new Error(`Not sent: ${check.detail}`);
    const [{ metaWhatsAppService: svc }, { whatsAppConversationService: store }] = await Promise.all([
      importPlugin("plugins/messaging/services/meta-whatsapp.service.ts"),
      importPlugin("plugins/messaging/services/whatsapp-conversation.service.ts"),
    ]);
    const sent = await svc.sendText(userId, mc[0].contact_phone, text);
    await store.addMessage({
      conversationId: mc[0].id, userId, direction: "outbound", senderType: opts.sender === "system" ? "system" : "agent",
      messageType: "text", content: text, metaMessageId: sent.messageId, status: "sent", metadata,
    });
    return;
  }
  throw new Error(`Messages to guests on ${conv.channel} are not supported`);
}

/** The guest's current or upcoming stay for a WhatsApp number (to tie a WhatsApp message to a property). */
export async function stayForPhone(userId: string, phone: string): Promise<{ reservationId: string; propertyId: string } | null> {
  const digits = String(phone ?? "").replace(/\D/g, "").slice(-9);
  if (digits.length < 8) return null;
  const { rows } = await utcQuery(pool,
    `SELECT id, property_id FROM reservations
     WHERE user_id = $1 AND kind = 'booking' AND status IN ('confirmed', 'pending')
       AND right(regexp_replace(coalesce(guest_phone, ''), '\\D', '', 'g'), 9) = $2
       AND check_in <= current_date + 2 AND check_out >= current_date - 1
     ORDER BY check_in DESC LIMIT 1`,
    [userId, digits]);
  return rows[0] ? { reservationId: rows[0].id, propertyId: rows[0].property_id } : null;
}
