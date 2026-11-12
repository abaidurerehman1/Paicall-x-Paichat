/**
 * IND-02: custom fields. A workspace defines its own fields per record type (contacts, leads, properties, tasks,
 * tickets): a label (English and Arabic), a type, options, a currency, whether it is required, and whether the AI may
 * see it. Values are stored in each record's custom_fields under the field's key. Pure; unit-tested in
 * server/tests/ind01-02-06-agt08.test.ts.
 */

export const FIELD_ENTITIES = ["contact", "lead", "property", "task", "ticket"] as const;
export type FieldEntity = (typeof FIELD_ENTITIES)[number];
export const ENTITY_LABEL: Record<FieldEntity, string> = { contact: "Contacts", lead: "Leads", property: "Properties", task: "Tasks", ticket: "Maintenance tickets" };

export const FIELD_TYPES = ["text", "long_text", "number", "money", "date", "select", "multi_select", "checkbox", "email", "phone", "url"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const FIELD_TYPE_LABEL: Record<FieldType, string> = {
  text: "Text", long_text: "Long text", number: "Number", money: "Amount (currency)", date: "Date", select: "Choice", multi_select: "Several choices",
  checkbox: "Yes / no", email: "Email", phone: "Phone", url: "Link",
};

export interface FieldDef {
  key: string;
  entity: FieldEntity;
  label: string;
  labelAr: string | null;
  type: FieldType;
  options: string[];
  currency: string | null;
  required: boolean;
  aiVisible: boolean;
  position: number;
}

export class FieldInputError extends Error {}

export const MAX_FIELDS_PER_ENTITY = 50;
/** Keys built-in features already use on records; a custom field can't take them. */
const RESERVED = new Set(["id", "name", "first_name", "last_name", "email", "phone", "company", "stage", "intro", "status"]);

/** "Budget (AED)" → "budget_aed". */
export function fieldKey(label: string): string {
  return label.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
}

const str = (v: unknown, max: number) => (v === undefined || v === null ? "" : String(v)).trim().slice(0, max);

export function normalizeFieldDef(raw: any, base?: FieldDef): FieldDef {
  const r = raw && typeof raw === "object" ? raw : {};
  const entity = (r.entity ?? base?.entity) as FieldEntity;
  if (!(FIELD_ENTITIES as readonly string[]).includes(entity)) throw new FieldInputError("Choose what the field is for (contacts, leads, properties, tasks or tickets)");
  const label = r.label === undefined ? base?.label ?? "" : str(r.label, 80);
  if (!label) throw new FieldInputError("Give the field a name");
  const type = (r.type ?? base?.type) as FieldType;
  if (!(FIELD_TYPES as readonly string[]).includes(type)) throw new FieldInputError("Choose a field type");
  const key = base?.key ?? (str(r.key, 40) ? fieldKey(String(r.key)) : fieldKey(label));
  if (!/^[a-z][a-z0-9_]{0,39}$/.test(key)) throw new FieldInputError("The field needs a name with letters (it becomes its key, e.g. budget_aed)");
  if (!base && RESERVED.has(key)) throw new FieldInputError(`"${key}" is used by a built-in field: choose another name`);
  const options = r.options === undefined ? base?.options ?? [] : [...new Set((Array.isArray(r.options) ? r.options : String(r.options ?? "").split(/\n|,/)).map((o: unknown) => str(o, 80)).filter(Boolean))].slice(0, 50) as string[];
  if ((type === "select" || type === "multi_select") && options.length < 2) throw new FieldInputError("A choice field needs at least 2 options");
  const currency = type === "money" ? (str(r.currency ?? base?.currency, 3).toUpperCase() || "USD") : null;
  if (currency && !/^[A-Z]{3}$/.test(currency)) throw new FieldInputError("The currency is a 3-letter code (AED, USD …)");
  return {
    key, entity, label, labelAr: r.labelAr === undefined ? base?.labelAr ?? null : str(r.labelAr, 80) || null, type,
    options: type === "select" || type === "multi_select" ? options : [], currency,
    required: typeof r.required === "boolean" ? r.required : base?.required ?? false,
    aiVisible: typeof r.aiVisible === "boolean" ? r.aiVisible : base?.aiVisible ?? true,
    position: Number.isFinite(Number(r.position)) ? Math.max(0, Math.round(Number(r.position))) : base?.position ?? 0,
  };
}

/** "1,500,000", "1.5M", "250k" → 1500000 / 250000. */
export function parseNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const m = /^\s*(-?[0-9][0-9,]*(?:\.[0-9]+)?)\s*([kmb])?\s*$/i.exec(String(v ?? "").replace(/^[A-Z]{3}\s*/i, ""));
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, "")) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] ?? "").toLowerCase() as "k"] ?? 1);
  return Number.isFinite(n) ? n : null;
}

/**
 * Checks and converts values for these definitions: numbers and amounts become numbers, dates YYYY-MM-DD, choices one
 * of the options, checkboxes true / false. Keys without a definition are kept as they are (other features write
 * them). Returns the values and an error per field.
 */
export function coerceValues(defs: FieldDef[], input: Record<string, unknown>, opts: { checkRequired?: boolean; existing?: Record<string, unknown> } = {}) {
  const values: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const [k, v] of Object.entries(input ?? {})) {
    const d = defs.find((x) => x.key === k);
    if (!d) { values[k] = v; continue; }
    if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)) { values[k] = null; continue; }
    switch (d.type) {
      case "number": case "money": {
        const n = parseNumber(v);
        if (n === null) errors[k] = `${d.label}: a number`; else values[k] = n;
        break;
      }
      case "date": {
        const s = String(v).slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) errors[k] = `${d.label}: a date (YYYY-MM-DD)`; else values[k] = s;
        break;
      }
      case "select": {
        const o = d.options.find((x) => x.toLowerCase() === String(v).trim().toLowerCase());
        if (!o) errors[k] = `${d.label}: one of ${d.options.join(", ")}`; else values[k] = o;
        break;
      }
      case "multi_select": {
        const list = (Array.isArray(v) ? v : String(v).split(",")).map((x) => String(x).trim()).filter(Boolean);
        const picked = list.map((x) => d.options.find((o) => o.toLowerCase() === x.toLowerCase()));
        if (picked.some((x) => !x)) errors[k] = `${d.label}: choose from ${d.options.join(", ")}`; else values[k] = [...new Set(picked)];
        break;
      }
      case "checkbox": values[k] = v === true || /^(true|yes|1|on|نعم)$/i.test(String(v)); break;
      case "email": {
        const s = String(v).trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) errors[k] = `${d.label}: an email address`; else values[k] = s;
        break;
      }
      case "url": {
        const s = String(v).trim();
        if (!/^https?:\/\/\S+$/i.test(s)) errors[k] = `${d.label}: a link starting with https://`; else values[k] = s.slice(0, 1000);
        break;
      }
      case "phone": {
        const s = String(v).trim();
        if (s.replace(/\D/g, "").length < 7) errors[k] = `${d.label}: a phone number`; else values[k] = s.slice(0, 40);
        break;
      }
      default: values[k] = String(v).slice(0, d.type === "long_text" ? 5000 : 500);
    }
  }
  if (opts.checkRequired) {
    const merged = { ...(opts.existing ?? {}), ...values };
    for (const d of defs) if (d.required && (merged[d.key] === undefined || merged[d.key] === null || merged[d.key] === "")) errors[d.key] ??= `${d.label} is required`;
  }
  return { values, errors };
}

/** A value as people read it: "AED 1,500,000", "Yes", "Villa, Townhouse". */
export function displayValue(d: Pick<FieldDef, "type" | "currency">, v: unknown): string {
  if (v === null || v === undefined || v === "") return "";
  if (d.type === "money") { const n = parseNumber(v); return n === null ? String(v) : `${d.currency ?? ""} ${n.toLocaleString("en-US")}`.trim(); }
  if (d.type === "number") { const n = parseNumber(v); return n === null ? String(v) : n.toLocaleString("en-US"); }
  if (d.type === "checkbox") return v === true || v === "true" ? "Yes" : "No";
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
}

/** The fields the AI may see, as lines for a prompt ("Budget (AED): AED 1,500,000"). */
export function aiContextLines(defs: FieldDef[], values: Record<string, unknown> | null | undefined): string[] {
  if (!values) return [];
  return defs.filter((d) => d.aiVisible).map((d) => [d, displayValue(d, values[d.key])] as const).filter(([, v]) => v).map(([d, v]) => `${d.label}: ${v}`);
}

// ── Filters (IND-02: usable in lists, segments and reports) ──────────────────────────

export const FILTER_OPS = ["eq", "neq", "contains", "gt", "gte", "lt", "lte", "empty", "not_empty"] as const;
export type FilterOp = (typeof FILTER_OPS)[number];
export interface FieldFilter { key: string; op: FilterOp; value?: string | number }

/** "budget_aed:gte:1000000,city:eq:Dubai" → filters (only known fields and sensible operators). */
export function parseFieldFilters(raw: unknown, defs: FieldDef[]): FieldFilter[] {
  const parts = Array.isArray(raw) ? raw.map(String) : String(raw ?? "").split(",");
  const out: FieldFilter[] = [];
  for (const p of parts) {
    const [key, op, ...rest] = p.split(":");
    const d = defs.find((x) => x.key === key);
    if (!d || !(FILTER_OPS as readonly string[]).includes(op)) continue;
    const value = rest.join(":");
    const numeric = d.type === "number" || d.type === "money";
    if (["gt", "gte", "lt", "lte"].includes(op) && !numeric && d.type !== "date") continue;
    if (numeric && !["empty", "not_empty", "contains"].includes(op)) { const n = parseNumber(value); if (n === null) continue; out.push({ key, op: op as FilterOp, value: n }); continue; }
    if (!["empty", "not_empty"].includes(op) && !value) continue;
    out.push({ key, op: op as FilterOp, value: value || undefined });
    if (out.length >= 10) break;
  }
  return out;
}

/**
 * SQL for the filters on a record's custom_fields (column expression `col`), with parameters starting at `$start`.
 * Numbers compare numerically; text compares case-insensitively; dates as text (YYYY-MM-DD sorts correctly).
 */
export function filterSql(filters: FieldFilter[], defs: FieldDef[], col: string, start: number): { sql: string[]; params: unknown[] } {
  const sql: string[] = [];
  const params: unknown[] = [];
  const p = (v: unknown) => { params.push(v); return `$${start + params.length - 1}`; };
  for (const f of filters) {
    const d = defs.find((x) => x.key === f.key)!;
    const k = p(f.key);
    const text = `(${col} ->> ${k})`;
    const num = `(CASE WHEN jsonb_typeof(${col} -> ${k}) = 'number' THEN (${col} ->> ${k})::numeric WHEN (${col} ->> ${k}) ~ '^-?[0-9]+(\\.[0-9]+)?$' THEN (${col} ->> ${k})::numeric END)`;
    const numeric = d.type === "number" || d.type === "money";
    const cmp: Record<string, string> = { gt: ">", gte: ">=", lt: "<", lte: "<=" };
    if (f.op === "empty") sql.push(`coalesce(${text}, '') IN ('', '[]')`);
    else if (f.op === "not_empty") sql.push(`coalesce(${text}, '') NOT IN ('', '[]')`);
    else if (cmp[f.op]) sql.push(`${numeric ? num : text} ${cmp[f.op]} ${p(numeric ? f.value : String(f.value))}`);
    else if (f.op === "contains") sql.push(`${text} ILIKE ${p(`%${f.value}%`)}`);
    else if (numeric) sql.push(`${num} ${f.op === "eq" ? "=" : "<>"} ${p(f.value)}`);
    else if (d.type === "multi_select") sql.push(`${f.op === "neq" ? "NOT " : ""}(${col} -> ${k}) ? ${p(String(f.value))}`);
    else sql.push(`lower(coalesce(${text}, '')) ${f.op === "eq" ? "=" : "<>"} lower(${p(String(f.value))})`);
  }
  return { sql, params };
}
