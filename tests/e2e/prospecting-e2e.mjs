// Prospecting end to end (PRO-01 / 02 / 03 / 04 / 07), only the parts that stay inside the app:
//   the workspace's own list imported (duplicates merged, opted-out people kept out, bad rows skipped), the review list
//   and its filters, bulk status, edit, merge, delete, CSV export, a search built from a brief (fake AI) with its own
//   import, opt-outs (the public form platform-wide, the workspace's own list), the reply policy, admin pages refused,
//   and account separation.
// Nothing leaves the machine: no search is run against a data source, nothing is enriched or researched, no outreach
// is sent. The brief goes to this suite's fake AI (7814). The one platform-wide opt-out uses a unique test domain and is
// deleted at the end.
import http from "http";
import { B, call, crashed, dropUsers, finish, login, makeUser, ok, one, sql } from "./lib.mjs";

let aiCalls = 0;
const ai = http.createServer(async (rq, rs) => {
  for await (const _ of rq);
  rs.writeHead(200, { "Content-Type": "application/json" });
  if (!rq.url.includes("/chat/completions")) return rs.end("{}");
  aiCalls++;
  rs.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: JSON.stringify({
    target: "company", industry: "Real estate", city: "Dubai", country: "AE", offer: "An AI receptionist that answers every enquiry", objective: "Book a demo",
  }) } }] }));
});
await new Promise((r) => ai.listen(7814, r));

const A_EMAIL = "e2e-pro-a@local.test", B_EMAIL = "e2e-pro-b@local.test", PW = "Prospect12345";
const A = makeUser(A_EMAIL, PW), BU = makeUser(B_EMAIL, PW, { name: "Other" });
const STAMP = Date.now();
const OPTOUT_DOMAIN = `e2e-optout-${STAMP}.test`;
const P = "/api/prospecting";

/** Uploads a CSV as the review screen does. */
async function importCsv(token, csv, path = `${P}/prospects/import`) {
  const fd = new FormData();
  fd.append("file", new Blob([csv], { type: "text/csv" }), "my-list.csv");
  const r = await fetch(`${B}${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: fd });
  return { s: r.status, d: await r.json().catch(() => null) };
}
const prospects = async (token, qs = "") => {
  const r = await call("GET", `${P}/prospects${qs}`, token);
  return r.d.data?.prospects ?? r.d.data?.items ?? r.d.data ?? [];
};

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;

  // ══ Opt-out first: a person asks never to be contacted (public form, platform-wide) ══
  r = await call("POST", "/api/public/prospecting/opt-out", null, {});
  ok(r.s === 400, "the opt-out form needs an email, phone, website or LinkedIn", r.d);
  r = await call("POST", "/api/public/prospecting/opt-out", null, { email: `owner@${OPTOUT_DOMAIN}` });
  ok(r.s === 200 && /will not be contacted/.test(r.d.message), "the opt-out is accepted (the same answer whether we held anything or not)", r.d);

  // ══ Importing the workspace's own list ══
  const csv = [
    "Company Name,Contact Name,Email Address,Phone Number,Website,City,Category",
    `Palm Realty,Huda Saleh,huda@palmrealty.example,+971501230011,palmrealty.example,Dubai,Real estate`,
    `Marina Homes,Omar Aziz,omar@marinahomes.example,+971501230012,marinahomes.example,Dubai,Real estate`,
    `Palm Realty LLC,Huda Saleh,HUDA@palmrealty.example,,,Dubai,Real estate`,
    `Opted Out Ltd,Owner,owner@${OPTOUT_DOMAIN},,,Dubai,Real estate`,
    `Desert Cafe,,,,desertcafe.example,Abu Dhabi,Food`,
  ].join("\n");
  r = await importCsv(TA, csv);
  const res = r.d?.data ?? r.d;
  ok(r.s === 200 && res.total === 5 && res.added >= 3 && res.merged === 1 && res.suppressed === 1,
    "a 5-row list: 3 new, the duplicate Huda merged, the opted-out company kept out", res);
  let list = await prospects(TA);
  ok(list.length === res.added && !JSON.stringify(list).includes(OPTOUT_DOMAIN), "the review list has them, and never the opted-out one", list.map((p) => p.company ?? p.name));
  ok(one(`SELECT count(*) FROM prospects WHERE user_id = '${A}' AND source_key = 'user_import'`) === String(res.added), "each prospect remembers it came from your own upload");

  // ══ Review: filters, status, edit, merge, delete, export ══
  list = await prospects(TA, "?city=Dubai");
  ok(list.length === 2 && list.every((p) => /Dubai/.test(JSON.stringify(p))), "filter by city: the 2 Dubai companies", list.map((p) => p.company));
  list = await prospects(TA, "?q=marina");
  ok(list.length === 1, "search by name finds Marina Homes", list.map((p) => p.company));
  const PALM = (await prospects(TA, "?q=palm"))[0]?.id, MARINA = (await prospects(TA, "?q=marina"))[0]?.id, CAFE = (await prospects(TA, "?q=desert"))[0]?.id;
  r = await call("POST", `${P}/prospects/status`, TA, { ids: [PALM, MARINA], status: "approved" });
  ok(r.s === 200 && (await prospects(TA, "?status=approved")).length === 2, "two are approved in one go", r.d);
  r = await call("POST", `${P}/prospects/status`, TA, { ids: [CAFE], status: "teleported" });
  ok(r.s === 400 && one(`SELECT status FROM prospects WHERE id = '${CAFE}'`) === "new", "an unknown status is refused", r.d);
  r = await call("PUT", `${P}/prospects/${MARINA}`, TA, { fields: { phone: "+971501230099" } });
  ok(r.s === 200 && JSON.stringify(r.d).includes("+971501230099"), "a field is corrected by hand", r.d);
  r = await call("POST", `${P}/prospects/merge`, TA, { keepId: PALM, ids: [MARINA] });
  ok(r.s === 200 && one(`SELECT count(*) FROM prospects WHERE id = '${MARINA}'`) === "0" && one(`SELECT count(*) FROM prospects WHERE id = '${PALM}'`) === "1",
    "two records of the same business can be merged into one (the other is removed)", r.d);
  const exp = await fetch(`${B}${P}/prospects/export.csv`, { headers: { Authorization: `Bearer ${TA}` } });
  const expText = await exp.text();
  ok(exp.status === 200 && expText.includes("Palm Realty") && !expText.includes(OPTOUT_DOMAIN), "the list exports as CSV", expText.slice(0, 200));
  r = await call("DELETE", `${P}/prospects/${CAFE}`, TA);
  ok(r.s === 200 && one(`SELECT count(*) FROM prospects WHERE id = '${CAFE}'`) === "0", "a prospect can be deleted", r.d);

  // ══ A search from a brief (fake AI), with its own list ══
  r = await call("POST", `${P}/briefs/interpret`, TA, { brief: "Real estate agencies in Dubai that might want an AI receptionist; goal: book demos" });
  ok(r.s === 200 && r.d.data.via === "ai" && r.d.data.intent.offer === "An AI receptionist that answers every enquiry" && aiCalls === 1,
    "a plain-language brief becomes search criteria and an offer (nothing saved)", r.d.data);
  r = await call("POST", `${P}/searches`, TA, { name: "Dubai agencies", brief: "Real estate agencies in Dubai", criteria: r.d.data.criteria, sourceKeys: ["user_import"], run: false });
  const SEARCH = r.d.data?.id;
  ok((r.s === 200 || r.s === 201) && SEARCH, "a search is saved from it (using only your own uploads, so nothing is fetched)", r.d);
  r = await importCsv(TA, "Company Name,Email Address,City\nSkyline Estates,info@skyline.example,Dubai\n", `${P}/searches/${SEARCH}/import`);
  ok(r.s === 200 && (await prospects(TA, `?searchId=${SEARCH}`)).some((p) => /Skyline/.test(JSON.stringify(p))), "a list imported into the search shows under it", r.d);

  // ══ The workspace's own opt-out list, reply policy, usage ══
  r = await call("GET", `${P}/suppressions`, TA);
  ok(r.s === 200 && !JSON.stringify(r.d).includes(`owner@${OPTOUT_DOMAIN}`), "opt-outs are only shown masked", JSON.stringify(r.d).slice(0, 200));
  r = await call("GET", `${P}/reply-policy`, TA);
  ok(r.s === 200 && r.d.data, "the reply policy opens", r.d);
  r = await call("GET", `${P}/usage`, TA);
  ok(r.s === 200, "usage per source opens", r.s);
  r = await call("GET", `${P}/sources`, TA);
  ok(r.s === 200 && Array.isArray(r.d.data) && r.d.data.some((s) => s.key === "user_import"), "the allowed sources include your own uploads", r.d.data?.map?.((s) => s.key));

  // ══ Admin pages and another account ══
  for (const p of ["/api/admin/prospecting/policy", "/api/admin/prospecting/sources", "/api/admin/prospecting/suppressions"]) {
    r = await call("GET", p, TA);
    ok(r.s === 401 || r.s === 403 || r.s === 404, `a normal user can't open ${p}`, r.s);
  }
  for (const [what, method, path, body] of [
    ["open a prospect", "GET", `${P}/prospects/${PALM}`], ["edit it", "PUT", `${P}/prospects/${PALM}`, { fields: { phone: "+971500000000" } }],
    ["delete it", "DELETE", `${P}/prospects/${PALM}`], ["open the search", "GET", `${P}/searches/${SEARCH}`],
  ]) {
    r = await call(method, path, TB, body);
    ok(r.s === 404, `another account can't ${what}`, r.s);
  }
  r = await call("POST", `${P}/prospects/status`, TB, { ids: [PALM], status: "rejected" });
  ok(one(`SELECT status FROM prospects WHERE id = '${PALM}'`) === "approved", "or change its status in bulk", r.s);
  ok((await prospects(TB)).length === 0, "its review list is empty");
} catch (e) {
  crashed(e);
} finally {
  sql(`DELETE FROM prospect_suppressions WHERE user_id IS NULL AND source = 'public_request' AND created_at > now() - interval '1 hour' AND hint LIKE '%${OPTOUT_DOMAIN}%'`);
  const left = one(`SELECT count(*) FROM prospect_suppressions WHERE user_id IS NULL AND source = 'public_request' AND created_at > now() - interval '1 hour'`);
  console.log(`(platform-wide opt-outs from the last hour left after clean-up: ${left})`);
  dropUsers(A_EMAIL, B_EMAIL);
  ai.close();
  finish();
}
