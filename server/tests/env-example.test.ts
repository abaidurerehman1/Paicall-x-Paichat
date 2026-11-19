import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

/**
 * PLT-10: .env.example must list every environment variable the code reads, so a new install
 * can be configured from it alone. Adding `process.env.NEW_THING` without documenting it fails here.
 */
const ROOT = path.resolve(__dirname, "../..");
const SOURCE_DIRS = ["server", "shared", "scripts", "plugins", "client/src", "packages"];
const SKIP_DIR = /(^|[\\/])(node_modules|tests?|dist)([\\/]|$)/;
const SOURCE_FILE = /\.(ts|tsx|js|mjs|cjs)$/;

// Direct reads, and the helpers that read a variable whose name is passed as a string.
const PATTERNS = [
  /process\.env\.([A-Z][A-Z0-9_]+)/g,
  /process\.env\[\s*["']([A-Z][A-Z0-9_]+)["']\s*\]/g,
  /import\.meta\.env\.(VITE_[A-Z0-9_]+)/g,
  /client(?:Id|Secret)Env:\s*["']([A-Z][A-Z0-9_]+)["']/g,
  /(?:baseUrl|devBase)\(\s*["']([A-Z][A-Z0-9_]+)["']/g,
  /privateFiles\(\s*["'][^"']+["']\s*,\s*["']([A-Z][A-Z0-9_]+)["']/g,
];
// Maps whose values are variable names read with process.env[map[key]].
const NAME_MAPS = [
  { file: "server/prospecting/policy.ts", start: "SOURCE_KEY_ENV" },
  { file: "server/engines/payment/webhook-helper.ts", start: "envKeyMap" },
];

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (SKIP_DIR.test(path.relative(ROOT, full))) continue;
    if (entry.isDirectory()) sourceFiles(full, out);
    else if (SOURCE_FILE.test(entry.name) && !/\.test\./.test(entry.name)) out.push(full);
  }
  return out;
}

function variablesReadByCode(): Set<string> {
  const names = new Set<string>();
  for (const dir of SOURCE_DIRS) {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) continue;
    for (const file of sourceFiles(abs)) {
      const text = fs.readFileSync(file, "utf8");
      for (const re of PATTERNS) for (const m of text.matchAll(re)) names.add(m[1]);
    }
  }
  for (const { file, start } of NAME_MAPS) {
    const text = fs.readFileSync(path.join(ROOT, file), "utf8");
    const block = text.slice(text.indexOf(start), text.indexOf("}", text.indexOf(start)));
    for (const m of block.matchAll(/["']([A-Z][A-Z0-9_]+)["']/g)) names.add(m[1]);
  }
  return names;
}

function variablesDocumented(): Set<string> {
  const text = fs.readFileSync(path.join(ROOT, ".env.example"), "utf8");
  return new Set([...text.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));
}

describe(".env.example", () => {
  const read = variablesReadByCode();
  const documented = variablesDocumented();

  it("finds the variables the code reads (sanity check of the scan)", () => {
    expect(read.size).toBeGreaterThan(150);
    for (const known of ["DATABASE_URL", "JWT_SECRET", "GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_PLACES_API_KEY", "TASK_FILES_DIR", "XERO_API_BASE"]) {
      expect(read).toContain(known);
    }
  });

  it("documents every variable the code reads", () => {
    const missing = [...read].filter((name) => !documented.has(name)).sort();
    expect(missing).toEqual([]);
  });

  it("contains no real-looking secrets", () => {
    const text = fs.readFileSync(path.join(ROOT, ".env.example"), "utf8");
    expect(text).not.toMatch(/\b(sk_live_|sk_test_|re_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]|AIza[0-9A-Za-z_-]{20,}|GOCSPX-)/);
  });
});
