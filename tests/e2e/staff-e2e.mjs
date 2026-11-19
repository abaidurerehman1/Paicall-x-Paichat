// Field staff and tasks end to end (OPS-01 / 02 / 03 / 05):
//   staff (checks, archive), leave and availability, who the system suggests for a job, tasks (checks, links to records
//   of the account only, status rules with reasons, checklist, comments), dispatch (recorded as not sent: the account
//   has no WhatsApp connection or number of its own), the staff app link (the whole job from the staff side: accept,
//   checklist, clock in / out, done, a retried tap applied once, damage report → maintenance ticket), and separation.
// Nothing leaves the machine: dispatch can't reach anyone from these accounts, and the app link is made without sending.
import crypto from "crypto";
import { call, crashed, dropUsers, finish, login, makeUser, ok, one, sql } from "./lib.mjs";

const A_EMAIL = "e2e-staff-a@local.test", B_EMAIL = "e2e-staff-b@local.test", PW = "Staff12345";
const A = makeUser(A_EMAIL, PW), BU = makeUser(B_EMAIL, PW, { name: "Other" });
const VILLA = one(`INSERT INTO properties (user_id, name, city) VALUES ('${A}', 'Villa Staff', 'Dubai') RETURNING id`);
const B_VILLA = one(`INSERT INTO properties (user_id, name, city) VALUES ('${BU}', 'Other Villa', 'Dubai') RETURNING id`);
const day = (n) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai" }).format(new Date(Date.now() + n * 86400000));
const hours = { days: [0, 1, 2, 3, 4, 5, 6], start: "08:00", end: "18:00" };
const cid = () => crypto.randomUUID();

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;

  // ══ Field staff ══
  r = await call("POST", "/api/staff", TA, { name: "", role: "cleaner" });
  ok(r.s === 400, "a staff member needs a name", r.d);
  r = await call("POST", "/api/staff", TA, { name: "Amina", role: "cleaner", phone: "+971501110101", skills: ["cleaning", "laundry"], areas: ["Dubai"], workingHours: hours, costRate: 40, costUnit: "hour" });
  const AMINA = r.d.data?.id;
  const JOSE = (await call("POST", "/api/staff", TA, { name: "Jose", role: "cleaner", phone: "+971501110102", skills: ["cleaning"], areas: ["Dubai"], workingHours: hours })).d.data?.id;
  const RAVI = (await call("POST", "/api/staff", TA, { name: "Ravi", role: "technician", phone: "+971501110103", skills: ["maintenance", "plumbing", "ac"], areas: ["Dubai"], workingHours: hours })).d.data?.id;
  ok(r.s === 201 && AMINA && JOSE && RAVI, "three field staff are added (two cleaners, one technician)");
  r = await call("POST", `/api/staff/${AMINA}/leave`, TA, { startsOn: day(2), endsOn: day(4), reason: "Family visit" });
  const LEAVE = r.d.data?.id;
  ok(r.s === 201, `Amina is on leave ${day(2)} → ${day(4)}`, r.d);
  r = await call("POST", `/api/staff/${AMINA}/leave`, TA, { startsOn: day(5), endsOn: day(4) });
  ok(r.s === 400, "leave that ends before it starts is refused", r.d);
  r = await call("GET", `/api/staff/availability?from=${day(2)}&days=3`, TA);
  ok(r.s === 200 && JSON.stringify(r.d.data).includes("Family visit"), "availability shows her leave", JSON.stringify(r.d.data ?? {}).slice(0, 300));

  // ══ Suggestions ══
  r = await call("GET", `/api/staff/suggestions?type=cleaning&propertyId=${VILLA}&dueAt=${encodeURIComponent(`${day(3)}T10:00:00+04:00`)}`, TA);
  const names = (r.d.data?.suggestions ?? r.d.data ?? []).map((s) => s.name);
  ok(r.s === 200 && names[0] === "Jose" && !names.slice(0, 1).includes("Amina"), "a cleaning on her leave day suggests Jose first, not Amina", names);
  r = await call("GET", `/api/staff/suggestions?type=maintenance&propertyId=${VILLA}`, TA);
  ok(r.s === 200 && (r.d.data?.suggestions ?? r.d.data ?? [])[0]?.name === "Ravi", "a maintenance job suggests the technician", (r.d.data?.suggestions ?? r.d.data ?? []).map((s) => s.name));

  // ══ Tasks ══
  r = await call("POST", "/api/tasks", TA, { title: "", type: "cleaning" });
  ok(r.s === 400, "a task needs a title", r.d);
  r = await call("POST", "/api/tasks", TA, { title: "Clean", type: "cleaning", propertyId: B_VILLA });
  ok(r.s === 400 && /not found/.test(r.d.error), "a task can't be linked to another account's property", r.d);
  const B_STAFF = (await call("POST", "/api/staff", TB, { name: "Other Cleaner", role: "cleaner", phone: "+971501119999" })).d.data?.id;
  r = await call("POST", "/api/tasks", TA, { title: "Clean", type: "cleaning", assignee: { type: "staff", id: B_STAFF } });
  ok(r.s === 400, "or assigned to another account's staff", r.d);
  r = await call("POST", "/api/tasks", TA, { title: "Turnover clean — Villa Staff", type: "cleaning", priority: "high", propertyId: VILLA,
    assignee: { type: "staff", id: JOSE }, dueAt: `${day(1)}T10:00:00+04:00`, checklist: ["Change the bed linen", "Restock towels", "Take photos"] });
  const T1 = r.d.data?.id;
  ok(r.s === 201 && T1 && r.d.data.checklist.length === 3, "a turnover clean with a 3-item checklist is assigned to Jose", r.d.data);
  ok(one(`SELECT count(*) FROM task_events WHERE task_id = '${T1}' AND kind = 'dispatch' AND message LIKE 'Not sent%'`) === "1",
    "sending it to Jose is recorded as not sent (no WhatsApp connection or number of the account's own)",
    one(`SELECT string_agg(message, ' | ') FROM task_events WHERE task_id = '${T1}' AND kind = 'dispatch'`));
  r = await call("POST", `/api/tasks/${T1}/status`, TA, { status: "blocked" });
  ok(r.s === 400 && /Say why/.test(r.d.error), "blocking a task needs a reason", r.d);
  r = await call("POST", `/api/tasks/${T1}/comments`, TA, { text: "Guest leaves at 11, start after that" });
  ok(r.s === 201, "a comment is added", r.d);
  r = await call("GET", `/api/tasks?propertyId=${VILLA}&status=open`, TA);
  ok(r.s === 200 && JSON.stringify(r.d).includes(T1), "the villa's open tasks list it", r.s);

  // ══ The staff app (Jose's personal link) ══
  r = await call("POST", `/api/staff/${JOSE}/app-link`, TA, { send: false });
  const LINK = String(r.d.data?.link ?? "");
  const TOKEN = LINK.split("/").pop();
  ok(r.s === 200 && TOKEN && r.d.data.sent !== true, "Jose gets a personal app link (made, not sent)", r.d);
  const app = (method, path, body) => call(method, `/api/public/staff-app/${TOKEN}${path}`, null, body);
  r = await app("GET", "");
  ok(r.s === 200 && r.d.data.staffName === "Jose" && JSON.stringify(r.d.data).includes("Turnover clean"), "the app shows Jose his task", r.d.data?.staffName);
  r = await app("POST", `/tasks/${T1}/action`, { action: "accept", clientId: cid() });
  ok(r.s === 200 && one(`SELECT status FROM tasks WHERE id = '${T1}'`) === "accepted", "he accepts it in the app", r.d);
  const startId = cid();
  await app("POST", `/tasks/${T1}/clock`, { type: "in", clientId: startId });
  r = await app("POST", `/tasks/${T1}/clock`, { type: "in", clientId: startId });
  ok(r.s === 200 && one(`SELECT count(*) FROM task_time_entries WHERE task_id = '${T1}' AND staff_id = '${JOSE}' AND clock_in_at IS NOT NULL`) === "1",
    "he clocks in; the same tap sent twice (bad signal) counts once", one(`SELECT count(*) FROM task_time_entries WHERE task_id = '${T1}'`));
  const items = (await app("GET", `/tasks/${T1}`)).d.data?.task?.checklist ?? (await app("GET", `/tasks/${T1}`)).d.data?.checklist ?? [];
  for (const it of items) await app("POST", `/tasks/${T1}/checklist/${it.id}`, { done: true, clientId: cid() });
  ok(items.length === 3 && one(`SELECT count(*) FROM jsonb_array_elements((SELECT checklist FROM tasks WHERE id = '${T1}')) i WHERE (i->>'done')::boolean`) === "3",
    "he ticks off the whole checklist", items.length);
  r = await app("POST", `/tasks/${T1}/report`, { text: "Bathroom tap is dripping", clientId: cid() });
  ok(r.s === 200 && /ticket #\d+/.test(r.d.data.message) && one(`SELECT count(*) FROM maintenance_tickets WHERE user_id = '${A}' AND property_id = '${VILLA}'`) === "1",
    "he reports damage: a maintenance ticket opens for the villa", r.d);
  await app("POST", `/tasks/${T1}/clock`, { type: "out", clientId: cid() });
  ok(one(`SELECT clock_out_at IS NOT NULL FROM task_time_entries WHERE task_id = '${T1}' AND staff_id = '${JOSE}'`) === "t", "he clocks out: the time on the job is recorded");
  r = await app("POST", `/tasks/${T1}/action`, { action: "done", clientId: cid() });
  ok(r.s === 200 && one(`SELECT status FROM tasks WHERE id = '${T1}'`) === "completed", "and marks it done", r.d);
  r = await call("POST", `/api/tasks/${T1}/status`, TA, { status: "in_progress" });
  ok(r.s === 400 && /reopened/.test(r.d.error), "reopening a done task needs a reason", r.d);

  // ══ Declining, and the link's limits ══
  const T2 = (await call("POST", "/api/tasks", TA, { title: "Deep clean — Villa Staff", type: "cleaning", propertyId: VILLA, assignee: { type: "staff", id: JOSE } })).d.data?.id;
  r = await app("POST", `/tasks/${T2}/action`, { action: "blocked", clientId: cid() });
  ok(r.s === 400, "blocking from the app needs to say what happened", r.d);
  r = await app("POST", `/tasks/${T2}/action`, { action: "decline", clientId: cid() });
  ok(r.s === 200 && one(`SELECT coalesce(assignee_id, 'none') FROM tasks WHERE id = '${T2}'`) !== JOSE &&
     one(`SELECT count(*) FROM task_events WHERE task_id = '${T2}' AND kind = 'escalation' AND message LIKE 'Jose declined%'`) === "1",
    "he declines a task: it leaves him and is offered to the next suitable person (recorded)", { d: r.d, events: one(`SELECT string_agg(kind || ': ' || message, ' | ') FROM task_events WHERE task_id = '${T2}'`) });
  r = await app("GET", `/tasks/${T2}`);
  ok(r.s === 404 || r.s === 403, "and it is no longer in his app", r.s);
  const T3 = (await call("POST", "/api/tasks", TA, { title: "Fix AC", type: "maintenance", propertyId: VILLA, assignee: { type: "staff", id: RAVI } })).d.data?.id;
  r = await app("GET", `/tasks/${T3}`);
  ok(r.s === 404 || r.s === 403, "Jose's link can't open Ravi's task", r.s);
  r = await call("POST", `/api/staff/${JOSE}/app-link`, TA, { send: false });
  r = await call("GET", `/api/public/staff-app/${TOKEN}`, null);
  ok(r.s === 404 || r.s === 401 || r.s === 410, "a new link replaces the old one, which stops working", r.s);

  // ══ Archive, separation ══
  r = await call("POST", `/api/staff/${AMINA}/archive`, TA, { archived: true });
  ok(r.s === 200 && !((await call("GET", "/api/staff", TA)).d.data ?? []).some((s) => s.id === AMINA), "an archived staff member leaves the list", r.d);
  for (const [what, method, path, body] of [
    ["open a task", "GET", `/api/tasks/${T3}`], ["change its status", "POST", `/api/tasks/${T3}/status`, { status: "cancelled", reason: "x" }],
    ["edit a staff member", "PUT", `/api/staff/${RAVI}`, { name: "Hacked", role: "technician", phone: "+971501110199", skills: ["maintenance"], areas: ["Dubai"] }], ["remove Amina's leave", "DELETE", `/api/staff/leave/${LEAVE}`],
    ["make a staff app link", "POST", `/api/staff/${RAVI}/app-link`, { send: false }],
  ]) {
    r = await call(method, path, TB, body);
    ok(r.s === 404, `another account can't ${what}`, r.s);
  }
  ok(one(`SELECT name FROM field_staff WHERE id = '${RAVI}'`) === "Ravi" && one(`SELECT status FROM tasks WHERE id = '${T3}'`) !== "cancelled", "and nothing of A's changed");
  r = await call("GET", "/api/staff", TB);
  ok(r.s === 200 && r.d.data.every((s) => s.id === B_STAFF), "its staff list has only its own person", r.d.data?.map((s) => s.name));
} catch (e) {
  crashed(e);
} finally {
  dropUsers(A_EMAIL, B_EMAIL);
  finish();
}
