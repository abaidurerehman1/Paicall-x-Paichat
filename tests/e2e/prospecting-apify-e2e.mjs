// Prospecting with Apify (the B2B provider that replaced Hunter), against a fake Apify:
//   Search       a brief run on Apify: the Google Maps Scraper's places become company prospects with their emails (one
//                run per area, places outside the area left out); one billed call (following the run and reading its
//                results are free) plus the prospects added, charged in credits
//   Find emails  a company's own website read with the Contact Details Scraper: its best email (and a phone) is added,
//                with Apify as its source; a site without emails says so; a failed run says why and changes nothing
//   Hunter       not listed or offered anywhere, not even in Admin → Prospecting, and can't be switched back on (kept
//                only as the source of earlier prospects)
// Fakes: Apify (7819, token "e2e-apify-token"). Server env: APIFY_API_BASE, APIFY_API_TOKEN (tests/e2e/run.sh).
import http from "http";
import { call, crashed, dropUsers, finish, login, makeUser, ok, one, sql, until } from "./lib.mjs";

const TOKEN = "e2e-apify-token";
const runs = []; // every run started: { actor, input }
const unauthorised = [];
const run = (id, status, extra = {}) => ({ data: { id, status, defaultDatasetId: `ds-${id}`, ...extra } });
const datasets = new Map();
const fakeApify = http.createServer(async (rq, rs) => {
  let body = ""; for await (const c of rq) body += c;
  const send = (status, j) => { rs.writeHead(status, { "Content-Type": "application/json" }); rs.end(JSON.stringify(j)); };
  if (rq.headers.authorization !== `Bearer ${TOKEN}` || rq.url.includes(TOKEN)) { unauthorised.push(rq.url); return send(401, { error: { message: "token is not valid" } }); }
  const url = new URL(rq.url, "http://x");
  let m;
  if (rq.method === "POST" && (m = /^\/v2\/acts\/([^/]+)\/runs$/.exec(url.pathname))) {
    const input = JSON.parse(body || "{}");
    const id = `r${runs.length + 1}`;
    runs.push({ actor: m[1], input, query: Object.fromEntries(url.searchParams) });
    if (m[1] === "compass~crawler-google-places") {
      datasets.set(`ds-${id}`, [
        { title: "Marina Smiles", address: "Marina Walk, Dubai Marina, Dubai", city: "Dubai", countryCode: "AE", categoryName: "Dentist",
          website: "https://www.marinasmiles.example", emails: ["info@marinasmiles.example", "dr.lina@marinasmiles.example"], phone: "+971 4 111 0000", placeId: "P1",
          url: "https://www.google.com/maps/place/?q=place_id:P1" },
        { title: "Harbour Dental", address: "Harbour Street, Dubai Marina, Dubai", city: "Dubai", countryCode: "AE", website: "https://harbourdental.example", placeId: "P2",
          url: "https://www.google.com/maps/place/?q=place_id:P2" },
        { title: "Pearl Dental", address: "Marsa Dubai, Dubai", neighborhood: "Marsa Dubai", countryCode: "AE", placeId: "P3", url: "https://www.google.com/maps/place/?q=place_id:P3" },
        { title: "", address: "no name", placeId: "P4" },
      ]);
      return send(201, run(id, "RUNNING"));
    }
    const site = input.startUrls?.[0]?.url ?? "";
    if (site.includes("broken")) return send(201, run(id, "FAILED", { statusMessage: "Website unreachable" }));
    datasets.set(`ds-${id}`, site.includes("harbourdental")
      ? [{ originalStartUrl: input.startUrls[0].url, domain: "harbourdental.example", scrapedUrls: ["https://www.harbourdental.example/contact"], emails: ["hello@harbourdental.example", "sam.lee@harbourdental.example", "noreply@harbourdental.example"], phones: ["+971 4 222 3333"] }]
      : [{ originalStartUrl: site, scrapedUrls: [site], emails: [], phones: [] }]);
    return send(201, run(id, "SUCCEEDED"));
  }
  if (rq.method === "GET" && (m = /^\/v2\/actor-runs\/([^/]+)$/.exec(url.pathname))) return send(200, run(m[1], "SUCCEEDED"));
  if (rq.method === "GET" && (m = /^\/v2\/datasets\/([^/]+)\/items$/.exec(url.pathname))) {
    const all = datasets.get(m[1]) ?? [];
    const offset = Number(url.searchParams.get("offset") ?? 0), limit = Number(url.searchParams.get("limit") ?? 100);
    return send(200, all.slice(offset, offset + limit));
  }
  send(404, { error: { message: `not found: ${rq.method} ${url.pathname}` } });
});
await new Promise((r) => fakeApify.listen(7819, r));

const P = "/api/prospecting";
const EMAIL = "e2e-apify@local.test", PW = "Apify12345x";
const A = makeUser(EMAIL, PW);
const ADMIN_EMAIL = "e2e-apify-admin@local.test";
const ADMIN = makeUser(ADMIN_EMAIL, PW, { name: "Platform admin" });
sql(`UPDATE users SET role = 'admin' WHERE id = '${ADMIN}'`);
const statusBefore = one(`SELECT status FROM prospect_sources WHERE key = 'apify'`);
sql(`UPDATE prospect_sources SET status = 'allowed' WHERE key = 'apify'`);
sql(`UPDATE users SET credits = 50 WHERE id = '${A}'`);
const prospect = (company) => one(`SELECT id || '|' || coalesce(fields->>'email', '') || '|' || coalesce(fields->>'website', '') || '|' || coalesce(fields->>'phone', '') FROM prospects WHERE user_id = '${A}' AND fields->>'company' = '${company}'`).split("|");

try {
  const T = await login(EMAIL, PW);
  let r;

  // ══ Sources ══
  r = await call("GET", `${P}/sources`, T);
  const keys = (r.d.data ?? []).map((s) => s.key);
  ok(r.s === 200 && keys.includes("apify") && !keys.includes("hunter"), "Apify is offered; Hunter is not", keys);
  ok(one(`SELECT status || '|' || (api_key_enc IS NULL) FROM prospect_sources WHERE key = 'hunter'`) === "not_allowed|true", "Hunter is kept only as the source of earlier prospects (not allowed, no key)");
  const TADMIN = await login(ADMIN_EMAIL, PW);
  r = await call("GET", "/api/admin/prospecting/sources", TADMIN);
  const adminKeys = (r.d.data ?? []).map((s) => s.key);
  ok(r.s === 200 && adminKeys.includes("apify") && !adminKeys.includes("hunter"), "Admin → Prospecting lists Apify, not Hunter", adminKeys);
  r = await call("PUT", "/api/admin/prospecting/sources/hunter", TADMIN, { name: "Hunter", category: "data_partner", status: "allowed" });
  ok(r.s === 404 && one(`SELECT status FROM prospect_sources WHERE key = 'hunter'`) === "not_allowed", "and Hunter can't be switched back on", r.d);

  // ══ Search ══
  r = await call("POST", `${P}/searches`, T, {
    name: "Dentists in Dubai Marina", criteria: { target: "businesses", category: "dentists", locations: ["Dubai Marina"], country: "AE", limit: 10 },
    sourceKeys: ["apify"], run: true,
  });
  const SEARCH = r.d.data?.id;
  ok(r.s === 201 && SEARCH, "a search on Apify is queued", r.d);
  const done = await until(() => ["completed", "failed"].includes(one(`SELECT status FROM prospect_searches WHERE id = '${SEARCH}'`)) || null, 30000);
  r = await call("GET", `${P}/searches/${SEARCH}`, T);
  const progress = r.d.data?.progress?.apify;
  ok(done && r.d.data?.status === "completed" && progress?.added === 3, "the search completes with the 3 named places (one under Google's own name for the area, Marsa Dubai; one without a name left out)", r.d.data);
  const search = runs.find((x) => x.actor === "compass~crawler-google-places");
  ok(search?.input?.searchStringsArray?.[0] === "dentists" && search.input.locationQuery === "Dubai Marina" && search.input.countryCode === "ae"
    && search.input.scrapeContacts === true && search.query.maxItems === "10" && Number(search.query.maxTotalChargeUsd) > 0, "Apify is asked for dentists in Dubai Marina, capped in items and cost", search);
  const [, smilesEmail, smilesSite, smilesPhone] = prospect("Marina Smiles");
  ok(smilesEmail === "dr.lina@marinasmiles.example" && smilesSite === "marinasmiles.example" && smilesPhone, "a place becomes a company prospect with its best email, website and phone", { smilesEmail, smilesSite });
  ok(one(`SELECT calls || '|' || results || '|' || credits FROM prospect_usage WHERE search_id = '${SEARCH}' AND source_key = 'apify'`) === "1|3|2"
    && one(`SELECT credits FROM users WHERE id = '${A}'`) === "48", "one billed call (following the run and reading results free) + 0.1 per prospect: 1.3, rounded up to 2 credits", one(`SELECT credits FROM users WHERE id = '${A}'`));

  // ══ Find emails ══
  const [HARBOUR, harbourEmail] = prospect("Harbour Dental");
  ok(HARBOUR && harbourEmail === "", "Harbour Dental has no email yet");
  r = await call("POST", `${P}/prospects/${HARBOUR}/enrich`, T);
  const [, email, , phone] = prospect("Harbour Dental");
  ok(r.s === 200 && r.d.data?.message === "Added sam.lee@harbourdental.example (1 more on the website)" && email === "sam.lee@harbourdental.example" && phone === "+971 4 222 3333",
    "Find emails reads the company's website: a person's address first, no-reply left out, the phone added", r.d);
  ok(one(`SELECT source_key FROM prospect_data_points WHERE prospect_id = '${HARBOUR}' AND field = 'email'`) === "apify", "with Apify recorded as its source");
  const contacts = runs.filter((x) => x.actor === "vdrmota~contact-info-scraper").at(-1);
  ok(contacts?.input?.startUrls?.map((u) => u.url).join() === "https://www.harbourdental.example,https://harbourdental.example" && contacts.input.sameDomain === true && contacts.query.timeout === "120", "only that company's own website is read, briefly", contacts);

  // The same company with another website (only the current value is read).
  sql(`UPDATE prospects SET fields = fields || '{"website": "quiet.example"}'::jsonb WHERE id = '${HARBOUR}'`);
  r = await call("POST", `${P}/prospects/${HARBOUR}/enrich`, T);
  ok(r.s === 200 && r.d.data?.found === 0 && /No business email found on quiet\.example/.test(r.d.data?.message), "a website without emails says so", r.d);

  sql(`UPDATE prospects SET fields = fields || '{"website": "broken.example"}'::jsonb WHERE id = '${HARBOUR}'`);
  r = await call("POST", `${P}/prospects/${HARBOUR}/enrich`, T);
  ok(r.s === 502 && /the run failed \(Website unreachable\)/.test(r.d.error ?? r.d.message ?? ""), "a failed run says why", r.d);
  ok(unauthorised.length === 0, "the token always went in the Authorization header, never in a URL", unauthorised);
} catch (e) {
  crashed(e);
} finally {
  sql(`UPDATE prospect_sources SET status = '${statusBefore}' WHERE key = 'apify'`);
  dropUsers(EMAIL, ADMIN_EMAIL);
  fakeApify.close();
  finish();
}
