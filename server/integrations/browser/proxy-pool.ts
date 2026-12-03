/**
 * The platform's pool of proxies for browser-session integrations (Airbnb), managed by the platform admin
 * (Admin → Integrations). The rule: one client account, one proxy per browser provider, kept for good, also across
 * reconnects, so the site always sees that account at the same address.
 *
 *   - The first sign-in of a client takes a free proxy, preferring the client's country (billing country, else where
 *     their properties are). The admin can also assign, move or free one by hand.
 *   - Sign-in, syncs, replies and open pages of that client's connection all go through it.
 *   - While the pool has proxies but none is free, a new client can't sign in (the admin is asked to add one), rather
 *     than going direct and showing the site a different address than the rest.
 *   - With an empty pool, the platform's own setting applies (a provider's .env proxy such as AIRBNB_PROXY, else direct).
 *
 * "Assigned" is user_id set (a deleted client's proxy becomes free again). Passwords are encrypted and never sent back.
 */
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { decrypt, encrypt } from "../crypto";
import { parseProxyAddress, platformProxy, proxyLabel, type ProxyConfig } from "./proxy";

export class ProxyPoolError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

type Row = {
  id: string; label: string; country: string | null; protocol: string; host: string; port: number; username: string | null;
  password_enc: string | null; user_id: string | null; provider: string | null; assigned_at: string | null;
  last_check_at: string | null; last_check_ip: string | null; last_check_error: string | null; created_at: string;
};

function toConfig(r: Row): ProxyConfig {
  return {
    id: r.id, name: r.label, host: r.host, port: r.port, server: `${r.protocol}://${r.host}:${r.port}`,
    ...(r.username ? { username: r.username, password: decrypt(r.password_enc) ?? "" } : {}),
  };
}

const COUNTRY = /^[A-Za-z]{2}$/;
const cleanCountry = (v: unknown): string | null => {
  const c = String(v ?? "").trim();
  if (!c) return null;
  if (!COUNTRY.test(c)) throw new ProxyPoolError(400, "Country is a 2-letter code (e.g. AE, PK, GB)");
  return c.toUpperCase();
};

// ── Which proxy a client's session uses ──────────────────────────────────────────────

async function assignedRow(userId: string, provider: string): Promise<Row | null> {
  const { rows } = await utcQuery(pool, `SELECT * FROM browser_proxies WHERE user_id = $1 AND provider = $2`, [userId, provider]);
  return rows[0] ?? null;
}

/** The client's proxy for a provider; with none assigned, the provider's .env proxy (fallbackId), else null (direct). */
export async function proxyForAccount(userId: string, provider: string, fallbackId?: string): Promise<ProxyConfig | null> {
  const mine = await assignedRow(userId, provider);
  if (mine) return toConfig(mine);
  return fallbackId ? platformProxy(fallbackId) : null;
}

/** proxyForAccount for a stored connection. */
export async function proxyForConnection(connectionId: string, fallbackId?: string): Promise<ProxyConfig | null> {
  const { rows } = await pool.query(`SELECT user_id, provider FROM integration_connections WHERE id = $1`, [connectionId]);
  if (!rows[0]) return fallbackId ? platformProxy(fallbackId) : null;
  return proxyForAccount(rows[0].user_id, rows[0].provider, fallbackId);
}

/** Where the client is: their billing country, else the country most of their properties are in. */
async function clientCountry(userId: string): Promise<string | null> {
  const { rows } = await pool.query(
    `SELECT CASE WHEN u.billing_country ~ '^[A-Za-z]{2}$' THEN upper(u.billing_country) END AS billing,
            (SELECT upper(p.country) FROM properties p WHERE p.user_id = u.id AND p.country ~ '^[A-Za-z]{2}$'
             GROUP BY upper(p.country) ORDER BY count(*) DESC LIMIT 1) AS properties
     FROM users u WHERE u.id = $1`, [userId]);
  return rows[0]?.billing ?? rows[0]?.properties ?? null;
}

/**
 * The proxy a sign-in goes through: the client's own, else a free one from the pool, taken for good (in their country
 * when there is one, one that passed its last check first). Throws ProxyPoolError when the pool is in use but full.
 */
export async function proxyForSignIn(userId: string, provider: string, fallbackId?: string): Promise<ProxyConfig | null> {
  const mine = await assignedRow(userId, provider);
  if (mine) return toConfig(mine);
  const { rows: total } = await pool.query(`SELECT count(*)::int AS n FROM browser_proxies`);
  if (!total[0].n) return fallbackId ? platformProxy(fallbackId) : null;
  const country = await clientCountry(userId);
  try {
    const { rows } = await utcQuery(pool,
      `UPDATE browser_proxies SET user_id = $1, provider = $2, assigned_at = now(), updated_at = now()
       WHERE id = (SELECT id FROM browser_proxies WHERE user_id IS NULL
                   ORDER BY (country IS NOT DISTINCT FROM $3) DESC, (last_check_error IS NULL) DESC, created_at
                   LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING *`, [userId, provider, country]);
    if (rows[0]) return toConfig(rows[0]);
  } catch (e: any) {
    // The same client signing in twice at once: the other attempt took the proxy first.
    if (e?.code !== "23505") throw e;
    const taken = await assignedRow(userId, provider);
    if (taken) return toConfig(taken);
  }
  throw new ProxyPoolError(503, "No connection address is free for this right now. The platform admin has been asked to add one; try again later.");
}

// ── Admin ────────────────────────────────────────────────────────────────────────────

export type ProxyView = {
  id: string; label: string; country: string | null; protocol: string; host: string; port: number; username: string | null;
  hasPassword: boolean; createdAt: string;
  assigned: { userId: string; email: string; provider: string; since: string | null; connectionStatus: string | null } | null;
  lastCheck: { at: string; ip: string | null; error: string | null } | null;
};

export async function listPoolProxies(): Promise<ProxyView[]> {
  const { rows } = await utcQuery(pool,
    `SELECT bp.*, u.email,
            (SELECT c.status FROM integration_connections c WHERE c.user_id = bp.user_id AND c.provider = bp.provider
             ORDER BY c.connected_at DESC LIMIT 1) AS connection_status
     FROM browser_proxies bp LEFT JOIN users u ON u.id = bp.user_id ORDER BY bp.created_at`);
  return rows.map((r: Row & { email: string | null; connection_status: string | null }) => ({
    id: r.id, label: r.label, country: r.country, protocol: r.protocol, host: r.host, port: r.port, username: r.username,
    hasPassword: !!r.password_enc, createdAt: r.created_at,
    assigned: r.user_id ? { userId: r.user_id, email: r.email ?? "", provider: r.provider ?? "", since: r.assigned_at, connectionStatus: r.connection_status } : null,
    lastCheck: r.last_check_at ? { at: r.last_check_at, ip: r.last_check_ip, error: r.last_check_error } : null,
  }));
}

async function viewOf(id: string): Promise<ProxyView> {
  const found = (await listPoolProxies()).find((p) => p.id === id);
  if (!found) throw new ProxyPoolError(404, "Proxy not found");
  return found;
}

/** Adds a proxy: { address: "host:port:user:pass" (or a URL), label?, country? }. */
export async function addPoolProxy(input: { address?: unknown; label?: unknown; country?: unknown }): Promise<ProxyView> {
  let a;
  try {
    a = parseProxyAddress(String(input.address ?? ""));
  } catch (e) {
    throw new ProxyPoolError(400, e instanceof Error ? e.message : "The proxy address isn't valid");
  }
  const country = cleanCountry(input.country);
  const label = String(input.label ?? "").trim().slice(0, 80) || `${country ?? "Proxy"} ${a.host}:${a.port}`;
  try {
    const { rows } = await pool.query(
      `INSERT INTO browser_proxies (label, country, protocol, host, port, username, password_enc) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [label, country, a.protocol, a.host, a.port, a.username, a.password ? encrypt(a.password) : null]);
    return viewOf(rows[0].id);
  } catch (e: any) {
    if (e?.code === "23505") throw new ProxyPoolError(409, "This proxy is already in the pool");
    throw e;
  }
}

export async function updatePoolProxy(id: string, input: { label?: unknown; country?: unknown }): Promise<ProxyView> {
  const sets: string[] = [], vals: unknown[] = [id];
  if (input.label !== undefined) {
    const label = String(input.label ?? "").trim().slice(0, 80);
    if (!label) throw new ProxyPoolError(400, "A label is required");
    vals.push(label); sets.push(`label = $${vals.length}`);
  }
  if (input.country !== undefined) { vals.push(cleanCountry(input.country)); sets.push(`country = $${vals.length}`); }
  if (sets.length) {
    const { rowCount } = await pool.query(`UPDATE browser_proxies SET ${sets.join(", ")}, updated_at = now() WHERE id = $1`, vals);
    if (!rowCount) throw new ProxyPoolError(404, "Proxy not found");
  }
  return viewOf(id);
}

/** Removes a free proxy. An assigned one is freed first, on purpose: removing it changes that client's address. */
export async function removePoolProxy(id: string): Promise<void> {
  const { rows } = await pool.query(`SELECT user_id FROM browser_proxies WHERE id = $1`, [id]);
  if (!rows[0]) throw new ProxyPoolError(404, "Proxy not found");
  if (rows[0].user_id) throw new ProxyPoolError(409, "This proxy is assigned to a client. Free it first (their next sign-in then uses another address).");
  await pool.query(`DELETE FROM browser_proxies WHERE id = $1`, [id]);
}

/** Gives the proxy to a client (by email) for a provider, replacing what they had for it. */
export async function assignPoolProxy(id: string, input: { email?: unknown; provider?: unknown }): Promise<ProxyView> {
  const email = String(input.email ?? "").trim().toLowerCase();
  const provider = String(input.provider ?? "").trim();
  if (!email || !provider) throw new ProxyPoolError(400, "Give the client's email and the integration");
  const { rows: u } = await pool.query(`SELECT id FROM users WHERE lower(email) = $1`, [email]);
  if (!u[0]) throw new ProxyPoolError(404, "No account with that email");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: p } = await client.query(`SELECT user_id, provider FROM browser_proxies WHERE id = $1 FOR UPDATE`, [id]);
    if (!p[0]) throw new ProxyPoolError(404, "Proxy not found");
    if (p[0].user_id && (p[0].user_id !== u[0].id || p[0].provider !== provider)) {
      throw new ProxyPoolError(409, "This proxy is assigned to another client. Free it first.");
    }
    await client.query(`UPDATE browser_proxies SET user_id = NULL, provider = NULL, assigned_at = NULL, updated_at = now()
                        WHERE user_id = $1 AND provider = $2 AND id <> $3`, [u[0].id, provider, id]);
    await client.query(`UPDATE browser_proxies SET user_id = $2, provider = $3, assigned_at = coalesce(assigned_at, now()), updated_at = now()
                        WHERE id = $1`, [id, u[0].id, provider]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  return viewOf(id);
}

export async function unassignPoolProxy(id: string): Promise<ProxyView> {
  const { rowCount } = await pool.query(
    `UPDATE browser_proxies SET user_id = NULL, provider = NULL, assigned_at = NULL, updated_at = now() WHERE id = $1`, [id]);
  if (!rowCount) throw new ProxyPoolError(404, "Proxy not found");
  return viewOf(id);
}

/**
 * Checks the proxy the way a session uses it: Chrome opens PROXY_IP_CHECK_URL (default api.ipify.org) through it and
 * reads back the public address the world sees. The result is kept on the proxy.
 */
export async function checkPoolProxy(id: string): Promise<ProxyView> {
  const { rows } = await utcQuery(pool, `SELECT * FROM browser_proxies WHERE id = $1`, [id]);
  if (!rows[0]) throw new ProxyPoolError(404, "Proxy not found");
  const proxy = toConfig(rows[0]);
  let ip: string | null = null, error: string | null = null;
  try {
    ip = await publicIpThrough(proxy);
  } catch (e) {
    error = (e instanceof Error ? e.message : String(e)).slice(0, 300);
  }
  await pool.query(`UPDATE browser_proxies SET last_check_at = now(), last_check_ip = $2, last_check_error = $3, updated_at = now() WHERE id = $1`,
    [id, ip, error]);
  return viewOf(id);
}

async function publicIpThrough(proxy: ProxyConfig): Promise<string> {
  const { isIP } = await import("net");
  const { withSessionContext } = await import("./chrome");
  const url = new URL(process.env.PROXY_IP_CHECK_URL || "https://api.ipify.org?format=json");
  return withSessionContext({ allowedHosts: [url.hostname], proxy }, async (context) => {
    const page = await context.newPage();
    const response = await page.goto(url.toString(), { waitUntil: "domcontentloaded", timeout: 30_000 }).catch((e) => {
      throw new Error(`${proxyLabel(proxy)} didn't answer: ${String(e?.message ?? e).split("\n")[0]}`);
    });
    if (!response?.ok()) throw new Error(`The address check returned HTTP ${response?.status() ?? "no response"} through the proxy`);
    const body = (await page.locator("body").innerText()).trim();
    let ip: unknown = body;
    try { ip = JSON.parse(body).ip; } catch { /* a plain address */ }
    if (typeof ip !== "string" || !isIP(ip)) throw new Error("The address check didn't return an IP address");
    return ip;
  });
}
