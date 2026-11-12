/**
 * IND-02: custom fields per workspace.
 *   definitions   per record type (contacts, leads, properties, tasks, tickets); a key can't be reused within a type
 *   values        set on a record through setValues (checked and converted per type; required fields enforced)
 *   filters       "budget_aed:gte:1000000" on lists (pipeline board, records list) and segments
 *   report        count / sum / average / min / max of a number or amount field, grouped by stage, pipeline or a
 *                 choice field; or counts per option of a choice field
 *   AI            fields marked "AI may see" are given to chatbots and agents as context (aiContextFor)
 * Values live in each record's custom_fields; removing a definition keeps the values (they show again if re-added).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import {
  aiContextLines, coerceValues, displayValue, FIELD_ENTITIES, FieldInputError, filterSql, MAX_FIELDS_PER_ENTITY, normalizeFieldDef, parseFieldFilters,
  type FieldDef, type FieldEntity,
} from "@shared/custom-fields";

export class CustomFieldError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}

const ID = /^[0-9a-f-]{36}$/i;
/** Where each record type keeps its values. */
const TABLE: Record<FieldEntity, string> = { contact: "global_contacts", lead: "leads", property: "properties", task: "tasks", ticket: "maintenance_tickets" };

const toDef = (r: any): FieldDef & { id: string } => ({
  id: r.id, key: r.key, entity: r.entity, label: r.label, labelAr: r.label_ar, type: r.type, options: r.options ?? [], currency: r.currency,
  required: r.required, aiVisible: r.ai_visible, position: r.position,
});

const cache = new Map<string, { at: number; defs: Array<FieldDef & { id: string }> }>();
const forget = (userId: string) => { for (const k of cache.keys()) if (k.startsWith(`${userId}:`)) cache.delete(k); };

export async function listDefs(userId: string, entity?: FieldEntity | null): Promise<Array<FieldDef & { id: string }>> {
  const key = `${userId}:${entity ?? "*"}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 30_000) return hit.defs;
  const { rows } = await utcQuery(pool,
    `SELECT * FROM custom_field_defs WHERE user_id = $1 AND ($2::text IS NULL OR entity = $2) ORDER BY entity, position, created_at`, [userId, entity ?? null]);
  const defs = rows.map(toDef);
  cache.set(key, { at: Date.now(), defs });
  return defs;
}

const entityOf = (v: unknown): FieldEntity => {
  if (!(FIELD_ENTITIES as readonly string[]).includes(String(v))) throw new CustomFieldError(400, "Unknown record type");
  return v as FieldEntity;
};

function parseDef(raw: unknown, base?: FieldDef) {
  try {
    return normalizeFieldDef(raw, base);
  } catch (e) {
    if (e instanceof FieldInputError) throw new CustomFieldError(400, e.message);
    throw e;
  }
}

export async function createDef(userId: string, raw: any) {
  const d = parseDef(raw);
  const existing = await listDefs(userId, d.entity);
  if (existing.length >= MAX_FIELDS_PER_ENTITY) throw new CustomFieldError(400, `At most ${MAX_FIELDS_PER_ENTITY} fields per record type`);
  if (existing.some((x) => x.key === d.key)) throw new CustomFieldError(409, `A field with the key "${d.key}" already exists`);
  const { rows } = await utcQuery(pool,
    `INSERT INTO custom_field_defs (user_id, entity, key, label, label_ar, type, options, currency, required, ai_visible, position)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
    [userId, d.entity, d.key, d.label, d.labelAr, d.type, d.options, d.currency, d.required, d.aiVisible, raw?.position === undefined ? existing.length : d.position]);
  forget(userId);
  return toDef(rows[0]);
}

/** Label, options, required, AI visibility and position change; the key, record type and type don't (values depend on them). */
export async function updateDef(userId: string, id: string, raw: any) {
  if (!ID.test(id)) throw new CustomFieldError(404, "Field not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM custom_field_defs WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new CustomFieldError(404, "Field not found");
  const base = toDef(rows[0]);
  const d = parseDef({ ...raw, entity: base.entity, type: base.type, key: base.key }, base);
  const { rows: out } = await utcQuery(pool,
    `UPDATE custom_field_defs SET label = $3, label_ar = $4, options = $5, currency = $6, required = $7, ai_visible = $8, position = $9, updated_at = now()
     WHERE id = $1 AND user_id = $2 RETURNING *`,
    [id, userId, d.label, d.labelAr, d.options, d.currency, d.required, d.aiVisible, d.position]);
  forget(userId);
  return toDef(out[0]);
}

export async function deleteDef(userId: string, id: string) {
  if (!ID.test(id)) throw new CustomFieldError(404, "Field not found");
  const { rowCount } = await utcQuery(pool, `DELETE FROM custom_field_defs WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rowCount) throw new CustomFieldError(404, "Field not found");
  forget(userId);
  return { deleted: true, note: "The values stay on the records (they show again if the field is added back)" };
}

/** A record's values with their definitions (for forms and detail views). */
export async function getValues(userId: string, entity: FieldEntity, recordId: string) {
  if (!ID.test(recordId) && !/^[\w-]{1,64}$/.test(recordId)) throw new CustomFieldError(404, "Record not found");
  const { rows } = await utcQuery(pool, `SELECT custom_fields FROM ${TABLE[entity]} WHERE id = $1 AND user_id = $2`, [recordId, userId]);
  if (!rows[0]) throw new CustomFieldError(404, "Record not found");
  const defs = await listDefs(userId, entity);
  const values = rows[0].custom_fields ?? {};
  return { defs, values, display: Object.fromEntries(defs.map((d) => [d.key, displayValue(d, values[d.key])])) };
}

/** Sets values on a record (others on it are kept). Values for defined fields are checked; required fields must end up filled. */
export async function setValues(userId: string, entity: FieldEntity, recordId: string, input: Record<string, unknown>) {
  const defs = await listDefs(userId, entity);
  const { rows } = await utcQuery(pool, `SELECT custom_fields FROM ${TABLE[entity]} WHERE id = $1 AND user_id = $2`, [recordId, userId]);
  if (!rows[0]) throw new CustomFieldError(404, "Record not found");
  const only = Object.fromEntries(Object.entries(input ?? {}).filter(([k]) => defs.some((d) => d.key === k)));
  const { values, errors } = coerceValues(defs, only, { checkRequired: true, existing: rows[0].custom_fields ?? {} });
  if (Object.keys(errors).length) throw new CustomFieldError(400, Object.values(errors).join("; "), errors);
  const set = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== null));
  const unset = Object.entries(values).filter(([, v]) => v === null).map(([k]) => k);
  await utcQuery(pool,
    `UPDATE ${TABLE[entity]} SET custom_fields = (coalesce(custom_fields, '{}'::jsonb) - $4::text[]) || $3::jsonb WHERE id = $1 AND user_id = $2`,
    [recordId, userId, JSON.stringify(set), unset]);
  return getValues(userId, entity, recordId);
}

// ── Lists and reports ────────────────────────────────────────────────────────────────

const NAME: Record<FieldEntity, string> = {
  contact: `coalesce(nullif(r.display_name, ''), nullif(concat_ws(' ', r.first_name, r.last_name), ''), r.primary_email, r.primary_phone)`,
  lead: `coalesce(nullif(concat_ws(' ', r.first_name, r.last_name), ''), r.company, r.phone, r.email)`,
  property: `r.name`, task: `r.title`, ticket: `'#' || r.number::text`,
};

/** Records of a type filtered on custom fields (the API and the lists). */
export async function records(userId: string, entity: FieldEntity, q: { filters?: unknown; limit?: unknown }) {
  const defs = await listDefs(userId, entity);
  const filters = parseFieldFilters(q.filters, defs);
  const f = filterSql(filters, defs, "coalesce(r.custom_fields, '{}'::jsonb)", 2);
  const limit = Math.min(Math.max(Number(q.limit) || 100, 1), 500);
  const { rows } = await utcQuery(pool,
    `SELECT r.id, ${NAME[entity]} AS name, r.custom_fields FROM ${TABLE[entity]} r
     WHERE r.user_id = $1 ${entity === "contact" ? "AND r.merged_into_id IS NULL" : ""} ${f.sql.length ? `AND ${f.sql.join(" AND ")}` : ""}
     ORDER BY r.created_at DESC LIMIT ${limit}`, [userId, ...f.params]);
  return { filters, records: rows.map((r: any) => ({ id: r.id, name: r.name, customFields: r.custom_fields ?? {} })) };
}

/**
 * A report on one field. Number / amount fields: count, sum, average, min and max per group (stage, pipeline or a
 * choice field). Choice fields: how many records have each option. Filters narrow the records first.
 */
export async function report(userId: string, entity: FieldEntity, q: { field?: unknown; groupBy?: unknown; filters?: unknown }) {
  const defs = await listDefs(userId, entity);
  const field = defs.find((d) => d.key === q.field);
  if (!field) throw new CustomFieldError(400, "Choose a field to report on");
  const filters = parseFieldFilters(q.filters, defs);
  const f = filterSql(filters, defs, "coalesce(r.custom_fields, '{}'::jsonb)", 3);
  const where = `r.user_id = $1 ${f.sql.length ? `AND ${f.sql.join(" AND ")}` : ""}`;
  const numeric = field.type === "number" || field.type === "money";
  const val = `(CASE WHEN jsonb_typeof(r.custom_fields -> $2) = 'number' THEN (r.custom_fields ->> $2)::numeric WHEN (r.custom_fields ->> $2) ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (r.custom_fields ->> $2)::numeric END)`;
  let group = `'All'`;
  let join = "";
  const groupBy = String(q.groupBy ?? "");
  if (entity === "lead" && groupBy === "stage") {
    // Older leads carry only a stage key ("new"): shown by the standard stage's name.
    const { DEFAULT_STAGES } = await import("../storage/crm-storage");
    const names = DEFAULT_STAGES.map((st) => `WHEN '${st.stage}' THEN '${st.name.replace(/'/g, "''")}'`).join(" ");
    join = "LEFT JOIN lead_stages s ON s.id = r.stage_id";
    group = `coalesce(s.name, CASE r.stage ${names} ELSE r.stage END)`;
  } else if (entity === "lead" && groupBy === "pipeline") {
    join = "LEFT JOIN pipelines p ON p.id = r.pipeline_id OR (r.pipeline_id IS NULL AND p.user_id = r.user_id AND p.is_default)";
    group = `coalesce(p.name, 'Sales pipeline')`;
  }
  else if (groupBy) {
    const g = defs.find((d) => d.key === groupBy && d.type === "select");
    if (!g) throw new CustomFieldError(400, "Group by stage, pipeline or a choice field");
    group = `coalesce(r.custom_fields ->> ${`'${g.key.replace(/'/g, "")}'`}, '(empty)')`;
  }
  const params = [userId, field.key, ...f.params];
  if (numeric) {
    const { rows } = await utcQuery(pool,
      `SELECT ${group} AS grp, count(*)::int AS records, count(${val})::int AS with_value, sum(${val})::float AS sum, avg(${val})::float AS avg, min(${val})::float AS min, max(${val})::float AS max
       FROM ${TABLE[entity]} r ${join} WHERE ${where} GROUP BY 1 ORDER BY 1`, params);
    const t = rows.reduce((a: any, r: any) => ({ records: a.records + r.records, withValue: a.withValue + r.with_value, sum: a.sum + (r.sum ?? 0) }), { records: 0, withValue: 0, sum: 0 });
    return {
      field: { key: field.key, label: field.label, type: field.type, currency: field.currency }, groupBy: groupBy || null, filters,
      groups: rows.map((r: any) => ({ group: r.grp, records: r.records, withValue: r.with_value, sum: r.sum, avg: r.avg, min: r.min, max: r.max })),
      total: { ...t, avg: t.withValue ? t.sum / t.withValue : null },
    };
  }
  const { rows } = await utcQuery(pool,
    `SELECT ${group} AS grp, coalesce(r.custom_fields ->> $2, '(empty)') AS value, count(*)::int AS records
     FROM ${TABLE[entity]} r ${join} WHERE ${where} GROUP BY 1, 2 ORDER BY 1, 3 DESC`, params);
  return { field: { key: field.key, label: field.label, type: field.type }, groupBy: groupBy || null, filters, counts: rows.map((r: any) => ({ group: r.grp, value: r.value, records: r.records })) };
}

// ── AI context and API views ─────────────────────────────────────────────────────────

/** "Known details" for the AI about a contact (and their latest lead): only fields marked "AI may see". */
export async function aiContextFor(userId: string, contactId: string | null): Promise<string> {
  if (!contactId) return "";
  const [contactDefs, leadDefs] = await Promise.all([listDefs(userId, "contact"), listDefs(userId, "lead")]);
  if (!contactDefs.length && !leadDefs.length) return "";
  const { rows } = await utcQuery(pool,
    `SELECT gc.custom_fields AS c, (SELECT l.custom_fields FROM leads l WHERE l.user_id = gc.user_id AND l.global_contact_id = gc.id ORDER BY l.updated_at DESC LIMIT 1) AS l
     FROM global_contacts gc WHERE gc.id = $1 AND gc.user_id = $2`, [contactId, userId]);
  if (!rows[0]) return "";
  const lines = [...aiContextLines(contactDefs, rows[0].c), ...aiContextLines(leadDefs, rows[0].l)];
  return lines.length ? `Known details about this person (from the CRM):\n${lines.map((l) => `- ${l}`).join("\n")}` : "";
}

/** The values with their labels, for API / MCP responses: { key: { label, value, display } }. */
export async function labelled(userId: string, entity: FieldEntity, values: Record<string, unknown> | null | undefined) {
  const defs = await listDefs(userId, entity);
  const out: Record<string, { label: string; value: unknown; display: string }> = {};
  for (const [k, v] of Object.entries(values ?? {})) {
    const d = defs.find((x) => x.key === k);
    out[k] = { label: d?.label ?? k, value: v, display: d ? displayValue(d, v) : String(v ?? "") };
  }
  return out;
}

export { entityOf };
