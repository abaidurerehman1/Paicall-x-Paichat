/**
 * PRO-01 / PRO-02: storing prospects. The only way prospect data gets in, so every record and every data point carries
 * its source and capture date, and the policy is applied on the way:
 *   - the source must be allowed and the URL not blocked (policy.ts);
 *   - an opted-out person or company is refused (suppression.ts);
 *   - fields the source doesn't let us keep are dropped, others get an expiry (field retention).
 * PRO-02 adds:
 *   - de-duplication: a capture that shares an email, phone, listing ID, place, company number or (for companies) the
 *     company name / website with an existing prospect is merged into it;
 *   - `fields`, the current value of each field (for filters), rebuilt from the data points;
 *   - statuses (review → approve → outreach), edits (source "manual_entry"), merges, export and the history.
 * Expired data points are purged hourly (startProspectMaintenance).
 */
import Papa from "papaparse";
import { pool } from "../db";
import { assertSourceUse, ProspectPolicyError, type Source } from "./policy";
import { findSuppression } from "./suppression";
import { identifiersOfField, matchHashesOf, retentionDays } from "./identity";
import { utcQuery } from "../utils/utc-query";
import {
  canSetStatus, dedupeKeysOf, nextAction, parseAmount, PROSPECT_STATUSES, STATUS_LABEL, type ProspectStatus,
} from "@shared/prospecting";

export const PROSPECT_FIELDS = [
  "name", "company", "title", "email", "phone", "website", "linkedin_url", "address", "city", "country", "industry",
  "place_id", "lat", "lng", "yelp_id", "company_number", "notes",
  // PRO-04 listings
  "listing_id", "listing_url", "property_type", "bedrooms", "listing_type", "price", "currency", "area",
] as const;

/**
 * A prospect stored without a name it may keep (a Google place: Google's terms) is named "<source> record <id>";
 * a name from a source that may be kept (Hunter, web research, typed in) replaces it.
 */
export const PLACEHOLDER_NAME_SQL = "display_name LIKE '% record%'";
export const isPlaceholderName = (displayName: string) => displayName.includes(" record");

export class ProspectSuppressedError extends ProspectPolicyError {
  constructor(hint: string, scope: "workspace" | "platform") {
    super(409, "suppressed", `${hint} opted out of prospecting${scope === "platform" ? " (platform-wide)" : ""} and can't be added`);
  }
}

export type CaptureInput = {
  sourceKey: string;
  sourceUrl?: string | null;
  sourceRecordId?: string | null;
  capturedAt?: Date;
  kind?: "company" | "person";
  fields: Record<string, string | null | undefined>;
  /** PRO-02: the search the prospect was found by. */
  searchId?: string | null;
  /** PRO-04 enrichment: add the values to this prospect (e.g. emails found for a company). */
  intoProspectId?: string | null;
};

export type CaptureResult = { prospectId: string; stored: string[]; dropped: string[]; created: boolean; merged: boolean; newInSearch: boolean };

const DAY_MS = 86_400_000;
const ID = /^[0-9a-f-]{36}$/i;

/** One spelling per value: bedrooms as a number (studio = 0), prices as plain numbers, countries upper case. */
export function normalizeValue(field: string, value: string): string {
  if (field === "bedrooms") return /studio/i.test(value) ? "0" : (/\d+/.exec(value)?.[0] ?? value);
  if (field === "price") { const n = parseAmount(value); return n === null ? value : String(n); }
  if (field === "country" && /^[a-z]{2}$/i.test(value)) return value.toUpperCase();
  if (field === "currency" && /^[a-z]{3}$/i.test(value)) return value.toUpperCase();
  return value;
}

function cleanFields(fields: CaptureInput["fields"]): [string, string][] {
  return Object.entries(fields)
    .map(([k, v]) => [k.trim().toLowerCase(), typeof v === "string" ? v.trim().slice(0, 2000) : typeof v === "number" ? String(v) : ""] as [string, string])
    .filter(([k, v]) => v && (PROSPECT_FIELDS as readonly string[]).includes(k))
    .map(([k, v]) => [k, normalizeValue(k, v)]);
}

/** Rebuilds the current values (latest unexpired data point per field) and the completeness score. */
export async function refreshFields(db: { query: (...a: any[]) => Promise<any> }, ids: string[]) {
  if (!ids.length) return;
  await utcQuery(db as any,
    `UPDATE prospects p SET fields = coalesce((
       SELECT jsonb_object_agg(x.field, x.value) FROM (
         SELECT DISTINCT ON (d.field) d.field, d.value FROM prospect_data_points d
         WHERE d.prospect_id = p.id AND (d.expires_at IS NULL OR d.expires_at > now())
         ORDER BY d.field, d.captured_at DESC, d.id DESC) x), '{}'::jsonb), updated_at = now()
     WHERE p.id = ANY ($1::varchar[])`, [ids]);
  // Completeness 0–100: reachable (email / phone) matters most.
  await utcQuery(db as any,
    `UPDATE prospects SET score = (CASE WHEN fields ? 'email' THEN 35 ELSE 0 END) + (CASE WHEN fields ? 'phone' THEN 30 ELSE 0 END)
       + (CASE WHEN fields ? 'name' THEN 10 ELSE 0 END) + (CASE WHEN fields ? 'company' OR fields ? 'website' THEN 10 ELSE 0 END)
       + (CASE WHEN fields ? 'title' OR fields ? 'listing_id' THEN 10 ELSE 0 END) + (CASE WHEN fields ? 'area' OR fields ? 'city' THEN 5 ELSE 0 END)
     WHERE id = ANY ($1::varchar[])`, [ids]);
}

export async function addEvent(db: { query: (...a: any[]) => Promise<any> }, userId: string, prospectId: string, type: string, detail: Record<string, unknown> = {}) {
  await utcQuery(db as any, `INSERT INTO prospect_events (prospect_id, user_id, type, detail) VALUES ($1, $2, $3, $4)`, [prospectId, userId, type, JSON.stringify(detail)]);
}

/**
 * Stores (or adds to) a prospect. Throws ProspectPolicyError when the policy refuses it.
 * The same record of a source (sourceRecordId), or any record sharing a de-duplication key, gets the new data points
 * instead of a second prospect.
 */
export async function captureProspect(userId: string, input: CaptureInput, opts: { source?: Source } = {}): Promise<CaptureResult> {
  const source = opts.source ?? (await assertSourceUse(input.sourceKey, input.sourceUrl));
  const capturedAt = input.capturedAt ?? new Date();
  if (capturedAt.getTime() > Date.now() + 60_000) throw new ProspectPolicyError(400, "invalid_capture_date", "The capture date is in the future");
  const fields = cleanFields(input.fields);
  if (!fields.length) throw new ProspectPolicyError(400, "no_data", "Nothing to store: no known fields with a value");

  const hashes = matchHashesOf(fields.flatMap(([f, v]) => identifiersOfField(f, v)));
  const blocked = await findSuppression(userId, hashes);
  if (blocked) throw new ProspectSuppressedError(blocked.hint, blocked.scope);

  const stored: [string, string, Date | null][] = [];
  const dropped: string[] = [];
  for (const [field, value] of fields) {
    const days = retentionDays(source.fieldRetention, field);
    if (days === 0) dropped.push(field);
    else stored.push([field, value, days == null ? null : new Date(capturedAt.getTime() + days * DAY_MS)]);
  }
  if (!stored.length) {
    throw new ProspectPolicyError(422, "nothing_storable", `"${source.name}" doesn't allow storing ${dropped.join(", ")}`);
  }

  // A name is only shown as the record's name when it may be kept for good.
  const kind = input.kind === "person" ? "person" : "company";
  const name = stored.find(([f, , exp]) => (f === "name" || f === "company") && exp === null)?.[1];
  const displayName = name ?? `${source.name} record${input.sourceRecordId ? ` ${input.sourceRecordId}` : ""}`;
  // Keys only from values we keep (never from a field the source doesn't let us store).
  const keys = dedupeKeysOf(kind, Object.fromEntries(stored.map(([f, v]) => [f, v])), source.key);

  const client = await pool.connect();
  try {
    await utcQuery(client, "BEGIN");
    // One capture at a time per workspace and key, so two searches finding the same person don't both create it.
    for (const k of [...keys].sort()) await utcQuery(client, `SELECT pg_advisory_xact_lock(hashtext($1))`, [`prospect:${userId}:${k}`]);
    let prospectId: string | null = null;
    let created = false;
    if (input.intoProspectId) {
      const { rows } = await utcQuery(client, `SELECT id FROM prospects WHERE id = $1 AND user_id = $2 FOR UPDATE`, [input.intoProspectId, userId]);
      if (!rows[0]) throw new ProspectPolicyError(404, "not_found", "Prospect not found");
      prospectId = rows[0].id;
    }
    if (!prospectId && input.sourceRecordId) {
      const { rows } = await utcQuery(client,
        `SELECT id FROM prospects WHERE user_id = $1 AND source_key = $2 AND source_record_id = $3 FOR UPDATE`,
        [userId, source.key, input.sourceRecordId],
      );
      prospectId = rows[0]?.id ?? null;
    }
    if (!prospectId && keys.length) {
      const { rows } = await utcQuery(client,
        `SELECT id FROM prospects WHERE user_id = $1 AND dedupe_keys && $2::text[] ORDER BY created_at LIMIT 1 FOR UPDATE`, [userId, keys]);
      prospectId = rows[0]?.id ?? null;
    }
    if (!prospectId) {
      const { rows } = await utcQuery(client,
        `INSERT INTO prospects (user_id, kind, display_name, source_key, source_url, source_record_id, captured_at, dedupe_keys)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [userId, kind, displayName.slice(0, 300), source.key, input.sourceUrl ?? null, input.sourceRecordId ?? null, capturedAt, keys],
      );
      prospectId = rows[0].id;
      created = true;
    } else {
      await utcQuery(client,
        `UPDATE prospects SET dedupe_keys = ARRAY(SELECT DISTINCT unnest(dedupe_keys || $2::text[])),
           display_name = CASE WHEN ${PLACEHOLDER_NAME_SQL} AND $3::text IS NOT NULL THEN $3 ELSE display_name END
         WHERE id = $1`, [prospectId, keys, name ?? null]);
    }
    for (const [field, value, expiresAt] of stored) {
      // The same value from the same source again only refreshes its date.
      const { rowCount } = await utcQuery(client,
        `UPDATE prospect_data_points SET captured_at = $5, expires_at = $6, source_url = coalesce($7, source_url)
         WHERE prospect_id = $1 AND field = $2 AND value = $3 AND source_key = $4`,
        [prospectId, field, value, source.key, capturedAt, expiresAt, input.sourceUrl ?? null]);
      if (rowCount) continue;
      await utcQuery(client,
        `INSERT INTO prospect_data_points (prospect_id, field, value, source_key, source_url, captured_at, expires_at, match_hashes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [prospectId, field, value, source.key, input.sourceUrl ?? null, capturedAt, expiresAt, matchHashesOf(identifiersOfField(field, value))],
      );
    }
    await refreshFields(client, [prospectId!]);
    let newInSearch = false;
    if (input.searchId) {
      const { rowCount } = await utcQuery(client,
        `INSERT INTO prospect_search_members (search_id, prospect_id, source_key) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [input.searchId, prospectId, source.key]);
      newInSearch = (rowCount ?? 0) > 0;
    }
    if (created) await addEvent(client, userId, prospectId!, "found", { source: source.name, searchId: input.searchId ?? null });
    else await addEvent(client, userId, prospectId!, "updated", { source: source.name, fields: stored.map(([f]) => f), searchId: input.searchId ?? null });
    await utcQuery(client, "COMMIT");
    return { prospectId: prospectId!, stored: stored.map(([f]) => f), dropped, created, merged: !created, newInSearch };
  } catch (err) {
    await utcQuery(client, "ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ── Import of the workspace's own list ──────────────────────────────────────────────

const COLUMN_ALIASES: Record<string, string> = {
  first_name: "name", full_name: "name", contact_name: "name", owner: "name", owner_name: "name", agent_name: "name",
  company_name: "company", organisation: "company", organization: "company", business: "company", business_name: "company",
  job_title: "title", position: "title", email_address: "email", mobile: "phone", phone_number: "phone", telephone: "phone", whatsapp: "phone",
  url: "website", web: "website", linkedin: "linkedin_url", linkedin_profile: "linkedin_url",
  community: "area", neighbourhood: "area", neighborhood: "area", location: "area", district: "area",
  type: "property_type", property: "property_type", beds: "bedrooms", bedroom: "bedrooms", purpose: "listing_type",
  rent_or_sale: "listing_type", asking_price: "price", rent: "price", reference: "listing_id", ref: "listing_id", listing_reference: "listing_id",
  category: "industry", sector: "industry",
};
export const headerKey = (h: string) => { const k = h.trim().toLowerCase().replace(/[\s-]+/g, "_"); return COLUMN_ALIASES[k] ?? k; };

export type ImportResult = { added: number; merged: number; suppressed: number; skipped: number; total: number; errors: string[] };

/** Rows of the workspace's own list, captured as source "user_import" (file name, upload time), into a search if given. */
export async function importProspectRows(userId: string, rows: Record<string, string>[], fileName: string, searchId: string | null = null): Promise<ImportResult> {
  const source = await assertSourceUse("user_import");
  if (rows.length > 50_000) throw new ProspectPolicyError(400, "too_many_rows", "The file has more than 50,000 rows. Split it into smaller files.");
  const capturedAt = new Date();
  const result: ImportResult = { added: 0, merged: 0, suppressed: 0, skipped: 0, total: rows.length, errors: [] };
  for (const [i, row] of rows.entries()) {
    const kind = row.name && !row.company ? "person" : "company";
    try {
      const r = await captureProspect(userId, { sourceKey: source.key, sourceUrl: `upload:${fileName}`, capturedAt, kind, fields: row, searchId }, { source });
      if (r.created) result.added++; else result.merged++;
    } catch (err: any) {
      if (err instanceof ProspectSuppressedError) result.suppressed++;
      else if (err instanceof ProspectPolicyError) {
        result.skipped++;
        if (result.errors.length < 10) result.errors.push(`Row ${i + 2}: ${err.message}`);
      } else throw err;
    }
  }
  return result;
}

/** A CSV of the workspace's own contacts (PRO-01 import). */
export async function importProspects(userId: string, csv: string, fileName: string, searchId: string | null = null): Promise<ImportResult> {
  const parsed = Papa.parse<Record<string, string>>(csv.replace(/^﻿/, ""), { header: true, skipEmptyLines: true, transformHeader: headerKey });
  return importProspectRows(userId, parsed.data, fileName, searchId);
}

/** A .csv or .xlsx export (PRO-04 generic import): the first sheet, the first row as headers. */
export async function importProspectFile(userId: string, buffer: Buffer, fileName: string, searchId: string | null = null): Promise<ImportResult> {
  if (/\.csv$/i.test(fileName) || !/\.(xlsx|xls)$/i.test(fileName)) return importProspects(userId, buffer.toString("utf-8"), fileName, searchId);
  const { readSpreadsheet, SpreadsheetError } = await import("../contact-imports/spreadsheet");
  let sheets;
  try {
    sheets = await readSpreadsheet(buffer, fileName);
  } catch (e) {
    if (e instanceof SpreadsheetError) throw new ProspectPolicyError(400, "bad_file", e.message);
    throw e;
  }
  const rows = sheets[0]?.rows ?? [];
  const headerAt = rows.findIndex((r) => r.filter((c) => String(c ?? "").trim()).length >= 2);
  if (headerAt < 0) throw new ProspectPolicyError(400, "empty_file", "The file has no header row");
  const headers = rows[headerAt].map((h) => headerKey(String(h ?? "")));
  const data = rows.slice(headerAt + 1).filter((r) => r.some((c) => String(c ?? "").trim()))
    .map((r) => Object.fromEntries(headers.map((h, i) => [h, String(r[i] ?? "")]).filter(([h]) => h)));
  return importProspectRows(userId, data, fileName, searchId);
}

// ── Reading (PRO-02 review screen) ───────────────────────────────────────────────────

export interface ProspectFilters {
  searchId?: string; status?: string[]; source?: string; q?: string; area?: string; city?: string; country?: string; propertyType?: string;
  listingType?: string; industry?: string; bedroomsMin?: number; bedroomsMax?: number; priceMin?: number; priceMax?: number;
  reachable?: boolean; field?: string; value?: string;
}

const num = (v: unknown) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));
export function filtersFrom(q: Record<string, unknown>): ProspectFilters {
  const s = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : undefined);
  const status = s(q.status)?.split(",").filter((x) => (PROSPECT_STATUSES as readonly string[]).includes(x));
  return {
    searchId: s(q.searchId) && ID.test(String(q.searchId)) ? String(q.searchId) : undefined,
    status: status?.length ? status : undefined, source: s(q.source), q: s(q.q), area: s(q.area), city: s(q.city), country: s(q.country),
    propertyType: s(q.propertyType), listingType: s(q.listingType), industry: s(q.industry),
    bedroomsMin: num(q.bedroomsMin), bedroomsMax: num(q.bedroomsMax), priceMin: num(q.priceMin), priceMax: num(q.priceMax),
    reachable: q.reachable === "true" ? true : q.reachable === "false" ? false : undefined,
    field: s(q.field) && /^[a-z_]{2,40}$/.test(String(q.field)) ? String(q.field) : undefined, value: s(q.value),
  };
}

/** WHERE clause for the filters (parameters from $2; $1 is the workspace). */
function whereOf(f: ProspectFilters): { sql: string; params: unknown[] } {
  const parts = ["p.user_id = $1"];
  const params: unknown[] = [];
  const p = (v: unknown) => { params.push(v); return `$${params.length + 1}`; };
  const like = (field: string, v: string) => parts.push(`p.fields ->> '${field}' ILIKE ${p(`%${v}%`)}`);
  if (f.searchId) parts.push(`EXISTS (SELECT 1 FROM prospect_search_members m WHERE m.prospect_id = p.id AND m.search_id = ${p(f.searchId)})`);
  if (f.status) parts.push(`p.status = ANY (${p(f.status)}::text[])`);
  if (f.source) parts.push(`(p.source_key = ${p(f.source)} OR EXISTS (SELECT 1 FROM prospect_data_points d WHERE d.prospect_id = p.id AND d.source_key = $${params.length + 1}))`);
  if (f.q) parts.push(`(p.display_name ILIKE ${p(`%${f.q}%`)} OR p.fields::text ILIKE $${params.length + 1})`);
  if (f.area) parts.push(`(p.fields ->> 'area' ILIKE ${p(`%${f.area}%`)} OR p.fields ->> 'city' ILIKE $${params.length + 1} OR p.fields ->> 'address' ILIKE $${params.length + 1})`);
  if (f.city) like("city", f.city);
  if (f.country) parts.push(`upper(p.fields ->> 'country') = ${p(f.country.toUpperCase())}`);
  if (f.propertyType) like("property_type", f.propertyType);
  if (f.listingType) like("listing_type", f.listingType);
  if (f.industry) like("industry", f.industry);
  const n = (field: string) => `NULLIF(regexp_replace(p.fields ->> '${field}', '[^0-9.]', '', 'g'), '')::numeric`;
  if (f.bedroomsMin !== undefined) parts.push(`${n("bedrooms")} >= ${p(f.bedroomsMin)}`);
  if (f.bedroomsMax !== undefined) parts.push(`${n("bedrooms")} <= ${p(f.bedroomsMax)}`);
  if (f.priceMin !== undefined) parts.push(`${n("price")} >= ${p(f.priceMin)}`);
  if (f.priceMax !== undefined) parts.push(`${n("price")} <= ${p(f.priceMax)}`);
  if (f.reachable !== undefined) parts.push(`${f.reachable ? "" : "NOT "}(p.fields ? 'email' OR p.fields ? 'phone')`);
  if (f.field && f.value) parts.push(`p.fields ->> ${p(f.field)} ILIKE ${p(`%${f.value}%`)}`);
  return { sql: parts.join(" AND "), params };
}

/** The live sequence step of each prospect (for "next action"). */
const RUN_LATERAL = `LEFT JOIN LATERAL (
    SELECT r.status AS run_status, to_char(r.next_run_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS run_next_at,
           (SELECT n -> 'data' ->> 'label' FROM jsonb_array_elements(v.graph -> 'nodes') n WHERE n ->> 'id' = r.current_node_id) AS run_step
    FROM prospect_enrollments e JOIN automation_runs r ON r.id = e.run_id JOIN automation_versions v ON v.id = r.version_id
    WHERE e.prospect_id = p.id ORDER BY e.enrolled_at DESC LIMIT 1) run ON true`;

function listRow(r: any) {
  const fields = r.fields ?? {};
  const reachable = !!(fields.email || fields.phone);
  const run = r.run_status ? { status: r.run_status, nextRunAt: r.run_next_at, nextStep: r.run_step } : null;
  return {
    id: r.id, kind: r.kind, displayName: r.display_name, sourceKey: r.source_key, sourceName: r.source_name, sourceUrl: r.source_url,
    capturedAt: r.captured_at, status: r.status, statusLabel: STATUS_LABEL[r.status as ProspectStatus] ?? r.status, score: r.score,
    fields, reachable, dataPoints: r.data_points, contactId: r.contact_id, nextAction: nextAction(r.status, reachable, run),
    // Its real name can only be shown live from Google (a lookup that costs a call), until a name it may keep arrives.
    nameFromGoogle: !!fields.place_id && isPlaceholderName(r.display_name ?? ""),
  };
}

export async function listProspects(userId: string, opts: { page?: number; pageSize?: number; filters?: ProspectFilters; sort?: string }) {
  const pageSize = Math.min(Math.max(opts.pageSize ?? 50, 1), 200);
  const page = Math.max(opts.page ?? 1, 1);
  const w = whereOf(opts.filters ?? {});
  const order = opts.sort === "score" ? "p.score DESC NULLS LAST, p.created_at DESC" : opts.sort === "name" ? "p.display_name" : "p.created_at DESC";
  const [list, count, statuses] = await Promise.all([
    utcQuery(pool,
      `SELECT p.id, p.kind, p.display_name, p.source_key, s.name AS source_name, p.source_url, p.captured_at, p.status, p.score, p.fields, p.contact_id,
              (SELECT count(*)::int FROM prospect_data_points d WHERE d.prospect_id = p.id) AS data_points, run.*
       FROM prospects p JOIN prospect_sources s ON s.key = p.source_key ${RUN_LATERAL}
       WHERE ${w.sql} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      [userId, ...w.params],
    ),
    utcQuery(pool, `SELECT count(*)::int AS n FROM prospects p WHERE ${w.sql}`, [userId, ...w.params]),
    // Counts per status for the same filters except the status itself.
    (() => { const ws = whereOf({ ...(opts.filters ?? {}), status: undefined }); return utcQuery(pool, `SELECT p.status, count(*)::int AS n FROM prospects p WHERE ${ws.sql} GROUP BY 1`, [userId, ...ws.params]); })(),
  ]);
  return {
    data: list.rows.map(listRow),
    total: count.rows[0].n, page, pageSize,
    statusCounts: Object.fromEntries(statuses.rows.map((r: any) => [r.status, r.n])),
  };
}

export async function getProspect(userId: string, id: string) {
  if (!ID.test(id)) return null;
  const { rows } = await utcQuery(pool,
    `SELECT p.*, s.name AS source_name, (SELECT count(*)::int FROM prospect_data_points d WHERE d.prospect_id = p.id) AS data_points, run.*
     FROM prospects p JOIN prospect_sources s ON s.key = p.source_key ${RUN_LATERAL} WHERE p.id = $1 AND p.user_id = $2`,
    [id, userId],
  );
  const p = rows[0];
  if (!p) return null;
  const [points, events, searches, enrollments, messages, meetings] = await Promise.all([
    utcQuery(pool,
      `SELECT d.id, d.field, d.value, d.source_key, s.name AS source_name, d.source_url, d.captured_at, d.expires_at
       FROM prospect_data_points d JOIN prospect_sources s ON s.key = d.source_key
       WHERE d.prospect_id = $1 ORDER BY d.field, d.captured_at DESC`, [id]),
    utcQuery(pool, `SELECT type, detail, created_at FROM prospect_events WHERE prospect_id = $1 ORDER BY created_at DESC, id LIMIT 200`, [id]),
    utcQuery(pool,
      `SELECT s.id, s.name, m.added_at FROM prospect_search_members m JOIN prospect_searches s ON s.id = m.search_id WHERE m.prospect_id = $1 ORDER BY m.added_at`, [id]),
    utcQuery(pool,
      `SELECT e.campaign_id, c.name AS campaign_name, c.status AS campaign_status, e.status, e.detail, e.enrolled_at, e.run_id,
              r.status AS run_status, r.exit_reason, r.next_run_at
       FROM prospect_enrollments e JOIN messaging_campaigns c ON c.id = e.campaign_id LEFT JOIN automation_runs r ON r.id = e.run_id
       WHERE e.prospect_id = $1 ORDER BY e.enrolled_at DESC`, [id]),
    // Outreach and replies with the linked contact (every channel), newest first.
    p.contact_id
      ? utcQuery(pool,
          `SELECT m.id, c.channel, m.direction, left(coalesce(m.body, ''), 500) AS body, m.delivery_status, m.occurred_at, m.metadata ->> 'nodeId' AS node_id
           FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id
           WHERE c.user_id = $1 AND c.global_contact_id = $2 ORDER BY m.occurred_at DESC LIMIT 100`, [userId, p.contact_id])
      : Promise.resolve({ rows: [] as any[] }),
    // PRO-07: meetings booked with them (from a reply, the booking page or an agent)
    p.contact_id
      ? utcQuery(pool,
          `SELECT id, to_char(appointment_date, 'YYYY-MM-DD') AS date, left(appointment_time::text, 5) AS time, duration, service_name, status, calendar_event_id IS NOT NULL AS on_calendar
           FROM appointments WHERE user_id = $1 AND global_contact_id = $2 ORDER BY appointment_date DESC, appointment_time DESC LIMIT 20`, [userId, p.contact_id])
      : Promise.resolve({ rows: [] as any[] }),
  ]);
  const runSteps = enrollments.rows.length
    ? await utcQuery(pool,
        `SELECT s.run_id, s.node_id, s.node_type, s.status, s.message, coalesce(s.finished_at, s.started_at) AS at
         FROM automation_run_steps s WHERE s.run_id = ANY ($1::varchar[]) ORDER BY coalesce(s.finished_at, s.started_at) DESC LIMIT 100`,
        [enrollments.rows.map((e: any) => e.run_id).filter(Boolean)])
    : { rows: [] as any[] };
  const base = listRow(p);
  return {
    ...base, sourceRecordId: p.source_record_id, createdAt: p.created_at,
    dataPoints: points.rows.map((d: any) => ({
      id: d.id, field: d.field, value: d.value, sourceKey: d.source_key, sourceName: d.source_name,
      sourceUrl: d.source_url, capturedAt: d.captured_at, expiresAt: d.expires_at,
    })),
    searches: searches.rows.map((s: any) => ({ id: s.id, name: s.name, addedAt: s.added_at })),
    meetings: meetings.rows.map((m: any) => ({ id: m.id, date: m.date, time: m.time, duration: m.duration, title: m.service_name, status: m.status, onCalendar: m.on_calendar })),
    campaigns: enrollments.rows.map((e: any) => ({
      campaignId: e.campaign_id, name: e.campaign_name, campaignStatus: e.campaign_status, status: e.status, detail: e.detail, enrolledAt: e.enrolled_at,
      runStatus: e.run_status, exitReason: e.exit_reason, nextRunAt: e.next_run_at,
    })),
    // One timeline: what happened to the record, each sequence step, and every message both ways.
    history: [
      ...events.rows.map((e: any) => ({ at: e.created_at, kind: "event", type: e.type, detail: e.detail })),
      ...runSteps.rows.map((s: any) => ({ at: s.at, kind: "step", type: s.node_type, detail: { status: s.status, message: s.message, nodeId: s.node_id } })),
      ...messages.rows.map((m: any) => ({ at: m.occurred_at, kind: "message", type: `${m.direction}_${m.channel}`, detail: { body: m.body, status: m.delivery_status } })),
    ].sort((a, b) => String(b.at).localeCompare(String(a.at))),
  };
}

export async function deleteProspect(userId: string, id: string): Promise<boolean> {
  if (!ID.test(id)) return false;
  const { rowCount } = await utcQuery(pool, `DELETE FROM prospects WHERE id = $1 AND user_id = $2`, [id, userId]);
  return (rowCount ?? 0) > 0;
}

// ── Review actions (PRO-02) ──────────────────────────────────────────────────────────

/** Sets a status on many prospects (by ids, or every prospect matching the filters). Returns what changed and what was refused. */
export async function setStatus(userId: string, sel: { ids?: unknown; filters?: ProspectFilters }, status: string, note?: string | null) {
  if (!(PROSPECT_STATUSES as readonly string[]).includes(status)) throw new ProspectPolicyError(400, "invalid_status", "Unknown status");
  let ids: string[];
  if (Array.isArray(sel.ids)) {
    ids = sel.ids.filter((x): x is string => typeof x === "string" && ID.test(x)).slice(0, 10_000);
  } else if (sel.filters) {
    const w = whereOf(sel.filters);
    ids = (await utcQuery(pool, `SELECT p.id FROM prospects p WHERE ${w.sql} LIMIT 10000`, [userId, ...w.params])).rows.map((r: any) => r.id);
  } else throw new ProspectPolicyError(400, "no_selection", "Choose prospects first");
  if (!ids.length) return { changed: 0, refused: 0 };
  const { rows } = await utcQuery(pool, `SELECT id, status, contact_id FROM prospects WHERE user_id = $1 AND id = ANY ($2::varchar[])`, [userId, ids]);
  const ok = rows.filter((r: any) => canSetStatus(r.status, status));
  for (let i = 0; i < ok.length; i += 1000) {
    const chunk = ok.slice(i, i + 1000);
    await utcQuery(pool, `UPDATE prospects SET status = $3, status_changed_at = now(), updated_at = now() WHERE user_id = $1 AND id = ANY ($2::varchar[])`,
      [userId, chunk.map((r: any) => r.id), status]);
    await utcQuery(pool,
      `INSERT INTO prospect_events (prospect_id, user_id, type, detail)
       SELECT x.id, $1, 'status', jsonb_build_object('from', x.status, 'to', $3::text, 'note', $4::text)
       FROM jsonb_to_recordset($2::jsonb) AS x(id varchar, status text)`,
      [userId, JSON.stringify(chunk.map((r: any) => ({ id: r.id, status: r.status }))), status, note ?? null]);
  }
  // Lost: their sequences stop at once.
  if (status === "lost") {
    const contacts = ok.map((r: any) => r.contact_id).filter(Boolean);
    if (contacts.length) await stopProspectRuns(userId, contacts, "marked_lost");
  }
  return { changed: ok.length, refused: rows.length - ok.length };
}

/** Stops the prospect-campaign sequences of these contacts. */
export async function stopProspectRuns(userId: string, contactIds: string[], reason: string) {
  await utcQuery(pool,
    `UPDATE automation_runs r SET status = 'exited', exit_reason = $3, finished_at = now(), next_run_at = now(), locked_until = NULL, updated_at = now()
     FROM messaging_campaigns c
     WHERE c.user_id = $1 AND c.prospect_search_id IS NOT NULL AND r.automation_id = c.automation_id
       AND r.global_contact_id = ANY ($2::varchar[]) AND r.status IN ('active', 'waiting')`,
    [userId, contactIds, reason]);
}

/** Edits: each changed field is captured as a new data point with source "manual_entry" (the history keeps the old ones). */
export async function editProspect(userId: string, id: string, raw: Record<string, unknown>) {
  const { rows } = await utcQuery(pool, `SELECT id, kind, fields, status FROM prospects WHERE id = $1 AND user_id = $2`, [id, userId]);
  const p = rows[0];
  if (!p) throw new ProspectPolicyError(404, "not_found", "Prospect not found");
  if (p.status === "opted_out") throw new ProspectPolicyError(409, "opted_out", "This person opted out; their details can't be changed");
  const changed: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw ?? {})) {
    if (!(PROSPECT_FIELDS as readonly string[]).includes(k) || ["place_id", "lat", "lng", "yelp_id"].includes(k)) continue;
    const value = normalizeValue(k, String(v ?? "").trim().slice(0, 2000));
    if (value && value !== (p.fields ?? {})[k]) changed[k] = value;
  }
  if (!Object.keys(changed).length) return getProspect(userId, id);
  if (changed.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(changed.email)) throw new ProspectPolicyError(400, "invalid_email", "Enter a valid email address");
  // The same rules as a capture: the suppression check, and provenance (source "manual_entry", who and when).
  const source = await assertSourceUse("manual_entry");
  const hashes = matchHashesOf(Object.entries(changed).flatMap(([f, v]) => identifiersOfField(f, v)));
  const blocked = await findSuppression(userId, hashes);
  if (blocked) throw new ProspectSuppressedError(blocked.hint, blocked.scope);
  const client = await pool.connect();
  try {
    await utcQuery(client, "BEGIN");
    const now = new Date();
    for (const [field, value] of Object.entries(changed)) {
      await utcQuery(client,
        `INSERT INTO prospect_data_points (prospect_id, field, value, source_key, source_url, captured_at, match_hashes) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, field, value, source.key, `user:${userId}`, now, matchHashesOf(identifiersOfField(field, value))]);
    }
    const keys = dedupeKeysOf(p.kind, { ...(p.fields ?? {}), ...changed }, "manual_entry");
    await utcQuery(client, `UPDATE prospects SET dedupe_keys = ARRAY(SELECT DISTINCT unnest(dedupe_keys || $2::text[])) WHERE id = $1`, [id, keys]);
    if (changed.company && p.kind === "company") await utcQuery(client, `UPDATE prospects SET display_name = $2 WHERE id = $1`, [id, changed.company.slice(0, 300)]);
    if (changed.name && p.kind === "person") await utcQuery(client, `UPDATE prospects SET display_name = $2 WHERE id = $1`, [id, changed.name.slice(0, 300)]);
    await refreshFields(client, [id]);
    await addEvent(client, userId, id, "edited", { fields: Object.keys(changed) });
    await utcQuery(client, "COMMIT");
  } catch (e) {
    await utcQuery(client, "ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  return getProspect(userId, id);
}

/** Merges duplicates into one prospect: data points, searches, history and campaigns move over; the others are deleted. */
export async function mergeProspects(userId: string, keepId: string, otherIds: unknown) {
  const others = (Array.isArray(otherIds) ? otherIds : []).filter((x): x is string => typeof x === "string" && ID.test(x) && x !== keepId).slice(0, 50);
  if (!ID.test(keepId) || !others.length) throw new ProspectPolicyError(400, "no_selection", "Choose the prospect to keep and at least one duplicate");
  const client = await pool.connect();
  try {
    await utcQuery(client, "BEGIN");
    const { rows } = await utcQuery(client, `SELECT id, status, dedupe_keys FROM prospects WHERE user_id = $1 AND id = ANY ($2::varchar[]) FOR UPDATE`, [userId, [keepId, ...others]]);
    if (!rows.find((r: any) => r.id === keepId) || rows.length !== others.length + 1) throw new ProspectPolicyError(404, "not_found", "Prospect not found");
    await utcQuery(client, `UPDATE prospect_data_points SET prospect_id = $1 WHERE prospect_id = ANY ($2::varchar[])`, [keepId, others]);
    await utcQuery(client, `UPDATE prospect_events SET prospect_id = $1 WHERE prospect_id = ANY ($2::varchar[])`, [keepId, others]);
    await utcQuery(client,
      `INSERT INTO prospect_search_members (search_id, prospect_id, source_key, added_at)
       SELECT search_id, $1, source_key, added_at FROM prospect_search_members WHERE prospect_id = ANY ($2::varchar[]) ON CONFLICT DO NOTHING`, [keepId, others]);
    await utcQuery(client,
      `INSERT INTO prospect_enrollments (campaign_id, prospect_id, contact_id, run_id, status, detail, enrolled_at)
       SELECT campaign_id, $1, contact_id, run_id, status, detail, enrolled_at FROM prospect_enrollments WHERE prospect_id = ANY ($2::varchar[]) ON CONFLICT DO NOTHING`, [keepId, others]);
    // The furthest status wins (an outreach status is never lost by merging).
    const rank = (s: string) => (PROSPECT_STATUSES as readonly string[]).indexOf(s) + ((["opted_out"].includes(s)) ? 100 : 0);
    const best = rows.reduce((a: any, b: any) => (rank(b.status) > rank(a.status) ? b : a));
    await utcQuery(client,
      `UPDATE prospects SET dedupe_keys = $2::text[], status = $3,
         contact_id = coalesce(contact_id, (SELECT contact_id FROM prospects WHERE id = ANY ($4::varchar[]) AND contact_id IS NOT NULL LIMIT 1))
       WHERE id = $1`,
      [keepId, [...new Set(rows.flatMap((r: any) => r.dedupe_keys ?? []))], best.status, others]);
    await utcQuery(client, `DELETE FROM prospects WHERE id = ANY ($1::varchar[])`, [others]);
    await refreshFields(client, [keepId]);
    await addEvent(client, userId, keepId, "merged", { count: others.length });
    await utcQuery(client, "COMMIT");
  } catch (e) {
    await utcQuery(client, "ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  return getProspect(userId, keepId);
}

/** CSV of the prospects matching the filters: status, source, capture date and every current field. */
export async function exportProspects(userId: string, filters: ProspectFilters): Promise<string> {
  const w = whereOf(filters);
  const { rows } = await utcQuery(pool,
    `SELECT p.display_name, p.kind, p.status, s.name AS source_name, p.source_url, p.captured_at, p.score, p.fields
     FROM prospects p JOIN prospect_sources s ON s.key = p.source_key WHERE ${w.sql} ORDER BY p.created_at DESC LIMIT 50000`,
    [userId, ...w.params]);
  const cols = (PROSPECT_FIELDS as readonly string[]).filter((f) => rows.some((r: any) => r.fields?.[f] !== undefined));
  return Papa.unparse({
    fields: ["display_name", "kind", "status", "score", "source", "source_url", "captured_at", ...cols],
    data: rows.map((r: any) => [r.display_name, r.kind, r.status, r.score ?? "", r.source_name, r.source_url ?? "",
      r.captured_at instanceof Date ? r.captured_at.toISOString() : String(r.captured_at), ...cols.map((c) => r.fields?.[c] ?? "")]),
  });
}

// ── Maintenance ──────────────────────────────────────────────────────────────────────

/** Deletes data points whose retention ended (and refreshes those prospects), and old rate-limit counters. */
export async function purgeExpiredProspectData(): Promise<{ dataPoints: number }> {
  const points = await utcQuery(pool, `DELETE FROM prospect_data_points WHERE expires_at IS NOT NULL AND expires_at <= now() RETURNING prospect_id`);
  const ids = [...new Set(points.rows.map((r: any) => r.prospect_id as string))];
  for (let i = 0; i < ids.length; i += 1000) await refreshFields(pool, ids.slice(i, i + 1000));
  await utcQuery(pool, `DELETE FROM prospect_source_usage WHERE window_start < now() - interval '2 days'`);
  return { dataPoints: points.rowCount ?? 0 };
}

let maintenance: NodeJS.Timeout | null = null;

export function startProspectMaintenance() {
  if (maintenance) return;
  const run = () => purgeExpiredProspectData()
    .then((r) => { if (r.dataPoints) console.log(`[Prospecting] purged ${r.dataPoints} expired data point(s)`); })
    .catch((err) => console.error("[Prospecting] purge failed:", err?.message ?? err));
  setTimeout(run, 30_000).unref?.();
  maintenance = setInterval(run, 60 * 60_000);
  maintenance.unref?.();
}
