// Calling compliance and callbacks end to end (CAL-01 / CAL-02 / CAL-07 / CAL-08):
//   the do-not-call list (add, duplicate, search, CSV import and export, remove), the check before every call
//   (do-not-call, the platform list, consent policy, call cap across campaigns, test calls exempt, calling hours in the
//   contact's own time zone), the rules API, scheduled callbacks (schedule, reschedule, cancel), the outcome list, and
//   one account never touching another's list. Nothing is dialled: the check is run directly.
import { B, call, crashed, dropUsers, finish, login, makeUser, ok, one, runHelper, sql } from "./lib.mjs";

const A_EMAIL = "e2e-calling-a@local.test", B_EMAIL = "e2e-calling-b@local.test", PW = "Calling12345";
const A = makeUser(A_EMAIL, PW), BU = makeUser(B_EMAIL, PW, { name: "Other" });
const DXB = "+971501230001", DXB2 = "+971501230002", UK = "+442071234567", PLATFORM = "+971501230099";
// Noon and 3am in Dubai (UTC+4), on a weekday.
const NOON_DXB = "2026-11-18T08:00:00Z", NIGHT_DXB = "2026-11-17T23:00:00Z";
const HOURS = JSON.stringify({ scheduleEnabled: true, scheduleDays: ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"], scheduleTimeStart: "09:00", scheduleTimeEnd: "18:00", scheduleTimezone: "Asia/Dubai" });
const dial = (phone, purpose = "campaign", now = NOON_DXB, schedule = "-") => runHelper("check-dial", [A, phone, purpose, now, schedule]);
/** The rules API takes the whole rules object: read the current rules, change some, save them all. */
async function setRules(token, patch) {
  const cur = (await call("GET", "/api/calling/rules", token)).d.data;
  const r = await call("PUT", "/api/calling/rules", token, { ...cur, ...patch });
  if (r.s !== 200) throw new Error(`rules not saved: ${JSON.stringify(r.d)}`);
}
/** Callback times are ISO without milliseconds (what the app sends). */
const isoIn = (days) => new Date(Date.now() + days * 86400_000).toISOString().replace(/\.\d{3}Z$/, "Z");

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;
  // Generous cap while the other checks run; tested on its own below.
  await setRules(TA, { frequencyCap: { perDay: 50, perWeek: 100 }, consentPolicy: "warn", platformDnc: true });

  // ══ Do-not-call list ══
  ok(dial(DXB).allowed === true, "a number not on any list can be called");
  r = await call("POST", "/api/calling/dnc", TA, { phone: "+971 50 123 0001", reason: "Asked not to be called" });
  const ENTRY = r.d.data;
  ok(r.s === 201 && ENTRY?.id, "a number is added to the do-not-call list (any format)", r.d);
  r = await call("POST", "/api/calling/dnc", TA, { phone: DXB });
  ok(r.s === 409, "the same number twice is refused", r.d);
  let d = dial(DXB);
  ok(d.allowed === false && d.decision === "blocked" && d.reason === "dnc", "a listed number is blocked before dialling", d);
  ok(one(`SELECT reason FROM call_compliance_events WHERE user_id = '${A}' AND phone = '${DXB}' ORDER BY created_at DESC LIMIT 1`) === "dnc", "the block is logged with its reason");
  r = await call("GET", "/api/calling/dnc?search=1230001", TA);
  ok(r.s === 200 && (r.d.data ?? r.d.entries ?? []).some?.((e) => e.id === ENTRY.id), "search finds it", r.d);
  const fd = new FormData();
  fd.append("file", new Blob(["phone,reason\n+971501230010,Complaint\n00971501230011,\nnot-a-phone,x\n"], { type: "text/csv" }), "dnc.csv");
  const imp = await fetch(`${B}/api/calling/dnc/import`, { method: "POST", headers: { Authorization: `Bearer ${TA}` }, body: fd });
  const impBody = await imp.json();
  ok(imp.status === 200 && impBody.data.added === 2 && impBody.data.invalid === 1, "a CSV import adds the valid numbers and skips the invalid one", impBody);
  const exp = await fetch(`${B}/api/calling/dnc/export`, { headers: { Authorization: `Bearer ${TA}` } });
  const csv = await exp.text();
  const digits = csv.replace(/[^\d,]/g, "");
  ok(exp.status === 200 && digits.includes("971501230001") && digits.includes("971501230010"), "the list exports as CSV (numbers as they were entered)", csv.slice(0, 300));

  // Another account can't remove it
  await call("DELETE", `/api/calling/dnc/${ENTRY.id}`, TB);
  ok(one(`SELECT count(*) FROM dnc_entries WHERE id = '${ENTRY.id}'`) === "1", "another account can't remove the entry");
  r = await call("GET", "/api/calling/dnc", TB);
  ok(!(r.d.data ?? r.d.entries ?? []).some?.((e) => e.id === ENTRY.id), "nor see it");
  r = await call("DELETE", `/api/calling/dnc/${ENTRY.id}`, TA);
  ok(r.s === 200 && dial(DXB).allowed === true, "removed: the number can be called again");

  // Platform-wide list
  sql(`INSERT INTO dnc_entries (user_id, phone, match_key, source, reason) VALUES (NULL, '${PLATFORM}', right(regexp_replace('${PLATFORM}', '\\D', '', 'g'), 10), 'admin', 'e2e platform entry')`);
  d = dial(PLATFORM);
  ok(d.allowed === false && d.reason === "dnc", "the platform-wide list also blocks", d);
  await setRules(TA, { platformDnc: false });
  ok(dial(PLATFORM).allowed === true, "unless the workspace turns the platform list off");
  await setRules(TA, { platformDnc: true });

  // ══ Consent policy ══
  await setRules(TA, { consentPolicy: "block" });
  d = dial(DXB2);
  ok(d.allowed === false && d.reason === "no_consent", "policy 'block': a contact without a consent basis isn't called", d);
  ok(dial(DXB2, "test").allowed === true, "test calls are exempt");
  await setRules(TA, { consentPolicy: "warn" });

  // ══ Call cap across campaigns ══
  await setRules(TA, { frequencyCap: { perDay: 2, perWeek: 10 } });
  const CAP = "+971501230020";
  // The cap counts real attempts, so these run at the real current time.
  const nowIso = () => new Date().toISOString();
  const c1 = dial(CAP, "campaign", nowIso()), c2 = dial(CAP, "campaign", nowIso()), c3 = dial(CAP, "campaign", nowIso());
  ok(c1.allowed && c2.allowed && c3.allowed === false && c3.reason === "frequency_cap" && c3.decision === "deferred" && c3.retryAt,
    "two calls a day are allowed; the third is postponed with a time to retry", [c1, c2, c3]);
  ok(dial(CAP, "test", nowIso()).allowed === true, "test calls don't count towards the cap");

  // ══ Calling hours in the contact's own time zone ══
  await setRules(TA, { frequencyCap: { perDay: 50, perWeek: 100 }, localHours: true });
  ok(dial("+971501230030", "campaign", NOON_DXB, HOURS).allowed === true, "noon in Dubai: inside 09:00–18:00");
  d = dial("+971501230031", "campaign", NIGHT_DXB, HOURS);
  ok(d.allowed === false && d.reason === "outside_hours" && d.decision === "deferred" && String(d.retryAt).startsWith("2026-11-18T05:00"), "3am in Dubai: postponed to 09:00 their time", d);
  d = dial(UK, "campaign", NOON_DXB, HOURS);
  ok(d.allowed === false && d.reason === "outside_hours", "the same moment is 08:00 in London: a UK contact waits for their own 09:00", d);

  // ══ Rules API ══
  r = await call("PUT", "/api/calling/rules", TA, { ...(await call("GET", "/api/calling/rules", TA)).d.data, frequencyCap: { perDay: -1, perWeek: 10 } });
  ok(r.s === 400, "rules out of range are refused", r.d);
  r = await call("GET", "/api/calling/rules", TB);
  ok(r.s === 200 && r.d.data.frequencyCap.perDay === 3, "another account keeps its own (default) rules", r.d);

  // ══ Callbacks ══
  const LEAD = one(`INSERT INTO leads (user_id, source_type, first_name, phone, stage) VALUES ('${A}', 'campaign', 'Sara', '+971501230040', 'new') RETURNING id`);
  const AGENT = one(`INSERT INTO agents (user_id, type, name, system_prompt, telephony_provider) VALUES ('${A}', 'incoming', 'Callback agent', 'Call back.', 'twilio_openai') RETURNING id`);
  const when = isoIn(2);
  r = await call("POST", "/api/callbacks", TA, { leadId: LEAD, agentId: AGENT, when, reason: "Wants prices" });
  const CB = r.d.data?.id;
  ok(r.s === 201 && CB, "a callback is scheduled for a lead", r.d);
  r = await call("POST", "/api/callbacks", TA, { leadId: LEAD, agentId: AGENT, when: "yesterday-ish", reason: "x" });
  ok(r.s === 400, "a time that isn't understood is refused", r.d);
  const later = isoIn(3);
  r = await call("PATCH", `/api/callbacks/${CB}`, TA, { when: later });
  ok(r.s === 200 && Math.abs(new Date(one(`SELECT due_at || 'Z' FROM callbacks WHERE id = '${CB}'`)).getTime() - new Date(later).getTime()) < 60_000, "rescheduled", r.d);
  r = await call("PATCH", `/api/callbacks/${CB}`, TB, { cancel: true });
  ok(r.s === 404, "another account can't cancel it", r.d);
  r = await call("PATCH", `/api/callbacks/${CB}`, TA, { cancel: true });
  ok(r.s === 200 && one(`SELECT status FROM callbacks WHERE id = '${CB}'`) === "cancelled", "cancelled", r.d);

  // ══ Outcome list ══
  r = await call("GET", "/api/call-outcomes/settings", TA);
  ok(r.s === 200 && Array.isArray(r.d.data?.outcomes ?? r.d.data) && JSON.stringify(r.d.data).includes("interested"), "the outcome list the AI picks from", r.d);
} catch (e) {
  crashed(e);
} finally {
  sql(`DELETE FROM callbacks WHERE user_id IN ('${A}', '${BU}'); DELETE FROM dnc_entries WHERE user_id IS NULL AND phone = '${PLATFORM}';
       DELETE FROM call_attempts WHERE user_id IN ('${A}', '${BU}'); DELETE FROM call_compliance_events WHERE user_id IN ('${A}', '${BU}')`);
  dropUsers(A_EMAIL, B_EMAIL);
  finish();
}
