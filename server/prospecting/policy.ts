/**
 * PRO-01: the prospecting policy, enforced.
 *
 *   listSources()        the source matrix (workspaces only ever see status "allowed").
 *   assertSourceUse()    a source may be used for this URL: allowed, domain not blocked, and
 *                        (for web research) robots.txt permits the page.
 *   takeSourceQuota()    per-source rate limits (per minute / per day, shared by all accounts).
 *   matrixVersion()      a fingerprint of the matrix, so sign-offs go stale when it changes.
 *
 * Docs: docs/PRO-01_PROSPECTING_SOURCE_POLICY.md.
 */
import crypto from "crypto";
import { pool } from "../db";
import { hostOf, matchingDomain, parseRobots, robotsAllows, type RobotsGroup } from "./identity";
import { utcQuery } from "../utils/utc-query";
import { decrypt } from "../integrations/crypto";

export const SOURCE_STATUSES = ["allowed", "under_review", "not_allowed"] as const;
export const SOURCE_CATEGORIES = ["official_api", "data_partner", "licensed_feed", "public_registry", "user_export", "web_research", "marketplace"] as const;
export const POLICY_ROLES = ["business_owner", "legal_advisor"] as const;

/** The user agent prospecting identifies itself with when it reads web pages (PRO-05). */
export const PROSPECTING_USER_AGENT = "AtlasAIProspectingBot";

export class ProspectPolicyError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export type Source = {
  key: string; name: string; category: string; status: string; accessMethod: string | null;
  industries: string[]; regions: string[]; domains: string[]; termsUrl: string | null; termsCheckedAt: string | null;
  robotsNote: string | null; conditions: string | null; fieldRetention: Record<string, number | null>;
  ratePerMinute: number | null; ratePerDay: number | null; personalData: boolean; notes: string | null; updatedAt: string;
  // PRO-04: pricing and the connector's settings (the API key itself is never returned).
  creditsPerCall: number; creditsPerResult: number; costPerCallUsd: number | null; hasApiKey: boolean; connectorConfig: Record<string, unknown>;
};

export function sourceRow(r: any): Source {
  return {
    key: r.key, name: r.name, category: r.category, status: r.status, accessMethod: r.access_method,
    industries: r.industries ?? [], regions: r.regions ?? [], domains: r.domains ?? [], termsUrl: r.terms_url,
    termsCheckedAt: r.terms_checked_at ? new Date(r.terms_checked_at).toISOString().slice(0, 10) : null,
    robotsNote: r.robots_note, conditions: r.conditions, fieldRetention: r.field_retention ?? { "*": null },
    ratePerMinute: r.rate_per_minute, ratePerDay: r.rate_per_day, personalData: r.personal_data, notes: r.notes, updatedAt: r.updated_at,
    creditsPerCall: Number(r.credits_per_call ?? 0), creditsPerResult: Number(r.credits_per_result ?? 0),
    costPerCallUsd: r.cost_per_call_usd === null || r.cost_per_call_usd === undefined ? null : Number(r.cost_per_call_usd),
    hasApiKey: !!r.api_key_enc, connectorConfig: r.connector_config ?? {},
  };
}

/** Env fallbacks for the platform's provider keys (Admin → Prospecting wins). */
export const SOURCE_KEY_ENV: Record<string, string> = {
  google_places: "GOOGLE_PLACES_API_KEY", companies_house: "COMPANIES_HOUSE_API_KEY", apify: "APIFY_API_TOKEN",
};

/** The source's API key: the admin's (stored encrypted) or the env variable. */
export async function sourceApiKey(key: string): Promise<string | null> {
  const { rows } = await utcQuery(pool, `SELECT api_key_enc FROM prospect_sources WHERE key = $1`, [key]);
  const stored = decrypt(rows[0]?.api_key_enc);
  return stored || (SOURCE_KEY_ENV[key] ? process.env[SOURCE_KEY_ENV[key]]?.trim() || null : null);
}

/**
 * Providers no longer used (Hunter: replaced by Apify, migration 0070). Their row stays only because the prospects
 * found with them point at it; they are never listed, offered, used or edited.
 */
export const RETIRED_SOURCES = ["hunter"];
export const isRetiredSource = (key: string) => RETIRED_SOURCES.includes(key);

export async function listSources(opts: { allowedOnly: boolean }): Promise<Source[]> {
  const { rows } = await utcQuery(pool,
    `SELECT * FROM prospect_sources WHERE key <> ALL($1::text[]) ${opts.allowedOnly ? "AND status = 'allowed'" : ""}
     ORDER BY CASE status WHEN 'allowed' THEN 0 WHEN 'under_review' THEN 1 ELSE 2 END, name`,
    [RETIRED_SOURCES],
  );
  return rows.map(sourceRow);
}

export async function getSource(key: string): Promise<Source | null> {
  if (isRetiredSource(key)) return null;
  const { rows } = await utcQuery(pool, `SELECT * FROM prospect_sources WHERE key = $1`, [key]);
  return rows[0] ? sourceRow(rows[0]) : null;
}

// ── Blocked domains (small list, cached briefly) ─────────────────────────────────────

let blockedCache: { at: number; domains: Map<string, string> } | null = null;

export async function blockedDomains(): Promise<Map<string, string>> {
  if (blockedCache && Date.now() - blockedCache.at < 60_000) return blockedCache.domains;
  const { rows } = await utcQuery(pool, `SELECT domain, reason FROM prospect_blocked_domains`);
  blockedCache = { at: Date.now(), domains: new Map(rows.map((r: any) => [r.domain, r.reason])) };
  return blockedCache.domains;
}

export function invalidatePolicyCache() {
  blockedCache = null;
  robotsCache.clear();
}

// ── robots.txt (web research sources) ────────────────────────────────────────────────

const robotsCache = new Map<string, { at: number; groups: RobotsGroup[] | "unreachable" }>();
const ROBOTS_TTL_MS = 6 * 60 * 60_000;

/**
 * Whether robots.txt lets prospecting read this URL. A missing robots.txt (404) allows
 * everything; a site whose robots.txt can't be read (5xx, timeout) is treated as disallowed.
 */
export async function robotsPermit(url: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const u = new URL(url);
  const origin = `${u.protocol}//${u.host}`;
  let entry = robotsCache.get(origin);
  if (!entry || Date.now() - entry.at > ROBOTS_TTL_MS) {
    let groups: RobotsGroup[] | "unreachable";
    try {
      const res = await fetchImpl(`${origin}/robots.txt`, { headers: { "User-Agent": PROSPECTING_USER_AGENT }, signal: AbortSignal.timeout(8000) });
      groups = res.ok ? parseRobots(await res.text()) : res.status >= 400 && res.status < 500 ? [] : "unreachable";
    } catch {
      groups = "unreachable";
    }
    entry = { at: Date.now(), groups };
    robotsCache.set(origin, entry);
  }
  if (entry.groups === "unreachable") return false;
  return robotsAllows(entry.groups, PROSPECTING_USER_AGENT, `${u.pathname}${u.search}`);
}

// ── Using a source ───────────────────────────────────────────────────────────────────

/**
 * Throws ProspectPolicyError unless the source is allowed and, when a URL is given, its host
 * isn't blocked (a source's own official domains are always fine) and, for web research,
 * robots.txt permits it. Returns the source.
 */
export async function assertSourceUse(sourceKey: string, url?: string | null, opts: { fetchImpl?: typeof fetch } = {}): Promise<Source> {
  const source = await getSource(sourceKey);
  if (!source) throw new ProspectPolicyError(400, "unknown_source", `Unknown prospecting source "${sourceKey}"`);
  if (source.status !== "allowed") {
    throw new ProspectPolicyError(403, "source_not_allowed",
      `"${source.name}" is ${source.status === "not_allowed" ? "not allowed" : "not approved yet"} as a prospecting source${source.conditions ? `: ${source.conditions}` : ""}`);
  }
  if (url) {
    const host = hostOf(url);
    if (!host) throw new ProspectPolicyError(400, "invalid_url", "The source URL is not a valid URL");
    if (!matchingDomain(host, source.domains)) {
      const blocked = await blockedDomains();
      const hit = matchingDomain(host, Array.from(blocked.keys()));
      if (hit) throw new ProspectPolicyError(403, "domain_blocked", `${host} is blocked for prospecting: ${blocked.get(hit)}`);
    }
    if (source.category === "web_research" && /^https?:/i.test(url) && !(await robotsPermit(url, opts.fetchImpl))) {
      throw new ProspectPolicyError(403, "robots_disallowed", `${host}'s robots.txt does not allow reading this page`);
    }
  }
  return source;
}

// ── Rate limits ──────────────────────────────────────────────────────────────────────

export type QuotaResult = { ok: true } | { ok: false; window: "minute" | "day"; retryAfterSeconds: number };

/**
 * Takes one call from the source's per-minute and per-day allowance. Both windows are counted
 * in one transaction, so a refused call uses up nothing.
 */
export async function takeSourceQuota(source: Pick<Source, "key" | "ratePerMinute" | "ratePerDay">, now = new Date()): Promise<QuotaResult> {
  const windows = ([
    ["minute", source.ratePerMinute, new Date(Math.floor(now.getTime() / 60_000) * 60_000), 60],
    ["day", source.ratePerDay, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())), 86_400],
  ] as const).filter(([, limit]) => limit != null && limit > 0);
  if (!windows.length) return { ok: true };

  const client = await pool.connect();
  try {
    await utcQuery(client, "BEGIN");
    for (const [window, limit, start, length] of windows) {
      const { rows } = await utcQuery(client,
        `INSERT INTO prospect_source_usage (source_key, "window", window_start, count) VALUES ($1, $2, $3, 1)
         ON CONFLICT (source_key, "window", window_start) DO UPDATE SET count = prospect_source_usage.count + 1
           WHERE prospect_source_usage.count < $4
         RETURNING count`,
        [source.key, window, start, limit],
      );
      if (!rows[0]) {
        await utcQuery(client, "ROLLBACK");
        const retryAfterSeconds = Math.max(1, Math.ceil((start.getTime() + length * 1000 - now.getTime()) / 1000));
        return { ok: false, window, retryAfterSeconds };
      }
    }
    await utcQuery(client, "COMMIT");
    return { ok: true };
  } catch (err) {
    await utcQuery(client, "ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Runs a call to a source within its rate limits (for connectors, PRO-04 / PRO-05). */
export async function withSourceQuota<T>(sourceKey: string, call: () => Promise<T>): Promise<T> {
  const source = await assertSourceUse(sourceKey);
  const quota = await takeSourceQuota(source);
  if (!quota.ok) {
    throw new ProspectPolicyError(429, "rate_limited", `"${source.name}" allows no more calls this ${quota.window}; try again in ${quota.retryAfterSeconds}s`);
  }
  return call();
}

// ── Matrix sign-off ──────────────────────────────────────────────────────────────────

/** Fingerprint of everything that defines the policy; any change makes earlier sign-offs stale. */
export async function matrixVersion(): Promise<string> {
  const [sources, domains] = await Promise.all([
    utcQuery(pool, `SELECT key, name, category, status, access_method, industries, regions, domains, conditions, field_retention, rate_per_minute, rate_per_day, personal_data
                FROM prospect_sources ORDER BY key`),
    utcQuery(pool, `SELECT domain FROM prospect_blocked_domains ORDER BY domain`),
  ]);
  const body = JSON.stringify({ s: sources.rows, d: domains.rows.map((r: any) => r.domain) });
  return crypto.createHash("sha256").update(body).digest("hex").slice(0, 16);
}

export async function policyStatus() {
  const version = await matrixVersion();
  const { rows } = await utcQuery(pool,
    `SELECT DISTINCT ON (role) role, name, matrix_version, note, approved_at FROM prospect_policy_approvals ORDER BY role, approved_at DESC`,
  );
  const approvals = Object.fromEntries(POLICY_ROLES.map((role) => {
    const a = rows.find((r: any) => r.role === role);
    return [role, a ? { name: a.name, note: a.note, approvedAt: a.approved_at, current: a.matrix_version === version } : null];
  }));
  const approved = POLICY_ROLES.every((role) => (approvals as any)[role]?.current);
  return { version, approved, approvals };
}

export async function approvePolicy(role: string, name: string, note: string | null, userId: string | null) {
  if (!(POLICY_ROLES as readonly string[]).includes(role)) throw new ProspectPolicyError(400, "invalid_role", "Role must be business_owner or legal_advisor");
  if (!name.trim()) throw new ProspectPolicyError(400, "name_required", "Enter the name of the person approving");
  await utcQuery(pool,
    `INSERT INTO prospect_policy_approvals (role, name, matrix_version, note, approved_by_user_id) VALUES ($1, $2, $3, $4, $5)`,
    [role, name.trim().slice(0, 200), await matrixVersion(), note?.trim().slice(0, 1000) || null, userId],
  );
  return policyStatus();
}
