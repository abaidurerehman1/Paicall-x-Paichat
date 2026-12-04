/**
 * PLT-08: integrations framework core (provider-independent).
 *
 * OAuth2 authorization code + PKCE (S256) with a single-use, 10-minute state; tokens stored
 * encrypted; access tokens refreshed 5 minutes before expiry (one refresh at a time per
 * connection); health status with an owner notification when a connection breaks; sync runs
 * with a time limit and exponential backoff; disconnect revokes at the provider and stops syncing.
 *
 * Providers without OAuth connect with credentials (account id / API key, CredentialsAuth): the
 * fields are kept encrypted in refresh_token_enc and exchanged again when the token expires.
 * All SQL goes through utcQuery (timestamps are UTC whatever the server's time zone).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getDomain } from "../utils/domain";
import { NotificationService } from "../services/notification-service";
import { decrypt, encrypt, pkceChallenge, randomToken } from "./crypto";
import { getProvider, listProviders } from "./registry";
import { ConnectionBrokenError, CredentialsRejectedError, TemporarySyncError, type IntegrationProvider, type ProviderContext } from "./types";
import { browserAvailable } from "./browser/chrome";
import { DEFAULT_SYNC_TIMEOUT_MINUTES, withTimeLimit } from "./time-limit";

export class IntegrationError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

const REFRESH_MARGIN_MS = 5 * 60_000;
const STATE_TTL_MS = 10 * 60_000;
const MAX_FAILURES_BEFORE_BROKEN = 5;
const HTTP_TIMEOUT_MS = 20_000;

type ConnRow = {
  id: string;
  user_id: string;
  provider: string;
  external_account_id: string;
  account_label: string | null;
  scopes: string[];
  access_token_enc: string | null;
  refresh_token_enc: string | null;
  token_expires_at: Date | null;
  status: string;
  last_error: string | null;
  consecutive_failures: number;
  last_sync_at: Date | null;
  last_sync_status: string | null;
  sync_cursor: Record<string, unknown> | null;
  next_sync_at: Date | null;
  connected_at: Date;
};

export function callbackUrl(): string {
  return `${getDomain().replace(/\/+$/, "")}/api/integrations/oauth/callback`;
}

const authOf = (p: IntegrationProvider) => (p.oauth ? "oauth" as const : p.browserSession ? "browser" as const : "credentials" as const);

function requireProvider(id: string): IntegrationProvider {
  const p = getProvider(id);
  if (!p) throw new IntegrationError(404, "Unknown integration");
  return p;
}

async function timedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), HTTP_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

// ── Platform credentials (admin) ─────────────────────────────────────────────────────

async function providerSettingsRow(providerId: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM integrations WHERE provider = $1`, [providerId]);
  return rows[0] ?? null;
}

/** Every provider's admin settings row, in one query (provider id → row). */
async function providerSettingsRows(): Promise<Map<string, any>> {
  const { rows } = await utcQuery(pool, `SELECT * FROM integrations`, []);
  return new Map(rows.map((r) => [r.provider as string, r]));
}

/** Client id/secret: admin settings first, then env vars. */
export async function platformCredentials(p: IntegrationProvider) {
  return credentialsFrom(p, await providerSettingsRow(p.id));
}

/** platformCredentials() from an already-loaded settings row (null: none saved). */
function credentialsFrom(p: IntegrationProvider, row: any | null) {
  // Browser-session providers act on a website for the owner: off until the platform admin switches them on, and
  // only usable with a Chrome on this server.
  if (p.browserSession) return { enabled: row?.enabled === true, clientId: null, clientSecret: null, configured: browserAvailable() };
  // Credential providers need nothing from the platform admin: each owner brings their own key.
  if (!p.oauth) return { enabled: row ? row.enabled !== false : true, clientId: null, clientSecret: null, configured: true };
  const clientId = row?.client_id || process.env[p.oauth.clientIdEnv] || null;
  const clientSecret = decrypt(row?.client_secret_enc) || process.env[p.oauth.clientSecretEnv] || null;
  const othersSet = (p.oauth.requiredEnv ?? []).every((name) => !!process.env[name]?.trim());
  return { enabled: row ? row.enabled !== false : true, clientId, clientSecret, configured: Boolean(clientId && clientSecret && othersSet) };
}

export async function adminListProviders() {
  return Promise.all(
    listProviders().map(async (p) => {
      const row = await providerSettingsRow(p.id);
      const creds = await platformCredentials(p);
      const { rows } = await utcQuery(pool, 
        `SELECT count(*) FILTER (WHERE status = 'connected')::int AS connected, count(*) FILTER (WHERE status = 'error')::int AS broken
         FROM integration_connections WHERE provider = $1`,
        [p.id],
      );
      return {
        id: p.id,
        name: p.name,
        description: p.description,
        category: p.category,
        auth: authOf(p),
        setupHint: p.setupHint ?? null,
        redirectUri: callbackUrl(),
        enabled: creds.enabled,
        configured: creds.configured,
        clientId: creds.clientId,
        hasClientSecret: Boolean(creds.clientSecret),
        credentialsFrom: row?.client_id ? "admin" : creds.clientId ? "env" : null,
        connections: rows[0],
      };
    }),
  );
}

export async function adminUpdateProvider(providerId: string, input: { enabled?: unknown; clientId?: unknown; clientSecret?: unknown }) {
  requireProvider(providerId);
  const row = await providerSettingsRow(providerId);
  const enabled = typeof input.enabled === "boolean" ? input.enabled : row?.enabled ?? true;
  const clientId = typeof input.clientId === "string" ? input.clientId.trim().slice(0, 500) || null : row?.client_id ?? null;
  let secretEnc = row?.client_secret_enc ?? null;
  if (typeof input.clientSecret === "string") secretEnc = input.clientSecret.trim() ? encrypt(input.clientSecret.trim()) : null;
  await utcQuery(pool, 
    `INSERT INTO integrations (provider, enabled, client_id, client_secret_enc) VALUES ($1, $2, $3, $4)
     ON CONFLICT (provider) DO UPDATE SET enabled = $2, client_id = $3, client_secret_enc = $4, updated_at = now()`,
    [providerId, enabled, clientId, secretEnc],
  );
  return (await adminListProviders()).find((p) => p.id === providerId);
}

// ── Logs ─────────────────────────────────────────────────────────────────────────────

export async function writeLog(c: { id: string | null; user_id: string; provider: string }, level: "info" | "warn" | "error", event: string, message: string, details?: Record<string, unknown>) {
  try {
    await utcQuery(pool, 
      `INSERT INTO integration_logs (connection_id, user_id, provider, level, event, message, details) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [c.id, c.user_id, c.provider, level, event.slice(0, 100), message.slice(0, 2000), details ? JSON.stringify(details) : null],
    );
  } catch (e) {
    console.error("[Integrations] could not write log:", e);
  }
}

// ── OAuth ────────────────────────────────────────────────────────────────────────────

export async function startConnect(userId: string, providerId: string): Promise<{ authorizeUrl: string }> {
  const p = requireProvider(providerId);
  if (!p.oauth) throw new IntegrationError(400, p.browserSession ? `${p.name} connects by signing in in the live window` : `${p.name} connects with an account id and API key`, p.browserSession ? "USE_BROWSER" : "USE_CREDENTIALS");
  const oauth = p.oauth;
  const creds = await platformCredentials(p);
  if (!creds.enabled) throw new IntegrationError(403, `${p.name} is switched off by the platform admin`, "PROVIDER_DISABLED");
  if (!creds.configured) throw new IntegrationError(409, `${p.name} is not set up yet. The platform admin must add its OAuth client in Admin → Integrations.`, "PROVIDER_NOT_CONFIGURED");
  const state = randomToken(24);
  const verifier = randomToken(48);
  await utcQuery(pool, `DELETE FROM integration_oauth_states WHERE expires_at < now()`);
  await utcQuery(pool, 
    `INSERT INTO integration_oauth_states (state, user_id, provider, code_verifier, expires_at) VALUES ($1, $2, $3, $4, $5)`,
    [state, userId, p.id, verifier, new Date(Date.now() + STATE_TTL_MS)],
  );
  const extra = typeof oauth.authorizeParams === "function" ? oauth.authorizeParams() : oauth.authorizeParams ?? {};
  const q = new URLSearchParams({
    response_type: "code",
    client_id: creds.clientId!,
    redirect_uri: callbackUrl(),
    ...(oauth.scopes.length ? { scope: oauth.scopes.join(" ") } : {}),
    state,
    ...(oauth.pkce === false ? {} : { code_challenge: pkceChallenge(verifier), code_challenge_method: "S256" }),
    ...extra,
  });
  return { authorizeUrl: `${oauth.authorizeUrl}?${q.toString()}` };
}

async function tokenRequest(p: IntegrationProvider, params: Record<string, string>) {
  if (!p.oauth) throw new IntegrationError(400, `${p.name} does not use OAuth`);
  const oauth = p.oauth;
  const creds = await platformCredentials(p);
  if (!creds.configured) throw new IntegrationError(409, `${p.name} is not set up`, "PROVIDER_NOT_CONFIGURED");
  const body = new URLSearchParams(params);
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  if (oauth.clientAuth === "basic") {
    headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(creds.clientId!)}:${encodeURIComponent(creds.clientSecret!)}`).toString("base64")}`;
  } else {
    body.set("client_id", creds.clientId!);
    body.set("client_secret", creds.clientSecret!);
  }
  const res = await timedFetch(oauth.tokenUrl, { method: "POST", headers, body });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const err = data.error || `HTTP ${res.status}`;
    const e = new IntegrationError(400, `Token request failed: ${err}${data.error_description ? ` (${data.error_description})` : ""}`, "TOKEN_ERROR");
    (e as any).oauthError = data.error;
    throw e;
  }
  return data as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
}

/** OAuth redirect target. Returns where to send the browser back to. */
export async function handleCallback(query: { state?: unknown; code?: unknown; error?: unknown; [key: string]: unknown }): Promise<{ ok: boolean; provider?: string; message?: string }> {
  const state = typeof query.state === "string" ? query.state : "";
  if (!state) return { ok: false, message: "Missing state" };
  // single use: delete and read in one statement
  const { rows } = await utcQuery(pool, `DELETE FROM integration_oauth_states WHERE state = $1 RETURNING *`, [state]);
  const st = rows[0];
  if (!st) return { ok: false, message: "This connection link was already used or is invalid. Try again." };
  if (new Date(st.expires_at).getTime() < Date.now()) return { ok: false, provider: st.provider, message: "The connection took too long. Try again." };
  const p = getProvider(st.provider);
  if (!p) return { ok: false, message: "Unknown integration" };
  if (typeof query.error === "string") {
    await writeLog({ id: null, user_id: st.user_id, provider: p.id }, "warn", "connect.denied", `Authorization was not granted: ${query.error}`);
    return { ok: false, provider: p.id, message: query.error === "access_denied" ? "Access was not granted." : `The provider returned: ${query.error}` };
  }
  if (typeof query.code !== "string" || !query.code) return { ok: false, provider: p.id, message: "Missing authorization code" };

  try {
    const tok = await tokenRequest(p, {
      grant_type: "authorization_code", code: query.code, redirect_uri: callbackUrl(), ...(p.oauth!.pkce === false ? {} : { code_verifier: st.code_verifier }),
    });
    const expiresAt = tok.expires_in ? new Date(Date.now() + tok.expires_in * 1000) : null;
    // Ask the provider who this is, using the fresh token.
    const tempCtx: ProviderContext = {
      connectionId: "",
      userId: st.user_id,
      externalAccountId: "",
      getAccessToken: async () => tok.access_token,
      authorizedFetch: (url, init = {}) => timedFetch(url, { ...init, headers: { ...(init.headers as any), Authorization: `Bearer ${tok.access_token}` } }),
      log: async () => {},
    };
    // The redirect's other parameters (not the code or state), e.g. QuickBooks' realmId.
    const extra = Object.fromEntries(Object.entries(query).filter(([k, v]) => !["state", "code", "error", "scope"].includes(k) && typeof v === "string")) as Record<string, string>;
    const account = await p.getAccountInfo(tempCtx, extra);
    const scopes = (tok.scope ? tok.scope.split(/[ ,]+/) : p.oauth!.scopes).filter(Boolean);
    const { rows: conn } = await utcQuery(pool, 
      `INSERT INTO integration_connections (user_id, provider, external_account_id, account_label, scopes, access_token_enc, refresh_token_enc,
                                            token_expires_at, status, last_error, consecutive_failures, next_sync_at, connected_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'connected', NULL, 0, now(), now())
       ON CONFLICT (user_id, provider, external_account_id) DO UPDATE SET
         account_label = EXCLUDED.account_label, scopes = EXCLUDED.scopes, access_token_enc = EXCLUDED.access_token_enc,
         -- providers such as Google send a refresh token only the first time: keep the old one
         refresh_token_enc = COALESCE(EXCLUDED.refresh_token_enc, integration_connections.refresh_token_enc),
         token_expires_at = EXCLUDED.token_expires_at, status = 'connected', last_error = NULL, consecutive_failures = 0,
         next_sync_at = now(), connected_at = now(), updated_at = now()
       RETURNING id`,
      [st.user_id, p.id, account.externalAccountId, account.label, scopes, encrypt(tok.access_token), tok.refresh_token ? encrypt(tok.refresh_token) : null, expiresAt],
    );
    await writeLog({ id: conn[0].id, user_id: st.user_id, provider: p.id }, "info", "connected", `Connected ${account.label}`, { scopes });
    await afterConnected(p, conn[0].id);
    return { ok: true, provider: p.id };
  } catch (e: any) {
    console.error(`[Integrations] ${p.id} connect failed:`, e?.message);
    await writeLog({ id: null, user_id: st.user_id, provider: p.id }, "error", "connect.failed", e?.message || "Connection failed");
    return { ok: false, provider: p.id, message: e?.message || "Connection failed" };
  }
}

// ── Credentials (API key) providers ──────────────────────────────────────────────────

function readFields(enc: string | null): Record<string, string> | null {
  const raw = decrypt(enc);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

/** Provider hook after connecting (e.g. webhook registration). Never fails the connection. */
async function afterConnected(p: IntegrationProvider, connectionId: string) {
  if (!p.onConnected) return;
  const c = await loadConn(connectionId);
  if (!c) return;
  try {
    await p.onConnected(buildContext(c));
  } catch (e: any) {
    await writeLog(c, "warn", "connect.setup_failed", `Connected, but setting up live updates failed: ${e?.message || e}. Changes still arrive with the scheduled sync.`);
  }
}

/** Connects a credentials provider: checks the fields with the provider, then stores them encrypted. */
export async function connectWithCredentials(userId: string, providerId: string, input: unknown) {
  const p = requireProvider(providerId);
  if (!p.credentials) throw new IntegrationError(400, `${p.name} connects through its own sign-in page`, "USE_OAUTH");
  const creds = await platformCredentials(p);
  if (!creds.enabled) throw new IntegrationError(403, `${p.name} is switched off by the platform admin`, "PROVIDER_DISABLED");
  const body = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const fields: Record<string, string> = {};
  for (const f of p.credentials.fields) {
    const v = typeof body[f.key] === "string" ? (body[f.key] as string).trim() : "";
    if (!v) throw new IntegrationError(400, `Enter the ${f.label}`, "MISSING_FIELD");
    if (v.length > 500) throw new IntegrationError(400, `The ${f.label} is too long`, "INVALID_FIELD");
    fields[f.key] = v;
  }
  let result: Awaited<ReturnType<NonNullable<IntegrationProvider["credentials"]>["exchange"]>>;
  try {
    result = await p.credentials.exchange(fields);
  } catch (e: any) {
    await writeLog({ id: null, user_id: userId, provider: p.id }, "warn", "connect.failed", e?.message || "Connection failed");
    if (e instanceof CredentialsRejectedError) throw new IntegrationError(400, e.message || `${p.name} did not accept these details`, "CREDENTIALS_REJECTED");
    throw new IntegrationError(502, `Could not reach ${p.name}. Try again in a minute.`, "PROVIDER_UNREACHABLE");
  }
  const { rows } = await utcQuery(pool,
    `INSERT INTO integration_connections (user_id, provider, external_account_id, account_label, scopes, access_token_enc, refresh_token_enc,
                                          token_expires_at, status, last_error, consecutive_failures, next_sync_at, connected_at)
     VALUES ($1, $2, $3, $4, '{}', $5, $6, $7, 'connected', NULL, 0, now(), now())
     ON CONFLICT (user_id, provider, external_account_id) DO UPDATE SET
       account_label = EXCLUDED.account_label, access_token_enc = EXCLUDED.access_token_enc, refresh_token_enc = EXCLUDED.refresh_token_enc,
       token_expires_at = EXCLUDED.token_expires_at, status = 'connected', last_error = NULL, consecutive_failures = 0,
       next_sync_at = now(), connected_at = now(), updated_at = now()
     RETURNING *`,
    [userId, p.id, result.account.externalAccountId, result.account.label, encrypt(result.accessToken), encrypt(JSON.stringify(fields)),
     result.expiresIn ? new Date(Date.now() + result.expiresIn * 1000) : null],
  );
  await writeLog(rows[0], "info", "connected", `Connected ${result.account.label}`);
  await afterConnected(p, rows[0].id);
  return connRowOut(rows[0]);
}

/**
 * Stores a browser-session connection (types.ts BrowserSessionAuth) after the owner signed in in the live window:
 * the session (cookies, local storage) encrypted as the token; signing in again replaces it.
 */
export async function connectWithBrowserSession(userId: string, providerId: string, session: { storageState: string; account: { externalAccountId: string; label: string } }) {
  const p = requireProvider(providerId);
  if (!p.browserSession) throw new IntegrationError(400, `${p.name} doesn't connect with a browser session`, "NOT_BROWSER");
  if (!(await platformCredentials(p)).enabled) throw new IntegrationError(403, `${p.name} is switched off by the platform admin`, "PROVIDER_DISABLED");
  const { rows } = await utcQuery(pool,
    `INSERT INTO integration_connections (user_id, provider, external_account_id, account_label, scopes, access_token_enc, refresh_token_enc,
                                          token_expires_at, status, last_error, consecutive_failures, next_sync_at, connected_at)
     VALUES ($1, $2, $3, $4, '{}', $5, NULL, NULL, 'connected', NULL, 0, now(), now())
     ON CONFLICT (user_id, provider, external_account_id) DO UPDATE SET
       account_label = EXCLUDED.account_label, access_token_enc = EXCLUDED.access_token_enc, refresh_token_enc = NULL,
       token_expires_at = NULL, status = 'connected', last_error = NULL, consecutive_failures = 0,
       next_sync_at = now(), connected_at = now(), updated_at = now()
     RETURNING *`,
    [userId, p.id, session.account.externalAccountId, session.account.label, encrypt(session.storageState)],
  );
  await writeLog(rows[0], "info", "connected", `Signed in as ${session.account.label}`);
  await afterConnected(p, rows[0].id);
  return connRowOut(rows[0]);
}

// ── Tokens ───────────────────────────────────────────────────────────────────────────

async function loadConn(id: string): Promise<ConnRow | null> {
  const { rows } = await utcQuery(pool, `SELECT * FROM integration_connections WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

const refreshing = new Map<string, Promise<string>>();

/** A valid access token; refreshes (once at a time per connection) when it expires within 5 minutes. */
export async function getAccessToken(connectionId: string, force = false): Promise<string> {
  const c = await loadConn(connectionId);
  if (!c || c.status === "disconnected") throw new ConnectionBrokenError("Connection is not active");
  const token = decrypt(c.access_token_enc);
  const expiresAt = c.token_expires_at ? new Date(c.token_expires_at).getTime() : null;
  if (!force && token && (expiresAt === null || expiresAt - Date.now() > REFRESH_MARGIN_MS)) return token;
  const pending = refreshing.get(c.id);
  if (pending) return pending;
  const p = refreshAccessToken(c).finally(() => refreshing.delete(c.id));
  refreshing.set(c.id, p);
  return p;
}

async function refreshAccessToken(c: ConnRow): Promise<string> {
  const p = requireProvider(c.provider);
  if (p.credentials) return renewWithCredentials(p, c);
  if (p.browserSession) {
    // A browser session has no expiry of its own; when the site signs it out, only the owner can sign in again.
    await markBroken(c, "The signed-in session ended. Reconnect and sign in again.");
    throw new ConnectionBrokenError("Session ended");
  }
  const refresh = decrypt(c.refresh_token_enc);
  if (!refresh) {
    await markBroken(c, "The access token expired and there is no refresh token. Reconnect the account.");
    throw new ConnectionBrokenError("No refresh token");
  }
  try {
    const tok = await tokenRequest(p, { grant_type: "refresh_token", refresh_token: refresh });
    await utcQuery(pool, 
      `UPDATE integration_connections SET access_token_enc = $2, token_expires_at = $3,
              refresh_token_enc = COALESCE($4, refresh_token_enc), updated_at = now() WHERE id = $1`,
      [c.id, encrypt(tok.access_token), tok.expires_in ? new Date(Date.now() + tok.expires_in * 1000) : null, tok.refresh_token ? encrypt(tok.refresh_token) : null],
    );
    await writeLog(c, "info", "token.refreshed", "Access token refreshed");
    return tok.access_token;
  } catch (e: any) {
    if (e?.oauthError === "invalid_grant" || e?.oauthError === "unauthorized_client") {
      await markBroken(c, "Access was revoked or expired at the provider. Reconnect the account.");
      throw new ConnectionBrokenError(e.message);
    }
    throw e;
  }
}

/** Credentials providers: exchange the stored fields again for a new token. */
async function renewWithCredentials(p: IntegrationProvider, c: ConnRow): Promise<string> {
  const fields = readFields(c.refresh_token_enc);
  if (!fields) {
    await markBroken(c, "The saved account details could not be read. Reconnect the account.");
    throw new ConnectionBrokenError("No stored credentials");
  }
  try {
    const r = await p.credentials!.exchange(fields);
    await utcQuery(pool,
      `UPDATE integration_connections SET access_token_enc = $2, token_expires_at = $3, updated_at = now() WHERE id = $1`,
      [c.id, encrypt(r.accessToken), r.expiresIn ? new Date(Date.now() + r.expiresIn * 1000) : null],
    );
    await writeLog(c, "info", "token.refreshed", "Access token renewed");
    return r.accessToken;
  } catch (e: any) {
    if (e instanceof CredentialsRejectedError) {
      await markBroken(c, `${p.name} no longer accepts the saved API key (it may have been deleted or changed). Reconnect the account.`);
      throw new ConnectionBrokenError(e.message);
    }
    throw e;
  }
}

export function buildContext(c: ConnRow): ProviderContext {
  return {
    connectionId: c.id,
    userId: c.user_id,
    externalAccountId: c.external_account_id,
    getAccessToken: () => getAccessToken(c.id),
    authorizedFetch: async (url, init = {}) => {
      const send = (t: string) => timedFetch(url, { ...init, headers: { ...(init.headers as any), Authorization: `Bearer ${t}` } });
      let res = await send(await getAccessToken(c.id));
      if (res.status === 401) res = await send(await getAccessToken(c.id, true)); // token revoked early: refresh once
      return res;
    },
    log: (level, event, message, details) => writeLog(c, level, event, message, details),
  };
}

// ── Health ───────────────────────────────────────────────────────────────────────────

/** Red status + one notification to the owner when a connection goes from healthy to broken. */
export async function markBroken(c: ConnRow, message: string) {
  const { rows } = await utcQuery(pool, 
    `UPDATE integration_connections SET status = 'error', last_error = $2, next_sync_at = NULL, updated_at = now()
     WHERE id = $1 AND status <> 'disconnected' RETURNING id`,
    [c.id, message.slice(0, 1000)],
  );
  await writeLog(c, "error", "connection.broken", message);
  if (rows[0] && c.status !== "error") {
    const name = getProvider(c.provider)?.name ?? c.provider;
    await NotificationService.create({
      userId: c.user_id,
      type: "integration_error",
      title: `${name} needs attention`,
      message: `The connection to ${name}${c.account_label ? ` (${c.account_label})` : ""} stopped working: ${message}`,
      link: "/app/integrations",
      priority: 1,
    });
  }
}

/** The saved account details of a credentials connection (e.g. an IMAP mailbox's server and password), decrypted. */
export async function connectionFields(connectionId: string): Promise<Record<string, string> | null> {
  const c = await loadConn(connectionId);
  return c ? readFields(c.refresh_token_enc) : null;
}

/** Replaces a connection's access token, e.g. a provider's long-lived token exchanged right after connecting (Meta). */
export async function storeAccessToken(connectionId: string, token: string, expiresAt: Date | null) {
  await utcQuery(pool,
    `UPDATE integration_connections SET access_token_enc = $2, token_expires_at = $3, updated_at = now() WHERE id = $1`,
    [connectionId, encrypt(token), expiresAt]);
}

/** Marks a connection broken from outside a sync (e.g. a webhook finds the provider revoked access). */
export async function markConnectionBroken(connectionId: string, message: string) {
  const c = await loadConn(connectionId);
  if (c) await markBroken(c, message);
}

// ── Sync (called by sync.ts) ─────────────────────────────────────────────────────────

type SyncOutcome = { ok: boolean; message: string };
/** The sync running for each connection (in this process). */
const syncing = new Map<string, Promise<SyncOutcome>>();

/**
 * Runs a connection's sync, one at a time per connection: a sync asked for while another runs (the scheduler's and a
 * manual one) waits for it, then runs with what it stored. Two at once would both start from the same stored state —
 * e.g. a browser session's cookies, which the first run may renew and the site may stop accepting.
 */
export function runSync(connectionId: string, requested?: "full" | "incremental"): Promise<SyncOutcome> {
  const before = syncing.get(connectionId);
  const run = (before ? before.catch(() => undefined) : Promise.resolve()).then(() => runSyncNow(connectionId, requested));
  syncing.set(connectionId, run);
  return run.finally(() => {
    if (syncing.get(connectionId) === run) syncing.delete(connectionId);
  });
}

/**
 * Whether a failed run marks the connection broken (red, owner notified, no more retries until they reconnect): when
 * the provider says so (ConnectionBrokenError), or after MAX_FAILURES_BEFORE_BROKEN failures in a row. A temporary
 * failure (the site or the network unreachable or too slow, TemporarySyncError) never does: it keeps retrying with
 * the same backoff instead of asking the owner to reconnect a connection that is fine.
 */
export function failureBreaksConnection(e: unknown, failures: number): boolean {
  if (e instanceof ConnectionBrokenError) return true;
  return !(e instanceof TemporarySyncError) && failures >= MAX_FAILURES_BEFORE_BROKEN;
}

async function runSyncNow(connectionId: string, requested?: "full" | "incremental"): Promise<SyncOutcome> {
  const c = await loadConn(connectionId);
  if (!c || c.status === "disconnected") return { ok: false, message: "Not connected" };
  const p = getProvider(c.provider);
  if (!p?.sync) return { ok: true, message: "Nothing to sync" };
  const mode = requested ?? (c.sync_cursor ? "incremental" : "full");
  const interval = p.syncIntervalSeconds ? p.syncIntervalSeconds * 1000 : (p.syncIntervalMinutes ?? 15) * 60_000;
  const limitMs = (p.syncTimeoutMinutes ?? DEFAULT_SYNC_TIMEOUT_MINUTES) * 60_000;
  try {
    const result = await withTimeLimit(p.name, limitMs, (signal) =>
      p.sync!({ ...buildContext(c), signal }, mode, mode === "full" ? null : c.sync_cursor));
    await utcQuery(pool, 
      `UPDATE integration_connections SET last_sync_at = now(), last_sync_status = 'ok', consecutive_failures = 0,
              sync_cursor = $2, status = CASE WHEN status = 'error' THEN 'connected' ELSE status END, last_error = NULL,
              next_sync_at = $3, updated_at = now()
       WHERE id = $1 AND status <> 'disconnected'`,
      [c.id, result.cursor === undefined ? c.sync_cursor : result.cursor ? JSON.stringify(result.cursor) : null, new Date(Date.now() + interval)],
    );
    if (!result.quiet) {
      await writeLog(c, "info", `sync.${mode}`, `Sync finished${result.stats ? `: ${Object.entries(result.stats).map(([k, v]) => `${v} ${k}`).join(", ")}` : ""}`, result.stats);
    }
    return { ok: true, message: "Synced" };
  } catch (e: any) {
    const failures = c.consecutive_failures + 1;
    const broken = failureBreaksConnection(e, failures);
    const backoffMin = Math.min(2 ** failures, 60);
    // A connection already marked broken (e.g. by the token refresh) keeps its first, clearer reason.
    await utcQuery(pool, 
      `UPDATE integration_connections SET last_sync_at = now(), last_sync_status = 'failed', consecutive_failures = $2,
              last_error = CASE WHEN status = 'error' THEN last_error ELSE $3 END,
              next_sync_at = CASE WHEN status = 'error' THEN NULL ELSE $4::timestamp END, updated_at = now()
       WHERE id = $1 AND status <> 'disconnected'`,
      [c.id, failures, String(e?.message || e).slice(0, 1000), broken ? null : new Date(Date.now() + backoffMin * 60_000)],
    );
    await writeLog(c, "warn", "sync.failed", `Sync failed (attempt ${failures}): ${e?.message || e}${broken ? "" : `. Retrying in ${backoffMin} min.`}`);
    if (broken) {
      const fresh = await loadConn(c.id);
      if (fresh && fresh.status !== "error") await markBroken(fresh, e instanceof ConnectionBrokenError ? e.message : `Sync failed ${failures} times in a row: ${e?.message || e}`);
    }
    return { ok: false, message: String(e?.message || e) };
  }
}

/**
 * Claim connections whose sync is due (scheduler). The claim pushes next_sync_at 10 minutes out
 * in the same statement (SKIP LOCKED), so several app instances never sync one twice; runSync
 * then sets the real next time.
 */
export async function claimDueConnections(limit = 20): Promise<string[]> {
  const { rows } = await utcQuery(pool, 
    `UPDATE integration_connections SET next_sync_at = now() + interval '10 minutes'
     WHERE id IN (
       SELECT id FROM integration_connections
       WHERE status = 'connected' AND next_sync_at IS NOT NULL AND next_sync_at <= now()
       ORDER BY next_sync_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING id`,
    [limit],
  );
  return rows.map((r) => r.id);
}

// ── Owner API ────────────────────────────────────────────────────────────────────────

function connRowOut(c: ConnRow) {
  return {
    id: c.id,
    provider: c.provider,
    accountLabel: c.account_label,
    scopes: c.scopes,
    status: c.status,
    lastError: c.last_error,
    lastSyncAt: c.last_sync_at,
    lastSyncStatus: c.last_sync_status,
    nextSyncAt: c.next_sync_at,
    connectedAt: c.connected_at,
    tokenExpiresAt: c.token_expires_at,
  };
}

export async function listForUser(userId: string) {
  // Two queries in all: the owner's connections and every provider's admin settings.
  const [{ rows }, settings, warnings] = await Promise.all([
    utcQuery(pool,
      `SELECT * FROM integration_connections WHERE user_id = $1 AND status <> 'disconnected' ORDER BY connected_at`,
      [userId],
    ),
    providerSettingsRows(),
    providerWarnings(userId),
  ]);
  return listProviders().map((p) => {
    const creds = credentialsFrom(p, settings.get(p.id) ?? null);
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      category: p.category,
      auth: authOf(p),
      credentialFields: p.credentials?.fields.map((f) => ({ key: f.key, label: f.label, secret: Boolean(f.secret), placeholder: f.placeholder ?? null, help: f.help ?? null })) ?? [],
      instructions: p.credentials?.instructions ?? p.browserSession?.instructions ?? null,
      available: creds.enabled && creds.configured,
      connections: rows.filter((r) => r.provider === p.id).map(connRowOut),
      warning: warnings[p.id] ?? null,
    };
  });
}

/** Notes shown on provider cards (an Instagram account connected through both Meta connections). Never blocks the list. */
async function providerWarnings(userId: string): Promise<Record<string, string>> {
  try {
    const { instagramConnectedTwice, connectedTwiceWarnings } = await import("../instagram/overlap");
    return connectedTwiceWarnings(await instagramConnectedTwice(userId));
  } catch (e: any) {
    console.warn("[Integrations] provider warnings not read:", e?.message ?? e);
    return {};
  }
}

async function ownedConn(userId: string, id: string): Promise<ConnRow> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new IntegrationError(404, "Connection not found");
  const c = await loadConn(id);
  if (!c || c.user_id !== userId) throw new IntegrationError(404, "Connection not found");
  return c;
}

export async function getLogs(userId: string, connectionId: string, limit = 50) {
  await ownedConn(userId, connectionId);
  const { rows } = await utcQuery(pool, 
    `SELECT id, level, event, message, details, created_at FROM integration_logs WHERE connection_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [connectionId, Math.min(Math.max(limit, 1), 200)],
  );
  return rows.map((r) => ({ id: r.id, level: r.level, event: r.event, message: r.message, details: r.details, createdAt: r.created_at }));
}

export async function requestSync(userId: string, connectionId: string, mode?: "full" | "incremental") {
  const c = await ownedConn(userId, connectionId);
  if (c.status === "disconnected") throw new IntegrationError(409, "This connection was disconnected");
  if (c.status === "error") throw new IntegrationError(409, "Reconnect the account first", "CONNECTION_BROKEN");
  return runSync(c.id, mode);
}

/** Revoke at the provider (best effort), wipe tokens, stop syncing. */
export async function disconnect(userId: string, connectionId: string) {
  const c = await ownedConn(userId, connectionId);
  const p = getProvider(c.provider);
  let revoked = false;
  if (p?.onDisconnect && c.status === "connected") {
    try {
      await p.onDisconnect(buildContext(c));
    } catch (e: any) {
      await writeLog(c, "warn", "disconnect.cleanup_failed", `Could not remove live-update settings at the provider: ${e?.message || e}`);
    }
  }
  if (p?.credentials) {
    const access = decrypt(c.access_token_enc);
    const fields = readFields(c.refresh_token_enc);
    if (p.credentials.revoke && access && fields) revoked = await p.credentials.revoke(access, fields).catch(() => false);
  }
  const token = p?.credentials ? null : decrypt(c.refresh_token_enc) || decrypt(c.access_token_enc);
  if (p?.oauth?.revokeUrl && token) {
    try {
      const res = await timedFetch(p.oauth.revokeUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }),
      });
      revoked = res.ok;
    } catch {
      revoked = false;
    }
  }
  await utcQuery(pool, 
    `UPDATE integration_connections SET status = 'disconnected', access_token_enc = NULL, refresh_token_enc = NULL,
            token_expires_at = NULL, next_sync_at = NULL, sync_cursor = NULL, updated_at = now() WHERE id = $1`,
    [c.id],
  );
  await writeLog(c, "info", "disconnected", revoked ? "Disconnected and access revoked at the provider" : "Disconnected (the provider did not confirm revoking; tokens deleted here)");
  return { revoked };
}

export async function findConnectionByExternalId(providerId: string, externalAccountId: string): Promise<string | null> {
  const { rows } = await utcQuery(pool, 
    `SELECT id FROM integration_connections WHERE provider = $1 AND external_account_id = $2 AND status = 'connected' LIMIT 1`,
    [providerId, externalAccountId],
  );
  return rows[0]?.id ?? null;
}

/** Connections whose access token expires within 10 minutes and can be refreshed (scheduler). */
export async function connectionsNeedingRefresh(limit = 20): Promise<string[]> {
  const { rows } = await utcQuery(pool, 
    `SELECT id FROM integration_connections WHERE status = 'connected' AND refresh_token_enc IS NOT NULL
       AND token_expires_at IS NOT NULL AND token_expires_at < now() + interval '10 minutes'
     ORDER BY token_expires_at LIMIT $1`,
    [limit],
  );
  return rows.map((r) => r.id);
}

export async function contextForConnection(id: string): Promise<ProviderContext | null> {
  const c = await loadConn(id);
  return c && c.status === "connected" ? buildContext(c) : null;
}
