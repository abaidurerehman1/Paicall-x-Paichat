/**
 * PRO-02 / PRO-03 / PRO-04: prospecting searches.
 *
 *   interpretBrief   the brief in plain words → criteria (AI, checked against and completed by the rules in
 *                    shared/prospecting.ts; the rules alone when the AI is unavailable), the offer, and the sources
 *                    that fit (only allowed and connected ones can be chosen). Nothing is saved yet.
 *   createSearch     saves the confirmed (and possibly edited) criteria and sources; `run` queues it.
 *   the job          runs queued searches one source at a time: pages from the connector are captured into the
 *                    prospect database (de-duplicated, policy applied) and attached to the search; progress per source;
 *                    every call metered (rate limits, credits). A restart re-queues an interrupted search.
 *   generateDraft    the AI's draft campaign for the search (agent and script, proposal, sequence copy, channels,
 *                    daily volume); editable; createCampaignFromDraft turns it into a prospect campaign (PRO-06).
 *   enrich / live    Find emails (B2B provider) for a company; a Google place's live details (shown, never stored).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import {
  chooseSources, describeCriteria, draftSteps, fallbackDraft, joinAreasWithCity, normalizeCriteria, normalizeDraft, parseBriefRules,
  type BriefIntent, type ProspectCriteria, type ProspectDraft,
} from "@shared/prospecting";
import { assertSourceUse, getSource, ProspectPolicyError, sourceApiKey } from "./policy";
import { captureProspect, ProspectSuppressedError, importProspectFile, PLACEHOLDER_NAME_SQL } from "./records";
import { Meter } from "./metering";
import { connectorFor, sourceAvailability } from "./connectors";
import { meteredRequest, type ConnectorContext } from "./connectors/http";
import { placeDetails, placeName } from "./connectors/google-places";
import { domainSearch } from "./connectors/hunter";
import { aiJson, AiUnavailableError } from "./ai";
import { normalizeDomain } from "./identity";

const ID = /^[0-9a-f-]{36}$/i;
const BRIEF_MODEL = () => process.env.PROSPECT_BRIEF_MODEL || "gpt-4o-mini";

type Stored = { intent: BriefIntent; draft: ProspectDraft | null; draftBy?: "ai" | "rules" | null };

function view(r: any) {
  const criteria = normalizeCriteria(r.criteria);
  const stored = (r.draft ?? {}) as Partial<Stored>;
  return {
    id: r.id as string, name: r.name as string, brief: r.brief as string | null, criteria, description: describeCriteria(criteria),
    intent: stored.intent ?? { offer: null, objective: null }, draft: stored.draft ?? null, draftBy: stored.draftBy ?? null,
    sourceKeys: r.source_keys as string[], status: r.status as string, progress: r.progress ?? {}, error: r.error,
    startedAt: r.started_at, finishedAt: r.finished_at, createdAt: r.created_at, updatedAt: r.updated_at,
    counts: (r.counts ?? {}) as Record<string, number>, total: Object.values((r.counts ?? {}) as Record<string, number>).reduce((a, b) => a + b, 0),
  };
}

const COUNTS = `(SELECT coalesce(jsonb_object_agg(x.status, x.n), '{}'::jsonb) FROM (
   SELECT p.status, count(*)::int AS n FROM prospect_search_members m JOIN prospects p ON p.id = m.prospect_id WHERE m.search_id = s.id GROUP BY 1) x) AS counts`;

async function row(userId: string, id: string) {
  if (!ID.test(id)) throw new ProspectPolicyError(404, "not_found", "Search not found");
  const { rows } = await utcQuery(pool, `SELECT s.*, ${COUNTS} FROM prospect_searches s WHERE s.id = $1 AND s.user_id = $2`, [id, userId]);
  if (!rows[0]) throw new ProspectPolicyError(404, "not_found", "Search not found");
  return rows[0];
}

export async function listSearches(userId: string) {
  const { rows } = await utcQuery(pool, `SELECT s.*, ${COUNTS} FROM prospect_searches s WHERE s.user_id = $1 ORDER BY s.created_at DESC LIMIT 200`, [userId]);
  return rows.map(view);
}

export async function getSearch(userId: string, id: string) {
  const r = await row(userId, id);
  const [campaigns, usage] = await Promise.all([
    utcQuery(pool,
      `SELECT c.id, c.name, c.status, c.daily_cap, c.enrolled, c.created_at FROM messaging_campaigns c WHERE c.user_id = $1 AND c.prospect_search_id = $2 ORDER BY c.created_at DESC`,
      [userId, id]),
    utcQuery(pool,
      `SELECT u.source_key, s.name AS source_name, u.action, sum(u.calls)::int AS calls, sum(u.results)::int AS results, sum(u.credits)::int AS credits
       FROM prospect_usage u JOIN prospect_sources s ON s.key = u.source_key WHERE u.user_id = $1 AND u.search_id = $2 GROUP BY 1, 2, 3 ORDER BY 1`,
      [userId, id]),
  ]);
  return {
    ...view(r),
    campaigns: campaigns.rows.map((c: any) => ({ id: c.id, name: c.name, status: c.status, dailyCap: c.daily_cap, enrolled: c.enrolled, createdAt: c.created_at })),
    usage: usage.rows.map((u: any) => ({ sourceKey: u.source_key, sourceName: u.source_name, action: u.action, calls: u.calls, results: u.results, credits: u.credits })),
  };
}

// ── Sources a workspace may search ───────────────────────────────────────────────────

/** Allowed sources with whether they are connected (workspaces never see sources that aren't allowed). */
export async function searchableSources() {
  return (await sourceAvailability()).filter((s) => s.status === "allowed").map((s) => ({
    key: s.key, name: s.name, category: s.category, regions: s.regions, conditions: s.conditions,
    available: s.key === "user_import" || (s.searchable && s.configured), connected: s.configured,
    creditsPerCall: s.creditsPerCall, creditsPerResult: s.creditsPerResult,
  }));
}

async function validSourceKeys(raw: unknown): Promise<string[]> {
  const wanted = [...new Set((Array.isArray(raw) ? raw : []).filter((x): x is string => typeof x === "string"))].slice(0, 10);
  const all = await searchableSources();
  for (const k of wanted) {
    const s = all.find((x) => x.key === k);
    if (!s) throw new ProspectPolicyError(403, "source_not_allowed", `"${k}" is not an allowed prospecting source`);
    if (!s.available) throw new ProspectPolicyError(400, "source_not_connected", `"${s.name}" isn't connected yet (the platform admin adds its key in Admin → Prospecting)`);
  }
  if (!wanted.length) throw new ProspectPolicyError(400, "no_sources", "Choose at least one source");
  return wanted;
}

// ── PRO-03: the brief ────────────────────────────────────────────────────────────────

const BRIEF_SYSTEM = `You turn a sales prospecting brief into search criteria. Answer JSON only with exactly these keys:
{"target":"property_owners|businesses|companies|people","locations":["each place complete, area with its city as written, e.g. \"Gulberg 3, Lahore\""],"country":"ISO-2 code or null",
"propertyType":"apartment|villa|townhouse|penthouse|office|shop|warehouse|land|house|duplex|hotel apartment or null","bedroomsMin":number|null,"bedroomsMax":number|null,
"listingType":"rent|sale|null","priceMin":number|null,"priceMax":number|null,"currency":"ISO-4217 or null","category":"business category (e.g. dentists) or null",
"keywords":["extra words that must match"],"limit":number|null,"offer":"what the user wants to offer them, in the user's words, or null","objective":"the campaign goal in one sentence, or null"}
Rules: property listings (apartments, villas…) mean target property_owners; "1-bedroom" means bedroomsMin=bedroomsMax=1; studio means 0;
"for rent" → rent, "for sale" → sale; never split an area from its city ("Gulberg 3, Lahore" is one location, not two); prices as plain numbers (2M → 2000000); never invent values that are not in the brief (use null).`;

/** The brief → criteria (editable before saving), the offer, and the sources that fit. */
export async function interpretBrief(userId: string, brief: unknown) {
  const text = String(brief ?? "").trim().slice(0, 2000);
  if (text.length < 5) throw new ProspectPolicyError(400, "brief_required", "Describe who you want to find, e.g. \"1-bedroom apartments for rent in Business Bay\"");
  const rules = parseBriefRules(text);
  let criteria = rules.criteria;
  let intent = rules.intent;
  let via: "ai" | "rules" = "rules";
  try {
    const j = await aiJson(BRIEF_SYSTEM, text, { model: BRIEF_MODEL(), maxTokens: 500, temperature: 0, timeoutMs: 30_000 });
    const ai = normalizeCriteria({ ...j, limit: j.limit ?? rules.criteria.limit });
    ai.locations = joinAreasWithCity(ai.locations); // in case it still split "Gulberg 3, Lahore"
    // The AI's reading, completed by the rules where it left something out.
    const empty = (v: unknown) => v === null || v === undefined || (Array.isArray(v) && !v.length);
    criteria = Object.fromEntries(Object.entries(ai).map(([k, v]) => [k, empty(v) ? (rules.criteria as any)[k] : v])) as ProspectCriteria;
    if (!j.target && rules.criteria.target) criteria.target = rules.criteria.target;
    intent = { offer: typeof j.offer === "string" && j.offer.trim() ? j.offer.trim().slice(0, 500) : rules.intent.offer, objective: typeof j.objective === "string" && j.objective.trim() ? j.objective.trim().slice(0, 500) : rules.intent.objective };
    via = "ai";
  } catch (e) {
    if (!(e instanceof AiUnavailableError) && (e as any)?.name !== "TimeoutError") console.warn("[Prospecting] brief AI failed:", (e as any)?.message ?? e);
  }
  const options = (await sourceAvailability()).map((s) => ({
    key: s.key, name: s.name, status: s.status, category: s.category, regions: s.regions,
    configured: s.key === "user_import" || (s.searchable && s.configured),
  }));
  return { brief: text, criteria, description: describeCriteria(criteria), intent, via, sources: chooseSources(criteria, options) };
}

// ── Saving and running ───────────────────────────────────────────────────────────────

export async function createSearch(userId: string, raw: any) {
  const criteria = normalizeCriteria(raw?.criteria);
  const sourceKeys = await validSourceKeys(raw?.sourceKeys);
  const name = String(raw?.name ?? "").trim().slice(0, 120) || describeCriteria(criteria).slice(0, 120);
  const intent: BriefIntent = { offer: raw?.intent?.offer ? String(raw.intent.offer).slice(0, 500) : null, objective: raw?.intent?.objective ? String(raw.intent.objective).slice(0, 500) : null };
  const searchable = sourceKeys.some((k) => k !== "user_import");
  const status = raw?.run && searchable ? "queued" : "draft";
  const { rows } = await utcQuery(pool,
    `INSERT INTO prospect_searches (user_id, name, brief, criteria, source_keys, status, draft) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [userId, name, raw?.brief ? String(raw.brief).slice(0, 2000) : null, JSON.stringify(criteria), sourceKeys, status,
     JSON.stringify({ intent, draft: null } satisfies Stored)]);
  return getSearch(userId, rows[0].id);
}

export async function updateSearch(userId: string, id: string, raw: any) {
  const r = await row(userId, id);
  if (["queued", "running"].includes(r.status)) throw new ProspectPolicyError(409, "running", "Wait for the search to finish (or stop it) before changing it");
  const criteria = raw?.criteria === undefined ? normalizeCriteria(r.criteria) : normalizeCriteria(raw.criteria);
  const sourceKeys = raw?.sourceKeys === undefined ? r.source_keys : await validSourceKeys(raw.sourceKeys);
  const name = raw?.name === undefined ? r.name : String(raw.name).trim().slice(0, 120) || r.name;
  await utcQuery(pool, `UPDATE prospect_searches SET name = $3, criteria = $4, source_keys = $5, updated_at = now() WHERE id = $1 AND user_id = $2`,
    [id, userId, name, JSON.stringify(criteria), sourceKeys]);
  return getSearch(userId, id);
}

/** Queues the search (again): new finds are added, prospects already found stay. */
export async function runSearch(userId: string, id: string) {
  const r = await row(userId, id);
  if (["queued", "running"].includes(r.status)) return getSearch(userId, id);
  await validSourceKeys(r.source_keys);
  if (!(r.source_keys as string[]).some((k) => k !== "user_import")) throw new ProspectPolicyError(400, "import_only", "This search only takes uploaded files: use Import");
  await utcQuery(pool, `UPDATE prospect_searches SET status = 'queued', error = NULL, progress = '{}'::jsonb, finished_at = NULL, updated_at = now() WHERE id = $1`, [id]);
  return getSearch(userId, id);
}

export async function cancelSearch(userId: string, id: string) {
  const r = await row(userId, id);
  if (!["queued", "running"].includes(r.status)) throw new ProspectPolicyError(409, "not_running", "The search isn't running");
  await utcQuery(pool, `UPDATE prospect_searches SET status = 'cancelled', finished_at = now(), updated_at = now() WHERE id = $1`, [id]);
  return getSearch(userId, id);
}

export async function deleteSearch(userId: string, id: string) {
  await row(userId, id);
  const { rows } = await utcQuery(pool, `SELECT 1 FROM messaging_campaigns WHERE prospect_search_id = $1 AND status IN ('pending_approval', 'scheduled', 'starting', 'running', 'paused') LIMIT 1`, [id]);
  if (rows[0]) throw new ProspectPolicyError(409, "campaign_live", "A campaign is using this search: cancel it first");
  await utcQuery(pool, `DELETE FROM prospect_searches WHERE id = $1 AND user_id = $2`, [id, userId]);
  return { deleted: true };
}

/** A file (CSV / Excel) of the workspace's own list, into the search. */
export async function importIntoSearch(userId: string, id: string, file: { buffer: Buffer; originalname: string }) {
  await row(userId, id);
  const result = await importProspectFile(userId, file.buffer, file.originalname.slice(0, 200), id);
  await utcQuery(pool,
    `UPDATE prospect_searches SET source_keys = ARRAY(SELECT DISTINCT unnest(source_keys || '{user_import}'::text[])),
       progress = jsonb_set(progress, '{user_import}', $2::jsonb), status = CASE WHEN status = 'draft' THEN 'completed' ELSE status END,
       finished_at = coalesce(finished_at, now()), updated_at = now()
     WHERE id = $1`,
    [id, JSON.stringify({ status: "done", found: result.total, added: result.added, merged: result.merged, suppressed: result.suppressed, refused: result.skipped, file: file.originalname.slice(0, 200) })]);
  const meterSource = await getSource("user_import");
  if (meterSource) {
    const m = new Meter(userId, meterSource, "import", id);
    m.added(result.added);
    await m.flush(true);
  }
  return result;
}

// ── The job ──────────────────────────────────────────────────────────────────────────

type SourceProgress = { status: string; found: number; added: number; merged: number; suppressed: number; refused: number; calls: number; credits: number; error?: string; refusedReason?: string };

async function isCancelled(id: string) {
  const { rows } = await utcQuery(pool, `SELECT status FROM prospect_searches WHERE id = $1`, [id]);
  return rows[0]?.status !== "running";
}

async function saveProgress(id: string, progress: Record<string, SourceProgress>) {
  await utcQuery(pool, `UPDATE prospect_searches SET progress = $2, updated_at = now() WHERE id = $1 AND status = 'running'`, [id, JSON.stringify(progress)]);
}

/** Runs one search: each source in turn, page by page, until its limit, an error or a stop. */
export async function executeSearch(s: any) {
  const { withUsageUser } = await import("../usage/context");
  return withUsageUser(s.user_id, () => executeSearchFor(s));
}

async function executeSearchFor(s: any) {
  const criteria = normalizeCriteria(s.criteria);
  const progress: Record<string, SourceProgress> = { ...(s.progress ?? {}) };
  let anyOk = false;
  const errors: string[] = [];
  for (const key of s.source_keys as string[]) {
    if (key === "user_import") continue;
    const p: SourceProgress = { status: "running", found: 0, added: 0, merged: 0, suppressed: 0, refused: 0, calls: 0, credits: 0 };
    progress[key] = p;
    let meter: Meter | null = null;
    try {
      const source = await assertSourceUse(key);
      const connector = connectorFor(source);
      if (!connector?.search) throw new ProspectPolicyError(400, "no_connector", `"${source.name}" can't be searched automatically`);
      const apiKey = await sourceApiKey(key);
      if (!connector.configured(source, apiKey)) throw new ProspectPolicyError(400, "source_not_connected", `"${source.name}" isn't connected (Admin → Prospecting)`);
      meter = new Meter(s.user_id, source, "search", s.id);
      const ctx: ConnectorContext = {
        userId: s.user_id, source, apiKey, config: source.connectorConfig ?? {}, criteria, limit: criteria.limit, meter,
        request: meteredRequest(source, meter),
      };
      await saveProgress(s.id, progress);
      for await (const page of connector.search(ctx)) {
        let newInSearch = 0;
        for (const item of page) {
          p.found++;
          try {
            const r = await captureProspect(s.user_id, { ...item, searchId: s.id }, { source });
            if (r.created) p.added++; else p.merged++;
            if (r.created) newInSearch++;
          } catch (e: any) {
            if (e instanceof ProspectSuppressedError) p.suppressed++;
            else if (e instanceof ProspectPolicyError) { p.refused++; p.refusedReason ??= e.message; }
            else throw e;
          }
        }
        meter.added(newInSearch);
        await meter.flush(false);
        p.calls = meter.calls;
        p.credits = Math.floor(meter.owed);
        await saveProgress(s.id, progress);
        if (await isCancelled(s.id)) { p.status = "stopped"; break; }
      }
      if (p.status === "running") p.status = "done";
      anyOk = true;
    } catch (e: any) {
      p.status = "error";
      p.error = e instanceof ProspectPolicyError ? e.message : "Unexpected error";
      if (!(e instanceof ProspectPolicyError)) console.error(`[Prospecting] search ${s.id} / ${key}:`, e);
      errors.push(p.error);
    } finally {
      if (meter) {
        await meter.flush(true).catch((err) => console.error("[Prospecting] usage not recorded:", err?.message ?? err));
        p.calls = meter.calls;
        p.credits = Math.ceil(meter.owed - 1e-9);
      }
    }
    if (await isCancelled(s.id)) break;
  }
  const { rows } = await utcQuery(pool,
    `UPDATE prospect_searches SET status = $2, progress = $3, error = $4, finished_at = now(), updated_at = now()
     WHERE id = $1 AND status = 'running' RETURNING name`,
    [s.id, anyOk ? "completed" : "failed", JSON.stringify(progress), errors.length ? errors.join(" · ").slice(0, 1000) : null]);
  if (!rows[0]) await utcQuery(pool, `UPDATE prospect_searches SET progress = $2 WHERE id = $1`, [s.id, JSON.stringify(progress)]); // stopped
  else {
    const added = Object.values(progress).reduce((a, x) => a + (x.added ?? 0), 0);
    const { NotificationService } = await import("../services/notification-service");
    await NotificationService.create({
      userId: s.user_id, type: "prospect_search",
      title: anyOk ? `Search "${rows[0].name}" finished` : `Search "${rows[0].name}" failed`,
      message: anyOk ? `${added} new prospect${added === 1 ? "" : "s"} to review${errors.length ? `. Some sources failed: ${errors.join("; ")}` : ""}` : errors.join("; "),
      link: `/app/prospecting/searches/${s.id}`,
    }).catch(() => {});
  }
}

export async function runSearchJob(): Promise<number> {
  // A search interrupted by a restart (no progress for 10 minutes) is run again.
  await utcQuery(pool, `UPDATE prospect_searches SET status = 'queued' WHERE status = 'running' AND updated_at < now() - interval '10 minutes'`);
  const { rows } = await utcQuery(pool,
    `UPDATE prospect_searches SET status = 'running', started_at = now(), updated_at = now()
     WHERE id = (SELECT id FROM prospect_searches WHERE status = 'queued' ORDER BY updated_at LIMIT 1 FOR UPDATE SKIP LOCKED)
     RETURNING *`);
  if (!rows[0]) return 0;
  await executeSearch(rows[0]);
  return 1;
}

let started = false;
export function startProspectSearchJobs() {
  if (started) return;
  started = true;
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    runSearchJob().catch((e) => console.error("[Prospecting] search job:", e?.message ?? e)).finally(() => { busy = false; });
  }, Number(process.env.PROSPECT_SEARCH_JOB_MS) || 3000).unref();
}

// ── Enrichment and live details (PRO-04) ─────────────────────────────────────────────

async function liveContext(userId: string, key: string, action: "enrich" | "details") {
  const source = await assertSourceUse(key);
  const apiKey = await sourceApiKey(key);
  if (!apiKey) throw new ProspectPolicyError(400, "source_not_connected", `"${source.name}" isn't connected (Admin → Prospecting)`);
  const meter = new Meter(userId, source, action);
  return { source, apiKey, meter, request: meteredRequest(source, meter) };
}

async function prospectFields(userId: string, id: string) {
  if (!ID.test(id)) throw new ProspectPolicyError(404, "not_found", "Prospect not found");
  const { rows } = await utcQuery(pool, `SELECT id, kind, status, fields FROM prospects WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new ProspectPolicyError(404, "not_found", "Prospect not found");
  return rows[0] as { id: string; kind: string; status: string; fields: Record<string, string> };
}

/** A Google place's name, address, phone and website, live (Google's terms: shown, not stored). */
export async function liveDetails(userId: string, id: string) {
  const p = await prospectFields(userId, id);
  if (!p.fields.place_id) throw new ProspectPolicyError(400, "no_place", "This prospect didn't come from Google Places");
  const ctx = await liveContext(userId, "google_places", "details");
  try {
    return await placeDetails(ctx, p.fields.place_id);
  } finally {
    await ctx.meter.flush(true);
  }
}

const LIVE_NAMES_MAX = 50;
const LIVE_NAMES_PARALLEL = 5;

/**
 * The real names of Google Places prospects, live, when the user asks for them in the list (Google's terms: shown,
 * not stored — the stored name is a placeholder with the place ID). Each is a paid lookup, so prospects that already
 * have a name they may keep (from Hunter, web research or typed in) and other prospects are skipped. A name that
 * can't be fetched is left out, so the list keeps the placeholder instead of failing.
 */
export async function liveNames(userId: string, ids: unknown): Promise<Record<string, string>> {
  const wanted = (Array.isArray(ids) ? ids : []).filter((id): id is string => typeof id === "string" && ID.test(id)).slice(0, LIVE_NAMES_MAX);
  if (!wanted.length) return {};
  const { rows } = await utcQuery(pool,
    `SELECT id, fields->>'place_id' AS place_id FROM prospects WHERE user_id = $1 AND id = ANY($2::varchar[]) AND fields ? 'place_id' AND ${PLACEHOLDER_NAME_SQL}`,
    [userId, wanted]);
  if (!rows.length) return {};
  const ctx = await liveContext(userId, "google_places", "details");
  const names: Record<string, string> = {};
  try {
    for (let i = 0; i < rows.length; i += LIVE_NAMES_PARALLEL) {
      await Promise.all(rows.slice(i, i + LIVE_NAMES_PARALLEL).map(async (r) => {
        const name = await placeName(ctx, r.place_id).catch(() => null);
        if (name) names[r.id] = name;
      }));
    }
  } finally {
    await ctx.meter.flush(true);
  }
  return names;
}

/** Finds a business email (and the person's name and role) for a company with the B2B provider. */
export async function enrichProspect(userId: string, id: string) {
  const p = await prospectFields(userId, id);
  if (p.status === "opted_out") throw new ProspectPolicyError(409, "opted_out", "This prospect opted out");
  let domain = normalizeDomain(p.fields.website ?? "") ?? (p.fields.email ? normalizeDomain(p.fields.email) : null);
  if (!domain && p.fields.place_id) {
    const d = await liveDetails(userId, id).catch(() => null);
    domain = d?.website ? normalizeDomain(d.website) : null;
  }
  if (!domain) throw new ProspectPolicyError(400, "no_domain", "No website to search: add the company's website first (Edit)");
  const ctx = await liveContext(userId, "hunter", "enrich");
  try {
    const found = await domainSearch(ctx, domain);
    const best = found.emails[0];
    if (!best) return { found: 0, prospectId: id, message: `No business email found for ${domain}` };
    const fields: Record<string, string | undefined> = { email: best.email, website: domain };
    if (best.name) fields.name = best.name;
    if (best.title) fields.title = best.title;
    if (best.phone) fields.phone = best.phone;
    if (found.organization && p.kind === "company") fields.company = found.organization;
    try {
      await captureProspect(userId, { sourceKey: ctx.source.key, sourceUrl: `https://hunter.io/search/${encodeURIComponent(domain)}`, kind: p.kind as any, fields, intoProspectId: id }, { source: ctx.source });
    } catch (e) {
      if (e instanceof ProspectSuppressedError) return { found: 0, prospectId: id, message: "The email found has opted out of prospecting" };
      throw e;
    }
    ctx.meter.added(1);
    return { found: found.emails.length, prospectId: id, message: `Added ${best.email}${best.name ? ` (${best.name}${best.title ? `, ${best.title}` : ""})` : ""}` };
  } finally {
    await ctx.meter.flush(true);
  }
}

// ── PRO-03: the draft campaign ───────────────────────────────────────────────────────

const DRAFT_SYSTEM = `You prepare a B2B outreach campaign for a business. Answer JSON only with this shape:
{"objective":"one sentence","offer":"the offer in a few words","proposal":"3-6 sentence proposal text the team can send or read out",
"agent":{"name":"short name for the AI caller","persona":"who the agent is and how it speaks (2-3 sentences; it says it is an AI assistant calling for the business)",
"firstMessage":"the agent's first sentence on the phone","script":"numbered call script: opening, one qualifying question, value, booking a meeting, objections, opt-out"},
"messages":{"firstEmail":{"subject":"max 60 characters","body":"60-120 words"},"followUp":"one WhatsApp/SMS message, max 300 characters","finalEmail":{"subject":"max 60 characters","body":"40-80 words, polite last note"}}}
Write in the brand voice given. Personalise with tokens exactly like {{contact.firstName|there}}, {{contact.company|your business}}, {{contact.customFields.area|your area}},
{{contact.customFields.property_type|property}}, and start the first email with {{contact.customFields.intro}} on its own line (a personal opening written per prospect).
One call to action (a short meeting). No spam phrases, no ALL CAPS, at most one exclamation mark, no link shorteners, no unsubscribe line (added automatically).
Never invent prices, discounts, guarantees or facts that are not in the brief.
Every value is plain text (a JSON string), never an object or a list: the script is one text with numbered lines.`;

/** Whether WhatsApp is set up with an approved template (else the follow-up goes by SMS). */
async function hasApprovedWhatsAppTemplate(userId: string) {
  try {
    const { importPlugin } = await import("../utils/plugin-import");
    const { metaWhatsAppService } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts");
    const all: Array<{ status?: string }> = await metaWhatsAppService.getTemplates(userId);
    return all.some((t) => String(t.status).toUpperCase() === "APPROVED");
  } catch {
    return false;
  }
}

export async function generateDraft(userId: string, id: string) {
  const r = await row(userId, id);
  const s = view(r);
  const { getBrandVoice } = await import("../messaging-campaigns/service");
  const { businessName } = await import("../bulk-email/send");
  const [voice, business, whatsapp] = await Promise.all([getBrandVoice(userId), businessName(userId), hasApprovedWhatsAppTemplate(userId)]);
  const base = fallbackDraft(s.criteria, s.intent, business ?? "");
  base.channels = ["email", whatsapp ? "whatsapp" : "sms", "call"];
  let draft = base;
  let by: "ai" | "rules" = "rules";
  try {
    const j = await aiJson(DRAFT_SYSTEM, {
      business, brandVoice: voice, brief: s.brief, searchingFor: s.description, offer: s.intent.offer, objective: s.intent.objective,
    }, { model: process.env.CAMPAIGN_COPY_MODEL || "gpt-4o-mini", maxTokens: 1800, temperature: 0.6 });
    draft = normalizeDraft({ ...j, channels: base.channels, dailyCap: base.dailyCap }, base);
    by = "ai";
  } catch (e) {
    if (!(e instanceof AiUnavailableError)) console.warn("[Prospecting] draft AI failed:", (e as any)?.message ?? e);
  }
  await saveDraft(id, { intent: s.intent, draft, draftBy: by });
  return getSearch(userId, id);
}

async function saveDraft(id: string, stored: Stored) {
  await utcQuery(pool, `UPDATE prospect_searches SET draft = $2, updated_at = now() WHERE id = $1`, [id, JSON.stringify(stored)]);
}

export async function updateDraft(userId: string, id: string, raw: unknown) {
  const s = view(await row(userId, id));
  if (!s.draft) throw new ProspectPolicyError(400, "no_draft", "Generate the draft first");
  await saveDraft(id, { intent: s.intent, draft: normalizeDraft(raw, s.draft), draftBy: s.draftBy });
  return getSearch(userId, id);
}

/**
 * PRO-06: a prospect campaign from the draft: the CMP-03 builder's campaign with the draft's sequence, reaching the
 * search's approved prospects at most `dailyCap` new people a day. It is a draft: checks, approval and launch follow.
 */
export async function createCampaignFromDraft(userId: string, id: string, raw: any) {
  const s = view(await row(userId, id));
  if (!s.draft) throw new ProspectPolicyError(400, "no_draft", "Generate the draft first");
  const draft = raw?.draft ? normalizeDraft(raw.draft, s.draft) : s.draft;
  const callCampaignId = typeof raw?.callCampaignId === "string" && ID.test(raw.callCampaignId) ? raw.callCampaignId : null;
  const steps = draftSteps(draft, { callCampaignId, whatsappTemplate: typeof raw?.whatsappTemplate === "string" ? raw.whatsappTemplate.slice(0, 512) : null });
  if (!steps.length) throw new ProspectPolicyError(400, "no_channels", "Choose at least one channel");
  const { createCampaign } = await import("../messaging-campaigns/service");
  const c = await createCampaign(userId, {
    name: `${s.name}`.slice(0, 120), objective: draft.objective, offer: draft.offer, steps,
    settings: { stopOn: ["replied", "unsubscribed", "booked", "customer"], fromPhoneNumberId: typeof raw?.fromPhoneNumberId === "string" ? raw.fromPhoneNumberId : null },
  });
  await utcQuery(pool, `UPDATE messaging_campaigns SET prospect_search_id = $3, daily_cap = $4 WHERE id = $1 AND user_id = $2`, [c.id, userId, id, draft.dailyCap]);
  await saveDraft(id, { intent: s.intent, draft, draftBy: s.draftBy });
  return { campaignId: c.id };
}
