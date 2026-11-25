/**
 * PRO-04: Apify, the B2B data provider. Two Apify actors (ready-made scrapers), run with the platform's API token:
 *   search   Google Maps Scraper: businesses matching the brief ("dentists in Dubai Marina"), with their website, phone,
 *            address and the emails published on their website. One run per area, capped in time and cost.
 *   enrich   Contact Details Scraper: the emails and phone numbers on a company's own website; the best email (a
 *            person's address on the company's domain first) is added to the prospect.
 *
 * A run is started, followed until it ends (Apify keeps the request open for up to a minute at a time), then its
 * results are read from the run's dataset. Only starting a run is billed (credits); following it and reading its
 * results are free. A run that doesn't end in time is aborted, so nothing keeps running (or costing) unseen.
 * The token is sent in the Authorization header, never in a URL. Under review until the admin allows it.
 * Docs: https://docs.apify.com/api/v2
 *
 * Optional source settings (Admin → Prospecting, connector config):
 *   searchActor / contactsActor   other actors with the same input and output ("user/name")
 *   emailsInSearch                false = the search doesn't read websites for emails (cheaper; use "Find emails")
 *   maxSearchUsd / maxEnrichUsd   the most one run may cost on Apify (default: by the search's size / $0.50; Apify
 *                                 accepts no less than $0.50)
 */
import { businessWhat, type ProspectCriteria } from "@shared/prospecting";
import { normalizeDomain } from "../identity";
import type { Source } from "../policy";
import type { CaptureInput } from "../records";
import { baseUrl, failOn, ProviderError, type Connector, type ConnectorContext } from "./http";

const base = () => baseUrl("APIFY_API_BASE", "https://api.apify.com");
export const SEARCH_ACTOR = "compass/crawler-google-places";
export const CONTACTS_ACTOR = "vdrmota/contact-info-scraper";

const SEARCH_TIMEOUT_SECS = 420; // under the search job's 10-minute "interrupted" mark
const ENRICH_TIMEOUT_SECS = 120; // the "Find emails" request waits for it (the proxy allows 300 s)
const POLL_SECS = 60; // Apify's longest wait per request
const MIN_CAP_USD = 0.5; // the lowest "most this run may cost" Apify accepts (a ceiling: runs usually cost cents)
const PAGE = 100;
const TERMINAL = new Set(["SUCCEEDED", "FAILED", "TIMED-OUT", "ABORTED"]);

type ApifyContext = Pick<ConnectorContext, "request" | "apiKey" | "source" | "config">;
interface Run { id: string; status: string; statusMessage?: string | null; defaultDatasetId: string }

const headers = (ctx: ApifyContext) => ({ Authorization: `Bearer ${ctx.apiKey ?? ""}`, "Content-Type": "application/json" });

/** "user/name" (as on apify.com) → the API's "user~name"; anything else falls back to the default actor. */
export function actorPath(configured: unknown, fallback: string): string {
  const id = typeof configured === "string" && /^[\w.-]+[/~][\w.-]+$/.test(configured.trim()) ? configured.trim() : fallback;
  return id.replace("/", "~");
}

function runOf(body: any): Run {
  const d = body?.data;
  if (!d?.id || !d?.status) throw new Error("Apify answered without a run");
  return { id: String(d.id), status: String(d.status), statusMessage: d.statusMessage ?? null, defaultDatasetId: String(d.defaultDatasetId ?? "") };
}

/**
 * Starts an actor run and follows it to the end; returns the dataset holding its results. `partialOk`: a run that
 * reached its time limit still gives what it found (complete: false) instead of failing.
 */
async function runActor(ctx: ApifyContext, actor: string, input: unknown,
  opts: { timeoutSecs: number; maxChargeUsd: number; maxItems?: number; partialOk?: boolean }): Promise<{ datasetId: string; complete: boolean }> {
  const q = new URLSearchParams({
    timeout: String(opts.timeoutSecs), waitForFinish: String(Math.min(POLL_SECS, opts.timeoutSecs)),
    maxTotalChargeUsd: Math.max(MIN_CAP_USD, opts.maxChargeUsd).toFixed(2),
    ...(opts.maxItems ? { maxItems: String(opts.maxItems) } : {}),
  });
  const started = await ctx.request(`${base()}/v2/acts/${actor}/runs?${q}`, {
    method: "POST", headers: headers(ctx), body: JSON.stringify(input), timeoutMs: (POLL_SECS + 15) * 1000,
  });
  await failOn(started, ctx.source.name);
  let run = runOf(await started.json());
  const deadline = Date.now() + (opts.timeoutSecs + POLL_SECS) * 1000;
  while (!TERMINAL.has(run.status)) {
    if (Date.now() > deadline) {
      await ctx.request(`${base()}/v2/actor-runs/${run.id}/abort`, { method: "POST", headers: headers(ctx), billed: false }).catch(() => null);
      throw new ProviderError(ctx.source.name, 0, "the run took too long and was stopped");
    }
    const res = await ctx.request(`${base()}/v2/actor-runs/${run.id}?waitForFinish=${POLL_SECS}`, {
      headers: headers(ctx), timeoutMs: (POLL_SECS + 15) * 1000, billed: false,
    });
    await failOn(res, ctx.source.name);
    run = runOf(await res.json());
  }
  if (run.status === "TIMED-OUT" && opts.partialOk) return { datasetId: run.defaultDatasetId, complete: false };
  if (run.status !== "SUCCEEDED") {
    const how = run.status === "TIMED-OUT" ? "timed out" : run.status.toLowerCase();
    throw new ProviderError(ctx.source.name, 0, `the run ${how}${run.statusMessage ? ` (${run.statusMessage})` : ""}`);
  }
  return { datasetId: run.defaultDatasetId, complete: true };
}

/** The run's results, a page at a time, up to `max`. */
async function* datasetItems(ctx: ApifyContext, datasetId: string, max: number): AsyncGenerator<any[]> {
  for (let offset = 0; offset < max; offset += PAGE) {
    const limit = Math.min(PAGE, max - offset);
    const res = await ctx.request(`${base()}/v2/datasets/${encodeURIComponent(datasetId)}/items?clean=true&format=json&offset=${offset}&limit=${limit}`, {
      headers: headers(ctx), billed: false,
    });
    await failOn(res, ctx.source.name);
    const items = await res.json();
    if (!Array.isArray(items) || !items.length) return;
    yield items;
    if (items.length < limit) return;
  }
}

// ── Emails ───────────────────────────────────────────────────────────────────────────

const EMAIL = /^[^\s@]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const NOT_AN_EMAIL = /\.(png|jpe?g|gif|svg|webp|ico|css|js)$/;
const NEVER = /^(no-?reply|do-?not-?reply|postmaster|abuse|webmaster|hostmaster|privacy|gdpr|dpo|unsubscribe|mailer-daemon|example|test)$/;
const GENERIC = /^(info|contact|contactus|hello|hi|office|admin|enquir(y|ies)|inquir(y|ies)|sales|support|help|team|mail|reception|bookings?|reservations?|marketing|accounts?|billing|careers|jobs|hr)$/;

/**
 * The business emails worth keeping from what a scraper found, best first: addresses on the company's own domain
 * before others, a person's address (jane@) before a shared one (info@). No-reply, abuse and similar are dropped, as
 * are image names that look like emails ("logo@2x.png").
 */
export function pickEmails(found: unknown, domain: string | null): string[] {
  const seen = new Set<string>();
  const out: Array<{ email: string; own: boolean; person: boolean }> = [];
  for (const raw of Array.isArray(found) ? found : []) {
    const email = typeof raw === "string" ? raw.trim().toLowerCase().replace(/^mailto:/, "") : "";
    if (!EMAIL.test(email) || NOT_AN_EMAIL.test(email) || seen.has(email)) continue;
    const [local, host] = email.split("@");
    if (NEVER.test(local)) continue;
    seen.add(email);
    out.push({ email, own: !!domain && (host === domain || host.endsWith(`.${domain}`)), person: !GENERIC.test(local) });
  }
  out.sort((a, b) => Number(b.own) - Number(a.own) || Number(b.person) - Number(a.person));
  return out.map((x) => x.email);
}

// ── Search: Google Maps Scraper ──────────────────────────────────────────────────────

/** The Google Maps Scraper's input for one area of the brief. */
export function searchInput(c: ProspectCriteria, area: string, limit: number, config: Record<string, any>) {
  return {
    searchStringsArray: [businessWhat(c)],
    ...(area ? { locationQuery: area } : {}),
    ...(c.country ? { countryCode: c.country.toLowerCase() } : {}),
    maxCrawledPlacesPerSearch: limit,
    language: "en",
    skipClosedPlaces: true,
    scrapeContacts: config.emailsInSearch !== false,
    scrapePlaceDetailPage: false,
    maxReviews: 0,
    maxImages: 0,
    maxQuestions: 0,
  };
}

/** One Google Maps place as a prospect (a business), or null when it has no name. */
export function placeProspect(item: any, sourceKey: string, c: ProspectCriteria, area: string): CaptureInput | null {
  const name = typeof item?.title === "string" ? item.title.trim() : "";
  if (!name) return null;
  const site = typeof item.website === "string" ? item.website : "";
  const domain = site ? normalizeDomain(site) : null;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  return {
    sourceKey, sourceRecordId: str(item.placeId) ?? str(item.url) ?? name, sourceUrl: str(item.url) ?? null, kind: "company",
    fields: {
      company: name, website: domain ?? (site || undefined), email: pickEmails(item.emails, domain)[0],
      phone: str(item.phone) ?? str(item.phoneUnformatted), address: str(item.address), city: str(item.city), country: str(item.countryCode),
      industry: str(item.categoryName) ?? c.category ?? undefined, area: area || undefined,
    },
  };
}

export const apify: Connector = {
  key: "apify",
  label: "Apify",
  configured: (_s: Source, apiKey) => !!apiKey,
  async *search(ctx: ConnectorContext) {
    const c = ctx.criteria;
    const actor = actorPath(ctx.config.searchActor, SEARCH_ACTOR);
    // One run per area (the scraper takes one location per run and keeps to it: Google's own names for an area, such
    // as "Marsa Dubai" for Dubai Marina, are in it), until the brief's limit.
    const areas = c.locations.length ? c.locations : [""];
    let total = 0;
    for (const area of areas) {
      const want = ctx.limit - total;
      if (want <= 0) return;
      const maxChargeUsd = Number(ctx.config.maxSearchUsd) > 0 ? Number(ctx.config.maxSearchUsd) : Math.min(5, want * 0.01);
      const { datasetId } = await runActor(ctx, actor, searchInput(c, area, want, ctx.config), { timeoutSecs: SEARCH_TIMEOUT_SECS, maxChargeUsd, maxItems: want });
      for await (const items of datasetItems(ctx, datasetId, want)) {
        const page = items.map((x) => placeProspect(x, ctx.source.key, c, area)).filter((x): x is CaptureInput => !!x)
          .slice(0, ctx.limit - total);
        if (page.length) yield page;
        total += page.length;
        if (total >= ctx.limit) return;
      }
    }
  },
};

// ── Enrich: Contact Details Scraper ──────────────────────────────────────────────────

/** `complete: false` — the website was only partly read in the time given (what was read is kept). */
export interface FoundContacts { emails: string[]; phones: string[]; pageUrl: string | null; complete: boolean }

/** Some websites answer only with "www." and some only without: both are tried. */
export const siteStartUrls = (domain: string) =>
  (domain.startsWith("www.") ? [domain, domain.slice(4)] : [`www.${domain}`, domain]).map((host) => ({ url: `https://${host}` }));

/** The emails (best first) and phone numbers on a company's own website. */
export async function findContacts(ctx: ApifyContext, domain: string): Promise<FoundContacts> {
  const input = {
    startUrls: siteStartUrls(domain), maxDepth: 1, maxRequestsPerStartUrl: 5, sameDomain: true, mergeContacts: true,
    considerChildFrames: false, useBrowser: false, proxyConfig: { useApifyProxy: true },
  };
  const maxChargeUsd = Number(ctx.config.maxEnrichUsd) > 0 ? Number(ctx.config.maxEnrichUsd) : MIN_CAP_USD;
  const { datasetId, complete } = await runActor(ctx, actorPath(ctx.config.contactsActor, CONTACTS_ACTOR), input,
    { timeoutSecs: ENRICH_TIMEOUT_SECS, maxChargeUsd, partialOk: true });
  const emails: unknown[] = [];
  const phones: string[] = [];
  let pageUrl: string | null = null;
  // One item per start address (mergeContacts): its contacts, the pages read (scrapedUrls) and where it began.
  for await (const items of datasetItems(ctx, datasetId, PAGE)) {
    for (const it of items) {
      if (Array.isArray(it?.emails)) emails.push(...it.emails);
      if (Array.isArray(it?.phones)) phones.push(...it.phones.filter((p: unknown): p is string => typeof p === "string" && !!p.trim()));
      if (!pageUrl && (it?.emails?.length || it?.phones?.length)) {
        pageUrl = [it.originalStartUrl, it.scrapedUrls?.[0], it.url].find((u): u is string => typeof u === "string" && /^https?:\/\//.test(u)) ?? null;
      }
    }
  }
  return { emails: pickEmails(emails, domain), phones: [...new Set(phones.map((p) => p.trim()))], pageUrl, complete };
}
