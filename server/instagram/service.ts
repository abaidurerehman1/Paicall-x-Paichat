/**
 * Instagram DMs through Meta's "Instagram API with Unified Login": a business connects its Instagram professional
 * accounts by logging in with Instagram (or Facebook) — no Facebook Page or linking. The connection (provider
 * "instagram_login") is the client's business portfolio; this module keeps its Instagram accounts and talks to the
 * Graph API with the connection's Business Integration System User token (it doesn't expire by default).
 *
 *   Accounts   /me/assigned_instagram_accounts: every account the business shared (one token covers them all), one
 *              row each in instagram_accounts, subscribed to `messages` while its DMs are switched on.
 *   Messages   arrive through the app's Meta webhook (object "instagram", entry id = the account ID); replies go to
 *              /<account id>/messages.
 *   Catch-up   Meta documents that an account whose linked Facebook Page wasn't shared may miss webhook notifications:
 *              the provider's sync reads the latest conversations and takes in what the webhook didn't deliver.
 * Docs: https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { GRAPH_BASE } from "../whatsapp/config";
import { INSTAGRAM_MESSAGES_OFF, isInstagramAccessError } from "@shared/instagram-messaging";

/** Unified Login's Graph API version (Meta's examples use v27.0). */
export const instagramVersion = () => process.env.INSTAGRAM_GRAPH_VERSION?.trim() || "v27.0";

/** The access was revoked (or the account moved): the business must connect Instagram again. */
export class InstagramTokenError extends Error {}

export class InstagramError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** A Graph API call with the connection's token. */
export async function igGraph(path: string, token: string, init: { method?: string; params?: Record<string, string>; json?: unknown } = {}) {
  const url = new URL(`${GRAPH_BASE}/${instagramVersion()}/${path.replace(/^\//, "")}`);
  for (const [k, v] of Object.entries(init.params ?? {})) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: init.json !== undefined ? JSON.stringify(init.json) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) {
    const err = data?.error ?? {};
    if (err.code === 190 || res.status === 401) throw new InstagramTokenError(err.message || "Instagram access expired or was revoked");
    throw new Error(`Instagram: ${err.error_user_msg || err.message || `HTTP ${res.status}`}${err.code ? ` (#${err.code})` : ""}`);
  }
  return data;
}

// ── The connection ───────────────────────────────────────────────────────────────────

/** The client's business portfolio (the connection's account: one token covers all its shared accounts). */
export async function clientBusiness(token: string): Promise<string> {
  const me = await igGraph("me", token, { params: { fields: "client_business_id" } });
  if (!me?.client_business_id) throw new Error("Meta didn't say which business connected");
  return String(me.client_business_id);
}

/** The Instagram professional accounts the business shared with the app. */
export async function sharedAccounts(token: string): Promise<Array<{ igUserId: string; username: string | null }>> {
  const out: Array<{ igUserId: string; username: string | null }> = [];
  let after: string | undefined;
  for (let page = 0; page < 10; page++) {
    const j = await igGraph("me/assigned_instagram_accounts", token, { params: { fields: "id,username", limit: "100", ...(after ? { after } : {}) } });
    for (const a of Array.isArray(j?.data) ? j.data : []) if (a?.id) out.push({ igUserId: String(a.id), username: a.username ? String(a.username) : null });
    after = j?.paging?.next ? j.paging?.cursors?.after : undefined;
    if (!after) break;
  }
  return out;
}

/**
 * Saves the business's shared accounts (new ones with DMs on), removes the ones no longer shared, and subscribes each
 * to DMs while they are on. Returns the accounts; throws when none were shared.
 */
export async function saveAccounts(conn: { connectionId: string; userId: string }, token: string) {
  const accounts = await sharedAccounts(token);
  if (!accounts.length) throw new Error("No Instagram account was shared. Connect again and choose your Instagram account.");
  const ids: string[] = [];
  for (const a of accounts) {
    const { rows } = await utcQuery(pool,
      `INSERT INTO instagram_accounts (user_id, connection_id, ig_user_id, username) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, ig_user_id) DO UPDATE SET connection_id = EXCLUDED.connection_id, username = EXCLUDED.username,
         updated_at = now() AT TIME ZONE 'UTC'
       RETURNING id`, [conn.userId, conn.connectionId, a.igUserId, a.username]);
    ids.push(rows[0].id);
  }
  await utcQuery(pool, `DELETE FROM instagram_accounts WHERE connection_id = $1 AND NOT (id = ANY($2::varchar[]))`, [conn.connectionId, ids]);
  for (const id of ids) await syncSubscription(id, token);
  return accounts;
}

/** An account's webhook subscription follows its DM switch (`messages` on, nothing off). */
export async function syncSubscription(accountRowId: string, token: string) {
  const { rows } = await utcQuery(pool, `SELECT id, ig_user_id, messaging_enabled FROM instagram_accounts WHERE id = $1`, [accountRowId]);
  const a = rows[0];
  if (!a) return;
  if (a.messaging_enabled) await igGraph(`${a.ig_user_id}/subscribed_apps`, token, { method: "POST", params: { subscribed_fields: "messages" } });
  else await igGraph(`${a.ig_user_id}/subscribed_apps`, token, { method: "DELETE" }).catch(() => {});
  await utcQuery(pool, `UPDATE instagram_accounts SET subscribed = $2, last_error = NULL WHERE id = $1`, [a.id, a.messaging_enabled === true]);
}

/** The connection's token for an account row. */
export async function accountToken(row: { connection_id: string }) {
  const { getAccessToken } = await import("../integrations/service");
  try {
    return await getAccessToken(row.connection_id);
  } catch (e: any) {
    throw new InstagramTokenError(e?.message ?? "Instagram isn't connected");
  }
}

/** Access revoked: the connection turns red and asks to connect again. */
async function accessLost(connectionId: string, e: Error) {
  const { markConnectionBroken } = await import("../integrations/service");
  await markConnectionBroken(connectionId, `Instagram access was removed (${e.message}). Connect Instagram again.`);
}

// ── Settings → Messaging ─────────────────────────────────────────────────────────────

/** Turns an account's DMs on or off. */
export async function setAccountMessaging(userId: string, accountRowId: string, enabled: boolean) {
  const { rows } = await utcQuery(pool, `SELECT id, connection_id FROM instagram_accounts WHERE id = $1 AND user_id = $2`, [accountRowId, userId]);
  const a = rows[0];
  if (!a) throw new InstagramError(404, "Instagram account not found");
  await utcQuery(pool, `UPDATE instagram_accounts SET messaging_enabled = $2, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [a.id, enabled]);
  try {
    await syncSubscription(a.id, await accountToken(a));
  } catch (e) {
    await utcQuery(pool, `UPDATE instagram_accounts SET messaging_enabled = $2 WHERE id = $1`, [a.id, !enabled]);
    if (e instanceof InstagramTokenError) {
      await accessLost(a.connection_id, e);
      throw new InstagramError(409, "Instagram access was removed. Connect Instagram again.");
    }
    throw new InstagramError(502, e instanceof Error ? e.message : String(e));
  }
  return { enabled };
}

/** The workspace's Instagram accounts connected with Instagram (Unified Login). */
export async function listAccounts(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT a.id, a.ig_user_id, a.username, a.messaging_enabled, a.last_error, c.status AS connection_status, c.id AS connection_id
     FROM instagram_accounts a JOIN integration_connections c ON c.id = a.connection_id
     WHERE a.user_id = $1 AND c.status <> 'disconnected' ORDER BY a.username, a.created_at`, [userId]);
  return rows.map((r) => ({
    id: r.id as string, igUserId: r.ig_user_id as string, username: (r.username ?? null) as string | null, messagingEnabled: r.messaging_enabled === true,
    lastError: (r.last_error ?? null) as string | null, connectionId: r.connection_id as string, needsReconnect: r.connection_status === "error",
  }));
}

/** Accounts that take the DMs sent to an Instagram account ID (webhook), with DMs on and the connection working. */
export async function accountsReceiving(igUserId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT a.* FROM instagram_accounts a JOIN integration_connections c ON c.id = a.connection_id
     WHERE a.ig_user_id = $1 AND a.messaging_enabled AND c.status = 'connected'`, [igUserId]);
  return rows;
}

// ── Messages ─────────────────────────────────────────────────────────────────────────

/** A DM from the account to an Instagram user (their IGSID); returns Meta's message id. */
export async function sendDirect(accountRowId: string, userId: string, recipientId: string, text: string): Promise<string> {
  const { rows } = await utcQuery(pool, `SELECT * FROM instagram_accounts WHERE id = $1 AND user_id = $2`, [accountRowId, userId]);
  const a = rows[0];
  if (!a) throw new InstagramError(404, "This Instagram account is no longer connected");
  try {
    const sent = await igGraph(`${a.ig_user_id}/messages`, await accountToken(a), { method: "POST", json: { recipient: { id: recipientId }, message: { text } } });
    return String(sent?.message_id ?? `${Date.now()}`);
  } catch (e) {
    if (e instanceof InstagramTokenError) {
      await accessLost(a.connection_id, e);
      throw new InstagramError(409, "Instagram access was removed. Connect Instagram again.");
    }
    const msg = e instanceof Error ? e.message : String(e);
    if (isInstagramAccessError(msg)) {
      await utcQuery(pool, `UPDATE instagram_accounts SET last_error = $2 WHERE id = $1`, [a.id, INSTAGRAM_MESSAGES_OFF]);
      throw new InstagramError(409, INSTAGRAM_MESSAGES_OFF);
    }
    if (/outside of (the )?allowed window|24 hour/i.test(msg)) throw new InstagramError(409, "Instagram only allows replies within 24 hours of the person's last message.");
    throw new InstagramError(502, msg);
  }
}

/** A sender's profile (name, @username); null when Meta doesn't share it. */
export async function senderProfile(accountRow: { connection_id: string }, senderId: string) {
  try {
    const p = await igGraph(senderId, await accountToken(accountRow), { params: { fields: "name,username" } });
    return { name: (p.name || p.username || null) as string | null, username: (p.username ?? null) as string | null };
  } catch {
    return null;
  }
}

const CATCH_UP_CONVERSATIONS = 25;
const CATCH_UP_WINDOW_MS = 24 * 3600_000; // older messages can't be answered anyway (Meta's 24-hour window)

/**
 * DMs the webhook didn't deliver: the latest conversations of each account with DMs on, as webhook-shaped events for
 * messages from customers sent within the last day and not taken in yet. Returns them per account.
 */
export async function missedMessages(connectionId: string, token: string) {
  const { rows: accounts } = await utcQuery(pool,
    `SELECT * FROM instagram_accounts WHERE connection_id = $1 AND messaging_enabled`, [connectionId]);
  const out: Array<{ igUserId: string; events: any[] }> = [];
  const since = Date.now() - CATCH_UP_WINDOW_MS;
  for (const a of accounts) {
    const j = await igGraph(`${a.ig_user_id}/conversations`, token, {
      params: { platform: "instagram", limit: String(CATCH_UP_CONVERSATIONS), fields: "messages.limit(10){id,created_time,from,message}" },
    });
    const candidates: any[] = [];
    for (const conv of Array.isArray(j?.data) ? j.data : []) {
      for (const m of Array.isArray(conv?.messages?.data) ? conv.messages.data : []) {
        const at = Date.parse(m?.created_time ?? "");
        const from = m?.from?.id ? String(m.from.id) : "";
        if (!m?.id || !from || from === a.ig_user_id || !(at >= since) || !String(m.message ?? "").trim()) continue;
        candidates.push({ sender: { id: from }, recipient: { id: a.ig_user_id }, timestamp: at, message: { mid: String(m.id), text: String(m.message) } });
      }
    }
    if (!candidates.length) continue;
    const { rows: known } = await utcQuery(pool,
      `SELECT source_id FROM conversation_messages WHERE user_id = $1 AND source_type = 'instagram_message' AND source_id = ANY($2::text[])`,
      [a.user_id, candidates.map((c) => `meta:${c.message.mid}`)]);
    const seen = new Set(known.map((r) => r.source_id));
    const events = candidates.filter((c) => !seen.has(`meta:${c.message.mid}`)).sort((x, y) => x.timestamp - y.timestamp);
    if (events.length) out.push({ igUserId: a.ig_user_id, events });
  }
  return out;
}
