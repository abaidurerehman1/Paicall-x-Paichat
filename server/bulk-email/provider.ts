/**
 * CMP-01: the bulk email provider, separate from system email (server/services/email-service.ts).
 *
 * One interface, one implementation today: Resend (domains API, sending API, Svix-signed
 * webhooks), called over HTTP. Other providers (SES, SendGrid, Mailgun) implement the same
 * interface.
 *
 *   BULK_EMAIL_API_KEY          API key of the bulk stream (a separate Resend key / account
 *                               from system email). Falls back to RESEND_API_KEY with a warning.
 *   BULK_EMAIL_WEBHOOK_SECRET   signing secret of the webhook (whsec_…), for bounces / complaints.
 *   BULK_EMAIL_API_BASE_URL     override of https://api.resend.com (development / tests only).
 */
import crypto from "crypto";

export type ProviderRecord = { purpose: "spf" | "dkim" | "mx" | "other"; type: string; name: string; value: string; priority?: number; providerStatus?: string };
export type ProviderDomain = { id: string; status: "pending" | "verified" | "failed"; records: ProviderRecord[] };
export type OutgoingEmail = {
  from: string;
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  headers?: Record<string, string>;
  tags?: Record<string, string>;
};
export type ProviderEvent = {
  type: "delivered" | "bounced" | "soft_bounced" | "complained" | "sent" | "delayed" | "other";
  messageId: string | null;
  recipients: string[];
  detail: string | null;
};

export class ProviderError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface BulkEmailProvider {
  readonly name: string;
  configured(): boolean;
  createDomain(domain: string): Promise<ProviderDomain>;
  /** The domain with this name already in the provider account (with its records), or null. */
  findDomain(name: string): Promise<ProviderDomain | null>;
  getDomain(id: string): Promise<ProviderDomain>;
  verifyDomain(id: string): Promise<void>;
  deleteDomain(id: string): Promise<void>;
  send(email: OutgoingEmail): Promise<{ id: string }>;
  /** Verifies the webhook signature; throws ProviderError(401) when it isn't valid. */
  parseWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): ProviderEvent;
}

// ── Resend ───────────────────────────────────────────────────────────────────────────

function apiKey(): string | null {
  const own = process.env.BULK_EMAIL_API_KEY?.trim();
  if (own) return own;
  const shared = process.env.RESEND_API_KEY?.trim();
  if (shared && !warnedSharedKey) {
    warnedSharedKey = true;
    console.warn("[Bulk email] BULK_EMAIL_API_KEY is not set; using RESEND_API_KEY. Use a separate key (and account) so marketing can't affect system email reputation.");
  }
  return shared || null;
}
let warnedSharedKey = false;

function baseUrl(): string {
  const override = process.env.BULK_EMAIL_API_BASE_URL?.trim();
  return override && process.env.NODE_ENV !== "production" ? override.replace(/\/+$/, "") : "https://api.resend.com";
}

const STATUS: Record<string, ProviderDomain["status"]> = { verified: "verified", failed: "failed" };
const PURPOSE: Record<string, ProviderRecord["purpose"]> = { SPF: "spf", DKIM: "dkim", MX: "mx" };

function toDomain(d: any): ProviderDomain {
  return {
    id: d.id,
    status: STATUS[d.status] ?? "pending",
    records: (d.records ?? []).map((r: any) => ({
      purpose: r.type === "MX" ? "mx" : PURPOSE[r.record] ?? "other",
      type: r.type, name: r.name, value: r.value, priority: r.priority ?? undefined, providerStatus: r.status,
    })),
  };
}

/** Svix signature (Resend webhooks): HMAC-SHA256 of "id.timestamp.body" with the base64 secret. */
export function verifySvixSignature(secret: string, rawBody: Buffer, headers: Record<string, string | string[] | undefined>, now = Date.now()): boolean {
  const h = (k: string) => { const v = headers[k]; return Array.isArray(v) ? v[0] : v; };
  const id = h("svix-id"), timestamp = h("svix-timestamp"), signature = h("svix-signature");
  if (!id || !timestamp || !signature) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > 5 * 60) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = crypto.createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody.toString("utf8")}`).digest();
  return signature.split(" ").some((part) => {
    const [version, sig] = part.split(",");
    if (version !== "v1" || !sig) return false;
    const given = Buffer.from(sig, "base64");
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
  });
}

export const resendProvider: BulkEmailProvider = {
  name: "resend",

  configured() {
    return !!apiKey();
  },

  async createDomain(domain) {
    return toDomain(await call("POST", "/domains", { name: domain }));
  },

  async findDomain(name) {
    const wanted = name.trim().toLowerCase();
    let after: string | null = null;
    // The list is paginated (100 a page); 20 pages is far beyond any real account.
    for (let page = 0; page < 20; page++) {
      const list = await call("GET", `/domains?limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`);
      const items: any[] = Array.isArray(list?.data) ? list.data : [];
      const hit = items.find((d) => String(d?.name ?? "").toLowerCase() === wanted);
      if (hit) return toDomain(await call("GET", `/domains/${encodeURIComponent(hit.id)}`));
      if (!list?.has_more || !items.length) return null;
      after = items[items.length - 1].id;
    }
    return null;
  },

  async getDomain(id) {
    return toDomain(await call("GET", `/domains/${encodeURIComponent(id)}`));
  },

  async verifyDomain(id) {
    await call("POST", `/domains/${encodeURIComponent(id)}/verify`);
  },

  async deleteDomain(id) {
    await call("DELETE", `/domains/${encodeURIComponent(id)}`);
  },

  async send(e) {
    const body: Record<string, unknown> = { from: e.from, to: [e.to], subject: e.subject, html: e.html };
    if (e.text) body.text = e.text;
    if (e.replyTo) body.reply_to = e.replyTo;
    if (e.headers && Object.keys(e.headers).length) body.headers = e.headers;
    if (e.tags) body.tags = Object.entries(e.tags).map(([name, value]) => ({ name, value: value.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 256) }));
    const res = await call("POST", "/emails", body);
    if (!res?.id) throw new ProviderError(502, "The email provider did not return a message id");
    return { id: res.id };
  },

  parseWebhook(rawBody, headers) {
    const secret = process.env.BULK_EMAIL_WEBHOOK_SECRET?.trim();
    if (!secret) throw new ProviderError(503, "BULK_EMAIL_WEBHOOK_SECRET is not set");
    if (!verifySvixSignature(secret, rawBody, headers)) throw new ProviderError(401, "Invalid webhook signature");
    const evt = JSON.parse(rawBody.toString("utf8"));
    const data = evt?.data ?? {};
    const to: string[] = Array.isArray(data.to) ? data.to : data.to ? [data.to] : [];
    const kind = String(evt?.type ?? "");
    let type: ProviderEvent["type"] = "other";
    if (kind === "email.delivered") type = "delivered";
    else if (kind === "email.sent") type = "sent";
    else if (kind === "email.delivery_delayed") type = "delayed";
    else if (kind === "email.complained") type = "complained";
    // Resend sends email.bounced for permanent rejections; a "Transient" type is a soft bounce.
    else if (kind === "email.bounced") type = String(data.bounce?.type ?? "").toLowerCase() === "transient" ? "soft_bounced" : "bounced";
    const detail = data.bounce ? [data.bounce.type, data.bounce.subType, data.bounce.message].filter(Boolean).join(": ") : null;
    return { type, messageId: data.email_id ?? null, recipients: to, detail };
  },
};

async function call(method: string, path: string, body?: unknown): Promise<any> {
  const key = apiKey();
  if (!key) throw new ProviderError(503, "Bulk email is not set up: BULK_EMAIL_API_KEY is missing");
  const res = await fetch(`${baseUrl()}${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "User-Agent": "atlas-ai-bulk-email" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { message: text }; }
  if (!res.ok) throw new ProviderError(res.status >= 500 ? 502 : res.status, data?.message || `Email provider error (${res.status})`);
  return data;
}

export function bulkProvider(): BulkEmailProvider {
  return resendProvider;
}
