/**
 * Compare the structure of two PostgreSQL databases (public schema): tables, columns
 * (type, nullability, default), primary keys, unique and foreign-key constraints, check
 * constraints, indexes and enum types.
 *
 *   npx tsx scripts/db-schema-diff.ts <expected-url> <actual-url> [--names] [--ignore-extra-tables] [--json]
 *
 * Constraints and indexes are matched by definition. Name-only differences (same
 * definition, different name) are listed separately and only fail with --names.
 * Exit code 0 = same structure, 1 = differences, 2 = usage / connection error.
 *
 * Used by scripts/migrate.ts to check a database before adopting the baseline, and by CI.
 */
import pg from "pg";

type Snapshot = {
  tables: Set<string>;
  columns: Map<string, string>; // "table.column" -> "type | NOT NULL | DEFAULT x"
  constraints: Map<string, string>; // "table|kind|definition" -> name
  indexes: Map<string, string>; // "table|definition without name" -> name
  enums: Map<string, string>; // enum name -> labels
};

export type SchemaDiff = {
  onlyExpected: string[];
  onlyActual: string[];
  changed: string[];
  renamed: string[];
};

const SYSTEM_TABLES = new Set(["__drizzle_migrations"]);

function normalizeDefault(d: string | null): string {
  if (d == null) return "";
  return d
    .replace(/::(character varying|text|jsonb|json|integer|bigint|numeric|timestamp(?: without| with)? time zone|boolean|uuid|\"?[a-z_]+\"?)(\[\])?/g, "")
    .replace(/^\((.*)\)$/, "$1")
    .replace(/\bCURRENT_TIMESTAMP\b/gi, "now()")
    .replace(/'(-?\d+(?:\.\d+)?)'/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** Structure of one schema (default "public"). The schema name is left out of every key, so two schemas can be compared. */
export async function snapshot(url: string, schema = "public"): Promise<Snapshot> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const tables = new Set<string>(
      (await client.query(`SELECT tablename FROM pg_tables WHERE schemaname = $1`, [schema])).rows
        .map((r) => r.tablename)
        .filter((t) => !SYSTEM_TABLES.has(t)),
    );

    const columns = new Map<string, string>();
    for (const r of (
      await client.query(`
        SELECT c.relname AS t, a.attname AS col, format_type(a.atttypid, a.atttypmod) AS type, a.attnotnull AS nn,
               pg_get_expr(d.adbin, d.adrelid) AS def, a.attidentity AS ident
        FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid AND c.relkind = 'r'
        JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = $1
        LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE a.attnum > 0 AND NOT a.attisdropped`, [schema])
    ).rows) {
      if (!tables.has(r.t)) continue;
      let type: string = r.type;
      let def = normalizeDefault(r.def).split(`${schema}.`).join("");
      // serial columns: integer + nextval default; compare as "serial"
      if (/^nextval\(/.test(def)) {
        type = type === "bigint" ? "bigserial" : type === "smallint" ? "smallserial" : "serial";
        def = "";
      }
      columns.set(`${r.t}.${r.col}`, `${type}${r.nn ? " | NOT NULL" : ""}${def ? ` | DEFAULT ${def}` : ""}${r.ident ? ` | IDENTITY ${r.ident}` : ""}`);
    }

    const constraints = new Map<string, string>();
    for (const r of (
      await client.query(`
        SELECT c.relname AS t, con.conname AS name, con.contype AS kind, pg_get_constraintdef(con.oid) AS def
        FROM pg_constraint con
        JOIN pg_class c ON c.oid = con.conrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = $1
        WHERE con.contype IN ('p', 'u', 'f', 'c')`, [schema])
    ).rows) {
      if (!tables.has(r.t)) continue;
      const kind = { p: "PRIMARY KEY", u: "UNIQUE", f: "FOREIGN KEY", c: "CHECK" }[r.kind as "p"];
      let def = String(r.def).split(`${schema}.`).join("").replace(/\s+/g, " ").replace(/ ON (UPDATE|DELETE) NO ACTION/g, "");
      // PostgreSQL prints the same CHECK differently depending on how it was written
      // (IN (...) vs = ANY (ARRAY[...]), casts on each element or on the array): compare
      // without casts and parentheses.
      if (kind === "CHECK") def = def.replace(/::[a-z ]+(\[\])?/g, "").replace(/[()]/g, "").replace(/\s+/g, " ");
      constraints.set(`${r.t}|${kind}|${def}`, r.name);
    }

    const indexes = new Map<string, string>();
    for (const r of (
      await client.query(`
        SELECT t.relname AS t, i.relname AS name, pg_get_indexdef(ix.indexrelid) AS def
        FROM pg_index ix
        JOIN pg_class i ON i.oid = ix.indexrelid
        JOIN pg_class t ON t.oid = ix.indrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace AND n.nspname = $1
        WHERE NOT EXISTS (SELECT 1 FROM pg_constraint con WHERE con.conindid = ix.indexrelid AND con.contype IN ('p', 'u'))`, [schema])
    ).rows) {
      if (!tables.has(r.t)) continue;
      const def = String(r.def).replace(/INDEX \S+ ON/, "INDEX ON").split(` ${schema}.`).join(" ").replace(/\s+/g, " ");
      indexes.set(`${r.t}|${def}`, r.name);
    }

    const enums = new Map<string, string>();
    for (const r of (
      await client.query(`
        SELECT t.typname AS name, string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) AS labels
        FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
        JOIN pg_namespace n ON n.oid = t.typnamespace AND n.nspname = $1
        GROUP BY t.typname`, [schema])
    ).rows) {
      enums.set(r.name, r.labels);
    }
    return { tables, columns, constraints, indexes, enums };
  } finally {
    await client.end();
  }
}

/**
 * ignoreExtraTables: tables that exist only in `actual` are not reported (e.g. plugin-owned
 * tables such as messaging_*, which are created by plugin migrations, not by schema.ts).
 */
export function diff(expected: Snapshot, actual: Snapshot, opts: { ignoreExtraTables?: boolean } = {}): SchemaDiff {
  const out: SchemaDiff = { onlyExpected: [], onlyActual: [], changed: [], renamed: [] };
  for (const t of expected.tables) if (!actual.tables.has(t)) out.onlyExpected.push(`table ${t}`);
  if (!opts.ignoreExtraTables) for (const t of actual.tables) if (!expected.tables.has(t)) out.onlyActual.push(`table ${t}`);
  const both = (key: string) => expected.tables.has(key.split(/[.|]/)[0]) && actual.tables.has(key.split(/[.|]/)[0]);

  for (const [k, v] of expected.columns) {
    if (!both(k)) continue;
    const a = actual.columns.get(k);
    if (a === undefined) out.onlyExpected.push(`column ${k}: ${v}`);
    else if (a !== v) out.changed.push(`column ${k}: expected "${v}", actual "${a}"`);
  }
  for (const [k, v] of actual.columns) if (both(k) && !expected.columns.has(k)) out.onlyActual.push(`column ${k}: ${v}`);

  for (const [label, e, a] of [
    ["constraint", expected.constraints, actual.constraints],
    ["index", expected.indexes, actual.indexes],
  ] as const) {
    for (const [k, name] of e) {
      if (!both(k)) continue;
      const other = a.get(k);
      if (other === undefined) out.onlyExpected.push(`${label} ${k} (${name})`);
      else if (other !== name) out.renamed.push(`${label} ${k}: expected name "${name}", actual "${other}"`);
    }
    for (const [k, name] of a) if (both(k) && !e.has(k)) out.onlyActual.push(`${label} ${k} (${name})`);
  }

  for (const [k, v] of expected.enums) {
    const a = actual.enums.get(k);
    if (a === undefined) out.onlyExpected.push(`enum ${k}: ${v}`);
    else if (a !== v) out.changed.push(`enum ${k}: expected "${v}", actual "${a}"`);
  }
  if (!opts.ignoreExtraTables) for (const [k, v] of actual.enums) if (!expected.enums.has(k)) out.onlyActual.push(`enum ${k}: ${v}`);
  return out;
}

export function isClean(d: SchemaDiff, includeNames = false) {
  return !d.onlyExpected.length && !d.onlyActual.length && !d.changed.length && (!includeNames || !d.renamed.length);
}

export function formatDiff(d: SchemaDiff): string {
  const section = (title: string, items: string[]) => (items.length ? `\n${title} (${items.length}):\n${items.map((i) => `  - ${i}`).join("\n")}` : "");
  return (
    section("Only in expected", d.onlyExpected) +
    section("Only in actual", d.onlyActual) +
    section("Different", d.changed) +
    section("Same definition, different name", d.renamed)
  ).trim() || "No differences.";
}

async function main() {
  const [expectedUrl, actualUrl] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  if (!expectedUrl || !actualUrl) {
    console.error("Usage: tsx scripts/db-schema-diff.ts <expected-url> <actual-url> [--names] [--ignore-extra-tables] [--json]");
    process.exit(2);
  }
  const includeNames = process.argv.includes("--names");
  const d = diff(await snapshot(expectedUrl), await snapshot(actualUrl), { ignoreExtraTables: process.argv.includes("--ignore-extra-tables") });
  console.log(process.argv.includes("--json") ? JSON.stringify(d, null, 2) : formatDiff(d));
  process.exit(isClean(d, includeNames) ? 0 : 1);
}

if (process.argv[1] && /db-schema-diff\.(ts|js)$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(e?.message || e);
    process.exit(2);
  });
}
