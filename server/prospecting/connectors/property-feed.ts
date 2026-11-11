/**
 * PRO-04: property listings from an authorised partner's feed or API (decided in PRO-01: portals are never crawled;
 * listings only come from a partner under a data agreement). The admin sets, on the source:
 *   connector_config.url        the feed (HTTPS; JSON array / object with a list, or CSV)
 *   connector_config.itemsPath  where the list is in a JSON answer (e.g. "data.listings"); empty = the answer itself
 *   connector_config.mapping    { field: "path.in.item" } for fields named differently (listing_id, area, price, phone …)
 *   connector_config.authHeader header for the API key (default "Authorization", sent as "Bearer <key>")
 * The feed is read once per search (and kept 10 minutes), then filtered by the criteria: area, property type,
 * bedrooms, rent / sale and price. Each listing becomes a prospect (its owner or agent) with the listing ID.
 */
import Papa from "papaparse";
import { listingMatches, mapFeedItem } from "@shared/prospecting";
import { assertPublicUrl } from "../../automations/actions";
import { ProspectPolicyError, type Source } from "../policy";
import type { CaptureInput } from "../records";
import { failOn, type Connector, type ConnectorContext } from "./http";

const MAX_BYTES = 20 * 1024 * 1024;
const cache = new Map<string, { at: number; items: Record<string, string>[] }>();

async function readFeed(ctx: ConnectorContext): Promise<Record<string, string>[]> {
  const cfg = ctx.config ?? {};
  const url = String(cfg.url ?? "");
  const hit = cache.get(`${ctx.source.key}|${url}`);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.items;
  try { await assertPublicUrl(url); } catch { throw new ProspectPolicyError(400, "bad_feed_url", "The feed URL can't be used (it must be a public http(s) address)"); }
  const header = String(cfg.authHeader || "Authorization");
  const headers: Record<string, string> = { Accept: "application/json, text/csv;q=0.9, */*;q=0.5" };
  if (ctx.apiKey) headers[header] = header.toLowerCase() === "authorization" ? `Bearer ${ctx.apiKey}` : ctx.apiKey;
  const res = await ctx.request(url, { headers, redirect: "error", timeoutMs: 30_000 });
  await failOn(res, ctx.source.name);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_BYTES) throw new ProspectPolicyError(413, "feed_too_large", "The feed is larger than 20 MB");
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new ProspectPolicyError(413, "feed_too_large", "The feed is larger than 20 MB");
  let raw: unknown[];
  const csv = cfg.format === "csv" || (cfg.format !== "json" && /csv/i.test(res.headers.get("content-type") ?? "")) || (!cfg.format && !/^\s*[[{]/.test(text));
  if (csv) {
    raw = Papa.parse<Record<string, string>>(text.replace(/^﻿/, ""), { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim() }).data;
  } else {
    let j: any;
    try { j = JSON.parse(text); } catch { throw new ProspectPolicyError(502, "feed_unreadable", "The feed is not valid JSON or CSV"); }
    const path = String(cfg.itemsPath ?? "").trim();
    const list = path ? path.split(".").reduce((o: any, k) => (o && typeof o === "object" ? o[k] : undefined), j) : j;
    raw = Array.isArray(list) ? list : Array.isArray(j?.listings) ? j.listings : Array.isArray(j?.data) ? j.data : Array.isArray(j?.items) ? j.items : [];
  }
  const mapping = cfg.mapping && typeof cfg.mapping === "object" ? cfg.mapping as Record<string, string> : {};
  const items = raw.filter((x): x is Record<string, unknown> => !!x && typeof x === "object").map((x) => mapFeedItem(x, mapping));
  cache.set(`${ctx.source.key}|${url}`, { at: Date.now(), items });
  return items;
}

export const propertyFeed: Connector = {
  key: "property_feed",
  label: "Property listings feed",
  configured: (s: Source) => typeof s.connectorConfig?.url === "string" && /^https?:\/\//i.test(String(s.connectorConfig.url)),
  async *search(ctx: ConnectorContext) {
    const items = (await readFeed(ctx)).filter((l) => listingMatches(l, ctx.criteria)).slice(0, ctx.limit);
    for (let i = 0; i < items.length; i += 50) {
      yield items.slice(i, i + 50).map((l): CaptureInput => ({
        sourceKey: ctx.source.key,
        sourceRecordId: l.listing_id || null,
        sourceUrl: l.listing_url && /^https?:\/\//i.test(l.listing_url) ? l.listing_url : `feed:${ctx.source.key}`,
        kind: l.company && !l.name ? "company" : "person",
        fields: { ...l, currency: l.currency ?? (ctx.criteria.currency ?? undefined) },
      }));
    }
  },
};

/** Drops the cached feed (after the admin changes its settings). */
export function clearFeedCache() { cache.clear(); }
