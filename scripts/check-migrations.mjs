/**
 * CI check: shared/schema.ts and ./migrations must be in sync.
 *
 *   npm run db:check
 *
 * Runs `drizzle-kit generate` against a temporary copy of ./migrations (the real folder is
 * never written). If drizzle-kit would create a new migration, schema.ts was changed without
 * one: exit 1 and show the SQL that is missing. Needs no database.
 *
 * drizzle-kit can print an error and still exit 0, so this passes only when its output says
 * "No schema changes" and no new file appeared.
 */
import { spawnSync } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";

const root = process.cwd();
const src = path.join(root, "migrations");
// Inside the project and passed as a relative path: drizzle-kit resolves "out" relative to
// the working directory, also when it is absolute on Windows. Git-ignored (.migrations-check-*).
const tmpName = `.migrations-check-${crypto.randomBytes(4).toString("hex")}`;
const tmp = path.join(root, tmpName);
const out = path.join(tmp, "migrations");

let code = 0;
try {
  if (!fs.existsSync(path.join(src, "meta", "_journal.json"))) {
    console.error("db:check: ./migrations/meta/_journal.json not found");
    process.exit(2);
  }
  fs.cpSync(src, out, { recursive: true });
  const before = new Set(fs.readdirSync(out));
  const config = path.join(tmp, "drizzle.check.config.mjs");
  fs.writeFileSync(
    config,
    `export default ${JSON.stringify({
      out: `./${tmpName}/migrations`,
      schema: "./shared/schema.ts",
      dialect: "postgresql",
      dbCredentials: { url: "postgresql://localhost/unused" },
    })};\n`,
  );
  const bin = path.join(root, "node_modules", "drizzle-kit", "bin.cjs");
  const r = spawnSync(process.execPath, [bin, "generate", `--config=./${tmpName}/drizzle.check.config.mjs`, "--name=missing_migration"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: "" },
  });
  const output = `${r.stdout || ""}\n${r.stderr || ""}`;
  const added = fs.readdirSync(out).filter((f) => !before.has(f) && f.endsWith(".sql"));

  if (added.length) {
    console.error("db:check FAILED: shared/schema.ts has changes that are not in ./migrations.");
    console.error("Run `npm run db:generate`, review the new SQL file, and commit it with the schema change.\n");
    for (const f of added) console.error(`--- missing migration (${f}) ---\n${fs.readFileSync(path.join(out, f), "utf8")}`);
    code = 1;
  } else if (r.status !== 0 || !/No schema changes/.test(output)) {
    console.error(output);
    console.error("db:check: drizzle-kit generate did not confirm the schema is in sync (see output above)");
    code = 2;
  } else {
    console.log("db:check OK: shared/schema.ts and ./migrations are in sync");
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(code);
