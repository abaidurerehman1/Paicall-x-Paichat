// Account separation and access end to end: for each area, an item made by account A can be read by A, and account B
// is refused when it reads, changes or deletes it — and the database confirms nothing changed. Also: no token, a forged
// token, a normal user on admin endpoints, and B's lists never containing A's items.
import { call, crashed, dropUsers, finish, login, makeUser, ok, one, sql } from "./lib.mjs";

const A_EMAIL = "e2e-sec-a@local.test", B_EMAIL = "e2e-sec-b@local.test", PW = "Security12345";
const A = makeUser(A_EMAIL, PW), BU = makeUser(B_EMAIL, PW, { name: "Other" });

// A's items, one per area. read: GET path (null = the area has no single-item read); table/col: what must stay unchanged.
const items = [];
const add = (area, id, o) => items.push({ area, id, ...o });
add("CRM lead", one(`INSERT INTO leads (user_id, source_type, first_name, phone, stage) VALUES ('${A}', 'api', 'Original', '+971501110001', 'new') RETURNING id`),
  { read: "/api/crm/leads/:id", patch: ["PATCH", "/api/crm/leads/:id", { firstName: "Hacked" }], del: null, table: "leads", col: "first_name", value: "Original" });
add("Agent", one(`INSERT INTO agents (user_id, type, name, system_prompt, telephony_provider) VALUES ('${A}', 'incoming', 'Original', 'x', 'twilio_openai') RETURNING id`),
  { read: "/api/agents/:id", patch: ["PATCH", "/api/agents/:id", { name: "Hacked" }], del: "/api/agents/:id", table: "agents", col: "name", value: "Original" });
add("Call campaign", one(`INSERT INTO campaigns (user_id, name, type) VALUES ('${A}', 'Original', 'outbound') RETURNING id`),
  { read: "/api/campaigns/:id", patch: ["PATCH", "/api/campaigns/:id", { name: "Hacked" }], del: "/api/campaigns/:id", table: "campaigns", col: "name", value: "Original" });
add("Automation", one(`INSERT INTO automations (user_id, name, status) VALUES ('${A}', 'Original', 'paused') RETURNING id`),
  { read: "/api/automations/:id", patch: ["PATCH", "/api/automations/:id", { name: "Hacked" }], del: "/api/automations/:id", table: "automations", col: "name", value: "Original" });
add("Contact", one(`SELECT gc_resolve('${A}', '+971501110002', 'original@example.com', NULL, NULL, 'Original', NULL, 'manual', false)`),
  { read: "/api/global-contacts/:id", patch: ["PATCH", "/api/global-contacts/:id", { displayName: "Hacked", name: "Hacked" }], del: null, table: "global_contacts", col: "display_name" });
add("Contact list", one(`INSERT INTO contact_lists (user_id, name) VALUES ('${A}', 'Original') RETURNING id`),
  { read: "/api/contact-lists/:id", patch: ["PATCH", "/api/contact-lists/:id", { name: "Hacked" }], del: "/api/contact-lists/:id", table: "contact_lists", col: "name", value: "Original" });
add("Task", one(`INSERT INTO tasks (user_id, number, type, title, source, created_by_type) VALUES ('${A}', 990001, 'general', 'Original', 'manual', 'user') RETURNING id`),
  { read: "/api/tasks/:id", patch: ["PATCH", "/api/tasks/:id", { title: "Hacked" }], del: null, table: "tasks", col: "title", value: "Original" });
add("Property", one(`INSERT INTO properties (user_id, name) VALUES ('${A}', 'Original') RETURNING id`),
  { read: "/api/holiday-homes/properties/:id", patch: ["PATCH", "/api/holiday-homes/properties/:id", { name: "Hacked" }], del: null, table: "properties", col: "name", value: "Original" });
add("Email design", one(`INSERT INTO email_designs (user_id, name, design) VALUES ('${A}', 'Original', '{}'::jsonb) RETURNING id`),
  { read: "/api/email-designs/:id", patch: ["PUT", "/api/email-designs/:id", { name: "Hacked", design: {} }], del: "/api/email-designs/:id", table: "email_designs", col: "name", value: "Original" });
add("Knowledge document", one(`INSERT INTO chat_knowledge_base (user_id, file_name, file_type, status) VALUES ('${A}', 'Original', 'pdf', 'ready') RETURNING id`),
  { read: null, patch: ["PATCH", "/api/knowledge-library/:id", { name: "Hacked" }], del: "/api/knowledge-library/:id", table: "chat_knowledge_base", col: "file_name", value: "Original" });
add("Chatbot", one(`INSERT INTO chat_chatbots (user_id, name, system_prompt, status) VALUES ('${A}', 'Original', 'x', true) RETURNING id`),
  // A live chatbot's id is in the website widget snippet, so anyone may read its public widget fields — nothing more.
  { read: "/api/chat-platform/chatbots/:id", publicView: (r) => r.s === 200 && r.d.data.name === "Original" && !("system_prompt" in r.d.data) && !("user_id" in r.d.data), patch: ["PATCH", "/api/chat-platform/chatbots/:id", { name: "Hacked" }], del: "/api/chat-platform/chatbots/:id", table: "chat_chatbots", col: "name", value: "Original" });

const refused = (s) => s === 401 || s === 403 || s === 404;
const path = (p, id) => p.replace(":id", id);

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;

  for (const it of items) {
    const before = one(`SELECT ${it.col} FROM ${it.table} WHERE id = '${it.id}'`);
    if (it.read) {
      r = await call("GET", path(it.read, it.id), TA);
      ok(r.s === 200, `${it.area}: the owner can read it`, { status: r.s, path: path(it.read, it.id) });
      r = await call("GET", path(it.read, it.id), TB);
      if (it.publicView) ok(it.publicView(r), `${it.area}: another account sees only the public widget view (no prompt, no owner)`, { status: r.s, d: r.d });
      else ok(refused(r.s), `${it.area}: another account can't read it`, { status: r.s });
    }
    if (it.patch) {
      r = await call(it.patch[0], path(it.patch[1], it.id), TB, it.patch[2]);
      ok(refused(r.s) && one(`SELECT ${it.col} FROM ${it.table} WHERE id = '${it.id}'`) === before, `${it.area}: another account can't change it`, { status: r.s });
    }
    if (it.del) {
      r = await call("DELETE", path(it.del, it.id), TB);
      ok(refused(r.s) && one(`SELECT count(*) FROM ${it.table} WHERE id = '${it.id}'`) === "1", `${it.area}: another account can't delete it`, { status: r.s });
    }
  }

  // B's lists never contain A's items
  for (const [area, listPath, pick] of [
    ["Leads", "/api/crm/leads", (d) => d], ["Agents", "/api/agents", (d) => d], ["Automations", "/api/automations", (d) => d.data ?? d],
    ["Contact lists", "/api/contact-lists", (d) => d.data ?? d], ["Knowledge library", "/api/knowledge-library", (d) => d.data ?? d],
  ]) {
    r = await call("GET", listPath, TB);
    const list = Array.isArray(pick(r.d)) ? pick(r.d) : [];
    ok(r.s === 200 && !list.some((x) => items.some((it) => it.id === x.id)), `${area}: another account's list doesn't include them`, { status: r.s });
  }

  // No token, a forged token, a normal user on admin endpoints
  r = await call("GET", "/api/crm/leads", null);
  ok(r.s === 401, "no token: refused", r.s);
  r = await call("GET", "/api/crm/leads", "eyJhbGciOiJIUzI1NiJ9.eyJ1c2VySWQiOiJ4In0.forged");
  ok(r.s === 401 || r.s === 403, "a forged token: refused", r.s);
  for (const p of ["/api/admin/users", "/api/admin/workspaces", "/api/admin/prospecting/sources"]) {
    r = await call("GET", p, TA);
    ok(refused(r.s), `a normal user can't open ${p}`, r.s);
  }

  // Search input is data, not SQL
  r = await call("GET", `/api/crm/leads?search=${encodeURIComponent("' OR 1=1 --")}`, TB);
  ok(r.s === 200 && Array.isArray(r.d) && !r.d.some((x) => items.some((it) => it.id === x.id)), "a search with SQL in it returns nothing of anyone else's", r.s);
} catch (e) {
  crashed(e);
} finally {
  dropUsers(A_EMAIL, B_EMAIL);
  finish();
}
