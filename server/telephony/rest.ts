/**
 * CAL-09 / CAL-10: the few Twilio and Plivo REST calls needed to change a live call — point it at new markup
 * (play a voicemail, join a conference), hang it up, or place a call to a team member — plus the credentials of
 * the account that owns a call. Plain fetch, so the base URLs can be pointed at a test server
 * (TWILIO_API_BASE / PLIVO_API_BASE).
 */
import { createHmac, timingSafeEqual } from "crypto";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { JWT_SECRET } from "../utils/jwt-secret";
import { resolveTwilioCredentialsForE164 } from "../services/twilio-connector";

const TWILIO_BASE = () => (process.env.TWILIO_API_BASE || "https://api.twilio.com").replace(/\/$/, "");
const PLIVO_BASE = () => (process.env.PLIVO_API_BASE || "https://api.plivo.com").replace(/\/$/, "");
const TIMEOUT_MS = 10_000;

export interface TwilioCreds { accountSid: string; authToken: string }
export interface PlivoCreds { authId: string; authToken: string }

export class TelephonyError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;

async function send(url: string, auth: string, method: string, body?: { form?: Record<string, string>; json?: unknown }) {
  const headers: Record<string, string> = { Authorization: auth };
  let payload: string | undefined;
  if (body?.form) { headers["Content-Type"] = "application/x-www-form-urlencoded"; payload = new URLSearchParams(body.form).toString(); }
  if (body?.json !== undefined) { headers["Content-Type"] = "application/json"; payload = JSON.stringify(body.json); }
  const res = await fetch(url, { method, headers, body: payload, signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await res.text();
  if (!res.ok) throw new TelephonyError(res.status, `${method} ${new URL(url).pathname} failed (${res.status}): ${text.slice(0, 200)}`);
  try { return text ? JSON.parse(text) : {}; } catch { return {}; }
}

export const twilioRest = {
  /** Replace what a live call is doing with this TwiML (the media stream to the AI ends). */
  async updateCall(c: TwilioCreds, callSid: string, twiml: string) {
    await send(`${TWILIO_BASE()}/2010-04-01/Accounts/${c.accountSid}/Calls/${callSid}.json`, basic(c.accountSid, c.authToken), "POST", { form: { Twiml: twiml } });
  },
  async hangup(c: TwilioCreds, callSid: string) {
    await send(`${TWILIO_BASE()}/2010-04-01/Accounts/${c.accountSid}/Calls/${callSid}.json`, basic(c.accountSid, c.authToken), "POST", { form: { Status: "completed" } });
  },
  /** Places a call; `url` returns its TwiML when answered. Returns the CallSid. */
  async createCall(c: TwilioCreds, p: { to: string; from: string; url: string; timeoutSeconds: number; statusCallback?: string }): Promise<string> {
    const form: Record<string, string> = { To: p.to, From: p.from, Url: p.url, Method: "POST", Timeout: String(p.timeoutSeconds) };
    if (p.statusCallback) { form.StatusCallback = p.statusCallback; form.StatusCallbackMethod = "POST"; }
    const r = await send(`${TWILIO_BASE()}/2010-04-01/Accounts/${c.accountSid}/Calls.json`, basic(c.accountSid, c.authToken), "POST", { form });
    return String(r.sid ?? "");
  },
};

export const plivoRest = {
  /** Points the call at new XML and stops its audio stream, so Plivo fetches the XML now. */
  async redirect(c: PlivoCreds, callUuid: string, url: string) {
    const base = `${PLIVO_BASE()}/v1/Account/${c.authId}/Call/${callUuid}/`;
    await send(base, basic(c.authId, c.authToken), "POST", { json: { legs: "aleg", aleg_url: url, aleg_method: "POST" } });
    try {
      await send(`${base}Stream/`, basic(c.authId, c.authToken), "DELETE");
    } catch {
      // the stream may already have stopped
    }
  },
  async hangup(c: PlivoCreds, callUuid: string) {
    await send(`${PLIVO_BASE()}/v1/Account/${c.authId}/Call/${callUuid}/`, basic(c.authId, c.authToken), "DELETE");
  },
  /** Places a call; `answerUrl` returns its XML when answered. Returns the request UUID. */
  async createCall(c: PlivoCreds, p: { to: string; from: string; answerUrl: string; ringTimeoutSeconds: number; hangupUrl?: string }): Promise<string> {
    const r = await send(`${PLIVO_BASE()}/v1/Account/${c.authId}/Call/`, basic(c.authId, c.authToken), "POST", {
      json: {
        from: p.from.replace(/^\+/, ""), to: p.to.replace(/^\+/, ""), answer_url: p.answerUrl, answer_method: "POST",
        ring_timeout: p.ringTimeoutSeconds, ...(p.hangupUrl ? { hangup_url: p.hangupUrl, hangup_method: "POST" } : {}),
      },
    });
    return String(r.request_uuid ?? "");
  },
};

/** The Twilio account that owns this number (a connected account, else the platform's). */
export async function twilioCredsFor(ourNumber: string): Promise<TwilioCreds> {
  const c = await resolveTwilioCredentialsForE164(ourNumber);
  if (!c) throw new TelephonyError(503, "Twilio is not configured");
  return c;
}

/** The Plivo account of a call: the one it was placed with, else the number's, else the primary one. */
export async function plivoCredsFor(call: { metadata?: any; plivo_phone_number_id?: string | null }): Promise<PlivoCreds> {
  const id = call.metadata?.plivoCredentialId ?? null;
  const { rows } = await utcQuery(pool,
    `SELECT auth_id, auth_token FROM plivo_credentials WHERE is_active
     ORDER BY (id = $1::varchar) DESC NULLS LAST,
              (id = (SELECT plivo_credential_id FROM plivo_phone_numbers WHERE id = $2::varchar)) DESC NULLS LAST,
              is_primary DESC, created_at LIMIT 1`, [id, call.plivo_phone_number_id ?? null]);
  if (!rows[0]) throw new TelephonyError(503, "Plivo is not configured");
  return { authId: rows[0].auth_id, authToken: rows[0].auth_token };
}

// ── Signed webhook URLs ──────────────────────────────────────────────────────────────

/** A signature for an id in a webhook URL, so only the telephony provider we gave it to can call it. */
export function sign(purpose: string, id: string): string {
  return createHmac("sha256", JWT_SECRET).update(`${purpose}:${id}`).digest("hex").slice(0, 32);
}

export function verify(purpose: string, id: string, sig: unknown): boolean {
  const a = Buffer.from(sign(purpose, id));
  const b = Buffer.from(String(sig ?? ""));
  return a.length === b.length && timingSafeEqual(a, b);
}

// ── Markup ───────────────────────────────────────────────────────────────────────────

export const xmlEscape = (s: string) => s.replace(/[<>&"']/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" }[ch]!));
export const twiml = (inner: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;
export const plivoXml = twiml;
