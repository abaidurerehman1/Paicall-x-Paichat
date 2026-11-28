/**
 * HHO-03: Hostaway (PMS) adapter. The owner connects with their Hostaway account id and an API
 * key (Hostaway → Settings → Hostaway API); no platform-level app is needed.
 *
 *   - Sync every 5 minutes: listings → properties, current and future reservations → reservations,
 *     recent guest messages → inbox (channel "pms").
 *   - Live updates: a Hostaway unified webhook (registered on connect, removed on disconnect) for
 *     reservation.created / reservation.updated / message.received. It authenticates with HTTP
 *     Basic credentials derived per connection, so a forged call can't name another account.
 *   - Replies from the inbox or the AI go back through the Hostaway conversation (the guest sees
 *     them on Airbnb / Booking.com …).
 *
 * HOSTAWAY_API_BASE_URL overrides https://api.hostaway.com (tests use a fake server).
 * Field mapping: ./hostaway-map.ts.
 */
import type { Request } from "express";
import { getDomain } from "../../utils/domain";
import { derivedSecret, safeEqual } from "../crypto";
import { CredentialsRejectedError, type IntegrationProvider, type ProviderContext } from "../types";
import { mapListing, mapMessage, mapReservation, parseHostawayTime } from "./hostaway-map";
import { importListing, importReservation, linkedProperties, reservationIdFor } from "../../holiday-homes/pms-import";
import { recordGuestMessage, registerPmsSender } from "../../holiday-homes/guest-messages";
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";

const SOURCE = "hostaway";
const PAGE = 100;
const MAX_PAGES = 50;
const TIMEOUT_MS = 20_000;
/** Hostaway allows about 15 requests per 10 seconds per IP: keep a gap between calls. */
const MIN_GAP_MS = 700;
/** Messages older than this when we first see them are stored but not answered by the AI. */
const AUTO_REPLY_MAX_AGE_MS = 30 * 60_000;

const base = () => (process.env.HOSTAWAY_API_BASE_URL || "https://api.hostaway.com").replace(/\/+$/, "");
const webhookUrl = () => `${getDomain().replace(/\/+$/, "")}/api/integrations/webhooks/${SOURCE}`;
const webhookLogin = (connectionId: string) => `paicall-${connectionId}`;
const webhookPassword = (connectionId: string) => derivedSecret("hostaway-webhook", connectionId);

let lastCall = 0;
async function pace() {
  const wait = lastCall + MIN_GAP_MS - Date.now();
  lastCall = Math.max(Date.now(), lastCall + MIN_GAP_MS);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
}

/** One API call: JSON in and out, paced, retried on 429 / 5xx. Returns Hostaway's `result`. */
async function api(ctx: ProviderContext, method: string, path: string, body?: unknown): Promise<any> {
  for (let attempt = 1; ; attempt++) {
    await pace();
    const res = await ctx.authorizedFetch(`${base()}${path}`, {
      method,
      headers: { "Content-Type": "application/json", "Cache-control": "no-cache" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, attempt * 2000));
      continue;
    }
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || data?.status === "fail") throw new Error(`Hostaway ${method} ${path.split("?")[0]} answered ${res.status}${data?.message ? `: ${data.message}` : ""}`);
    return data?.result;
  }
}

async function pages(ctx: ProviderContext, path: string): Promise<any[]> {
  const out: any[] = [];
  for (let i = 0; i < MAX_PAGES; i++) {
    const sep = path.includes("?") ? "&" : "?";
    const batch = await api(ctx, "GET", `${path}${sep}limit=${PAGE}&offset=${i * PAGE}`);
    if (!Array.isArray(batch)) break;
    out.push(...batch);
    if (batch.length < PAGE) break;
  }
  return out;
}

async function exchange(fields: Record<string, string>) {
  const res = await fetch(`${base()}/v1/accessTokens`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "Cache-control": "no-cache" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: fields.accountId, client_secret: fields.apiKey, scope: "general" }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data: any = await res.json().catch(() => ({}));
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new CredentialsRejectedError("Hostaway did not accept this account id and API key");
  if (!res.ok || !data?.access_token) throw new Error(`Hostaway token request answered ${res.status}`);
  return {
    accessToken: String(data.access_token),
    expiresIn: Number(data.expires_in) || undefined,
    account: { externalAccountId: fields.accountId, label: `Hostaway account ${fields.accountId}` },
  };
}

// ── Import ───────────────────────────────────────────────────────────────────────────

async function syncListings(ctx: ProviderContext) {
  let created = 0, updated = 0, skipped = 0;
  for (const raw of await pages(ctx, "/v1/listings")) {
    const l = mapListing(raw);
    if (!l) { skipped++; continue; }
    try {
      (await importListing(ctx.userId, SOURCE, ctx.connectionId, l)).created ? created++ : updated++;
    } catch (e: any) {
      skipped++;
      await ctx.log("warn", "listing.skipped", `Listing ${l.externalId} (${l.fields.name}) not imported: ${e?.message ?? e}`);
    }
  }
  return { created, updated, skipped };
}

async function ensureListing(ctx: ProviderContext, listingId: string, known: Map<string, string>): Promise<string | null> {
  if (known.has(listingId)) return known.get(listingId)!;
  const l = mapListing(await api(ctx, "GET", `/v1/listings/${encodeURIComponent(listingId)}`));
  if (!l) return null;
  const { propertyId } = await importListing(ctx.userId, SOURCE, ctx.connectionId, l);
  known.set(listingId, propertyId);
  return propertyId;
}

async function importOneReservation(ctx: ProviderContext, raw: any, known: Map<string, string>) {
  const r = mapReservation(raw);
  if (!r) return "skipped" as const;
  const propertyId = await ensureListing(ctx, r.listingExternalId, known);
  if (!propertyId) return "skipped" as const;
  return (await importReservation(ctx.userId, SOURCE, ctx.connectionId, propertyId, r.externalId, r.input)).change;
}

async function syncReservations(ctx: ProviderContext) {
  const known = await linkedProperties(ctx.userId, SOURCE);
  const from = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const stats: Record<string, number> = { created: 0, updated: 0, cancelled: 0, unchanged: 0, skipped: 0 };
  // Everything still to come or in progress (cancellations included, so they reach us too).
  for (const raw of await pages(ctx, `/v1/reservations?departureStartDate=${from}&sortOrder=arrivalDate`)) {
    try {
      stats[await importOneReservation(ctx, raw, known)]++;
    } catch (e: any) {
      stats.skipped++;
      await ctx.log("warn", "reservation.skipped", `Reservation ${raw?.id} not imported: ${e?.message ?? e}`);
    }
  }
  return stats;
}

async function storeMessage(ctx: ProviderContext, raw: any, opts: { allowAutoReply: boolean }) {
  const m = mapMessage(raw);
  if (!m) return false;
  const reservationId = await reservationIdFor(ctx.userId, SOURCE, m.reservationExternalId);
  const fresh = m.at ? Date.now() - m.at.getTime() < AUTO_REPLY_MAX_AGE_MS : true;
  const r = await recordGuestMessage({
    userId: ctx.userId, provider: SOURCE, connectionId: ctx.connectionId, pmsConversationId: m.conversationId, pmsMessageId: m.externalId,
    direction: m.inbound ? "inbound" : "outbound", body: m.body, at: m.at ?? undefined, reservationId,
    allowAutoReply: opts.allowAutoReply && fresh,
  });
  return r.isNew;
}

/** Polling fallback for messages (the webhook normally delivers them first). */
async function syncMessages(ctx: ProviderContext, since: Date) {
  let stored = 0;
  const conversations = await api(ctx, "GET", `/v1/conversations?limit=50&offset=0`);
  for (const c of Array.isArray(conversations) ? conversations : []) {
    const last = parseHostawayTime(c?.messageReceivedOn) ?? parseHostawayTime(c?.messageSentOn) ?? parseHostawayTime(c?.updatedOn);
    if (last && last < since) continue;
    const messages = await api(ctx, "GET", `/v1/conversations/${encodeURIComponent(String(c.id))}/messages?limit=30&offset=0`);
    for (const raw of Array.isArray(messages) ? messages : []) {
      const at = parseHostawayTime(raw?.date ?? raw?.insertedOn);
      if (at && at < since) continue;
      if (await storeMessage(ctx, { ...raw, reservationId: raw?.reservationId ?? c?.reservationId }, { allowAutoReply: true })) stored++;
    }
  }
  return stored;
}

// ── Webhooks ─────────────────────────────────────────────────────────────────────────

async function registerWebhook(ctx: ProviderContext) {
  await removeWebhook(ctx);
  await api(ctx, "POST", "/v1/webhooks/unifiedWebhooks", {
    isEnabled: 1, url: webhookUrl(), login: webhookLogin(ctx.connectionId), password: webhookPassword(ctx.connectionId),
  });
  await ctx.log("info", "webhook.registered", "Live updates switched on (Hostaway webhook)");
}

async function removeWebhook(ctx: ProviderContext) {
  const hooks = await api(ctx, "GET", "/v1/webhooks/unifiedWebhooks");
  for (const h of Array.isArray(hooks) ? hooks : []) {
    if (h?.url === webhookUrl() || h?.login === webhookLogin(ctx.connectionId)) {
      await api(ctx, "DELETE", `/v1/webhooks/unifiedWebhooks/${encodeURIComponent(String(h.id))}`);
    }
  }
}

function basicAuth(req: Request): { login: string; password: string } | null {
  const h = req.get("authorization") || "";
  if (!/^Basic\s+/i.test(h)) return null;
  const decoded = Buffer.from(h.replace(/^Basic\s+/i, ""), "base64").toString("utf8");
  const i = decoded.indexOf(":");
  return i > 0 ? { login: decoded.slice(0, i), password: decoded.slice(i + 1) } : null;
}

// ── Provider ─────────────────────────────────────────────────────────────────────────

export const hostaway: IntegrationProvider = {
  id: SOURCE,
  name: "Hostaway",
  description: "Property management system: imports listings, reservations and guest messages from Airbnb, Booking.com and Vrbo.",
  category: "pms",
  credentials: {
    fields: [
      { key: "accountId", label: "Account ID", placeholder: "e.g. 12345", help: "Hostaway → Settings → Hostaway API" },
      { key: "apiKey", label: "API key", secret: true, help: "Create a key in Hostaway → Settings → Hostaway API → Create" },
    ],
    instructions: "In Hostaway open Settings → Hostaway API, create an API key and copy your Account ID and the key here. Listings, upcoming reservations and guest messages are imported; new bookings arrive within minutes.",
    exchange,
    async revoke(token) {
      const res = await fetch(`${base()}/v1/accessTokens?token=${encodeURIComponent(token)}`, { method: "DELETE", signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => null);
      return Boolean(res?.ok);
    },
  },
  syncIntervalMinutes: 5,

  async getAccountInfo(ctx) {
    return { externalAccountId: ctx.externalAccountId, label: `Hostaway account ${ctx.externalAccountId}` };
  },

  async onConnected(ctx) {
    await registerWebhook(ctx);
  },
  async onDisconnect(ctx) {
    await removeWebhook(ctx);
  },

  async sync(ctx, mode, cursor) {
    const startedAt = new Date();
    const listings = await syncListings(ctx);
    const reservations = await syncReservations(ctx);
    // First sync: bring in the last 2 days of messages (without answering them).
    const since = mode === "full" || !cursor?.messagesSince
      ? new Date(Date.now() - 2 * 86_400_000)
      : new Date(new Date(String(cursor.messagesSince)).getTime() - 10 * 60_000);
    const messages = await syncMessages(ctx, since);
    return {
      cursor: { messagesSince: startedAt.toISOString() },
      stats: { "listings added": listings.created, "listings updated": listings.updated, "bookings added": reservations.created,
        "bookings changed": reservations.updated + reservations.cancelled, messages },
    };
  },

  webhook: {
    async verify(req) {
      const auth = basicAuth(req);
      const id = auth?.login.startsWith("paicall-") ? auth.login.slice("paicall-".length) : null;
      if (!auth || !id || !/^[0-9a-f-]{36}$/i.test(id) || !safeEqual(auth.password, webhookPassword(id))) return null;
      const { rows } = await utcQuery(pool, `SELECT id FROM integration_connections WHERE id = $1 AND provider = $2`, [id, SOURCE]);
      return rows[0]?.id ?? null;
    },
    async handle(ctx, req) {
      const body: any = req.body ?? {};
      const event = String(body.event ?? "");
      const data = body.data ?? body.payload ?? null;
      if (!data) return;
      if (event.startsWith("reservation.")) {
        const result = await importOneReservation(ctx, data, await linkedProperties(ctx.userId, SOURCE));
        await ctx.log("info", "webhook.reservation", `Booking ${data.id}: ${result}`);
      } else if (event === "message.received") {
        await storeMessage(ctx, data, { allowAutoReply: true });
      }
    },
  },
};

// Replies from the inbox / AI go back through the Hostaway conversation.
registerPmsSender(SOURCE, async (connectionId, pmsConversationId, text) => {
  const { contextForConnection } = await import("../service");
  const ctx = await contextForConnection(connectionId);
  if (!ctx) throw new Error("The Hostaway connection is not active");
  const sent = await api(ctx, "POST", `/v1/conversations/${encodeURIComponent(pmsConversationId)}/messages`, { body: text, communicationType: "channel" });
  // No time: the format of Hostaway's message times isn't confirmed, so the reply is filed at the moment sending began.
  return { id: String(sent?.id ?? `${Date.now()}`), at: null };
});
