/**
 * CMP-01: a workspace's sending domain. Setup wizard:
 *   1. add the domain → the provider returns its SPF / DKIM / MX records; we add DMARC and the
 *      tracking-domain CNAME;
 *   2. the owner publishes them at their DNS host;
 *   3. "Check" asks the provider to verify and looks every record up in DNS ourselves, so each
 *      one shows found / missing / different.
 * A domain can send once the provider has verified it and DMARC is published (Gmail and Yahoo
 * require DMARC for bulk senders).
 *
 * Sending pace: a per-minute throttle per domain, and a warm-up schedule that raises the daily
 * cap over the first two weeks after verification.
 */
import dns from "dns";
import fs from "fs";
import { pool } from "../db";
import { getDomain as appBaseUrl } from "../utils/domain";
import { utcQuery } from "../utils/utc-query";
import { bulkProvider, ProviderError, type ProviderRecord } from "./provider";

export class DomainError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type DnsRecord = {
  purpose: "spf" | "dkim" | "mx" | "dmarc" | "tracking" | "other";
  type: string;
  name: string; // fully qualified
  value: string;
  priority?: number;
  required: boolean;
  status: "pending" | "ok" | "missing" | "mismatch";
  found?: string[];
};

// ── DNS lookups (overridable in development / tests) ─────────────────────────────────

type Resolver = {
  txt(name: string): Promise<string[]>;
  mx(name: string): Promise<{ exchange: string; priority: number }[]>;
  cname(name: string): Promise<string[]>;
};

const systemResolver: Resolver = {
  async txt(name) { return (await dns.promises.resolveTxt(name)).map((parts) => parts.join("")); },
  async mx(name) { return dns.promises.resolveMx(name); },
  async cname(name) { return dns.promises.resolveCname(name); },
};

/**
 * BULK_EMAIL_DNS_OVERRIDES (development only): a JSON file { "<name>": { "TXT": [...], "MX": [...], "CNAME": [...] } }
 * answered instead of real DNS, so the wizard can be tried without owning the domain.
 */
function overrideResolver(file: string): Resolver {
  const read = () => JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Record<string, any[]>>;
  const get = (name: string, type: string) => {
    const hit = read()[name.toLowerCase()]?.[type];
    if (!hit) throw Object.assign(new Error("ENODATA"), { code: "ENODATA" });
    return hit;
  };
  return {
    async txt(name) { return get(name, "TXT"); },
    async mx(name) { return get(name, "MX").map((e: any) => (typeof e === "string" ? { exchange: e, priority: 10 } : e)); },
    async cname(name) { return get(name, "CNAME"); },
  };
}

export function resolver(): Resolver {
  const file = process.env.BULK_EMAIL_DNS_OVERRIDES;
  return file && process.env.NODE_ENV !== "production" ? overrideResolver(file) : systemResolver;
}

const clean = (v: string) => v.replace(/^"+|"+$/g, "").replace(/\s+/g, "").replace(/\.$/, "").toLowerCase();

/** Looks a record up and says whether DNS has it. Lookup failures count as missing. */
export async function checkRecord(r: DnsRecord, dnsr: Resolver = resolver()): Promise<DnsRecord> {
  try {
    if (r.type === "TXT") {
      const values = await dnsr.txt(r.name);
      let ok: boolean;
      if (r.purpose === "dmarc") ok = values.some((v) => /^v=dmarc1/i.test(v.trim()));
      else if (r.purpose === "spf") {
        const want = /include:([^\s"]+)/i.exec(r.value)?.[1]?.toLowerCase();
        ok = values.some((v) => /^v=spf1/i.test(v.trim()) && (!want || v.toLowerCase().includes(`include:${want}`)));
      } else ok = values.some((v) => clean(v) === clean(r.value));
      return { ...r, status: ok ? "ok" : values.length ? "mismatch" : "missing", found: values.slice(0, 5) };
    }
    if (r.type === "MX") {
      const values = await dnsr.mx(r.name);
      const ok = values.some((m) => clean(m.exchange) === clean(r.value));
      return { ...r, status: ok ? "ok" : values.length ? "mismatch" : "missing", found: values.map((m) => `${m.priority} ${m.exchange}`).slice(0, 5) };
    }
    if (r.type === "CNAME") {
      const values = await dnsr.cname(r.name);
      const ok = values.some((v) => clean(v) === clean(r.value));
      return { ...r, status: ok ? "ok" : values.length ? "mismatch" : "missing", found: values.slice(0, 5) };
    }
    return { ...r, status: "pending" };
  } catch {
    return { ...r, status: "missing", found: [] };
  }
}

// ── Domains ──────────────────────────────────────────────────────────────────────────

export function normalizeSendingDomain(raw: string): string | null {
  const d = String(raw ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").split("/")[0].replace(/^www\./, "").replace(/\.$/, "");
  return /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d) ? d : null;
}

function fqdn(name: string, domain: string): string {
  const n = name.trim().replace(/\.$/, "").toLowerCase();
  if (!n || n === "@") return domain;
  return n === domain || n.endsWith(`.${domain}`) ? n : `${n}.${domain}`;
}

function appHost(): string {
  return appBaseUrl().replace(/^https?:\/\//, "").split("/")[0].split(":")[0];
}

/** Records for a domain: the provider's, plus DMARC and the tracking CNAME. */
export function buildRecords(domain: string, providerRecords: ProviderRecord[], trackingSubdomain: string | null): DnsRecord[] {
  const records: DnsRecord[] = providerRecords.map((r) => ({
    purpose: r.purpose === "other" && r.type === "TXT" && /^v=spf1/i.test(r.value) ? "spf" : r.purpose,
    type: r.type, name: fqdn(r.name, domain), value: r.value, priority: r.priority, required: true, status: "pending",
  }));
  records.push({
    purpose: "dmarc", type: "TXT", name: `_dmarc.${domain}`, value: `v=DMARC1; p=none; rua=mailto:dmarc-reports@${domain}; adkim=r; aspf=r`,
    required: true, status: "pending",
  });
  if (trackingSubdomain) {
    records.push({ purpose: "tracking", type: "CNAME", name: `${trackingSubdomain}.${domain}`, value: appHost(), required: false, status: "pending" });
  }
  return records;
}

function domainRow(r: any) {
  return {
    id: r.id, domain: r.domain, provider: r.provider, status: r.status, records: r.records as DnsRecord[], trackingSubdomain: r.tracking_subdomain,
    sharedWithPlatform: !!r.provider_domain_shared,
    fromName: r.from_name, fromLocalPart: r.from_local_part, fromAddress: `${r.from_local_part}@${r.domain}`, maxPerMinute: r.max_per_minute,
    lastCheckedAt: r.last_checked_at, verifiedAt: r.verified_at, createdAt: r.created_at, warmup: warmupState(r.verified_at),
  };
}
export type SendingDomain = ReturnType<typeof domainRow>;

export async function listDomains(userId: string): Promise<SendingDomain[]> {
  const { rows } = await utcQuery(pool, `SELECT * FROM email_sending_domains WHERE user_id = $1 ORDER BY created_at`, [userId]);
  return rows.map(domainRow);
}

export async function getDomain(userId: string, id: string): Promise<SendingDomain> {
  const { rows } = await utcQuery(pool, `SELECT * FROM email_sending_domains WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new DomainError(404, "Sending domain not found");
  return domainRow(rows[0]);
}

/** The workspace's verified domain to send from (the named one, or the first verified). */
export async function sendingDomainFor(userId: string, id?: string | null): Promise<SendingDomain | null> {
  const { rows } = await utcQuery(pool,
    `SELECT * FROM email_sending_domains WHERE user_id = $1 AND status = 'verified' AND ($2::varchar IS NULL OR id = $2) ORDER BY verified_at LIMIT 1`,
    [userId, id ?? null]);
  return rows[0] ? domainRow(rows[0]) : null;
}

const LOCAL_PART = /^[a-z0-9](?:[a-z0-9._+-]{0,62}[a-z0-9])?$/i;

export async function addDomain(
  userId: string,
  input: { domain: string; fromName?: string | null; fromLocalPart?: string | null; trackingSubdomain?: string | null },
  dnsr?: Resolver,
) {
  const domain = normalizeSendingDomain(input.domain);
  if (!domain) throw new DomainError(400, "Enter a domain you own, such as mail.yourcompany.com");
  const local = (input.fromLocalPart || "hello").trim().toLowerCase();
  if (!LOCAL_PART.test(local)) throw new DomainError(400, "The sender name before @ may use letters, digits, dot, dash, plus and underscore");
  const tracking = input.trackingSubdomain === null ? null : (input.trackingSubdomain || "links").trim().toLowerCase();
  if (tracking && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(tracking)) throw new DomainError(400, "The tracking subdomain may use letters, digits and dashes");
  const taken = await utcQuery(pool, `SELECT user_id FROM email_sending_domains WHERE domain = $1`, [domain]);
  if (taken.rows[0]) throw new DomainError(409, taken.rows[0].user_id === userId ? "This domain is already added" : "This domain is used by another account");

  const provider = bulkProvider();
  if (!provider.configured()) throw new DomainError(503, "Bulk email is not set up on this platform yet (BULK_EMAIL_API_KEY)");
  const providerDomain = await reuseOrCreateProviderDomain(userId, domain);
  const records = buildRecords(domain, providerDomain.records, tracking);
  const { rows } = await utcQuery(pool,
    `INSERT INTO email_sending_domains
       (user_id, domain, provider, provider_domain_id, provider_domain_shared, status, records, tracking_subdomain, from_name, from_local_part)
     VALUES ($1, $2, $3, $4, $5, 'pending', $6::jsonb, $7, $8, $9) RETURNING *`,
    [userId, domain, provider.name, providerDomain.id, providerDomain.shared, JSON.stringify(records), tracking,
      input.fromName?.trim().slice(0, 100) || null, local],
  );
  const added = domainRow(rows[0]);
  // A reused domain is usually verified already: check it now, so it shows Verified right away.
  if (providerDomain.shared) {
    try {
      return await checkDomain(userId, added.id, dnsr);
    } catch (err) {
      console.warn(`[Bulk email] first check of reused domain ${domain} failed: ${(err as Error).message}`);
    }
  }
  return added;
}

/**
 * The provider domain to use for a new sending domain. When the domain already exists in the
 * platform's provider account (for example the domain system email is sent from), it is reused
 * instead of created again — the provider would refuse a second copy. Only a platform admin may
 * reuse one: anyone else would get a domain they never proved they own (adding it normally makes
 * them publish its DNS records).
 */
async function reuseOrCreateProviderDomain(userId: string, domain: string): Promise<{ id: string; records: ProviderRecord[]; shared: boolean }> {
  const provider = bulkProvider();
  try {
    const existing = await provider.findDomain(domain);
    if (existing) {
      if (!(await isPlatformAdmin(userId))) {
        throw new DomainError(409,
          `${domain} is already set up in the platform's email account, so it can't be added here. Use a subdomain instead, such as mail.${domain}.`);
      }
      return { id: existing.id, records: existing.records, shared: true };
    }
    const created = await provider.createDomain(domain);
    return { id: created.id, records: created.records, shared: false };
  } catch (err) {
    if (err instanceof ProviderError) throw new DomainError(err.status === 409 || err.status === 422 ? 409 : 502, `The email provider refused the domain: ${err.message}`);
    throw err;
  }
}

async function isPlatformAdmin(userId: string): Promise<boolean> {
  const { rows } = await utcQuery(pool, `SELECT role FROM users WHERE id = $1`, [userId]);
  return rows[0]?.role === "admin";
}

/**
 * Asks the provider to verify, then checks every record in DNS. Verified when the provider has
 * verified the domain and DMARC is published.
 */
export async function checkDomain(userId: string, id: string, dnsr: Resolver = resolver()) {
  const { rows } = await utcQuery(pool, `SELECT * FROM email_sending_domains WHERE id = $1 AND user_id = $2`, [id, userId]);
  const row = rows[0];
  if (!row) throw new DomainError(404, "Sending domain not found");
  const provider = bulkProvider();
  let providerStatus: "pending" | "verified" | "failed" = "pending";
  let providerRecords: ProviderRecord[] | null = null;
  try {
    await provider.verifyDomain(row.provider_domain_id);
    const pd = await provider.getDomain(row.provider_domain_id);
    providerStatus = pd.status;
    providerRecords = pd.records;
  } catch (err) {
    if (!(err instanceof ProviderError)) throw err;
    console.warn(`[Bulk email] provider check of ${row.domain} failed: ${err.message}`);
  }
  // Keep our list in step with the provider's (it can rotate DKIM keys), then look each up.
  const base: DnsRecord[] = providerRecords
    ? buildRecords(row.domain, providerRecords, row.tracking_subdomain)
    : (row.records as DnsRecord[]);
  const checked = await Promise.all(base.map((r) => checkRecord(r, dnsr)));
  const dmarcOk = checked.some((r) => r.purpose === "dmarc" && r.status === "ok");
  const status = providerStatus === "verified" && dmarcOk ? "verified" : providerStatus === "failed" ? "failed" : "pending";
  const { rows: updated } = await utcQuery(pool,
    `UPDATE email_sending_domains SET records = $2::jsonb, status = $3, last_checked_at = now(),
       verified_at = CASE WHEN $3 = 'verified' THEN coalesce(verified_at, now()) ELSE NULL END
     WHERE id = $1 RETURNING *`,
    [id, JSON.stringify(checked), status],
  );
  return { ...domainRow(updated[0]), providerStatus };
}

export async function updateDomain(userId: string, id: string, input: { fromName?: string | null; fromLocalPart?: string; maxPerMinute?: number }) {
  const d = await getDomain(userId, id);
  const local = input.fromLocalPart !== undefined ? input.fromLocalPart.trim().toLowerCase() : d.fromLocalPart;
  if (!LOCAL_PART.test(local)) throw new DomainError(400, "The sender name before @ may use letters, digits, dot, dash, plus and underscore");
  const perMinute = input.maxPerMinute !== undefined ? Math.floor(Number(input.maxPerMinute)) : d.maxPerMinute;
  if (!(perMinute >= 1 && perMinute <= 600)) throw new DomainError(400, "Sends per minute must be between 1 and 600");
  const fromName = input.fromName !== undefined ? input.fromName?.trim().slice(0, 100) || null : d.fromName;
  const { rows } = await utcQuery(pool,
    `UPDATE email_sending_domains SET from_name = $2, from_local_part = $3, max_per_minute = $4 WHERE id = $1 RETURNING *`,
    [id, fromName, local, perMinute]);
  return domainRow(rows[0]);
}

export async function deleteDomain(userId: string, id: string) {
  const { rows } = await utcQuery(pool,
    `SELECT provider_domain_id, provider_domain_shared FROM email_sending_domains WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new DomainError(404, "Sending domain not found");
  try {
    // A reused domain belongs to the platform (e.g. system email): only our record of it is removed.
    if (rows[0].provider_domain_id && !rows[0].provider_domain_shared) await bulkProvider().deleteDomain(rows[0].provider_domain_id);
  } catch (err) {
    if (!(err instanceof ProviderError) || err.status !== 404) console.warn(`[Bulk email] provider delete failed: ${(err as Error).message}`);
  }
  await utcQuery(pool, `DELETE FROM email_sending_domains WHERE id = $1`, [id]);
}

// ── Warm-up and throttling ───────────────────────────────────────────────────────────

/** Daily caps for the first days after verification; after that, no warm-up cap. */
export const WARMUP_SCHEDULE = [50, 100, 200, 400, 800, 1500, 3000, 5000, 8000, 12000, 18000, 25000, 35000, 50000];

export function warmupState(verifiedAt: Date | string | null, now = new Date()) {
  if (!verifiedAt) return { day: 0, dailyCap: 0, finished: false };
  const day = Math.floor((now.getTime() - new Date(verifiedAt).getTime()) / 86_400_000) + 1;
  const cap = WARMUP_SCHEDULE[day - 1];
  return { day, dailyCap: cap ?? null, finished: cap === undefined };
}

export type DomainQuota = { ok: true } | { ok: false; window: "minute" | "day"; retryAfterSeconds: number };

/** Takes one send from the domain's per-minute throttle and warm-up daily cap. A refusal uses nothing. */
export async function takeDomainQuota(domain: Pick<SendingDomain, "id" | "maxPerMinute" | "verifiedAt">, now = new Date()): Promise<DomainQuota> {
  const warm = warmupState(domain.verifiedAt, now);
  const windows = ([
    ["minute", domain.maxPerMinute, new Date(Math.floor(now.getTime() / 60_000) * 60_000), 60],
    ["day", warm.dailyCap, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())), 86_400],
  ] as const).filter(([, limit]) => limit != null && limit > 0);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [window, limit, start, length] of windows) {
      const { rows } = await utcQuery(client,
        `INSERT INTO email_domain_usage (domain_id, "window", window_start, count) VALUES ($1, $2, $3, 1)
         ON CONFLICT (domain_id, "window", window_start) DO UPDATE SET count = email_domain_usage.count + 1
           WHERE email_domain_usage.count < $4
         RETURNING count`,
        [domain.id, window, start, limit]);
      if (!rows[0]) {
        await client.query("ROLLBACK");
        return { ok: false, window, retryAfterSeconds: Math.max(1, Math.ceil((start.getTime() + length * 1000 - now.getTime()) / 1000)) };
      }
    }
    await client.query("COMMIT");
    return { ok: true };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Sends today per domain, for the wizard's warm-up panel. */
export async function sentToday(domainId: string): Promise<number> {
  const { rows } = await utcQuery(pool,
    `SELECT count FROM email_domain_usage WHERE domain_id = $1 AND "window" = 'day' AND window_start = date_trunc('day', now() AT TIME ZONE 'UTC')`,
    [domainId]);
  return rows[0]?.count ?? 0;
}
