// Duplicate leads: finding them, merging them into one (history moved, once-per-lead rows kept once, the rest
// removed), refusals, and the CRM "All Leads" count including leads no call has categorised.
import { call, crashed, dropUsers, finish, login, makeUser, ok, one, sql } from "./lib.mjs";

const A_EMAIL = "e2e-merge-a@local.test", B_EMAIL = "e2e-merge-b@local.test", PW = "Merge12345";
const A = makeUser(A_EMAIL, PW), BU = makeUser(B_EMAIL, PW, { name: "Other" });

const lead = (values) => one(`INSERT INTO leads (user_id, source_type, source_label, first_name, last_name, phone, email, stage, external_ref, custom_fields, tags, total_calls, created_at)
  VALUES ${values} RETURNING id`);
const L1 = lead(`('${A}', 'chat', 'Website chat', 'Sara', NULL, '', 'sara@example.com', 'new', 'chat_lead:m1', '{"city":"Dubai"}', ARRAY['vip'], 1, now() - interval '3 days')`);
const L2 = lead(`('${A}', 'chat', 'Website chat', 'Sara', 'Khan', '+971501112233', 'sara@example.com', 'new', 'chat_lead:m2', '{"budget":"5000","city":"Abu Dhabi"}', ARRAY['dental'], 2, now() - interval '2 days')`);
const L3 = lead(`('${A}', 'website_form', 'Contact form', NULL, NULL, '', 'SARA@example.com', 'contacted', 'chat_lead:m3', '{}', ARRAY['vip','whitening'], 0, now() - interval '1 day')`);
const WON = lead(`('${A}', 'chat', 'Website chat', 'Sara', NULL, '', 'sara@example.com', 'won', 'chat_lead:m4', '{}', '{}', 0, now() - interval '30 days')`);
const OTHER = lead(`('${A}', 'chat', 'Website chat', 'Omar', NULL, '', 'omar@example.com', 'new', 'chat_lead:m5', '{}', '{}', 0, now())`);
const FOREIGN = lead(`('${BU}', 'chat', 'Website chat', 'Sara', NULL, '', 'sara@example.com', 'new', 'chat_lead:m6', '{}', '{}', 0, now())`);
for (const [id, i] of [[L1, 1], [L2, 2], [L3, 3]]) {
  sql(`INSERT INTO lead_activities (lead_id, user_id, activity_type, title) VALUES ('${id}', '${A}', 'note', 'Activity ${i}');
       INSERT INTO lead_notes (lead_id, user_id, content) VALUES ('${id}', '${A}', 'Note ${i}');
       INSERT INTO lead_touches (lead_id, user_id, source_label, is_new) VALUES ('${id}', '${A}', 'Website chat', ${i === 1});
       INSERT INTO lead_alerts (lead_id, user_id, rule, day, summary) VALUES ('${id}', '${A}', 'hot', '2026-11-13', 'Hot ${i}')`);
}
sql(`INSERT INTO lead_response_runs (lead_id, user_id, flow, channels, due_at) VALUES ('${L2}', '${A}', 'in_hours', ARRAY['sms'], now()), ('${L3}', '${A}', 'in_hours', ARRAY['email'], now())`);
sql(`INSERT INTO callbacks (user_id, phone, due_at, lead_id) VALUES ('${A}', '+971501112233', now() + interval '1 day', '${L3}')`);

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;
  ok(one(`SELECT count(DISTINCT global_contact_id) FROM leads WHERE id IN ('${L1}','${L2}','${L3}','${WON}')`) === "1", "setup: the four leads are one contact");

  r = await call("GET", "/api/crm/leads/category-counts", TA);
  ok(r.s === 200 && r.d.total === 5, "All Leads counts every lead (none has an AI category yet)", r.d);

  r = await call("GET", "/api/inbound/leads/duplicates", TA);
  ok(r.s === 200 && r.d.data.length === 1 && r.d.data[0].leads.map((l) => l.id).join() === [L1, L2, L3].join(),
    "one group: the person's three open leads, oldest first (the won one and other people left out)", r.d);
  r = await call("GET", "/api/inbound/leads/duplicates", TB);
  ok(r.s === 200 && r.d.data.length === 0, "another account's lead with the same email is not part of it", r.d);

  for (const [body, status, what] of [
    [{ keepId: L1, mergeIds: [L1, L2] }, 400, "the kept lead in the merge list"],
    [{ keepId: L1, mergeIds: [] }, 400, "nothing to merge"],
    [{ keepId: "x", mergeIds: [L2] }, 400, "a bad id"],
    [{ keepId: L1, mergeIds: [FOREIGN] }, 404, "another account's lead"],
    [{ keepId: L1, mergeIds: [OTHER] }, 409, "a different person's lead"],
  ]) {
    r = await call("POST", "/api/inbound/leads/merge", TA, body);
    ok(r.s === status, `refused (${status}): ${what}`, r.d);
  }
  ok(one(`SELECT count(*) FROM leads WHERE user_id = '${A}'`) === "5" && one(`SELECT count(*) FROM lead_notes WHERE lead_id = '${L1}'`) === "1", "refused merges changed nothing");

  r = await call("POST", "/api/inbound/leads/merge", TA, { keepId: L1, mergeIds: [L2, L3] });
  ok(r.s === 200 && r.d.data.merged === 2 && r.d.data.keptId === L1, "merged two leads into the oldest", r.d);
  const k = sql(`SELECT first_name, coalesce(last_name,''), phone, email, stage, total_calls, (SELECT string_agg(t, ',' ORDER BY t) FROM unnest(tags) t), custom_fields::text
    FROM leads WHERE id = '${L1}'`).split("|");
  ok(k[0] === "Sara" && k[1] === "Khan" && k[2] === "+971501112233" && k[3] === "sara@example.com" && k[4] === "new",
    "the kept lead got the missing last name and phone; its own name, email and stage stay", k);
  ok(k[5] === "3" && k[6] === "dental,vip,whitening", "calls add up, tags combined", k);
  ok(k[7].includes('"budget": "5000"') && k[7].includes('"city": "Dubai"'), "custom fields combined, the kept lead's own value wins", k[7]);
  ok(one(`SELECT count(*) FROM leads WHERE id IN ('${L2}','${L3}')`) === "0" && one(`SELECT count(*) FROM leads WHERE id IN ('${WON}','${OTHER}','${FOREIGN}')`) === "3",
    "the merged leads are gone; nothing else was touched");
  ok(one(`SELECT count(*) FROM lead_notes WHERE lead_id = '${L1}'`) === "3" && one(`SELECT count(*) FROM lead_touches WHERE lead_id = '${L1}'`) === "3"
    && one(`SELECT count(*) FROM callbacks WHERE lead_id = '${L1}'`) === "1", "notes, touches and the callback moved to the kept lead");
  ok(one(`SELECT count(*) FROM lead_activities WHERE lead_id = '${L1}' AND activity_type = 'note'`) === "3"
    && one(`SELECT description FROM lead_activities WHERE lead_id = '${L1}' AND activity_type = 'merged'`).includes("Website chat"),
    "activities moved, and the timeline says what was merged");
  ok(one(`SELECT count(*) FROM lead_response_runs WHERE lead_id = '${L1}'`) === "1" && one(`SELECT count(*) FROM lead_alerts WHERE lead_id = '${L1}'`) === "1",
    "once-per-lead rows (response run, one alert per rule a day) are kept once");

  r = await call("GET", "/api/inbound/leads/duplicates", TA);
  ok(r.s === 200 && r.d.data.length === 0, "no duplicates left", r.d);
  r = await call("GET", "/api/crm/leads/category-counts", TA);
  ok(r.d.total === 3, "All Leads now 3 (Sara, her won lead, Omar)", r.d);
} catch (e) {
  crashed(e);
} finally {
  sql(`DELETE FROM callbacks WHERE user_id IN ('${A}', '${BU}')`);
  dropUsers(A_EMAIL, B_EMAIL);
  finish();
}
