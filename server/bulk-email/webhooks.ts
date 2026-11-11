/**
 * CMP-01: provider events for the bulk stream. Hard bounces and spam complaints suppress the
 * address for every email from that workspace, automatically.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { suppress } from "../messaging-compliance/suppressions";
import type { ProviderEvent } from "./provider";

const STATUS: Partial<Record<ProviderEvent["type"], string>> = {
  delivered: "delivered", bounced: "bounced", complained: "complained", soft_bounced: "soft_bounced", delayed: "delayed",
};
/** A later event never moves a message back (delivered after a complaint stays "complained"). */
const RANK: Record<string, number> = { sent: 0, delayed: 1, soft_bounced: 2, delivered: 3, bounced: 4, complained: 5, failed: 4, blocked: 4 };

export async function handleProviderEvent(evt: ProviderEvent): Promise<{ handled: boolean; suppressed: number }> {
  if (!evt.messageId) return { handled: false, suppressed: 0 };
  const { rows } = await utcQuery(pool, `SELECT id, user_id, to_address, status FROM bulk_email_messages WHERE provider_message_id = $1`, [evt.messageId]);
  const msg = rows[0];
  if (!msg) return { handled: false, suppressed: 0 };

  const next = STATUS[evt.type];
  if (next && (RANK[next] ?? 0) >= (RANK[msg.status] ?? 0) && next !== msg.status) {
    await utcQuery(pool, `UPDATE bulk_email_messages SET status = $2, error = coalesce($3, error), updated_at = now() WHERE id = $1`, [msg.id, next, evt.detail]);
  }

  // CMP-06: the event on the campaign step that sent this email.
  if (evt.type === "delivered" || evt.type === "bounced" || evt.type === "complained") {
    const { recordProviderEvent } = await import("../messaging-tracking/tracking");
    await recordProviderEvent(msg.user_id, evt.messageId, evt.type, "email").catch((e) => console.warn(`[Bulk email] event not recorded: ${e.message}`));
  }

  let suppressed = 0;
  if (evt.type === "bounced" || evt.type === "complained") {
    const recipients = evt.recipients.length ? evt.recipients : [msg.to_address];
    for (const address of recipients) {
      const added = await suppress(msg.user_id, {
        channel: "email", address,
        reason: evt.type === "bounced" ? "hard_bounce" : "complaint",
        source: "Email provider webhook",
        detail: evt.type === "bounced" ? evt.detail || "Hard bounce" : "Marked as spam",
      }).catch((err) => { console.warn(`[Bulk email] could not suppress ${address}: ${err.message}`); return false; });
      if (added) suppressed++;
    }
  }
  return { handled: true, suppressed };
}
