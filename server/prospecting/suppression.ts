/**
 * PRO-01: opt-out from prospecting, honoured forever.
 *
 * An opt-out stores only a hash of the identifier (and a masked hint), never the raw value.
 * Adding one removes every prospect record holding that identifier (in the workspace, or in
 * every workspace for a platform-wide opt-out), and captureProspect() refuses it from then on.
 * There is deliberately no way to delete an opt-out.
 */
import { pool } from "../db";
import { hashIdentifier, maskIdentifier, normalizeIdentifier, type Identifier, type IdentifierKind } from "./identity";
import { utcQuery } from "../utils/utc-query";

export type SuppressionScope = string | null; // workspace owner's user id, or null = platform-wide
export const SUPPRESSION_KINDS: IdentifierKind[] = ["email", "phone", "domain", "linkedin"];

export class SuppressionInputError extends Error {}

export type SuppressResult = { added: number; alreadySuppressed: number; invalid: number; prospectsRemoved: number };

/**
 * Suppresses the identifiers. Unreadable values are counted, not stored. Returns how many
 * prospect records were removed because of it.
 */
export async function suppress(scope: SuppressionScope, ids: Identifier[], opts: { source: string; reason?: string | null }): Promise<SuppressResult> {
  const rows: { kind: IdentifierKind; hash: string; hint: string }[] = [];
  const seen = new Set<string>();
  let invalid = 0;
  for (const id of ids) {
    if (!SUPPRESSION_KINDS.includes(id.kind)) throw new SuppressionInputError(`Unknown opt-out type "${id.kind}"`);
    const n = normalizeIdentifier(id);
    if (!n) { invalid++; continue; }
    const hash = hashIdentifier(id.kind, n);
    if (seen.has(hash)) continue;
    seen.add(hash);
    rows.push({ kind: id.kind, hash, hint: maskIdentifier(id.kind, n) });
  }
  if (!rows.length) return { added: 0, alreadySuppressed: 0, invalid, prospectsRemoved: 0 };

  const client = await pool.connect();
  try {
    await utcQuery(client, "BEGIN");
    let added = 0;
    for (let i = 0; i < rows.length; i += 2000) {
      const chunk = rows.slice(i, i + 2000);
      const res = await utcQuery(client,
        `INSERT INTO prospect_suppressions (user_id, kind, value_hash, hint, source, reason)
         SELECT $1, k, h, m, $2, $3 FROM unnest($4::text[], $5::text[], $6::text[]) AS t(k, h, m)
         ON CONFLICT DO NOTHING`,
        [scope, opts.source, opts.reason?.trim().slice(0, 500) || null, chunk.map((r) => r.kind), chunk.map((r) => r.hash), chunk.map((r) => r.hint)],
      );
      added += res.rowCount ?? 0;
    }
    // Forget what we hold about them: every prospect with a matching data point goes.
    const removed = await utcQuery(client,
      `DELETE FROM prospects p
       WHERE ($1::varchar IS NULL OR p.user_id = $1)
         AND EXISTS (SELECT 1 FROM prospect_data_points d WHERE d.prospect_id = p.id AND d.match_hashes && $2::text[])`,
      [scope, rows.map((r) => r.hash)],
    );
    await utcQuery(client, "COMMIT");
    return { added, alreadySuppressed: rows.length - added, invalid, prospectsRemoved: removed.rowCount ?? 0 };
  } catch (err) {
    await utcQuery(client, "ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** The opt-out that blocks any of these hashes for this workspace (its own or platform-wide), if any. */
export async function findSuppression(userId: string, hashes: string[]): Promise<{ kind: string; hint: string; scope: "workspace" | "platform" } | null> {
  if (!hashes.length) return null;
  const { rows } = await utcQuery(pool,
    `SELECT kind, hint, user_id FROM prospect_suppressions WHERE value_hash = ANY($2::text[]) AND (user_id = $1 OR user_id IS NULL) LIMIT 1`,
    [userId, hashes],
  );
  return rows[0] ? { kind: rows[0].kind, hint: rows[0].hint, scope: rows[0].user_id ? "workspace" : "platform" } : null;
}

export async function listSuppressions(scope: SuppressionScope, opts: { search?: string; page?: number; pageSize?: number }) {
  const pageSize = Math.min(Math.max(opts.pageSize ?? 50, 1), 200);
  const page = Math.max(opts.page ?? 1, 1);
  const params: unknown[] = [scope];
  let filter = "";
  const search = (opts.search ?? "").trim();
  if (search) {
    // Exact lookups only (values are hashed): try the search as each kind of identifier.
    const hashes = SUPPRESSION_KINDS.map((kind) => {
      const n = normalizeIdentifier({ kind, value: search });
      return n ? hashIdentifier(kind, n) : null;
    }).filter(Boolean);
    params.push(hashes, `%${search.toLowerCase()}%`);
    filter = ` AND (value_hash = ANY($2::text[]) OR hint ILIKE $3)`;
  }
  const [list, count] = await Promise.all([
    utcQuery(pool, `SELECT id, kind, hint, source, reason, created_at FROM prospect_suppressions WHERE user_id IS NOT DISTINCT FROM $1${filter}
                ORDER BY created_at DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params),
    utcQuery(pool, `SELECT count(*)::int AS n FROM prospect_suppressions WHERE user_id IS NOT DISTINCT FROM $1${filter}`, params),
  ]);
  return {
    data: list.rows.map((r: any) => ({ id: r.id, kind: r.kind, hint: r.hint, source: r.source, reason: r.reason, createdAt: r.created_at })),
    total: count.rows[0].n, page, pageSize,
  };
}

/** Identifiers from an opt-out request body: { email?, phone?, website?, domain?, linkedin? }. */
export function identifiersFromBody(b: any): Identifier[] {
  const out: Identifier[] = [];
  const add = (kind: IdentifierKind, v: unknown) => { if (typeof v === "string" && v.trim()) out.push({ kind, value: v.trim().slice(0, 300) }); };
  add("email", b?.email);
  add("phone", b?.phone);
  add("domain", b?.domain ?? b?.website);
  add("linkedin", b?.linkedin);
  return out;
}

/** Identifiers from a CSV of opt-outs (columns email / phone / domain / website / linkedin, any subset). */
export function identifiersFromRows(rows: Record<string, string>[]): Identifier[] {
  return rows.flatMap((r) => identifiersFromBody(Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim().toLowerCase(), v]))));
}
