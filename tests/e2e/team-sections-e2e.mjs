// Team roles: Finance, Holiday homes (properties / maintenance) and Prospecting sections, end to end.
//   A team member whose role doesn't have them is refused (pages' APIs, search, needs attention, the assistant's
//   tools, the menu); once the owner ticks them on the role, exactly what was ticked opens; the built-in Viewer role
//   reads them; the owner keeps everything.
// Fakes: the test server's AI address (7814) is a fake model that only records which tools it is offered.
import http from "http";
import { createRequire } from "module";
import { B, HERE, bcryptHash, call, crashed, dropUsers, finish, login, makeUser, ok, one, sql } from "./lib.mjs";

const offered = [];
const ai = http.createServer(async (rq, rs) => {
  let raw = ""; for await (const c of rq) raw += c;
  rs.writeHead(200, { "Content-Type": "application/json" });
  if (!rq.url.includes("/chat/completions")) return rs.end("{}");
  const b = JSON.parse(raw || "{}");
  offered.push((b.tools ?? []).map((t) => t.function.name));
  rs.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "OK" } }] }));
});
await new Promise((r) => ai.listen(7814, r));

const O_EMAIL = "e2e-sect-owner@local.test", M_EMAIL = "e2e-sect-member@local.test", V_EMAIL = "e2e-sect-viewer@local.test", PW = "Sections12345";
const A = makeUser(O_EMAIL, PW, { teams: true });
const VILLA = one(`INSERT INTO properties (user_id, name) VALUES ('${A}', 'Villa Sectiontest') RETURNING id`);
sql(`INSERT INTO maintenance_tickets (user_id, number, property_id, category, urgency, title) VALUES ('${A}', 77, '${VILLA}', 'plumbing', 'emergency', 'Sectiontest burst pipe')`);
sql(`INSERT INTO finance_records (user_id, number, type, direction, status, category, description, amount, tax_rate, tax_amount, total, currency, record_date, created_by_type)
     VALUES ('${A}', 1, 'invoice', 'cost', 'unpaid', 'repairs', 'Sectiontest invoice', 100, 0, 0, 100, 'AED', current_date, 'user')`);

const GETS = {
  finance: "/api/finance/records", invoices: "/api/finance/documents", properties: "/api/holiday-homes/properties", reservations: "/api/holiday-homes/reservations",
  tickets: "/api/holiday-homes/tickets", suppliers: "/api/holiday-homes/suppliers", prospecting: "/api/prospecting/prospects",
};
const reach = async (t) => Object.fromEntries(await Promise.all(Object.entries(GETS).map(async ([k, p]) => [k, (await call("GET", p, t)).s])));

try {
  const TO = await login(O_EMAIL, PW);
  let r;
  // The owner's team (built-in roles) and a custom "Front desk" role: tasks only.
  r = await call("GET", "/api/team/roles", TO);
  const roles = Array.isArray(r.d) ? r.d : r.d?.roles ?? r.d?.data ?? [];
  const VIEWER = roles.find((x) => (x.key ?? x.name) === "viewer" || x.name === "Viewer")?.id;
  const catalog = (await call("GET", "/api/team", TO)).d?.catalog ?? [];
  ok(["finance", "holiday_homes", "prospecting"].every((id) => catalog.some((s) => s.id === id)), "the role editor lists Finance, Holiday homes and Prospecting", catalog.map((s) => s.id));
  r = await call("POST", "/api/team/roles", TO, { name: "Front desk", permissions: { tasks: { tasks: { canRead: true, canCreate: true } } } });
  const DESK = r.d?.id ?? r.d?.role?.id;
  ok(r.s === 201 && DESK && VIEWER, "a custom role (tasks only) and the built-in Viewer role", { status: r.s, DESK, VIEWER });
  const TEAM = one(`SELECT id FROM teams WHERE user_id = '${A}'`);
  sql(`INSERT INTO team_members (team_id, email, password_hash, first_name, role_id) VALUES
    ('${TEAM}', '${M_EMAIL}', '${bcryptHash(PW)}', 'Omar', '${DESK}'), ('${TEAM}', '${V_EMAIL}', '${bcryptHash(PW)}', 'Vera', '${VIEWER}')`);
  const TM = (await call("POST", "/api/team/auth/login", null, { email: M_EMAIL, password: PW })).d?.token;
  const TV = (await call("POST", "/api/team/auth/login", null, { email: V_EMAIL, password: PW })).d?.token;
  ok(TM && TV, "both team members sign in");

  // ══ Without the sections ══
  let got = await reach(TM);
  ok(Object.values(got).every((s) => s === 403), "without the sections: finance, invoices, properties, reservations, maintenance, suppliers and prospecting are refused", got);
  r = await call("GET", "/api/search?q=Sectiontest", TM);
  ok(r.s === 200 && !JSON.stringify(r.d).includes("Villa Sectiontest") && !JSON.stringify(r.d).includes("burst pipe"), "search finds none of it", r.d);
  r = await call("GET", "/api/attention", TM);
  ok(r.s === 200 && !JSON.stringify(r.d).includes("burst pipe"), "needs attention doesn't show the emergency", r.s);
  offered.length = 0;
  await call("POST", "/api/assistant/messages", TM, { text: "hello" });
  let tools = offered[0] ?? [];
  ok(tools.includes("create_task") && !tools.some((n) => /finance|propert|reservation|ticket|supplier/.test(n)), "the assistant offers no finance, property or maintenance tools", tools);

  // ══ The owner ticks Finance (see) and Properties (see, edit) ══
  r = await call("PATCH", `/api/team/roles/${DESK}`, TO, { permissions: {
    tasks: { tasks: { canRead: true, canCreate: true } }, finance: { finance: { canRead: true } }, holiday_homes: { properties: { canRead: true, canUpdate: true } },
  } });
  ok(r.s === 200, "the owner gives the role Finance (see) and Properties (see, edit)", r.d);
  got = await reach(TM);
  ok(got.finance === 200 && got.invoices === 200 && got.properties === 200 && got.reservations === 200, "now finance, invoices, properties and reservations open", got);
  ok(got.tickets === 403 && got.suppliers === 403 && got.prospecting === 403, "maintenance, suppliers and prospecting stay closed", got);
  r = await call("POST", "/api/finance/records", TM, { type: "expense", amount: 5, description: "x" });
  ok(r.s === 403, "finance is read only for this role: adding a record is refused", r.d);
  r = await call("PATCH", `/api/holiday-homes/properties/${VILLA}`, TM, { notes: "Edited by the desk" });
  ok(r.s !== 403, "properties can be edited, as ticked", r.s);
  r = await call("GET", "/api/search?q=Sectiontest", TM);
  ok(JSON.stringify(r.d).includes("Villa Sectiontest") && !JSON.stringify(r.d).includes("burst pipe"), "search now finds the villa, not the maintenance ticket", r.d);
  offered.length = 0;
  await call("POST", "/api/assistant/messages", TM, { text: "hello again" });
  tools = offered[0] ?? [];
  ok(tools.includes("list_finance_records") && tools.includes("list_properties") && !tools.includes("list_tickets"), "the assistant now offers finance and property reads, still no maintenance", tools);

  // ══ Built-in Viewer and the owner ══
  got = await reach(TV);
  ok(Object.values(got).every((s) => s === 200), "the built-in Viewer role reads all of them", got);
  r = await call("POST", "/api/finance/records", TV, { type: "expense", amount: 5, description: "x" });
  ok(r.s === 403, "but changes nothing", r.s);
  got = await reach(TO);
  ok(Object.values(got).every((s) => s === 200), "the owner keeps everything", got);

  // ══ The team member's menu ══
  const { chromium } = createRequire(`${HERE}/.tools/package.json`)("playwright-core");
  const browser = await chromium.launch({ executablePath: process.env.E2E_CHROME || undefined });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
    await page.addInitScript(() => localStorage.setItem("agentlabs_cookie_consent", JSON.stringify({ necessary: true, analytics: false, marketing: false })));
    await page.goto(`${B}/team/login`);
    await page.getByTestId("input-team-email").fill(M_EMAIL);
    await page.getByTestId("input-team-password").fill(PW);
    await page.getByTestId("button-team-login").click();
    await page.waitForURL(/\/app/, { timeout: 30000 });
    await page.waitForSelector('a[href="/app/tasks"]', { timeout: 20000 });
    const has = async (href) => (await page.locator(`a[href="${href}"]`).count()) > 0;
    const menu = { ledger: await has("/app/finance"), invoices: await has("/app/finance/invoices"), properties: await has("/app/properties"),
      reservations: await has("/app/reservations"), maintenance: await has("/app/maintenance"), prospecting: await has("/app/prospecting") };
    ok(menu.ledger && menu.invoices && menu.properties && menu.reservations && !menu.maintenance && !menu.prospecting,
      "the team member's menu shows Ledger, Invoices, Properties and Reservations — not Maintenance or Prospecting", menu);
  } finally {
    await browser.close();
  }
} catch (e) {
  crashed(e);
} finally {
  dropUsers(O_EMAIL);
  ai.close();
  finish();
}
