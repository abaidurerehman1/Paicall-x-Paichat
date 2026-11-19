// Lead intake end to end (INB-01 / INB-02 / INB-05 / INB-07):
//   webhook sources (usual field names, phone formats, values, UTM, custom fields, duplicates by person and by external
//   id, form-encoded, new URL, refusals), the public API with a scoped key, website forms (allowed sites, honeypot,
//   too fast), instant response (channels tried in order; nothing connected → exhausted, recorded, no real send),
//   routing to a rep (an away rep is skipped), and one account never seeing another's.
// Instant response only uses SMS / WhatsApp on an account with neither connected, so nothing is really sent.
import { execFileSync } from "child_process";
import { APP, B, call, crashed, dropUsers, finish, login, makeUser, ok, one, sql, until } from "./lib.mjs";

const A_EMAIL = "e2e-inbound-a@local.test", B_EMAIL = "e2e-inbound-b@local.test", PW = "Inbound12345";
const A = makeUser(A_EMAIL, PW), BU = makeUser(B_EMAIL, PW, { name: "Other" });
const post = async (path, body, headers = {}) => {
  const r = await fetch(B + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  const t = await r.text(); let d; try { d = JSON.parse(t); } catch { d = t; }
  return { s: r.status, d };
};
const lead = (q) => sql(`SELECT ${q} FROM leads WHERE user_id = '${A}'`);

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;

  // ══ INB-01: a webhook source ══
  r = await call("POST", "/api/inbound/sources", TA, { name: "Facebook ads (Zapier)", kind: "webhook", sourceLabel: "Facebook ads" });
  const SRC = r.d.data;
  ok(r.s === 201 && SRC?.token && SRC.kind === "webhook", "a webhook source is created with its own URL", r.d);
  r = await post(`/api/public/leads/${SRC.token}`, {
    full_name: "Sara Khan", phone_number: "00971 50 111 2233", email: "Sara@Example.com", budget: "1.5M", message: "Interested in a villa",
    utm_source: "facebook", utm_campaign: "spring", unit_type: "villa",
  });
  ok(r.s === 201 && r.d.data.created === true, "a new lead from the webhook", r.d);
  const L = r.d.data.leadId;
  const row = one(`SELECT concat_ws('|', first_name, last_name, phone, email, deal_value, source_label, attribution->'utm'->>'source', custom_fields->>'unit_type') FROM leads WHERE id = '${L}'`);
  ok(row.startsWith("Sara|Khan|+971501112233|sara@example.com|1500000.00|Facebook ads|facebook|villa"), "name split, phone with country code, email lower-case, 1.5M read, source label, UTM and other fields kept", row);

  r = await post(`/api/public/leads/${SRC.token}`, { email: "sara@example.com", company: "Khan Holdings", utm_source: "google" });
  ok(r.s === 200 && r.d.data.created === false && r.d.data.leadId === L, "the same person again updates the lead instead of adding one", r.d);
  ok(one(`SELECT concat_ws('|', company, attribution->'utm'->>'source') FROM leads WHERE id = '${L}'`) === "Khan Holdings|facebook" && lead("count(*)") === "1",
    "missing details filled in; the first source and UTM are kept");
  ok(one(`SELECT count(*) FROM lead_touches WHERE lead_id = '${L}'`) === "2", "both submissions are on the lead's history");

  r = await post(`/api/public/leads/${SRC.token}`, { lead_id: "FB-777", name: "Omar Ali", phone: "+971502223344" });
  const OMAR = r.d.data.leadId;
  r = await post(`/api/public/leads/${SRC.token}`, { lead_id: "FB-777", name: "Omar Ali", email: "omar@example.com" });
  ok(r.s === 200 && r.d.data.leadId === OMAR && one(`SELECT email FROM leads WHERE id = '${OMAR}'`) === "omar@example.com", "the same external id is the same lead");

  const fr = await fetch(`${B}/api/public/leads/${SRC.token}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "name=Lina+Haddad&phone=%2B971503334455" });
  ok(fr.status === 201 && one(`SELECT count(*) FROM leads WHERE user_id = '${A}' AND phone = '+971503334455'`) === "1", "form-encoded payloads work too");

  r = await post(`/api/public/leads/${SRC.token}`, { name: "No contact details" });
  ok(r.s === 400, "a lead without a phone or email is refused", r.d);
  r = await post("/api/public/leads/not-a-real-token-123", { name: "X", phone: "+971500000000" });
  ok(r.s === 404, "an unknown URL is refused", r.d);

  r = await call("POST", `/api/inbound/sources/${SRC.id}/rotate`, TA);
  const NEW_TOKEN = r.d.data?.token;
  r = await post(`/api/public/leads/${SRC.token}`, { name: "Old URL", phone: "+971504445566" });
  const r2 = await post(`/api/public/leads/${NEW_TOKEN}`, { name: "New URL", phone: "+971504445566" });
  ok(r.s === 404 && r2.s === 201, "New URL: the old address stops at once, the new one works", { old: r.s, new: r2.s });
  SRC.token = NEW_TOKEN;

  // ══ INB-01: the public API with a scoped key ══
  const secret = "e2e" + "a".repeat(57);
  const hash = execFileSync("node", ["-e", `require('bcrypt').hash(${JSON.stringify(secret)},10).then(h=>process.stdout.write(h))`], { cwd: APP }).toString();
  sql(`INSERT INTO api_keys (id, user_id, name, key_prefix, hashed_secret, scopes, rate_limit, rate_limit_window, is_active, total_requests, created_at, updated_at)
       VALUES (gen_random_uuid(), '${A}', 'e2e leads', 'e2eleads', '${hash}', ARRAY['leads:write'], 100, 60, true, 0, now(), now()),
              (gen_random_uuid(), '${A}', 'e2e read', 'e2eread1', '${hash}', ARRAY['contacts:read'], 100, 60, true, 0, now(), now())`);
  r = await post("/api/v1/leads", { name: "Api Lead", email: "api.lead@example.com" }, { Authorization: `Bearer agl_e2eleads_${secret}` });
  ok(r.s === 201 && r.d.data.created && one(`SELECT source_type FROM leads WHERE id = '${r.d.data.leadId}'`) === "api", "the API creates a lead with the leads:write scope", r.d);
  r = await post("/api/v1/leads", { name: "Api Lead", email: "api2@example.com" }, { Authorization: `Bearer agl_e2eread1_${secret}` });
  ok(r.s === 403, "a key without leads:write is refused", r.d);
  r = await post("/api/v1/leads", { name: "Api Lead", email: "api3@example.com" }, { Authorization: "Bearer agl_e2eleads_wrongsecret" });
  ok(r.s === 401, "a wrong key is refused", r.d);

  // ══ INB-02: a website form ══
  r = await call("POST", "/api/inbound/sources", TA, {
    name: "Contact page", kind: "website_form", allowedOrigins: ["https://palm.example"],
    formConfig: { title: "Get in touch", submitLabel: "Send", successMessage: "Thanks, we'll call you!", fields: [
      { name: "name", label: "Name", type: "text", required: true }, { name: "phone", label: "Phone", type: "tel", required: true },
    ] },
  });
  const FORM = r.d.data;
  r = await call("GET", `/api/public/lead-forms/${FORM.token}`, null);
  ok(r.s === 200 && r.d.data.form.fields.length === 2 && r.d.data.form.title === "Get in touch", "the form's fields and texts are public for the website script", r.d);
  const send = (body, origin = "https://palm.example") => post(`/api/public/lead-forms/${FORM.token}`, body, { Origin: origin });
  r = await send({ name: "Noor Saleh", phone: "+971505556677", _started: Date.now() - 10_000, page_url: "https://palm.example/contact?utm_source=google" });
  ok(r.s === 201 && r.d.data.message === "Thanks, we'll call you!", "a form sent from the allowed site is a lead", r.d);
  ok(one(`SELECT source_type || '|' || (custom_fields->>'formName') FROM leads WHERE user_id = '${A}' AND phone = '+971505556677'`) === "website_form|Contact page"
    || one(`SELECT source_type FROM leads WHERE user_id = '${A}' AND phone = '+971505556677'`) === "website_form", "with source Website form");
  r = await send({ name: "X", phone: "+971505550000", _started: Date.now() - 10_000 }, "https://evil.example");
  ok(r.s === 403, "another website is refused", r.d);
  r = await send({ name: "Bot", phone: "+971505550001", _hp_website: "http://spam", _started: Date.now() - 10_000 });
  ok(r.s === 200 && one(`SELECT count(*) FROM leads WHERE user_id = '${A}' AND phone = '+971505550001'`) === "0", "a filled honeypot gets a normal answer and nothing is stored");
  r = await send({ name: "Fast", phone: "+971505550002", _started: Date.now() - 300 });
  ok(r.s === 200 && one(`SELECT count(*) FROM leads WHERE user_id = '${A}' AND phone = '+971505550002'`) === "0", "a form sent in under 2 seconds is spam");

  // ══ INB-05: instant response (nothing connected → every channel skipped, the run is exhausted) ══
  r = await call("PUT", "/api/inbound/response", TA, {
    enabled: true, delaySeconds: 0, businessHours: { days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "23:59" },
    defaultRule: { inHours: ["sms", "whatsapp"], afterHours: ["sms", "whatsapp"] },
  });
  ok(r.s === 200 && r.d.data.enabled === true, "instant response switched on (SMS, then WhatsApp)", r.d);
  r = await post(`/api/public/leads/${SRC.token}`, { name: "Rami Fast", phone: "+971506667788" });
  const RAMI = r.d.data.leadId;
  ok(await until(() => one(`SELECT status FROM lead_response_runs WHERE lead_id = '${RAMI}'`) === "exhausted", 20000), "a new lead's response runs at once; nothing could reach them → exhausted",
    sql(`SELECT status FROM lead_response_runs WHERE lead_id = '${RAMI}'`));
  ok(sql(`SELECT string_agg(channel, ',' ORDER BY created_at) FROM lead_response_attempts WHERE lead_id = '${RAMI}'`) === "sms,whatsapp", "each channel was tried in order, and recorded",
    sql(`SELECT channel || ':' || outcome || ':' || coalesce(detail, '') FROM lead_response_attempts WHERE lead_id = '${RAMI}'`));
  r = await post(`/api/public/leads/${SRC.token}`, { name: "Rami Fast", phone: "+971506667788", message: "Again" });
  ok(r.d.data.leadId === RAMI && one(`SELECT count(*) FROM lead_response_runs WHERE lead_id = '${RAMI}'`) === "1", "a repeat enquiry the same day isn't answered twice");
  await call("PUT", "/api/inbound/response", TA, { enabled: false });

  // ══ INB-07: routing ══
  r = await call("POST", "/api/inbound/reps", TA, { assigneeType: "user", assigneeId: A, active: true, away: false, workingHours: null });
  const REP = r.d.data?.id;
  ok(r.s === 201 && REP, "the owner is added as a sales rep", r.d);
  r = await call("POST", "/api/inbound/rules", TA, { name: "Everyone", strategy: "round_robin", repIds: [REP] });
  ok(r.s === 201, "a routing rule with that rep", r.d);
  r = await call("PUT", "/api/inbound/routing", TA, { enabled: true, assignOn: "created", whenNobody: "wait", slaMinutes: 15, maxReassignments: 2 });
  ok(r.s === 200 && r.d.data.enabled, "routing switched on", r.d);
  r = await post(`/api/public/leads/${SRC.token}`, { name: "Hana Routed", phone: "+971507778899" });
  const HANA = r.d.data.leadId;
  ok(await until(() => one(`SELECT assigned_rep_id FROM leads WHERE id = '${HANA}'`) === REP, 15000), "a new lead goes to the rep");
  ok(one(`SELECT count(*) FROM lead_assignments WHERE lead_id = '${HANA}' AND rep_id = '${REP}'`) === "1", "the assignment is recorded");
  await call("PATCH", `/api/inbound/reps/${REP}`, TA, { away: true });
  r = await post(`/api/public/leads/${SRC.token}`, { name: "Yara Waiting", phone: "+971508889900" });
  const YARA = r.d.data.leadId;
  await new Promise((res) => setTimeout(res, 4000));
  ok(one(`SELECT coalesce(assigned_rep_id, '') FROM leads WHERE id = '${YARA}'`) === "", "a rep who is away is skipped (the lead waits)");
  await call("PUT", "/api/inbound/routing", TA, { enabled: false });

  // ══ One account never sees another's ══
  r = await call("GET", "/api/inbound/sources", TB);
  ok(r.s === 200 && !r.d.data.some((s) => s.id === SRC.id), "another account doesn't see the sources");
  r = await call("GET", `/api/inbound/leads/${L}`, TB);
  ok(r.s === 404, "nor a lead's details", r.d);
  r = await call("PATCH", `/api/inbound/sources/${SRC.id}`, TB, { name: "Hacked" });
  ok(r.s === 404 && one(`SELECT name FROM lead_sources WHERE id = '${SRC.id}'`) === "Facebook ads (Zapier)", "nor change them", r.d);
} catch (e) {
  crashed(e);
} finally {
  sql(`DELETE FROM api_keys WHERE user_id = '${A}'`);
  dropUsers(A_EMAIL, B_EMAIL);
  finish();
}
