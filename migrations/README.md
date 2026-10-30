# Database migrations

The database schema is changed **only** through reviewed SQL migrations in this folder.
`drizzle-kit push` / `npm run db:push` is disabled: on an existing database it applied
unrelated drift and would have dropped `sip_phone_numbers.trunk_id`.

## Changing the schema

1. Edit `shared/schema.ts`.
2. `npm run db:generate -- --name=short_description` writes `NNNN_short_description.sql` here.
3. **Read the SQL.** Watch for `DROP`, type changes and `NOT NULL` on existing columns: they can lose data or fail on real rows. Edit the file if needed (for example, add a data backfill before a `SET NOT NULL`).
4. `npm run db:migrate` applies it to your local database. Test the app.
5. Commit `shared/schema.ts` together with the new SQL file and `meta/`.

CI (`.github/workflows/ci.yml`) fails if `schema.ts` changes without a migration (`npm run db:check`), and applies every migration to an empty database.

## Applying migrations

| Command | What it does |
|---|---|
| `npm run db:migrate` | Apply pending migrations (development, or wherever `tsx` is installed) |
| `npm run db:migrate:dist` | The same, from the build output `dist/migrate.js` (production) |
| `npm run db:migrate:status` | Show applied / pending, change nothing |
| `npm run db:check` | Check `schema.ts` and this folder are in sync (no database needed) |

The runner (`scripts/migrate.ts`):
- holds a PostgreSQL advisory lock, so two deploys cannot migrate at once;
- runs each migration in its own transaction and stops at the first error (exit code 1), so a deploy stops before restarting the app;
- records applied migrations in `drizzle.__drizzle_migrations`, drizzle's own format.

Deploy order: **build → `npm run db:migrate:dist` → restart the app** (`scripts/deploy-ec2.sh` does this).

## The baseline (`0000_baseline.sql`)

The complete schema as it was in production on 30 Oct 2026, checked table by table, column by column, and including every constraint and index name (`scripts/db-schema-diff.ts`).

- **Empty database:** the baseline creates all tables.
- **Existing database** (created before migrations, e.g. by the old `db:push`): the baseline is **not executed**. The runner builds it in a temporary schema, compares that with the real tables, removes the temporary schema, and only records the baseline as applied when the two match. If they differ, it changes nothing and prints the differences.

## Not managed here

- **Plugin tables** (`plugins/*/migrations/*.sql`, for example `messaging_*`) are created by each plugin's own migrations. The plugin loader runs those automatically when the tables are missing.
- `server/seed-all.ts` still creates some tables and columns with `IF NOT EXISTS` at startup, from before migrations existed. They are all in the baseline, so it changes nothing on a migrated database. New schema changes go into migrations, not into `seed-all.ts`.
- `migrations-merge/` holds the one-off PaiChat merge SQL, kept for the record. It is included in the baseline.

## Compare two databases

```bash
npx tsx scripts/db-schema-diff.ts <expected-url> <actual-url> [--names] [--ignore-extra-tables]
```
Exit code 0 = same structure.
