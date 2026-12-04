/**
 * CHT-02: the one way the platform sends an SMS — Twilio numbers (phone_numbers) and Plivo numbers
 * (plivo_phone_numbers) alike.
 *
 *   1. compliance first: suppressions (STOP blocks every SMS at once), consent for marketing (CMP precheck)
 *   2. the sending number: the one asked for, else the one this person last wrote to, else the account default
 *   3. the provider's REST API (TWILIO_API_BASE / PLIVO_API_BASE: development and tests only)
 *   4. the message in the conversation (Inbox) and its segments and cost metered (sms_usage)
 */
import { noteProviderError } from "../services/provider-health";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { recordMessage } from "../services/conversations";
import { precheckRecipient } from "../messaging-compliance/precheck";
import { resolveTwilioCredentialsForPhoneNumberId } from "../services/twilio-connector";
import { meterSms } from "./usage";
import { getDomain } from "../utils/domain";
import { smsStatusUrl } from "../messaging-tracking/routes";

export type SmsCategory = "marketing" | "transactional";
export type SmsResult =
  | { status: "sent"; detail: string; result: { to: string; messageId: string; numberId: string; segments: number } }
  | { status: "skipped" | "failed" | "retry"; detail: string };

export interface SmsNumber { id: string; provider: "twilio" | "plivo"; phone: string; credentialId: string | null }

const devBase = (name: string, fallback: string) => (process.env.NODE_ENV !== "production" && process.env[name]) || fallback;

/** A number of this account that can send SMS. */
export async function numberById(userId: string, id: string): Promise<SmsNumber | null> {
  const { rows } = await utcQuery(pool,
    `SELECT id, 'twilio' AS provider, phone_number, twilio_credential_id AS credential_id FROM phone_numbers WHERE id = $1 AND user_id = $2
     UNION ALL
     SELECT id, 'plivo', phone_number, plivo_credential_id FROM plivo_phone_numbers WHERE id = $1 AND user_id = $2`, [id, userId]);
  const r = rows[0];
  return r ? { id: r.id, provider: r.provider, phone: r.phone_number, credentialId: r.credential_id ?? null } : null;
}

/** Which account (and number) an SMS to `ourPhone` belongs to (inbound webhooks). */
export async function numberByPhone(ourPhone: string): Promise<(SmsNumber & { userId: string }) | null> {
  const { rows } = await utcQuery(pool,
    `SELECT id, 'twilio' AS provider, phone_number, twilio_credential_id AS credential_id, user_id FROM phone_numbers WHERE phone_number = $1 AND user_id IS NOT NULL
     UNION ALL
     SELECT id, 'plivo', phone_number, plivo_credential_id, user_id FROM plivo_phone_numbers WHERE phone_number IN ($1, ltrim($1, '+')) AND user_id IS NOT NULL
     LIMIT 1`, [ourPhone]);
  const r = rows[0];
  return r ? { id: r.id, provider: r.provider, phone: r.phone_number, credentialId: r.credential_id ?? null, userId: r.user_id } : null;
}

/** The number to text `to` from: the one they last wrote to (same thread), else the account's default, else the first one. */
export async function pickNumber(userId: string, to: string, preferredId?: string | null): Promise<SmsNumber | null> {
  if (preferredId) return numberById(userId, preferredId);
  const { rows: last } = await utcQuery(pool,
    `SELECT m.metadata->>'numberId' AS id FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE c.user_id = $1 AND c.channel = 'sms' AND c.source_id = $2 AND m.direction = 'inbound' AND m.metadata ? 'numberId'
     ORDER BY m.created_at DESC LIMIT 1`, [userId, to]);
  if (last[0]?.id) {
    const n = await numberById(userId, last[0].id);
    if (n) return n;
  }
  const { rows: ws } = await utcQuery(pool, `SELECT sms_settings->>'defaultNumberId' AS id FROM workspaces WHERE user_id = $1`, [userId]);
  if (ws[0]?.id) {
    const n = await numberById(userId, ws[0].id);
    if (n) return n;
  }
  const { rows } = await utcQuery(pool,
    `SELECT id FROM (SELECT id, created_at FROM phone_numbers WHERE user_id = $1 AND coalesce(status, 'active') IN ('active', 'assigned')
       UNION ALL SELECT id, created_at FROM plivo_phone_numbers WHERE user_id = $1 AND coalesce(status, 'active') = 'active') n ORDER BY created_at LIMIT 1`, [userId]);
  return rows[0] ? numberById(userId, rows[0].id) : null;
}

class ProviderError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

async function plivoCredentials(credentialId: string | null): Promise<{ authId: string; authToken: string } | null> {
  const { rows } = await utcQuery(pool,
    `SELECT auth_id, auth_token FROM plivo_credentials WHERE is_active = true AND ($1::varchar IS NULL OR id = $1::varchar)
     ORDER BY (id = $1::varchar) DESC NULLS LAST, is_primary DESC LIMIT 1`, [credentialId]);
  return rows[0] ? { authId: rows[0].auth_id, authToken: rows[0].auth_token } : null;
}

/** Sends through the number's provider; returns the provider's message id. */
async function deliver(n: SmsNumber, to: string, body: string, statusUrl: string | null = null): Promise<string> {
  const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString("base64")}`;
  if (n.provider === "twilio") {
    const creds = await resolveTwilioCredentialsForPhoneNumberId(n.id);
    if (!creds) throw new ProviderError("Twilio is not set up for this number", 400);
    const res = await fetch(`${devBase("TWILIO_API_BASE", "https://api.twilio.com")}/2010-04-01/Accounts/${creds.accountSid}/Messages.json`, {
      method: "POST", signal: AbortSignal.timeout(15_000),
      headers: { Authorization: basic(creds.accountSid, creds.authToken), "Content-Type": "application/x-www-form-urlencoded" },
      // CMP-06: the carrier's delivery report comes back to /api/webhooks/sms-status/twilio.
      body: new URLSearchParams({ From: n.phone, To: to, Body: body, ...(statusUrl ? { StatusCallback: statusUrl } : {}) }).toString(),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || !data.sid) {
      noteProviderError("twilio", { status: res.status, code: data?.code, message: data?.message });
      throw new ProviderError(data?.message || `Twilio error ${res.status}`, res.status);
    }
    return String(data.sid);
  }
  const creds = await plivoCredentials(n.credentialId);
  if (!creds) throw new ProviderError("Plivo is not set up for this number", 400);
  const res = await fetch(`${devBase("PLIVO_API_BASE", "https://api.plivo.com")}/v1/Account/${creds.authId}/Message/`, {
    method: "POST", signal: AbortSignal.timeout(15_000),
    headers: { Authorization: basic(creds.authId, creds.authToken), "Content-Type": "application/json" },
    body: JSON.stringify({ src: n.phone.replace(/^\+/, ""), dst: to.replace(/^\+/, ""), text: body, ...(statusUrl ? { url: statusUrl, method: "POST" } : {}) }),
  });
  const data: any = await res.json().catch(() => ({}));
  const id = Array.isArray(data?.message_uuid) ? data.message_uuid[0] : data?.message_uuid;
  if (!res.ok || !id) throw new ProviderError(data?.error || `Plivo error ${res.status}`, res.status);
  return String(id);
}

/** The text as sent: marketing texts say how to opt out (carrier and TCPA practice) unless they already do. */
export function smsBody(body: string, category: SmsCategory): string {
  return category === "marketing" && !/\bstop\b/i.test(body) ? `${body}\nReply STOP to opt out.` : body;
}

export interface SendSmsInput {
  to: string | null;
  body: string;
  category: SmsCategory;
  /** A specific sending number (phone_numbers or plivo_phone_numbers id); else picked (see pickNumber). */
  numberId?: string | null;
  senderType?: "ai" | "staff" | "system";
  senderId?: string | null;
  metadata?: Record<string, unknown>;
  /** Not shown in the Inbox thread (e.g. alerts to staff). */
  record?: boolean;
  /** Only for the STOP / START / HELP confirmations, which go to the number that just opted out. */
  bypassSuppression?: boolean;
}

export async function sendSms(userId: string, m: SendSmsInput): Promise<SmsResult> {
  if (!m.to) return { status: "skipped", detail: "No phone number" };
  if (!m.to.startsWith("+")) return { status: "skipped", detail: "Phone number has no country code" };
  if (!m.bypassSuppression) {
    const check = await precheckRecipient(userId, "sms", m.to, m.category);
    if (!check.allowed) return { status: "skipped", detail: `Not sent: ${check.detail}` };
  }
  const n = await pickNumber(userId, m.to, m.numberId);
  if (!n) return { status: "failed", detail: m.numberId ? "The sending number is not in this account" : "Add a phone number to send SMS" };
  const body = smsBody(m.body, m.category);
  // IND-06: the plan's SMS allowance (a "block" rule stops sending once it is used up).
  const { smsSegments } = await import("@shared/sms");
  const { checkUsage } = await import("../usage/service");
  const allowed = await checkUsage(userId, "sms_segment", smsSegments(body).segments);
  if (!allowed.allowed) return { status: "skipped", detail: `Not sent: ${allowed.message}` };
  let messageId: string;
  try {
    messageId = await deliver(n, m.to, body, smsStatusUrl(getDomain().replace(/\/+$/, ""), n.provider === "twilio" ? "twilio" : "plivo", userId));
  } catch (e: any) {
    const status = Number(e?.status);
    if (status === 429 || status >= 500 || e?.name === "TimeoutError") return { status: "retry", detail: `SMS provider busy (${status || "timeout"})` };
    return { status: "failed", detail: `SMS not sent: ${e?.message ?? e}` };
  }
  const usage = await meterSms(userId, { direction: "outbound", provider: n.provider, providerMessageId: messageId, ourNumber: n.phone, otherNumber: m.to, body, category: m.category })
    .catch((e) => { console.error("[SMS] usage not recorded:", e?.message ?? e); return null; });
  if (m.record !== false) {
    await recordMessage({
      userId, channel: "sms", threadKey: m.to, direction: "outbound", senderType: m.senderType ?? "ai", senderId: m.senderId ?? null, body,
      provider: n.provider, providerMessageId: messageId, deliveryStatus: "queued", contact: { phone: m.to },
      metadata: { ...(m.metadata ?? {}), numberId: n.id, from: n.phone, segments: usage?.segments ?? null },
    }).catch((e) => console.warn("[SMS] could not record in conversations:", e?.message ?? e));
  }
  return { status: "sent", detail: `SMS sent to ${m.to}`, result: { to: m.to, messageId, numberId: n.id, segments: usage?.segments ?? 1 } };
}
