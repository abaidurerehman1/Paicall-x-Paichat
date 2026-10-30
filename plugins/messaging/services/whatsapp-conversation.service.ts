/**
 * WhatsApp conversations inbox: one conversation per user + contact phone, with its messages.
 *
 * Core calls whatsAppConversationService.getOrCreateConversation() and addMessage() after an
 * agent sends a WhatsApp during a call (both audio bridges).
 */
import { query, queryOne } from "./db";
import { normalizePhone } from "./phone";

export type AddMessageInput = {
  conversationId: string;
  userId: string;
  direction: "inbound" | "outbound";
  senderType: "agent" | "user" | "contact" | "system";
  messageType?: string;
  content?: string | null;
  templateName?: string | null;
  metaMessageId?: string | null;
  status?: string;
  error?: string | null;
  metadata?: Record<string, unknown> | null;
};

/** Meta only lets a business send free text within 24 hours of the contact's last message. */
const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

const STATUS_RANK: Record<string, number> = { pending: 0, sent: 1, delivered: 2, read: 3, failed: 4 };

function conversationRow(r: any) {
  const lastInbound = r.last_inbound_at ? new Date(r.last_inbound_at).getTime() : 0;
  return {
    id: r.id,
    globalContactId: r.global_contact_id ?? null, // PLT-05, set by the database
    channel: r.channel,
    contactPhone: r.contact_phone,
    contactName: r.contact_name,
    lastMessageAt: r.last_message_at,
    lastMessagePreview: r.last_message_preview,
    lastInboundAt: r.last_inbound_at,
    unreadCount: r.unread_count,
    canReplyFreely: lastInbound > 0 && Date.now() - lastInbound < SERVICE_WINDOW_MS,
    createdAt: r.created_at,
  };
}

function messageRow(r: any) {
  return {
    id: r.id,
    conversationId: r.conversation_id,
    direction: r.direction,
    senderType: r.sender_type,
    messageType: r.message_type,
    content: r.content,
    templateName: r.template_name,
    metaMessageId: r.meta_message_id,
    status: r.status,
    error: r.error,
    metadata: r.metadata,
    createdAt: r.created_at,
  };
}

export class WhatsAppConversationService {
  async getOrCreateConversation(userId: string, phone: string, contactName?: string | null) {
    const contactPhone = normalizePhone(phone);
    if (!contactPhone) throw new Error("Invalid phone number");
    const row = await queryOne<any>(
      `INSERT INTO messaging_conversations (user_id, channel, contact_phone, contact_name)
       VALUES ($1, 'whatsapp', $2, $3)
       ON CONFLICT (user_id, channel, contact_phone)
       DO UPDATE SET contact_name = COALESCE(messaging_conversations.contact_name, EXCLUDED.contact_name)
       RETURNING *`,
      [userId, contactPhone, contactName ?? null],
    );
    return conversationRow(row);
  }

  async addMessage(input: AddMessageInput) {
    const row = await queryOne<any>(
      `INSERT INTO messaging_messages (conversation_id, user_id, direction, sender_type, message_type, content,
                                       template_name, meta_message_id, status, error, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [
        input.conversationId, input.userId, input.direction, input.senderType, input.messageType || "text",
        input.content ?? null, input.templateName ?? null, input.metaMessageId ?? null, input.status || "sent",
        input.error ?? null, input.metadata ? JSON.stringify(input.metadata) : null,
      ],
    );
    const preview = (input.content || (input.templateName ? `[Template: ${input.templateName}]` : "")).slice(0, 200);
    await query(
      `UPDATE messaging_conversations SET
         last_message_at = now(), last_message_preview = $2, updated_at = now(),
         last_inbound_at = CASE WHEN $3 = 'inbound' THEN now() ELSE last_inbound_at END,
         unread_count = CASE WHEN $3 = 'inbound' THEN unread_count + 1 ELSE unread_count END
       WHERE id = $1 AND user_id = $4`,
      [input.conversationId, preview, input.direction, input.userId],
    );
    return messageRow(row);
  }

  async listConversations(userId: string, opts: { search?: string; limit?: number; offset?: number } = {}) {
    const search = opts.search?.trim();
    const rows = await query<any>(
      `SELECT * FROM messaging_conversations
       WHERE user_id = $1 AND ($2::text IS NULL OR contact_phone LIKE '%' || $2 || '%' OR contact_name ILIKE '%' || $2 || '%')
       ORDER BY last_message_at DESC NULLS LAST, created_at DESC
       LIMIT $3 OFFSET $4`,
      [userId, search || null, Math.min(Math.max(opts.limit ?? 50, 1), 200), Math.max(opts.offset ?? 0, 0)],
    );
    return rows.map(conversationRow);
  }

  async getConversation(userId: string, conversationId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return null;
    const row = await queryOne<any>("SELECT * FROM messaging_conversations WHERE id = $1 AND user_id = $2", [conversationId, userId]);
    return row ? conversationRow(row) : null;
  }

  async getMessages(userId: string, conversationId: string, opts: { limit?: number; before?: string } = {}) {
    const rows = await query<any>(
      `SELECT * FROM (
         SELECT * FROM messaging_messages
         WHERE conversation_id = $1 AND user_id = $2 AND ($3::timestamptz IS NULL OR created_at < $3)
         ORDER BY created_at DESC LIMIT $4
       ) m ORDER BY created_at ASC`,
      [conversationId, userId, opts.before || null, Math.min(Math.max(opts.limit ?? 100, 1), 500)],
    );
    return rows.map(messageRow);
  }

  async markRead(userId: string, conversationId: string) {
    await query("UPDATE messaging_conversations SET unread_count = 0 WHERE id = $1 AND user_id = $2", [conversationId, userId]);
  }

  async unreadTotal(userId: string): Promise<number> {
    const row = await queryOne<any>("SELECT coalesce(sum(unread_count), 0)::int AS n FROM messaging_conversations WHERE user_id = $1", [userId]);
    return row?.n ?? 0;
  }

  /** Delivery receipts from Meta. Status never moves backwards (e.g. read → delivered). */
  async updateStatusByMetaId(metaMessageId: string, status: string, error?: string | null) {
    const rank = STATUS_RANK[status];
    if (rank === undefined) return;
    await query(
      `UPDATE messaging_messages SET status = $2, error = COALESCE($3, error), updated_at = now()
       WHERE meta_message_id = $1
         AND (CASE status WHEN 'pending' THEN 0 WHEN 'sent' THEN 1 WHEN 'delivered' THEN 2 WHEN 'read' THEN 3 WHEN 'failed' THEN 4 ELSE 0 END) < $4`,
      [metaMessageId, status, error ?? null, rank],
    );
  }

  async hasMessageWithMetaId(metaMessageId: string): Promise<boolean> {
    return Boolean(await queryOne("SELECT 1 FROM messaging_messages WHERE meta_message_id = $1 LIMIT 1", [metaMessageId]));
  }
}

export const whatsAppConversationService = new WhatsAppConversationService();
