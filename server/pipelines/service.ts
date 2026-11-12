/**
 * IND-02: lead pipelines. Every account has a default pipeline (the CRM board's stages, as before); businesses can add
 * more (e.g. "Buyers" and "Owners"), each with its own stages. A lead belongs to one pipeline and one of its stages.
 *
 *   ensureDefaultPipeline   the default pipeline (created on first use, holding the account's existing stages)
 *   list / create / update / delete   pipelines with their stages and lead counts
 *   board                   one pipeline's leads by stage, with custom-field filters and values
 *   moveLead                to a stage (of any pipeline): stage, stage key and pipeline change together
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { stageKey as plainKey } from "@shared/funnel";
import { DEFAULT_STAGES } from "../storage/crm-storage";
import { filterSql, parseFieldFilters, type FieldDef } from "@shared/custom-fields";

/** A stage's key as leads store it: the classic default stages keep their short keys (new, hot …), others from the name. */
export const stageKey = (name: string) => DEFAULT_STAGES.find((s) => s.name === name)?.stage ?? plainKey(name);

export class PipelineError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const ID = /^[0-9a-f-]{36}$/i;
const HEX = /^#[0-9a-f]{6}$/i;

/** The account's default pipeline id; created (with the account's loose stages and leads) when missing. */
export async function ensureDefaultPipeline(userId: string, db: { query: (...a: any[]) => Promise<any> } = pool): Promise<string> {
  const found = await utcQuery(db as any, `SELECT id FROM pipelines WHERE user_id = $1 AND is_default`, [userId]);
  let id: string | undefined = found.rows[0]?.id;
  if (!id) {
    const made = await utcQuery(db as any,
      `INSERT INTO pipelines (user_id, name, is_default, position) VALUES ($1, 'Sales pipeline', true, 0)
       ON CONFLICT (user_id) WHERE is_default DO NOTHING RETURNING id`, [userId]);
    id = made.rows[0]?.id ?? (await utcQuery(db as any, `SELECT id FROM pipelines WHERE user_id = $1 AND is_default`, [userId])).rows[0].id;
  }
  await utcQuery(db as any, `UPDATE lead_stages SET pipeline_id = $2 WHERE user_id = $1 AND pipeline_id IS NULL`, [userId, id]);
  return id!;
}

/** The default pipeline with its standard stages (a new account has none until its first board is opened). */
async function ensureDefaultBoard(userId: string) {
  const { CRMStorage } = await import("../storage/crm-storage");
  await CRMStorage.ensureDefaultStages(userId);
}

export async function listPipelines(userId: string) {
  await ensureDefaultBoard(userId);
  const { rows } = await utcQuery(pool,
    `SELECT p.*, (SELECT count(*)::int FROM leads l WHERE l.user_id = p.user_id AND (l.pipeline_id = p.id OR (p.is_default AND l.pipeline_id IS NULL))) AS leads,
       coalesce((SELECT json_agg(json_build_object('id', s.id, 'name', s.name, 'color', s.color, 'order', s."order", 'key', s.name) ORDER BY s."order")
                 FROM lead_stages s WHERE s.pipeline_id = p.id), '[]') AS stages
     FROM pipelines p WHERE p.user_id = $1 ORDER BY p.is_default DESC, p.position, p.created_at`, [userId]);
  return rows.map((r: any) => ({
    id: r.id, name: r.name, isDefault: r.is_default, position: r.position, leads: r.leads,
    stages: (r.stages ?? []).map((s: any) => ({ ...s, key: stageKey(s.name) })),
  }));
}

function stagesInput(raw: unknown): Array<{ name: string; color: string }> {
  const list = Array.isArray(raw) ? raw : [];
  const stages = list.map((s: any) => ({ name: String(s?.name ?? s ?? "").trim().slice(0, 60), color: HEX.test(String(s?.color ?? "")) ? String(s.color) : "#6B7280" })).filter((s) => s.name);
  if (stages.length < 2) throw new PipelineError(400, "A pipeline needs at least 2 stages");
  if (stages.length > 20) throw new PipelineError(400, "At most 20 stages");
  if (new Set(stages.map((s) => stageKey(s.name))).size !== stages.length) throw new PipelineError(400, "Each stage needs a different name");
  return stages;
}

export async function createPipeline(userId: string, raw: any) {
  const name = String(raw?.name ?? "").trim().slice(0, 80);
  if (!name) throw new PipelineError(400, "Give the pipeline a name");
  const stages = stagesInput(raw?.stages);
  await ensureDefaultPipeline(userId);
  const { rows: count } = await utcQuery(pool, `SELECT count(*)::int AS n FROM pipelines WHERE user_id = $1`, [userId]);
  if (count[0].n >= 20) throw new PipelineError(400, "At most 20 pipelines");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await utcQuery(client, `INSERT INTO pipelines (user_id, name, position) VALUES ($1, $2, $3) RETURNING id`, [userId, name, count[0].n]);
    for (const [i, s] of stages.entries()) {
      await utcQuery(client, `INSERT INTO lead_stages (user_id, pipeline_id, name, color, "order", is_default, is_custom) VALUES ($1, $2, $3, $4, $5, false, true)`,
        [userId, rows[0].id, s.name, s.color, i]);
    }
    await client.query("COMMIT");
    return (await listPipelines(userId)).find((p) => p.id === rows[0].id)!;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function own(userId: string, id: string) {
  if (!ID.test(id)) throw new PipelineError(404, "Pipeline not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM pipelines WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new PipelineError(404, "Pipeline not found");
  return rows[0];
}

/** Rename, and add / rename / recolour / reorder stages (a stage with leads can't be removed here). */
export async function updatePipeline(userId: string, id: string, raw: any) {
  const p = await own(userId, id);
  const name = raw?.name === undefined ? p.name : String(raw.name).trim().slice(0, 80) || p.name;
  await utcQuery(pool, `UPDATE pipelines SET name = $3, updated_at = now() WHERE id = $1 AND user_id = $2`, [id, userId, name]);
  if (Array.isArray(raw?.stages)) {
    const wanted = raw.stages.map((s: any, i: number) => ({ id: ID.test(String(s?.id ?? "")) ? String(s.id) : null, name: String(s?.name ?? "").trim().slice(0, 60), color: HEX.test(String(s?.color ?? "")) ? s.color : "#6B7280", order: i }))
      .filter((s: any) => s.name);
    stagesInput(wanted);
    const { rows: current } = await utcQuery(pool, `SELECT s.id, (SELECT count(*)::int FROM leads l WHERE l.stage_id = s.id) AS leads FROM lead_stages s WHERE s.pipeline_id = $1`, [id]);
    const removed = current.filter((c: any) => !wanted.some((w: any) => w.id === c.id));
    if (removed.some((r: any) => r.leads > 0)) throw new PipelineError(409, "A stage that still has leads can't be removed: move its leads first");
    for (const r of removed) await utcQuery(pool, `DELETE FROM lead_stages WHERE id = $1 AND user_id = $2`, [r.id, userId]);
    for (const w of wanted) {
      if (w.id && current.some((c: any) => c.id === w.id)) {
        await utcQuery(pool, `UPDATE lead_stages SET name = $3, color = $4, "order" = $5, updated_at = now() WHERE id = $1 AND user_id = $2`, [w.id, userId, w.name, w.color, w.order]);
      } else {
        await utcQuery(pool, `INSERT INTO lead_stages (user_id, pipeline_id, name, color, "order", is_default, is_custom) VALUES ($1, $2, $3, $4, $5, false, true)`, [userId, id, w.name, w.color, w.order]);
      }
    }
  }
  return (await listPipelines(userId)).find((x) => x.id === id)!;
}

/** Only an empty, non-default pipeline can be deleted. */
export async function deletePipeline(userId: string, id: string) {
  const p = await own(userId, id);
  if (p.is_default) throw new PipelineError(409, "The default pipeline can't be deleted");
  const { rows } = await utcQuery(pool, `SELECT count(*)::int AS n FROM leads WHERE pipeline_id = $1`, [id]);
  if (rows[0].n) throw new PipelineError(409, `${rows[0].n} lead(s) are in this pipeline: move them first`);
  await utcQuery(pool, `DELETE FROM pipelines WHERE id = $1 AND user_id = $2`, [id, userId]);
  return { deleted: true };
}

/** One pipeline's leads by stage (with custom-field filters), and the field values for columns. */
export async function board(userId: string, id: string, q: { filters?: unknown; search?: unknown }, defs: FieldDef[]) {
  const p = await own(userId, id);
  if (p.is_default) await ensureDefaultBoard(userId);
  const { rows: stages } = await utcQuery(pool, `SELECT id, name, color, "order" FROM lead_stages WHERE pipeline_id = $1 ORDER BY "order"`, [id]);
  const filters = parseFieldFilters(q.filters, defs);
  const f = filterSql(filters, defs, "coalesce(l.custom_fields, '{}'::jsonb)", 4);
  const search = typeof q.search === "string" && q.search.trim() ? `%${q.search.trim().slice(0, 100)}%` : null;
  const { rows } = await utcQuery(pool,
    `SELECT l.id, l.first_name, l.last_name, l.phone, l.email, l.company, l.stage, l.stage_id, l.custom_fields, l.lead_score, l.updated_at
     FROM leads l
     WHERE l.user_id = $1 AND (l.pipeline_id = $2 OR ($3::boolean AND l.pipeline_id IS NULL))
       ${search ? `AND (concat_ws(' ', l.first_name, l.last_name, l.company, l.email, l.phone) ILIKE $${4 + f.params.length})` : ""}
       ${f.sql.length ? `AND ${f.sql.join(" AND ")}` : ""}
     ORDER BY l.updated_at DESC LIMIT 1000`,
    [userId, id, p.is_default, ...f.params, ...(search ? [search] : [])]);
  // A lead sits in the stage it points to, else (older leads) the stage whose name matches its stage key.
  const byKey = new Map(stages.map((s: any) => [stageKey(s.name), s.id]));
  const placed = rows.map((l: any) => ({
    id: l.id, name: [l.first_name, l.last_name].filter(Boolean).join(" ") || l.company || l.phone || l.email || "Lead", phone: l.phone, email: l.email,
    company: l.company, score: l.lead_score, customFields: l.custom_fields ?? {}, updatedAt: l.updated_at,
    stageId: stages.some((s: any) => s.id === l.stage_id) ? l.stage_id : byKey.get(l.stage) ?? stages[0]?.id ?? null,
  }));
  return {
    pipeline: { id: p.id, name: p.name, isDefault: p.is_default },
    stages: stages.map((s: any) => ({ id: s.id, name: s.name, color: s.color, key: stageKey(s.name), count: placed.filter((l: any) => l.stageId === s.id).length })),
    leads: placed, total: placed.length, filters,
  };
}

/** Moves a lead to a stage (possibly of another pipeline). The stage-changed automation event fires as for any stage change. */
export async function moveLead(userId: string, leadId: string, stageId: string) {
  if (!ID.test(leadId) || !ID.test(stageId)) throw new PipelineError(404, "Lead or stage not found");
  const { rows: s } = await utcQuery(pool, `SELECT id, name, pipeline_id FROM lead_stages WHERE id = $1 AND user_id = $2`, [stageId, userId]);
  if (!s[0]) throw new PipelineError(404, "Stage not found");
  const pipelineId = s[0].pipeline_id ?? (await ensureDefaultPipeline(userId));
  const { rowCount } = await utcQuery(pool,
    `UPDATE leads SET stage_id = $3, stage = $4, pipeline_id = $5, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1 AND user_id = $2`,
    [leadId, userId, stageId, stageKey(s[0].name), pipelineId]);
  if (!rowCount) throw new PipelineError(404, "Lead not found");
  return { leadId, stageId, pipelineId, stage: stageKey(s[0].name) };
}
