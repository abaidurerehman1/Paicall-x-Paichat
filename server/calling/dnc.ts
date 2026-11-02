/**
 * CAL-01: do-not-call lists. scope = a workspace's user id, or null for the platform-wide list.
 * Entries are matched on the last 10 digits (phoneMatchKey), so formatting doesn't matter.
 */
import Papa from "papaparse";
import { pool } from "../db";
import { phoneMatchKey } from "./compliance";
import { utcQuery } from "../utils/utc-query";

export type DncScope = string | null;

export const DNC_SOURCES = ["manual", "import", "registry", "call_classification", "call_transcript", "whatsapp_stop", "admin"] as const;

export class DncError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function entryRow(r: any) {
  return {
    id: r.id,
    phone: r.phone,
    source: r.source,
    reason: r.reason,
    sourceRef: r.source_ref,
    createdAt: r.created_at,
    scope: r.user_id ? "workspace" : "platform",
  };
}

/** Adds a number. Returns false when it was already on the list. */
export async function addDnc(scope: DncScope, phone: string, opts: { source: string; reason?: string | null; sourceRef?: string | null; createdBy?: string | null }) {
  const key = phoneMatchKey(phone);
  if (!key) throw new DncError(400, "Enter a phone number with at least 7 digits");
  const { rows } = await utcQuery(pool,
    `INSERT INTO dnc_entries (user_id, phone, match_key, source, reason, source_ref, created_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING *`,
    [scope, phone.trim().slice(0, 40), key, opts.source, opts.reason?.trim().slice(0, 500) || null, opts.sourceRef ?? null, opts.createdBy ?? null],
  );
  return rows[0] ? entryRow(rows[0]) : null;
}

export async function removeDnc(scope: DncScope, id: string) {
  const { rowCount } = await utcQuery(pool,
    `DELETE FROM dnc_entries WHERE id = $1 AND user_id IS NOT DISTINCT FROM $2`,
    [id, scope],
  );
  if (!rowCount) throw new DncError(404, "Entry not found");
}

export async function listDnc(scope: DncScope, opts: { search?: string; page?: number; pageSize?: number }) {
  const pageSize = Math.min(Math.max(opts.pageSize ?? 50, 1), 200);
  const page = Math.max(opts.page ?? 1, 1);
  const search = (opts.search ?? "").trim();
  const digits = search.replace(/\D/g, "");
  const params: unknown[] = [scope];
  let filter = "";
  if (search) {
    params.push(`%${digits || search}%`, `%${search}%`);
    filter = ` AND (match_key LIKE $2 OR phone ILIKE $3 OR reason ILIKE $3 OR source ILIKE $3)`;
  }
  const [list, count] = await Promise.all([
    utcQuery(pool,
      `SELECT * FROM dnc_entries WHERE user_id IS NOT DISTINCT FROM $1${filter}
       ORDER BY created_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      params,
    ),
    utcQuery(pool, `SELECT count(*)::int AS n FROM dnc_entries WHERE user_id IS NOT DISTINCT FROM $1${filter}`, params),
  ]);
  return { data: list.rows.map(entryRow), total: count.rows[0].n, page, pageSize };
}

const PHONE_COLUMNS = ["phone", "phone_number", "number", "telephone", "mobile", "msisdn"];
const REASON_COLUMNS = ["reason", "note", "notes"];

/**
 * Imports a CSV (a phone column and an optional reason column; a file with one number per line
 * also works). Returns how many were added, already listed, or unreadable.
 */
export async function importDnc(scope: DncScope, csv: string, opts: { source: "import" | "registry"; fileName?: string; createdBy?: string | null }) {
  const text = csv.replace(/^﻿/, "");
  const parsed = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: true, transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, "_") });
  const fields = parsed.meta.fields ?? [];
  const phoneCol = PHONE_COLUMNS.find((c) => fields.includes(c));
  const reasonCol = REASON_COLUMNS.find((c) => fields.includes(c));

  let rows: { phone: string; reason: string | null }[];
  if (phoneCol) {
    rows = parsed.data.map((r) => ({ phone: String(r[phoneCol] ?? ""), reason: reasonCol ? String(r[reasonCol] ?? "") || null : null }));
  } else {
    // No header we recognise: one number per line, first column.
    rows = Papa.parse<string[]>(text, { skipEmptyLines: true }).data.map((r) => ({ phone: String(r[0] ?? ""), reason: null }));
  }
  if (rows.length > 200_000) throw new DncError(400, "The file has more than 200,000 rows. Split it into smaller files.");

  const seen = new Set<string>();
  const valid: { phone: string; key: string; reason: string | null }[] = [];
  let invalid = 0;
  for (const r of rows) {
    const key = phoneMatchKey(r.phone);
    if (!key) {
      if (r.phone.trim()) invalid++;
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    valid.push({ phone: r.phone.trim().slice(0, 40), key, reason: r.reason?.trim().slice(0, 500) || null });
  }

  let added = 0;
  const CHUNK = 2000;
  for (let i = 0; i < valid.length; i += CHUNK) {
    const chunk = valid.slice(i, i + CHUNK);
    const { rowCount } = await utcQuery(pool,
      `INSERT INTO dnc_entries (user_id, phone, match_key, source, reason, source_ref, created_by_user_id)
       SELECT $1, p, k, $2, r, $3, $4 FROM unnest($5::text[], $6::text[], $7::text[]) AS t(p, k, r)
       ON CONFLICT DO NOTHING`,
      [scope, opts.source, opts.fileName ?? null, opts.createdBy ?? null, chunk.map((c) => c.phone), chunk.map((c) => c.key), chunk.map((c) => c.reason)],
    );
    added += rowCount ?? 0;
  }
  return { added, alreadyListed: valid.length - added, invalid, total: rows.length };
}

/** The whole list as CSV (phone, source, reason, added at, reference). */
export async function exportDnc(scope: DncScope): Promise<string> {
  const { rows } = await utcQuery(pool,
    `SELECT phone, source, reason, created_at, source_ref FROM dnc_entries WHERE user_id IS NOT DISTINCT FROM $1 ORDER BY created_at`,
    [scope],
  );
  return Papa.unparse({
    fields: ["phone", "source", "reason", "added_at", "reference"],
    data: rows.map((r: any) => [r.phone, r.source, r.reason ?? "", new Date(r.created_at).toISOString(), r.source_ref ?? ""]),
  });
}

/** Which of these numbers are on the list(s) a workspace honours (match keys). */
export async function dncKeysAmong(userId: string, phones: string[], platform: boolean): Promise<Set<string>> {
  const keys = Array.from(new Set(phones.map(phoneMatchKey).filter((k): k is string => !!k)));
  if (!keys.length) return new Set();
  const { rows } = await utcQuery(pool,
    `SELECT DISTINCT match_key FROM dnc_entries WHERE match_key = ANY($2::text[]) AND (user_id = $1 OR ($3 AND user_id IS NULL))`,
    [userId, keys, platform],
  );
  return new Set(rows.map((r: any) => r.match_key));
}
