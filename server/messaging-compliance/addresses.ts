/**
 * CMP-02: addresses per channel, and the signed tokens in unsubscribe / preference / confirm links.
 * Pure (crypto only), so the rules are unit tested.
 */
import crypto from "crypto";

export const CHANNELS = ["email", "sms", "whatsapp"] as const;
export type Channel = (typeof CHANNELS)[number];
export type SuppressionChannel = Channel | "all";
export type Category = "marketing" | "transactional";

export function isChannel(v: unknown): v is Channel {
  return typeof v === "string" && (CHANNELS as readonly string[]).includes(v);
}

/** Address as stored and shown: lower-case email, or "+<digits>" for phones. Null when unreadable. */
export function normalizeAddress(channel: SuppressionChannel, raw: string): string | null {
  const v = String(raw ?? "").trim();
  if (!v) return null;
  if (channel === "email" || (channel === "all" && v.includes("@"))) {
    const e = v.toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
  }
  const digits = v.replace(/^whatsapp:/i, "").replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 ? `+${digits}` : null;
}

/**
 * What matching is done on: the lower-case email, or the last 10 digits of a phone (the same
 * key as the CRM and the do-not-call list, so formatting and country prefixes don't matter).
 */
export function matchKeyOf(address: string): string {
  return address.includes("@") ? address.toLowerCase() : address.replace(/\D/g, "").slice(-10);
}

/** Whether an address belongs to a channel (email addresses to email, phones to SMS / WhatsApp). */
export function addressFitsChannel(channel: SuppressionChannel, address: string): boolean {
  if (channel === "all") return true;
  return channel === "email" ? address.includes("@") : !address.includes("@");
}

// ── Signed link tokens ───────────────────────────────────────────────────────────────

export type LinkToken = {
  /** unsub = unsubscribe / preference centre; confirm = double opt-in confirmation */
  k: "unsub" | "confirm";
  u: string; // workspace owner user id
  c: Channel;
  a: string; // normalised address
  /** Expiry (unix seconds); unsubscribe links never expire. */
  x?: number;
};

function secret(): Buffer {
  const s = process.env.MESSAGING_LINK_SECRET || process.env.JWT_SECRET || process.env.SESSION_SECRET;
  if (!s) throw new Error("MESSAGING_LINK_SECRET (or JWT_SECRET) must be set to sign unsubscribe links");
  return crypto.createHash("sha256").update(`messaging-links:${s}`).digest();
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export function signLinkToken(t: LinkToken): string {
  const body = b64(JSON.stringify(t));
  const sig = crypto.createHmac("sha256", secret()).update(body).digest().subarray(0, 16);
  return `${body}.${b64(sig)}`;
}

/** The token's content when the signature is valid and it hasn't expired; null otherwise. */
export function verifyLinkToken(token: string, now = Date.now()): LinkToken | null {
  const [body, sig] = String(token ?? "").split(".");
  if (!body || !sig) return null;
  const expected = crypto.createHmac("sha256", secret()).update(body).digest().subarray(0, 16);
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const t = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as LinkToken;
    if (!t || (t.k !== "unsub" && t.k !== "confirm") || !t.u || !isChannel(t.c) || !t.a) return null;
    if (t.x && t.x * 1000 < now) return null;
    return t;
  } catch {
    return null;
  }
}

/**
 * SMS / WhatsApp keywords (carrier conventions). "YES" is deliberately not a START word: a
 * plain "yes" answering a question must not re-subscribe someone who sent STOP.
 */
export const STOP_WORDS = /^\s*(stop|stopall|stop all|unsubscribe|cancel|end|quit|opt[\s-]?out|revoke)\s*[.!]*\s*$/i;
export const START_WORDS = /^\s*(start|unstop|subscribe|opt[\s-]?in)\s*[.!]*\s*$/i;
export const HELP_WORDS = /^\s*(help|info)\s*[.!?]*\s*$/i;
