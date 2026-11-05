/**
 * CHT-02: the account's SMS numbers (Twilio and Plivo) and connecting them for incoming SMS: the number's SMS
 * webhook is pointed at this platform (Twilio: the number's SmsUrl; Plivo: the message URL of the number's
 * application, created if it has none). The webhook URLs are also shown for setting them by hand.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getDomain } from "../utils/domain";
import { resolveTwilioCredentialsForPhoneNumberId } from "../services/twilio-connector";
import { numberById } from "./send";

export class SmsError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const devBase = (name: string, fallback: string) => (process.env.NODE_ENV !== "production" && process.env[name]) || fallback;
const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString("base64")}`;

export const smsWebhookUrls = () => {
  const d = getDomain().replace(/\/+$/, "");
  return { twilio: `${d}/api/webhooks/twilio/sms`, plivo: `${d}/api/webhooks/plivo/sms` };
};

export async function listSmsNumbers(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT id, 'twilio' AS provider, phone_number, friendly_name, capabilities, status FROM phone_numbers WHERE user_id = $1
     UNION ALL
     SELECT id, 'plivo', phone_number, friendly_name, capabilities, status FROM plivo_phone_numbers WHERE user_id = $1
     ORDER BY phone_number`, [userId]);
  return rows.map((r) => ({
    id: r.id as string, provider: r.provider as "twilio" | "plivo", phone: r.provider === "plivo" && !String(r.phone_number).startsWith("+") ? `+${r.phone_number}` : r.phone_number,
    name: (r.friendly_name as string | null) ?? null, status: r.status as string | null,
    sms: r.capabilities?.sms !== false, // unknown → assume yes; the provider refuses otherwise
  }));
}

async function twilioRequest(accountSid: string, authToken: string, path: string, init: { method?: string; form?: Record<string, string> } = {}) {
  const res = await fetch(`${devBase("TWILIO_API_BASE", "https://api.twilio.com")}/2010-04-01/Accounts/${accountSid}${path}`, {
    method: init.method ?? "GET", signal: AbortSignal.timeout(15_000),
    headers: { Authorization: basic(accountSid, authToken), ...(init.form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
    body: init.form ? new URLSearchParams(init.form).toString() : undefined,
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new SmsError(502, `Twilio: ${data?.message || res.status}`);
  return data;
}

async function plivoRequest(authId: string, authToken: string, path: string, init: { method?: string; json?: Record<string, unknown> } = {}) {
  const res = await fetch(`${devBase("PLIVO_API_BASE", "https://api.plivo.com")}/v1/Account/${authId}${path}`, {
    method: init.method ?? "GET", signal: AbortSignal.timeout(15_000),
    headers: { Authorization: basic(authId, authToken), ...(init.json ? { "Content-Type": "application/json" } : {}) },
    body: init.json ? JSON.stringify(init.json) : undefined,
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new SmsError(502, `Plivo: ${data?.error || res.status}`);
  return data;
}

/** Points the number's incoming SMS at this platform. */
export async function connectSmsNumber(userId: string, numberId: string) {
  const n = await numberById(userId, numberId);
  if (!n) throw new SmsError(404, "Number not found");
  const urls = smsWebhookUrls();
  if (n.provider === "twilio") {
    const creds = await resolveTwilioCredentialsForPhoneNumberId(n.id);
    if (!creds) throw new SmsError(400, "Twilio is not set up for this number");
    const { rows } = await utcQuery(pool, `SELECT twilio_sid FROM phone_numbers WHERE id = $1`, [n.id]);
    if (!rows[0]?.twilio_sid) throw new SmsError(400, "This number has no Twilio id");
    await twilioRequest(creds.accountSid, creds.authToken, `/IncomingPhoneNumbers/${rows[0].twilio_sid}.json`, {
      method: "POST", form: { SmsUrl: urls.twilio, SmsMethod: "POST" },
    });
    return { provider: n.provider, phone: n.phone, webhookUrl: urls.twilio };
  }
  const { rows } = await utcQuery(pool,
    `SELECT c.auth_id, c.auth_token, p.phone_number FROM plivo_phone_numbers p
     JOIN plivo_credentials c ON c.id = coalesce(p.plivo_credential_id, (SELECT id FROM plivo_credentials WHERE is_active ORDER BY is_primary DESC LIMIT 1))
     WHERE p.id = $1`, [n.id]);
  const c = rows[0];
  if (!c) throw new SmsError(400, "Plivo is not set up for this number");
  const number = String(c.phone_number).replace(/^\+/, "");
  const info = await plivoRequest(c.auth_id, c.auth_token, `/Number/${number}/`);
  const appId = info?.application ? String(info.application).replace(/\/$/, "").split("/").pop() : null;
  if (appId) {
    await plivoRequest(c.auth_id, c.auth_token, `/Application/${appId}/`, { method: "POST", json: { message_url: urls.plivo, message_method: "POST" } });
  } else {
    const app = await plivoRequest(c.auth_id, c.auth_token, `/Application/`, {
      method: "POST", json: { app_name: `SMS-${number}`, message_url: urls.plivo, message_method: "POST" },
    });
    await plivoRequest(c.auth_id, c.auth_token, `/Number/${number}/`, { method: "POST", json: { app_id: app.app_id } });
  }
  return { provider: n.provider, phone: n.phone, webhookUrl: urls.plivo };
}
