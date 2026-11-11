/**
 * CMP-04 / CMP-06: what happened to the messages one automation run sent, per step — the facts a sequence's
 * conditions branch on ("engagement.<stepId>.opened"):
 *   sent        the step's message was sent (conversation_messages, metadata.runId / nodeId)
 *   delivered   email: the provider said delivered (bulk_email_messages) or it was opened / clicked;
 *               SMS: the carrier's delivery report; WhatsApp: delivered or read
 *   read        WhatsApp read receipt
 *   opened      email open pixel (message_events)
 *   clicked     a tracked link was clicked (message_events)
 *   replied     the person replied after this step (CMP-05 campaign replies, not automatic replies)
 *   bounced / complained / failed
 */
import { pool } from "../db";

export interface StepEngagement {
  sent: boolean; delivered: boolean; read: boolean; opened: boolean; clicked: boolean; replied: boolean; bounced: boolean; complained: boolean; failed: boolean;
}

const EMPTY: StepEngagement = { sent: false, delivered: false, read: false, opened: false, clicked: false, replied: false, bounced: false, complained: false, failed: false };

export async function engagementOf(userId: string, runId: string): Promise<Record<string, StepEngagement>> {
  const { rows: sent } = await pool.query(
    `SELECT m.metadata->>'nodeId' AS node, cv.channel, lower(coalesce(m.delivery_status, '')) AS status, m.occurred_at,
            lower(coalesce(b.status, '')) AS email_status
     FROM conversation_messages m JOIN conversations cv ON cv.id = m.conversation_id
     LEFT JOIN bulk_email_messages b ON b.user_id = m.user_id AND b.provider_message_id = m.provider_message_id AND cv.channel = 'email'
     WHERE m.user_id = $1 AND m.direction = 'outbound' AND m.metadata->>'runId' = $2 AND m.metadata ? 'nodeId'`,
    [userId, runId]);
  if (!sent.length) return {};
  const { rows: events } = await pool.query(`SELECT node_id, type FROM message_events WHERE user_id = $1 AND run_id = $2`, [userId, runId]);
  const { rows: replies } = await pool.query(
    `SELECT min(created_at) AS first FROM campaign_replies WHERE user_id = $1 AND run_id = $2 AND NOT coalesce(auto_reply, false)`, [userId, runId]);
  const firstReply: Date | null = replies[0]?.first ? new Date(replies[0].first) : null;
  const out: Record<string, StepEngagement> = {};
  for (const m of sent) {
    const e = (out[m.node] ??= { ...EMPTY });
    e.sent = true;
    const s: string = m.status, es: string = m.email_status;
    if (m.channel === "email") {
      if (["delivered"].includes(es)) e.delivered = true;
      if (es === "bounced") e.bounced = true;
      if (es === "complained") { e.complained = true; e.delivered = true; }
    } else {
      if (["delivered", "read"].includes(s)) e.delivered = true;
      if (s === "read") e.read = true;
    }
    if (["failed", "undelivered", "error"].includes(s)) e.failed = true;
    if (firstReply && firstReply >= new Date(m.occurred_at)) e.replied = true;
  }
  for (const ev of events) {
    const e = (out[ev.node_id] ??= { ...EMPTY });
    if (ev.type === "opened") { e.opened = true; e.delivered = true; }
    if (ev.type === "clicked") { e.clicked = true; e.opened = true; e.delivered = true; }
    if (ev.type === "delivered") e.delivered = true;
    if (ev.type === "bounced") e.bounced = true;
    if (ev.type === "complained") e.complained = true;
    if (ev.type === "failed") e.failed = true;
  }
  return out;
}
