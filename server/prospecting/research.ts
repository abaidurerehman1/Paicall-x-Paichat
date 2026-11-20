/**
 * PRO-05: AI web research on public company websites (source "company_websites", web research; only when the admin
 * has allowed it in the source matrix).
 *
 *   Allow-list    a job may only read the websites it was given (each prospect's own site, or domains typed in):
 *                 links to any other site are never followed; blocked domains (PRO-01) are refused.
 *   Politeness    robots.txt is checked before every page for our user agent (PaiCallProspectingBot; an unreadable
 *                 robots.txt means "no"); the source's rate limits (30 / minute, 5,000 / day, shared by all accounts);
 *                 at least PROSPECT_RESEARCH_HOST_DELAY_MS (2 s) between pages of the same site; at most 6 pages a
 *                 site (home, then contact / about / team …); HTML only, 2 MB, 15 s.
 *   Safety        every address (and every redirect) is checked to be public (no internal addresses), and the
 *                 connection is pinned to the checked IP.
 *   Evidence      the AI extracts facts with a confidence, the page and the words it came from; a fact is kept only
 *                 when it is really on that page (shared/web-research.ts verifyFindings). Emails and phones from
 *                 mailto / tel links are found without AI.
 *   Review        facts at or above the job's confidence (80) are added to the prospect at once, each with its page as
 *                 the source URL; lower ones wait in the review queue (accept / reject).
 *   Stop          Stop takes effect at once: the job is marked stopped and the page being read is aborted.
 *   Opt-outs      an opted-out site is never read (typed in: refused at the start; a prospect's: left out; one that
 *                 opts out while the job runs: skipped), and a fact that is itself opted out (an email or phone) is
 *                 never kept, not even for review.
 */
import dns from "dns/promises";
import http from "http";
import https from "https";
import net from "net";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { isPrivateIP } from "../utils/url-validator";
import {
  DEFAULT_MIN_CONFIDENCE, MAX_PAGES_PER_SITE, onDomain, parsePage, pickPages, RESEARCH_FIELDS, ruleFindings, siteDomain, verifyFindings,
  type Finding, type Page,
} from "@shared/web-research";
import { assertSourceUse, blockedDomains, ProspectPolicyError, PROSPECTING_USER_AGENT, type Source } from "./policy";
import { identifiersOfField, matchHashesOf, matchingDomain } from "./identity";
import { captureProspect, ProspectSuppressedError } from "./records";
import { Meter } from "./metering";
import { aiJson, AiUnavailableError } from "./ai";
import { findSuppression } from "./suppression";

const SOURCE_KEY = "company_websites";
const ID = /^[0-9a-f-]{36}$/i;
const MAX_SITES = 50;
const MAX_BYTES = 2 * 1024 * 1024;
const USER_AGENT = `${PROSPECTING_USER_AGENT}/1.0 (+business contact research; opt out: /prospecting/opt-out)`;
const hostDelay = () => Math.max(0, Number(process.env.PROSPECT_RESEARCH_HOST_DELAY_MS ?? 2000));
const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
});

// ── Fetching (public addresses only, pinned, size-capped, abortable) ─────────────────

/** Test-only host overrides ({"acme.test": "127.0.0.1:7840"}); ignored in production. */
function override(host: string): { ip: string; port?: number } | null {
  if (process.env.NODE_ENV === "production" || !process.env.PROSPECT_RESEARCH_HOST_OVERRIDES) return null;
  try {
    const v = JSON.parse(process.env.PROSPECT_RESEARCH_HOST_OVERRIDES)[host];
    if (typeof v !== "string") return null;
    const [ip, port] = v.split(":");
    return { ip, port: port ? Number(port) : undefined };
  } catch { return null; }
}

async function resolvePublic(host: string): Promise<{ ip: string; port?: number }> {
  const o = override(host);
  if (o) return o;
  const ip = net.isIP(host) ? host : (await dns.lookup(host)).address;
  if (isPrivateIP(ip) || /^(localhost|metadata)/i.test(host)) throw new ProspectPolicyError(403, "private_address", `${host} is not a public address`);
  return { ip };
}

interface Fetched { status: number; type: string; body: string; location: string | null }

function pinnedGet(url: URL, target: { ip: string; port?: number }, signal: AbortSignal): Promise<Fetched> {
  return new Promise((resolve, reject) => {
    const tls = url.protocol === "https:";
    const req = (tls ? https : http).request({
      host: target.ip, port: target.port ?? (url.port || (tls ? 443 : 80)), path: `${url.pathname}${url.search}`, method: "GET",
      servername: tls && !net.isIP(url.hostname) ? url.hostname : undefined, timeout: 15_000, signal,
      headers: { Host: url.host, "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1", "Accept-Language": "en" },
    }, (res) => {
      const type = String(res.headers["content-type"] ?? "");
      const location = typeof res.headers.location === "string" ? res.headers.location : null;
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400) { res.resume(); return resolve({ status: res.statusCode, type, body: "", location }); }
      if (!/text\/(html|plain)|application\/xhtml/i.test(type)) { res.resume(); return resolve({ status: res.statusCode ?? 0, type, body: "", location }); }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (c: Buffer) => { size += c.length; if (size > MAX_BYTES) { req.destroy(); return; } chunks.push(c); });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, type, body: Buffer.concat(chunks).toString("utf8"), location }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timed out")));
    req.on("error", reject);
    req.end();
  });
}

/** A fetch() for robots.txt through the same checked path (for assertSourceUse). */
function robotsFetch(signal: AbortSignal): typeof fetch {
  return (async (input: any) => {
    const url = new URL(String(input));
    const r = await pinnedGet(url, await resolvePublic(url.hostname), signal);
    return new Response(r.body, { status: r.status || 500 });
  }) as typeof fetch;
}

// ── Jobs ─────────────────────────────────────────────────────────────────────────────

const controllers = new Map<string, AbortController>();

const view = (r: any) => ({
  id: r.id as string, searchId: r.search_id as string | null, targets: r.targets, minConfidence: r.min_confidence, status: r.status as string,
  progress: r.progress ?? {}, error: r.error, startedAt: r.started_at, finishedAt: r.finished_at, createdAt: r.created_at,
  counts: r.counts ?? {},
});

const COUNTS = `(SELECT coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb) FROM (SELECT status, count(*)::int AS n FROM prospect_research_findings f WHERE f.job_id = j.id GROUP BY 1) x) AS counts`;

export async function listResearchJobs(userId: string, searchId?: string | null) {
  const { rows } = await utcQuery(pool,
    `SELECT j.*, ${COUNTS} FROM prospect_research_jobs j WHERE j.user_id = $1 AND ($2::varchar IS NULL OR j.search_id = $2) ORDER BY j.created_at DESC LIMIT 100`,
    [userId, searchId && ID.test(searchId) ? searchId : null]);
  return rows.map(view);
}

export async function getResearchJob(userId: string, id: string) {
  if (!ID.test(id)) throw new ProspectPolicyError(404, "not_found", "Research job not found");
  const { rows } = await utcQuery(pool, `SELECT j.*, ${COUNTS} FROM prospect_research_jobs j WHERE j.id = $1 AND j.user_id = $2`, [id, userId]);
  if (!rows[0]) throw new ProspectPolicyError(404, "not_found", "Research job not found");
  return view(rows[0]);
}

/** The opt-out covering a value of this field (a website, an email, a phone) for this workspace, if any. */
function optOutOf(userId: string, field: string, value: string) {
  return findSuppression(userId, matchHashesOf(identifiersOfField(field, value)));
}

const optedOutMessage = (domain: string, scope: "workspace" | "platform") =>
  `${domain} opted out of prospecting${scope === "platform" ? " (platform-wide)" : ""}`;

/**
 * Starts research on prospects' own websites (prospectIds) and / or typed-in domains. Only these sites (the
 * allow-list) are read. Fails at once when web research isn't allowed or a site is on the blocked list.
 */
export async function createResearchJob(userId: string, raw: any) {
  await assertSourceUse(SOURCE_KEY);
  const targets: Array<{ domain: string; prospectId: string | null }> = [];
  const ids = (Array.isArray(raw?.prospectIds) ? raw.prospectIds : []).filter((x: unknown) => typeof x === "string" && ID.test(x as string)).slice(0, MAX_SITES);
  if (ids.length) {
    const { rows } = await utcQuery(pool, `SELECT id, fields FROM prospects WHERE user_id = $1 AND id = ANY ($2::varchar[]) AND status <> 'opted_out'`, [userId, ids]);
    for (const p of rows) {
      const d = siteDomain(p.fields?.website ?? "") ?? (p.fields?.email ? siteDomain(p.fields.email) : null);
      if (d && !targets.some((t) => t.domain === d)) targets.push({ domain: d, prospectId: p.id });
    }
  }
  for (const v of (Array.isArray(raw?.domains) ? raw.domains : String(raw?.domains ?? "").split(/[\s,]+/)).slice(0, MAX_SITES)) {
    const d = siteDomain(String(v ?? ""));
    if (d && !targets.some((t) => t.domain === d)) targets.push({ domain: d, prospectId: null });
  }
  // Opted-out sites are never read: one typed in is refused, a prospect's is left out.
  for (const t of [...targets]) {
    const out = await optOutOf(userId, "website", t.domain);
    if (!out) continue;
    if (!t.prospectId) throw new ProspectPolicyError(409, "suppressed", `${optedOutMessage(t.domain, out.scope)}: it can't be researched`);
    targets.splice(targets.indexOf(t), 1);
  }
  if (!targets.length) throw new ProspectPolicyError(400, "no_sites", "Choose prospects that have a website, or enter websites to research");
  if (targets.length > MAX_SITES) throw new ProspectPolicyError(400, "too_many", `At most ${MAX_SITES} websites per job`);
  const blocked = await blockedDomains();
  const hit = targets.find((t) => matchingDomain(t.domain, [...blocked.keys()]));
  if (hit) throw new ProspectPolicyError(403, "domain_blocked", `${hit.domain} is blocked for prospecting: ${blocked.get(matchingDomain(hit.domain, [...blocked.keys()])!)}`);
  const minConfidence = Math.max(50, Math.min(100, Math.round(Number(raw?.minConfidence) || DEFAULT_MIN_CONFIDENCE)));
  const searchId = typeof raw?.searchId === "string" && ID.test(raw.searchId) ? raw.searchId : null;
  const { rows } = await utcQuery(pool,
    `INSERT INTO prospect_research_jobs (user_id, search_id, targets, min_confidence, progress) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [userId, searchId, JSON.stringify(targets), minConfidence, JSON.stringify({ sites: targets.length, done: 0, pages: 0, found: 0, added: 0, toReview: 0, skipped: [] })]);
  return getResearchJob(userId, rows[0].id);
}

/** Stops at once: the job is marked stopped and the page being read is aborted. */
export async function stopResearchJob(userId: string, id: string) {
  const job = await getResearchJob(userId, id);
  if (!["queued", "running"].includes(job.status)) throw new ProspectPolicyError(409, "not_running", "The job isn't running");
  await utcQuery(pool, `UPDATE prospect_research_jobs SET status = 'cancelled', finished_at = now(), updated_at = now() WHERE id = $1`, [id]);
  controllers.get(id)?.abort();
  return getResearchJob(userId, id);
}

async function stopped(id: string) {
  const { rows } = await utcQuery(pool, `SELECT status FROM prospect_research_jobs WHERE id = $1`, [id]);
  return rows[0]?.status !== "running";
}

const EXTRACT = `You extract business contact facts about a company from pages of its own website. Answer JSON only:
{"findings":[{"field":"company|email|phone|name|title|address|city|country|industry","value":"...","confidence":0-100,"url":"the page it is on","quote":"the exact words on that page"}]}
Rules: only facts written on the pages; copy values exactly; "name" and "title" only for a named person with a business role at the company
(e.g. owner, director, sales manager); business contact details only (no private social media); confidence below 60 when unsure. At most 15 findings.`;

async function readSite(job: any, target: { domain: string; prospectId: string | null }, source: Source, meter: Meter, signal: AbortSignal, progress: any): Promise<Page[]> {
  const pages: Page[] = [];
  const seen = new Set<string>();
  // The site's scheme: https, or http when the site has no https at all.
  let scheme: "https" | "http" | null = null;
  for (const s of ["https", "http"] as const) {
    try {
      await pinnedGet(new URL(`${s}://${target.domain}/robots.txt`), await resolvePublic(target.domain), signal);
      scheme = s;
      break;
    } catch (e) {
      if (e instanceof ProspectPolicyError) { progress.skipped.push({ url: target.domain, reason: e.message }); return pages; }
      if (signal.aborted) return pages;
    }
  }
  if (!scheme) { progress.skipped.push({ url: target.domain, reason: "the website could not be reached" }); return pages; }
  const queue = [`${scheme}://${target.domain}/`];
  let last = 0;
  while (queue.length && pages.length < MAX_PAGES_PER_SITE) {
    if (signal.aborted || (await stopped(job.id))) break;
    let url = new URL(queue.shift()!);
    for (let redirects = 0; redirects <= 3; redirects++) {
      const host = url.hostname.toLowerCase().replace(/^www\./, "");
      if (!onDomain(host, target.domain)) { progress.skipped.push({ url: url.toString(), reason: "outside the allowed site" }); break; }
      const key = url.toString().replace(/\/$/, "");
      if (seen.has(key)) break;
      seen.add(key);
      try {
        await assertSourceUse(SOURCE_KEY, url.toString(), { fetchImpl: robotsFetch(signal) }); // blocked domains + robots.txt
      } catch (e) {
        if (e instanceof ProspectPolicyError) { progress.skipped.push({ url: url.toString(), reason: e.message }); break; }
        throw e;
      }
      const wait = last + hostDelay() - Date.now();
      if (wait > 0) await sleep(wait, signal);
      if (signal.aborted) break;
      await meter.beforeCall();
      last = Date.now();
      let r: Fetched;
      try {
        r = await pinnedGet(url, await resolvePublic(url.hostname), signal);
      } catch (e: any) {
        if (signal.aborted) break;
        progress.skipped.push({ url: url.toString(), reason: e instanceof ProspectPolicyError ? e.message : `could not be read (${String(e?.message ?? e).slice(0, 80)})` });
        break;
      }
      progress.pages++;
      if (r.location && r.status >= 300 && r.status < 400) { url = new URL(r.location, url); continue; }
      if (r.status >= 200 && r.status < 300 && r.body) {
        const page = parsePage(r.body, url.toString());
        pages.push(page);
        if (pages.length === 1) for (const u of pickPages(page, target.domain)) if (!seen.has(u.replace(/\/$/, ""))) queue.push(u);
      } else progress.skipped.push({ url: url.toString(), reason: r.body === "" && r.status < 300 ? `not a web page (${r.type || "unknown type"})` : `HTTP ${r.status}` });
      break;
    }
  }
  return pages;
}

async function extract(pages: Page[], domain: string): Promise<Finding[]> {
  const found = new Map<string, Finding>();
  const add = (f: Finding) => { const k = `${f.field}:${f.value.toLowerCase()}`; const p = found.get(k); if (!p || p.confidence < f.confidence) found.set(k, f); };
  ruleFindings(pages, domain).forEach(add);
  try {
    const j = await aiJson(EXTRACT, { site: domain, pages: pages.map((p) => ({ url: p.url, title: p.title, text: p.text.slice(0, 6000) })) },
      { model: process.env.PROSPECT_RESEARCH_MODEL || "gpt-4o-mini", maxTokens: 1500, temperature: 0, timeoutMs: 45_000 });
    verifyFindings(j.findings, pages).forEach(add);
  } catch (e) {
    if (!(e instanceof AiUnavailableError)) console.warn("[Prospect research] extraction failed:", (e as any)?.message ?? e);
  }
  // Emails only on the company's own domain (an agency's or a web designer's address isn't theirs).
  return [...found.values()].filter((f) => f.field !== "email" || onDomain(f.value.split("@")[1] ?? "", domain)).filter((f) => (RESEARCH_FIELDS as readonly string[]).includes(f.field));
}

async function storeFinding(job: any, prospectId: string | null, domain: string, f: Finding, status: string) {
  await utcQuery(pool,
    `INSERT INTO prospect_research_findings (job_id, user_id, prospect_id, domain, field, value, confidence, source_url, quote, status, decided_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $10 = 'pending' THEN NULL ELSE now() END)`,
    [job.id, job.user_id, prospectId, domain, f.field, f.value, f.confidence, f.url, f.quote.slice(0, 300), status]);
}

/** Adds one finding to the prospect, with its page as the source URL (the policy applies: opted out → refused). */
async function apply(userId: string, prospectId: string, f: Finding, source: Source): Promise<"added" | "refused"> {
  try {
    await captureProspect(userId, { sourceKey: SOURCE_KEY, sourceUrl: f.url, kind: "company", fields: { [f.field]: f.value }, intoProspectId: prospectId }, { source });
    return "added";
  } catch (e) {
    if (e instanceof ProspectSuppressedError || e instanceof ProspectPolicyError) return "refused";
    throw e;
  }
}

export async function executeResearchJob(job: any) {
  const { withUsageUser } = await import("../usage/context");
  return withUsageUser(job.user_id, () => executeResearchJobFor(job));
}

async function executeResearchJobFor(job: any) {
  const controller = new AbortController();
  controllers.set(job.id, controller);
  const progress = { sites: job.targets.length, done: 0, pages: 0, found: 0, added: 0, toReview: 0, skipped: [] as Array<{ url: string; reason: string }>, ...(job.progress ?? {}) };
  progress.skipped = [];
  const save = () => utcQuery(pool, `UPDATE prospect_research_jobs SET progress = $2, updated_at = now() WHERE id = $1 AND status = 'running'`,
    [job.id, JSON.stringify({ ...progress, skipped: progress.skipped.slice(-50) })]);
  let error: string | null = null;
  let meter: Meter | null = null;
  try {
    const source = await assertSourceUse(SOURCE_KEY);
    meter = new Meter(job.user_id, source, "research", job.search_id);
    for (const target of job.targets as Array<{ domain: string; prospectId: string | null }>) {
      if (controller.signal.aborted || (await stopped(job.id))) break;
      const siteOptOut = await optOutOf(job.user_id, "website", target.domain); // it may have opted out since the job started
      if (siteOptOut) {
        progress.skipped.push({ url: target.domain, reason: optedOutMessage(target.domain, siteOptOut.scope) });
        progress.done++;
        await save();
        continue;
      }
      const pages = await readSite(job, target, source, meter, controller.signal, progress);
      if (controller.signal.aborted) break;
      if (pages.length) {
        // An opted-out email or phone is never kept, not even for review.
        const findings: Finding[] = [];
        for (const f of await extract(pages, target.domain)) if (!(await optOutOf(job.user_id, f.field, f.value))) findings.push(f);
        progress.found += findings.length;
        let prospectId = target.prospectId;
        if (!prospectId) {
          // A typed-in site becomes a prospect (its website, from its own home page).
          const company = findings.filter((f) => f.field === "company").sort((a, b) => b.confidence - a.confidence)[0];
          try {
            const r = await captureProspect(job.user_id, {
              sourceKey: SOURCE_KEY, sourceUrl: pages[0].url, sourceRecordId: target.domain, kind: "company", searchId: job.search_id,
              fields: { website: target.domain, ...(company && company.confidence >= job.min_confidence ? { company: company.value } : {}) },
            }, { source });
            prospectId = r.prospectId;
          } catch (e) {
            if (!(e instanceof ProspectPolicyError)) throw e;
            progress.skipped.push({ url: pages[0].url, reason: e.message });
          }
        }
        // Without a prospect (it couldn't be created) the facts have nowhere to go, so none wait for review.
        for (const f of prospectId ? findings : []) {
          const status = f.confidence >= job.min_confidence ? await apply(job.user_id, prospectId!, f, source) : "pending";
          if (status === "added") progress.added++;
          if (status === "pending") progress.toReview++;
          await storeFinding(job, prospectId, target.domain, f, status);
        }
      }
      progress.done++;
      await meter.flush(false);
      await save();
    }
  } catch (e: any) {
    error = e instanceof ProspectPolicyError ? e.message : "Unexpected error";
    if (!(e instanceof ProspectPolicyError)) console.error(`[Prospect research] job ${job.id}:`, e);
  } finally {
    controllers.delete(job.id);
    if (meter) await meter.flush(true).catch(() => {});
  }
  const { rows } = await utcQuery(pool,
    `UPDATE prospect_research_jobs SET status = $2, progress = $3, error = $4, finished_at = now(), updated_at = now() WHERE id = $1 AND status = 'running' RETURNING id`,
    [job.id, error ? "failed" : "completed", JSON.stringify({ ...progress, skipped: progress.skipped.slice(-50) }), error]);
  if (rows[0]) {
    const { NotificationService } = await import("../services/notification-service");
    await NotificationService.create({
      userId: job.user_id, type: "prospect_search", title: error ? "Web research stopped with an error" : "Web research finished",
      message: error ?? `${progress.done} site(s), ${progress.pages} page(s): ${progress.added} fact(s) added, ${progress.toReview} to review`,
      link: job.search_id ? `/app/prospecting/searches/${job.search_id}?tab=research` : "/app/prospecting?tab=research",
    }).catch(() => {});
  } else {
    await utcQuery(pool, `UPDATE prospect_research_jobs SET progress = $2 WHERE id = $1`, [job.id, JSON.stringify({ ...progress, skipped: progress.skipped.slice(-50) })]);
  }
}

export async function runResearchJob(): Promise<number> {
  await utcQuery(pool, `UPDATE prospect_research_jobs SET status = 'queued' WHERE status = 'running' AND updated_at < now() - interval '15 minutes'`);
  const { rows } = await utcQuery(pool,
    `UPDATE prospect_research_jobs SET status = 'running', started_at = coalesce(started_at, now()), updated_at = now()
     WHERE id = (SELECT id FROM prospect_research_jobs WHERE status = 'queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
  if (!rows[0]) return 0;
  await executeResearchJob(rows[0]);
  return 1;
}

let started = false;
export function startResearchJobs() {
  if (started) return;
  started = true;
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    runResearchJob().catch((e) => console.error("[Prospect research]", e?.message ?? e)).finally(() => { busy = false; });
  }, Number(process.env.PROSPECT_RESEARCH_JOB_MS) || 3000).unref();
}

// ── Review queue ─────────────────────────────────────────────────────────────────────

export async function listFindings(userId: string, q: { status?: unknown; jobId?: unknown; searchId?: unknown }) {
  const status = typeof q.status === "string" && ["pending", "added", "accepted", "rejected", "refused"].includes(q.status) ? q.status : null;
  const jobId = typeof q.jobId === "string" && ID.test(q.jobId) ? q.jobId : null;
  const searchId = typeof q.searchId === "string" && ID.test(q.searchId) ? q.searchId : null;
  const { rows } = await utcQuery(pool,
    `SELECT f.*, p.display_name FROM prospect_research_findings f JOIN prospect_research_jobs j ON j.id = f.job_id LEFT JOIN prospects p ON p.id = f.prospect_id
     WHERE f.user_id = $1 AND ($2::text IS NULL OR f.status = $2) AND ($3::varchar IS NULL OR f.job_id = $3) AND ($4::varchar IS NULL OR j.search_id = $4)
     ORDER BY (f.status = 'pending') DESC, f.created_at DESC LIMIT 500`, [userId, status, jobId, searchId]);
  return rows.map((f: any) => ({
    id: f.id, jobId: f.job_id, prospectId: f.prospect_id, prospectName: f.display_name, domain: f.domain, field: f.field, value: f.value,
    confidence: f.confidence, sourceUrl: f.source_url, quote: f.quote, status: f.status, createdAt: f.created_at, decidedAt: f.decided_at,
  }));
}

/** Accept (added to the prospect with its page as the source) or reject findings waiting for review. */
export async function decideFindings(userId: string, ids: unknown, decision: unknown) {
  if (decision !== "accept" && decision !== "reject") throw new ProspectPolicyError(400, "invalid", "Decide accept or reject");
  const list = (Array.isArray(ids) ? ids : []).filter((x): x is string => typeof x === "string" && ID.test(x)).slice(0, 500);
  const { rows } = await utcQuery(pool, `SELECT * FROM prospect_research_findings WHERE user_id = $1 AND id = ANY ($2::varchar[]) AND status = 'pending'`, [userId, list]);
  const source = decision === "accept" ? await assertSourceUse(SOURCE_KEY) : null;
  let done = 0, refused = 0;
  for (const f of rows) {
    let status = "rejected";
    if (decision === "accept") {
      status = f.prospect_id ? await apply(userId, f.prospect_id, { field: f.field, value: f.value, confidence: f.confidence, url: f.source_url, quote: f.quote ?? "" }, source!) : "refused";
      if (status === "added") status = "accepted";
    }
    if (status === "refused") refused++; else done++;
    await utcQuery(pool, `UPDATE prospect_research_findings SET status = $2, decided_at = now() WHERE id = $1`, [f.id, status]);
  }
  return { done, refused };
}
