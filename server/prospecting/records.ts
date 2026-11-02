/**
 * PRO-01: storing prospects. The only way prospect data gets in, so every record and every
 * data point carries its source and capture date, and the policy is applied on the way:
 *   - the source must be allowed and the URL not blocked (policy.ts);
 *   - an opted-out person or company is refused (suppression.ts);
 *   - fields the source doesn't let us keep are dropped, others get an expiry (field retention).
 * Expired data points are purged hourly (startProspectMaintenance).
 */
import Papa from "papaparse";
import { pool } from "../db";
import { assertSourceUse, ProspectPolicyError, type Source } from "./policy";
import { findSuppression } from "./suppression";
import { identifiersOfField, matchHashesOf, retentionDays } from "./identity";
import { utcQuery } from "../utils/utc-query";

export const PROSPECT_FIELDS = [
  "name", "company", "title", "email", "phone", "website", "linkedin_url", "address", "city", "country", "industry",
  "place_id", "lat", "lng", "yelp_id", "company_number", "notes",
] as const;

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
};

export type CaptureResult = { prospectId: string; stored: string[]; dropped: string[]; created: boolean };

const DAY_MS = 86_400_000;

function cleanFields(fields: CaptureInput["fields"]): [string, string][] {
  return Object.entries(fields)
    .map(([k, v]) => [k.trim().toLowerCase(), typeof v === "string" ? v.trim().slice(0, 2000) : ""] as [string, string])
    .filter(([k, v]) => v && (PROSPECT_FIELDS as readonly string[]).includes(k));
}

/**
 * Stores (or adds to) a prospect. Throws ProspectPolicyError when the policy refuses it.
 * With a sourceRecordId, a second capture of the same record adds data points to it.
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
  const name = stored.find(([f, , exp]) => (f === "name" || f === "company") && exp === null)?.[1];
  const displayName = name ?? `${source.name} record${input.sourceRecordId ? ` ${input.sourceRecordId}` : ""}`;
  const kind = input.kind === "person" ? "person" : "company";

  const client = await pool.connect();
  try {
    await utcQuery(client, "BEGIN");
    let prospectId: string | null = null;
    let created = false;
    if (input.sourceRecordId) {
      const { rows } = await utcQuery(client,
        `SELECT id FROM prospects WHERE user_id = $1 AND source_key = $2 AND source_record_id = $3 FOR UPDATE`,
        [userId, source.key, input.sourceRecordId],
      );
      prospectId = rows[0]?.id ?? null;
    }
    if (!prospectId) {
      const { rows } = await utcQuery(client,
        `INSERT INTO prospects (user_id, kind, display_name, source_key, source_url, source_record_id, captured_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [userId, kind, displayName.slice(0, 300), source.key, input.sourceUrl ?? null, input.sourceRecordId ?? null, capturedAt],
      );
      prospectId = rows[0].id;
      created = true;
    }
    for (const [field, value, expiresAt] of stored) {
      await utcQuery(client,
        `INSERT INTO prospect_data_points (prospect_id, field, value, source_key, source_url, captured_at, expires_at, match_hashes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [prospectId, field, value, source.key, input.sourceUrl ?? null, capturedAt, expiresAt, matchHashesOf(identifiersOfField(field, value))],
      );
    }
    await utcQuery(client, "COMMIT");
    return { prospectId: prospectId!, stored: stored.map(([f]) => f), dropped, created };
  } catch (err) {
    await utcQuery(client, "ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// ── Import of the workspace's own list ──────────────────────────────────────────────

const COLUMN_ALIASES: Record<string, string> = {
  first_name: "name", full_name: "name", contact_name: "name", company_name: "company", organisation: "company", organization: "company",
  job_title: "title", position: "title", email_address: "email", mobile: "phone", phone_number: "phone", telephone: "phone",
  url: "website", web: "website", linkedin: "linkedin_url", linkedin_profile: "linkedin_url",
};

export type ImportResult = { added: number; suppressed: number; skipped: number; total: number; errors: string[] };

/** A CSV of the workspace's own contacts, captured as source "user_import" (file name, upload time). */
export async function importProspects(userId: string, csv: string, fileName: string): Promise<ImportResult> {
  const source = await assertSourceUse("user_import");
  const parsed = Papa.parse<Record<string, string>>(csv.replace(/^﻿/, ""), {
    header: true, skipEmptyLines: true,
    transformHeader: (h) => { const k = h.trim().toLowerCase().replace(/[\s-]+/g, "_"); return COLUMN_ALIASES[k] ?? k; },
  });
  if (parsed.data.length > 50_000) throw new ProspectPolicyError(400, "too_many_rows", "The file has more than 50,000 rows. Split it into smaller files.");
  const capturedAt = new Date();
  const result: ImportResult = { added: 0, suppressed: 0, skipped: 0, total: parsed.data.length, errors: [] };
  for (const [i, row] of parsed.data.entries()) {
    const kind = row.name && !row.company ? "person" : "company";
    try {
      await captureProspect(userId, { sourceKey: source.key, sourceUrl: `upload:${fileName}`, capturedAt, kind, fields: row }, { source });
      result.added++;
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

// ── Reading ──────────────────────────────────────────────────────────────────────────

export async function listProspects(userId: string, opts: { page?: number; pageSize?: number }) {
  const pageSize = Math.min(Math.max(opts.pageSize ?? 50, 1), 200);
  const page = Math.max(opts.page ?? 1, 1);
  const [list, count] = await Promise.all([
    utcQuery(pool,
      `SELECT p.id, p.kind, p.display_name, p.source_key, s.name AS source_name, p.source_url, p.captured_at, p.status,
              (SELECT count(*)::int FROM prospect_data_points d WHERE d.prospect_id = p.id) AS data_points
       FROM prospects p JOIN prospect_sources s ON s.key = p.source_key
       WHERE p.user_id = $1 ORDER BY p.created_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      [userId],
    ),
    utcQuery(pool, `SELECT count(*)::int AS n FROM prospects WHERE user_id = $1`, [userId]),
  ]);
  return {
    data: list.rows.map((r: any) => ({
      id: r.id, kind: r.kind, displayName: r.display_name, sourceKey: r.source_key, sourceName: r.source_name,
      sourceUrl: r.source_url, capturedAt: r.captured_at, status: r.status, dataPoints: r.data_points,
    })),
    total: count.rows[0].n, page, pageSize,
  };
}

export async function getProspect(userId: string, id: string) {
  const { rows } = await utcQuery(pool,
    `SELECT p.*, s.name AS source_name FROM prospects p JOIN prospect_sources s ON s.key = p.source_key WHERE p.id = $1 AND p.user_id = $2`,
    [id, userId],
  );
  const p = rows[0];
  if (!p) return null;
  const points = await utcQuery(pool,
    `SELECT d.id, d.field, d.value, d.source_key, s.name AS source_name, d.source_url, d.captured_at, d.expires_at
     FROM prospect_data_points d JOIN prospect_sources s ON s.key = d.source_key
     WHERE d.prospect_id = $1 ORDER BY d.field, d.captured_at DESC`,
    [id],
  );
  return {
    id: p.id, kind: p.kind, displayName: p.display_name, sourceKey: p.source_key, sourceName: p.source_name,
    sourceUrl: p.source_url, sourceRecordId: p.source_record_id, capturedAt: p.captured_at, status: p.status,
    dataPoints: points.rows.map((d: any) => ({
      id: d.id, field: d.field, value: d.value, sourceKey: d.source_key, sourceName: d.source_name,
      sourceUrl: d.source_url, capturedAt: d.captured_at, expiresAt: d.expires_at,
    })),
  };
}

export async function deleteProspect(userId: string, id: string): Promise<boolean> {
  const { rowCount } = await utcQuery(pool, `DELETE FROM prospects WHERE id = $1 AND user_id = $2`, [id, userId]);
  return (rowCount ?? 0) > 0;
}

// ── Maintenance ──────────────────────────────────────────────────────────────────────

/** Deletes data points whose retention ended, and old rate-limit counters. */
export async function purgeExpiredProspectData(): Promise<{ dataPoints: number }> {
  const points = await utcQuery(pool, `DELETE FROM prospect_data_points WHERE expires_at IS NOT NULL AND expires_at <= now()`);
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
