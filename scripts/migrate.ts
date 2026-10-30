/**
 * Apply pending database migrations from ./migrations (written by `npm run db:generate`).
 *
 *   npm run db:migrate             apply pending migrations
 *   npm run db:migrate -- --status show applied / pending, change nothing
 *   npm run db:migrate -- --dir=path  use another migrations folder (tests)
 *
 * - One runner at a time: a PostgreSQL advisory lock is held for the whole run; a second
 *   runner waits up to 60 s and then fails.
 * - Each migration runs in its own transaction together with its bookkeeping row. On any
 *   error it is rolled back, nothing after it runs, and the process exits with code 1.
 * - Bookkeeping uses drizzle's own table (drizzle.__drizzle_migrations: hash + journal time),
 *   so drizzle-kit and this runner agree on what is applied.
 * - Existing databases (created before migrations existed, e.g. by db:push) have every table
 *   but no bookkeeping. The baseline is then NOT executed: the runner builds it in a
 *   temporary schema, compares that with the real tables (scripts/db-schema-diff.ts), drops
 *   the temporary schema, and only records the baseline as applied when they match. If they
 *   do not match it stops and prints the differences; nothing is changed.
 *
 * CREATE INDEX CONCURRENTLY cannot run inside a transaction and is not supported here.
 */
import "dotenv/config";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import pg from "pg";
import { diff, formatDiff, isClean, snapshot } from "./db-schema-diff";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "migrations");
const BOOKKEEPING = `"drizzle"."__drizzle_migrations"`;
const LOCK_KEY = 72_310_011; // arbitrary constant: "PLT-11"
const LOCK_WAIT_MS = 60_000;

type Migration = { tag: string; when: number; hash: string; statements: string[]; file: string };

function log(msg: string) {
  console.log(`[migrate] ${msg}`);
}

export function readMigrations(dir = MIGRATIONS_DIR): Migration[] {
  const journalPath = path.join(dir, "meta", "_journal.json");
  if (!fs.existsSync(journalPath)) throw new Error(`No migrations journal at ${journalPath}`);
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as { entries: { tag: string; when: number }[] };
  return journal.entries.map((e) => {
    const file = path.join(dir, `${e.tag}.sql`);
    // Same content whatever line endings the checkout uses (Windows CRLF vs Linux LF).
    const sql = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    return {
      tag: e.tag,
      when: e.when,
      hash: crypto.createHash("sha256").update(sql).digest("hex"),
      statements: sql.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean),
      file,
    };
  });
}

async function acquireLock(client: pg.Client) {
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    const { rows } = await client.query("SELECT pg_try_advisory_lock($1) AS ok", [LOCK_KEY]);
    if (rows[0].ok) return;
    if (Date.now() > deadline) throw new Error("Another migration is still running (advisory lock busy for 60 s)");
    log("waiting for another migration run to finish…");
    await new Promise((r) => setTimeout(r, 2000));
  }
}

async function ensureBookkeeping(client: pg.Client) {
  await client.query(`CREATE SCHEMA IF NOT EXISTS "drizzle"`);
  await client.query(`CREATE TABLE IF NOT EXISTS ${BOOKKEEPING} (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`);
}

async function appliedMigrations(client: pg.Client): Promise<{ hash: string; created_at: string }[]> {
  return (await client.query(`SELECT hash, created_at FROM ${BOOKKEEPING} ORDER BY created_at`)).rows;
}

/** True when the public schema already has application tables (a pre-migrations database). */
async function hasExistingTables(client: pg.Client) {
  const { rows } = await client.query(`SELECT to_regclass('public.users') IS NOT NULL AS has`);
  return rows[0].has as boolean;
}

/**
 * Build the baseline in a throwaway schema and compare it with public. Read-only for public.
 */
async function baselineMatches(client: pg.Client, url: string, baseline: Migration): Promise<{ ok: boolean; report: string }> {
  const tmp = `_baseline_check_${crypto.randomBytes(4).toString("hex")}`;
  await client.query(`CREATE SCHEMA "${tmp}"`);
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL search_path TO "${tmp}", public`);
    for (const stmt of baseline.statements) {
      if (/^\s*CREATE EXTENSION/i.test(stmt.replace(/^\s*--.*$/gm, ""))) continue; // extensions are database-wide
      await client.query(stmt.split(`"public".`).join(`"${tmp}".`));
    }
    await client.query("COMMIT");
    const expected = await snapshot(url, tmp);
    const actual = await snapshot(url, "public");
    // Plugin-owned tables (e.g. messaging_*) live in public but not in schema.ts.
    const d = diff(expected, actual, { ignoreExtraTables: true });
    return { ok: isClean(d, true), report: formatDiff(d) };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS "${tmp}" CASCADE`);
  }
}

async function applyMigration(client: pg.Client, m: Migration) {
  await client.query("BEGIN");
  try {
    for (const stmt of m.statements) await client.query(stmt);
    await client.query(`INSERT INTO ${BOOKKEEPING} (hash, created_at) VALUES ($1, $2)`, [m.hash, m.when]);
    await client.query("COMMIT");
  } catch (e: any) {
    await client.query("ROLLBACK");
    throw new Error(`${m.tag} failed and was rolled back: ${e.message}`);
  }
}

export async function migrate(opts: { url?: string; statusOnly?: boolean; dir?: string } = {}) {
  const url = opts.url || process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL must be set");
  const migrations = readMigrations(opts.dir);
  if (!migrations.length) throw new Error("No migrations found");

  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await acquireLock(client);
    if (!opts.statusOnly) await ensureBookkeeping(client);
    const bookkeepingExists = (await client.query(`SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS has`)).rows[0].has;
    let applied = bookkeepingExists ? await appliedMigrations(client) : [];

    // Existing database without bookkeeping: verify and adopt the baseline.
    if (applied.length === 0 && (await hasExistingTables(client))) {
      const baseline = migrations[0];
      log(`existing database without migration history: checking it matches ${baseline.tag}…`);
      const check = await baselineMatches(client, url, baseline);
      if (!check.ok) {
        console.error(`[migrate] The database does not match ${baseline.tag}. Nothing was changed.\n${check.report}`);
        console.error("[migrate] Fix the differences (or update shared/schema.ts + the baseline) before migrating.");
        throw new Error("baseline mismatch");
      }
      if (opts.statusOnly) {
        log(`structure matches ${baseline.tag}; it would be recorded as applied (not executed)`);
      } else {
        await client.query(`INSERT INTO ${BOOKKEEPING} (hash, created_at) VALUES ($1, $2)`, [baseline.hash, baseline.when]);
        log(`structure matches: ${baseline.tag} recorded as applied (not executed)`);
        applied = await appliedMigrations(client);
      }
    }

    const last = applied.length ? Number(applied[applied.length - 1].created_at) : -1;
    const appliedHashes = new Set(applied.map((a) => a.hash));
    // Same rule as drizzle's migrator: everything newer than the last applied migration.
    const pending = migrations.filter((m) => m.when > last);
    const changedAfterApply = migrations.filter((m) => m.when <= last && !appliedHashes.has(m.hash) && applied.length > 0);
    for (const m of changedAfterApply) log(`warning: ${m.tag} was edited after it was applied (hash differs); it is not re-run`);

    if (opts.statusOnly) {
      log(`${applied.length} applied, ${pending.length} pending${pending.length ? `: ${pending.map((m) => m.tag).join(", ")}` : ""}`);
      return { applied: applied.length, pending: pending.map((m) => m.tag) };
    }
    if (!pending.length) {
      log(`up to date (${applied.length} applied)`);
      return { applied: applied.length, pending: [] };
    }
    for (const m of pending) {
      log(`applying ${m.tag} (${m.statements.length} statements)…`);
      await applyMigration(client, m);
      log(`applied ${m.tag}`);
    }
    log(`done: ${pending.length} migration(s) applied`);
    return { applied: applied.length + pending.length, pending: [] };
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => {});
    await client.end();
  }
}

if (process.argv[1] && /migrate\.(ts|js)$/.test(process.argv[1])) {
  const dirArg = process.argv.find((a) => a.startsWith("--dir="));
  migrate({ statusOnly: process.argv.includes("--status"), dir: dirArg ? path.resolve(dirArg.slice(6)) : undefined })
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(`[migrate] FAILED: ${e?.message || e}`);
      process.exit(1);
    });
}
