// Shared helpers for the end-to-end and browser suites (tests/e2e). Local only: the folder is excluded from git
// (.git/info/exclude). The suites run against a test server started by run.sh, never against real customers.
import { execFileSync } from "child_process";
import { createRequire } from "module";
import path from "path";
import { fileURLToPath } from "url";

export const HERE = path.dirname(fileURLToPath(import.meta.url)).replace(/\\/g, "/");
export const APP = path.resolve(HERE, "../..").replace(/\\/g, "/");
export const B = process.env.E2E_BASE_URL || "http://localhost:5000";
export const SHOTS = `${HERE}/shots`;
/** E2E_CHROME: a Chrome/Chromium binary; unset = the Chromium Playwright installed (`npx playwright-core install chromium`). */
export const CHROME = process.env.E2E_CHROME || undefined;

// ── Results ──────────────────────────────────────────────────────────────────────────
let pass = 0, fail = 0;
export function ok(cond, message, detail) {
  if (cond) { pass++; console.log("PASS", message); return; }
  fail++;
  console.log("FAIL", message, detail === undefined ? "" : JSON.stringify(detail)?.slice(0, 900));
}
export function crashed(e) { fail++; console.log("FAIL exception", e?.stack ?? e); }
export function finish() {
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

// ── Database ─────────────────────────────────────────────────────────────────────────
// E2E_DATABASE_URL: psql straight to that database (CI). Otherwise psql inside the local docker
// container E2E_DB_CONTAINER (default merged-db), database E2E_DB_NAME (default agentlabs).
const PSQL = process.env.E2E_DATABASE_URL
  ? ["psql", [process.env.E2E_DATABASE_URL]]
  : ["docker", ["exec", process.env.E2E_DB_CONTAINER || "merged-db", "psql", "-U", "postgres", "-d", process.env.E2E_DB_NAME || "agentlabs"]];
export const sql = (q) => execFileSync(PSQL[0], [...PSQL[1], "-v", "ON_ERROR_STOP=1", "-Atc", q],
  { stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
export const one = (q) => sql(q).split("\n")[0];

/** A bcrypt hash made with the app's own bcrypt, for test users. */
export const bcryptHash = (s) => execFileSync("node", ["-e", `require('bcrypt').hash(${JSON.stringify(s)},10).then(h=>process.stdout.write(h))`], { cwd: APP }).toString();

/**
 * Team access on the Pro plan (what Admin → Plans turns on): the seeded Pro plan has none, so on a fresh database
 * (CI) team members can't sign in. Only raises the limits, never lowers a database's own.
 */
export function allowTeamsOnPro() {
  sql(`UPDATE plans SET team_management_enabled = true, max_team_members = GREATEST(max_team_members, 5),
    max_custom_roles = GREATEST(max_custom_roles, 3) WHERE name = 'pro'`);
}

/**
 * A test user (Pro plan) with a workspace; returns its id. Deleting the user removes everything it owns.
 * teams: the Pro plan gets team access, for suites that sign in team members.
 */
export function makeUser(email, password, { name = "Palm Clinic", timezone = "Asia/Dubai", teams = false } = {}) {
  if (teams) allowTeamsOnPro();
  sql(`DELETE FROM users WHERE email = '${email}'`);
  const id = one(`INSERT INTO users (email,password,name,role,plan_type,plan_expires_at,is_active,timezone,consent_timestamp,cookie_consent)
    VALUES ('${email}','${bcryptHash(password)}','${name}','user','pro',now() + interval '1 day',true,'${timezone}',now(),true) RETURNING id`);
  sql(`INSERT INTO workspaces (user_id, legal_name, currency) VALUES ('${id}', '${name}', 'AED') ON CONFLICT (user_id) DO NOTHING`);
  return id;
}
export const dropUsers = (...emails) => sql(`DELETE FROM users WHERE email IN (${emails.map((e) => `'${e}'`).join(",")})`);

// ── HTTP ─────────────────────────────────────────────────────────────────────────────
export async function call(method, urlPath, token, body) {
  const r = await fetch(B + urlPath, {
    method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  return { s: r.status, d };
}
export async function form(urlPath, token, fields) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  const r = await fetch(B + urlPath, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  return { s: r.status, d };
}
export const login = async (email, password) => (await call("POST", "/api/auth/login", null, { email, password })).d.token;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await sleep(300); }
}

/**
 * Runs a TypeScript helper (tests/e2e/helpers/*.mts) that calls the server's own code, with fake AI and blocked email
 * so it never reaches real services. Prints and parses the helper's "RESULT {json}" line.
 */
export function runHelper(name, args) {
  const out = execFileSync(process.execPath, [`${APP}/node_modules/tsx/dist/cli.mjs`, `${HERE}/helpers/${name}.mts`, ...args], {
    cwd: APP, stdio: ["ignore", "pipe", "pipe"],
    // Every outside service points at a fake (or nowhere): fake AI, no email, Twilio / Plivo on the suites' fake ports.
    env: {
      ...process.env, OPENAI_API_KEY: "sk-e2e-test", OPENAI_API_URL: "http://localhost:7899", SMTP_HOST: "127.0.0.1", SMTP_PORT: "9", RESEND_API_KEY: "re_none",
      TWILIO_API_BASE: "http://localhost:7816", PLIVO_API_BASE: "http://localhost:7817", NODE_ENV: "development",
    },
  }).toString();
  const m = /RESULT (\{.*\})/.exec(out);
  return m ? JSON.parse(m[1]) : { error: out.slice(-600) };
}

// ── Browser ──────────────────────────────────────────────────────────────────────────
/** A logged-in page (desktop size unless given); page errors and native popups are collected. */
export async function browserSession(email, password, viewport = { width: 1440, height: 1000 }) {
  const { chromium } = createRequire(`${HERE}/.tools/package.json`)("playwright-core");
  const browser = await chromium.launch({ executablePath: CHROME });
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript(() => localStorage.setItem("agentlabs_cookie_consent", JSON.stringify({ necessary: true, analytics: false, marketing: false })));
  const page = await ctx.newPage();
  const errors = [], nativeDialogs = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", async (d) => { nativeDialogs.push(d.message()); await d.dismiss(); });
  await page.goto(`${B}/login`);
  await page.getByTestId("input-login-email").fill(email);
  await page.getByTestId("input-login-password").fill(password);
  await page.getByTestId("button-login-submit").click();
  await page.waitForURL(/\/app/, { timeout: 30000 });
  return { browser, ctx, page, errors, nativeDialogs };
}
