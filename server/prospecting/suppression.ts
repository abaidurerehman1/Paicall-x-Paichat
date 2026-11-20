/**
 * PRO-01: opt-out from prospecting, honoured forever.
 *
 * An opt-out stores only a hash of the identifier (and a masked hint), never the raw value.
 * Adding one removes every prospect record holding that identifier (in the workspace, or in
 * every workspace for a platform-wide opt-out), and captureProspect() refuses it from then on.
 * There is deliberately no way to delete an opt-out.
 *
 * PRO-06: their outreach sequences stop first. An opt-out that comes from the outreach itself (unsubscribe link,
 * STOP) keeps an empty record with status "opted_out" (`keepRecords`), so the campaign's numbers still add up; every
 * personal value is deleted all the same.
 *
 * PRO-05: web-research facts still waiting for review that it covers (from that site, or that email or phone) go too.
 */
import { pool } from "../db";
import { hashIdentifier, identifiersOfField, maskIdentifier, matchHashesOf, normalizeIdentifier, type Identifier, type IdentifierKind } from "./identity";
import { utcQuery } from "../utils/utc-query";

export type SuppressionScope = string | null; // workspace owner's user id, or null = platform-wide
export const SUPPRESSION_KINDS: IdentifierKind[] = ["email", "phone", "domain", "linkedin"];

export class SuppressionInputError extends Error {}

export type SuppressResult = { added: number; alreadySuppressed: number; invalid: number; prospectsRemoved: number };

/**
 * Suppresses the identifiers. Unreadable values are counted, not stored. Returns how many
 * prospect records were removed because of it.
 */
export async function suppress(scope: SuppressionScope, ids: Identifier[], opts: { source: string; reason?: string | null; keepRecords?: boolean; prospectIds?: string[] }): Promise<SuppressResult> {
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
  if (!rows.length && !opts.prospectIds?.length) return { added: 0, alreadySuppressed: 0, invalid, prospectsRemoved: 0 };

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
    const { rows: hit } = await utcQuery(client,
      `SELECT p.id, p.user_id, p.contact_id FROM prospects p
       WHERE ($1::varchar IS NULL OR p.user_id = $1)
         AND (EXISTS (SELECT 1 FROM prospect_data_points d WHERE d.prospect_id = p.id AND d.match_hashes && $2::text[]) OR p.id = ANY ($3::varchar[]))`,
      [scope, rows.map((r) => r.hash), opts.prospectIds ?? []],
    );
    await dropPendingFindings(client, scope, new Set(rows.map((r) => r.hash)));
    // Their outreach stops at once (PRO-06).
    const contacts = hit.filter((p: any) => p.contact_id);
    if (contacts.length) {
      await utcQuery(client,
        `UPDATE automation_runs r SET status = 'exited', exit_reason = 'unsubscribed', finished_at = now(), next_run_at = now(), locked_until = NULL, updated_at = now()
         FROM messaging_campaigns c
         WHERE c.prospect_search_id IS NOT NULL AND r.automation_id = c.automation_id AND c.user_id = r.user_id
           AND r.global_contact_id = ANY ($1::varchar[]) AND r.status IN ('active', 'waiting')`,
        [contacts.map((p: any) => p.contact_id)]);
    }
    // Forget what we hold about them: every prospect with a matching data point goes (or is emptied).
    const ids = hit.map((p: any) => p.id);
    const removed = opts.keepRecords
      ? await utcQuery(client,
          `WITH gone AS (DELETE FROM prospect_data_points WHERE prospect_id = ANY ($1::varchar[]))
           UPDATE prospects SET status = 'opted_out', status_changed_at = now(), display_name = 'Opted out', fields = '{}'::jsonb,
             dedupe_keys = '{}', source_url = NULL, source_record_id = NULL, contact_id = NULL, score = NULL, updated_at = now()
           WHERE id = ANY ($1::varchar[])`, [ids])
      : await utcQuery(client, `DELETE FROM prospects WHERE id = ANY ($1::varchar[])`, [ids]);
    if (opts.keepRecords && ids.length) {
      await utcQuery(client,
        `INSERT INTO prospect_events (prospect_id, user_id, type, detail) SELECT id, user_id, 'opted_out', $2::jsonb FROM prospects WHERE id = ANY ($1::varchar[])`,
        [ids, JSON.stringify({ source: opts.source })]);
    }
    await utcQuery(client, "COMMIT");
    return { added, alreadySuppressed: rows.length - added, invalid, prospectsRemoved: removed.rowCount ?? 0 };
  } catch (err) {
    await utcQuery(client, "ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Deletes the web-research facts waiting for review that these opt-out hashes cover (their site, email or phone). */
async function dropPendingFindings(client: { query: (...a: any[]) => Promise<any> }, scope: SuppressionScope, hashes: Set<string>) {
  if (!hashes.size) return;
  const { rows } = await utcQuery(client,
    `SELECT id, domain, field, value FROM prospect_research_findings WHERE status = 'pending' AND ($1::varchar IS NULL OR user_id = $1)`, [scope]);
  const covered = rows.filter((f: any) =>
    matchHashesOf([...identifiersOfField("website", f.domain), ...identifiersOfField(f.field, f.value)]).some((h) => hashes.has(h)));
  if (covered.length) await utcQuery(client, `DELETE FROM prospect_research_findings WHERE id = ANY ($1::varchar[])`, [covered.map((f: any) => f.id)]);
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
