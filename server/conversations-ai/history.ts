/**
 * The conversation an AI reply is written from (WhatsApp, SMS, email, Messenger / Instagram): the latest customer,
 * AI and team turns, oldest first.
 *
 * It starts after the last reply another chatbot wrote. When the account moves a channel to a different AI employee,
 * the new one starts fresh instead of repeating what the previous employee (its instructions, its documents) told
 * the customer. Earlier replies without a chatbot id (written before replies recorded one) are kept.
 */
import { pool } from "../db";

export interface HistoryRow { direction: string; sender_type: string; body: string; subject: string | null }

/** The column a channel orders its thread by: WhatsApp by when the message happened, the others by arrival. */
type OrderColumn = "occurred_at" | "created_at";

export async function aiHistory(conversationId: string, chatbotId: string, order: OrderColumn, limit = 20): Promise<HistoryRow[]> {
  const at = order === "occurred_at" ? "occurred_at" : "created_at";
  const { rows } = await pool.query(
    `SELECT direction, sender_type, body, subject FROM (
       SELECT direction, sender_type, body, metadata->>'subject' AS subject, ${at} AS at, id FROM conversation_messages
       WHERE conversation_id = $1 AND direction IN ('inbound', 'outbound') AND sender_type <> 'system' AND body IS NOT NULL
         AND ${at} > coalesce((SELECT max(${at}) FROM conversation_messages
                               WHERE conversation_id = $1 AND sender_type = 'ai' AND metadata->>'chatbotId' <> $2), '-infinity')
       ORDER BY ${at} DESC, id DESC LIMIT $3) m ORDER BY at, id`,
    [conversationId, chatbotId, limit],
  );
  return rows;
}
