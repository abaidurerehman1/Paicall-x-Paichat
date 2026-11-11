/**
 * CMP-06: engagement events for campaign messages (message_events), whatever the channel.
 *
 *   Email opens    a 1×1 image at <tracking host>/t/o/<token>.gif in every marketing email an automation sends
 *   Email clicks   its links point to <tracking host>/t/c/<token>, which records the click and redirects; the
 *                  target URL is inside the signed token, so the redirect can't be pointed elsewhere
 *   Tracking host  the app's own domain, or the workspace's branded links.<domain> (CMP-01 DNS record) when
 *                  TRACKING_BRANDED_DOMAINS=on (that host must reach the app over HTTPS)
 *   Email delivery delivered / bounced / complained from the provider's webhook (bulk-email/webhooks.ts)
 *   SMS delivery   the carrier's delivery report (Twilio StatusCallback / Plivo url), see sms-status.ts
 *   WhatsApp       sent / delivered / read / failed already on the message (conversation_messages.delivery_status)
 */
import { createHmac, timingSafeEqual } from "crypto";
import { pool } from "../db";
import { getDomain } from "../utils/domain";
import { JWT_SECRET } from "../utils/jwt-secret";

export interface MessageRef { u: string; a: string | null; r: string | null; n: string | null; g: string | null; c: "email" | "sms" | "whatsapp" }

const b64 = (s: string) => Buffer.from(s).toString("base64url");
const sig = (body: string) => createHmac("sha256", JWT_SECRET).update(`trk:${body}`).digest("base64url").slice(0, 22);

export function signRef(ref: MessageRef & { url?: string }): string {
  const body = b64(JSON.stringify(ref));
  return `${body}.${sig(body)}`;
}

export function verifyRef(token: string): (MessageRef & { url?: string }) | null {
  const [body, s] = String(token ?? "").replace(/\.gif$/, "").split(".");
  if (!body || !s) return null;
  const a = Buffer.from(sig(body)), b = Buffer.from(s);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const v = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    return v && typeof v.u === "string" ? v : null;
  } catch {
    return null;
  }
}

/** Where tracked links and the open pixel point: the branded links.<domain> when enabled, else the app. */
export async function trackingBase(userId: string): Promise<string> {
  if (process.env.TRACKING_BRANDED_DOMAINS === "on") {
    const { rows } = await pool.query(
      `SELECT domain, tracking_subdomain FROM email_sending_domains WHERE user_id = $1 AND status = 'verified' AND tracking_subdomain IS NOT NULL ORDER BY verified_at DESC LIMIT 1`, [userId]);
    if (rows[0]) return `https://${rows[0].tracking_subdomain}.${rows[0].domain}`;
  }
  return getDomain().replace(/\/+$/, "");
}

const SKIP = /^(mailto:|tel:|sms:|#|javascript:)/i;

/** Rewrites the email's links through the click tracker and adds the open pixel. Unsubscribe links are left alone. */
export function trackHtml(html: string, ref: MessageRef, base: string): string {
  const linked = html.replace(/(<a\b[^>]*\bhref\s*=\s*)(["'])(.*?)\2/gi, (m, pre: string, q: string, href: string) => {
    const url = href.trim().replace(/&amp;/g, "&");
    if (!/^https?:\/\//i.test(url) || SKIP.test(url) || /\/u\/[\w.-]+$/.test(url)) return m;
    return `${pre}${q}${base}/t/c/${signRef({ ...ref, url })}${q}`;
  });
  const pixel = `<img src="${base}/t/o/${signRef(ref)}.gif" width="1" height="1" alt="" style="display:none;border:0">`;
  return /<\/body>/i.test(linked) ? linked.replace(/<\/body>/i, `${pixel}</body>`) : `${linked}${pixel}`;
}

export type EventType = "opened" | "clicked" | "delivered" | "bounced" | "complained" | "failed" | "read";

export async function recordEvent(ref: Pick<MessageRef, "u" | "a" | "r" | "n" | "g" | "c">, type: EventType, url: string | null = null) {
  await pool.query(
    `INSERT INTO message_events (user_id, automation_id, run_id, node_id, global_contact_id, channel, type, url) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [ref.u, ref.a, ref.r, ref.n, ref.g, ref.c, type, url ? url.slice(0, 2000) : null]);
}

/** A provider event about a message we sent (by its provider id): recorded against its campaign step. */
export async function recordProviderEvent(userId: string, providerMessageId: string, type: EventType, channel: "email" | "sms") {
  const { rows } = await pool.query(
    `SELECT m.metadata, cv.global_contact_id FROM conversation_messages m JOIN conversations cv ON cv.id = m.conversation_id
     WHERE m.user_id = $1 AND m.provider_message_id = $2 AND m.metadata ? 'runId' LIMIT 1`, [userId, providerMessageId]);
  const m = rows[0];
  if (!m) return false;
  await recordEvent({ u: userId, a: m.metadata.automationId ?? null, r: m.metadata.runId ?? null, n: m.metadata.nodeId ?? null, g: m.global_contact_id ?? null, c: channel }, type);
  return true;
}

export const PIXEL = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
