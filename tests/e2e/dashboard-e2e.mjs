// The command dashboard end to end (DSH-01 / DSH-03 / DSH-05):
//   the layout (industry default, saved per person, bad widgets refused, reset), the widgets' data, the briefing (today's
//   check-ins, issues, tasks, approvals, finance checks, conversations waiting — and its text), the briefing schedule and
//   notification settings with their checks, Needs attention (what waits, with the right buttons), a team member who
//   sees only what their role allows, and another account seeing none of it.
// Nothing leaves the machine: the briefing is never sent and no test alert is queued (both send messages); the
// notification defaults send nothing outside the app.
import { bcryptHash, call, crashed, dropUsers, finish, login, makeUser, ok, one, sql } from "./lib.mjs";

const A_EMAIL = "e2e-dash-a@local.test", B_EMAIL = "e2e-dash-b@local.test", M_EMAIL = "e2e-dash-member@local.test", PW = "Dashboard12345";
const A = makeUser(A_EMAIL, PW, { teams: true }), BU = makeUser(B_EMAIL, PW, { name: "Other" });
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai" }).format(new Date());
const inDays = (n) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai" }).format(new Date(Date.now() + n * 86400000));

// A's day: a guest arriving today, a guest emergency, an overdue task and one due tonight, a supplier quote to approve,
// an open finance check, a conversation handed to a person, an appointment today and one next week, two new leads.
const VILLA = one(`INSERT INTO properties (user_id, name) VALUES ('${A}', 'Villa Dash') RETURNING id`);
sql(`INSERT INTO reservations (user_id, property_id, guest_name, check_in, check_out) VALUES ('${A}', '${VILLA}', 'Rami Arrival', '${TODAY}', '${inDays(3)}')`);
sql(`INSERT INTO maintenance_tickets (user_id, number, property_id, category, urgency, title) VALUES ('${A}', 501, '${VILLA}', 'plumbing', 'emergency', 'Dash burst pipe')`);
sql(`INSERT INTO tasks (user_id, number, type, title, source, created_by_type, due_at) VALUES
  ('${A}', 770001, 'general', 'Dash overdue gate', 'manual', 'user', now() AT TIME ZONE 'UTC' - interval '1 day'),
  ('${A}', 770002, 'general', 'Dash tonight', 'manual', 'user', ('${TODAY}'::date + time '19:30')::timestamp)`);
sql(`INSERT INTO finance_records (user_id, number, type, direction, status, category, description, amount, tax_rate, tax_amount, total, currency, record_date, created_by_type)
     VALUES ('${A}', 1, 'quote', 'cost', 'open', 'repairs', 'Dash pump quote', 400, 0, 0, 400, 'AED', current_date, 'user')`);
// A real problem the finance checks find (an unpaid bill past its due date); a hand-made flag would be closed by the
// hourly checks as "no longer applies".
sql(`INSERT INTO finance_records (user_id, number, type, direction, status, category, description, amount, tax_rate, tax_amount, total, currency, record_date, due_date, created_by_type)
     VALUES ('${A}', 2, 'invoice', 'cost', 'unpaid', 'repairs', 'Dash overdue bill', 250, 0, 0, 250, 'AED', current_date - 20, current_date - 5, 'user')`);
const CONV = one(`SELECT conv_upsert('${A}', 'web_chat', 'chat_session', 'dash:${Date.now()}', NULL, 'Dash visitor', NULL, NULL, NULL, now()::timestamp)`);
sql(`UPDATE conversations SET handover_at = now(), handled_by = 'human' WHERE id = '${CONV}'`);
sql(`INSERT INTO appointments (id, user_id, contact_name, contact_phone, appointment_date, appointment_time, duration, status) VALUES
  ('e2e-dash-1', '${A}', 'Dash Today', '+971500000001', '${TODAY}', '23:30', 30, 'scheduled'), ('e2e-dash-2', '${A}', 'Dash Later', '+971500000002', '${inDays(5)}', '10:00', 30, 'scheduled')`);
sql(`INSERT INTO leads (user_id, source_type, first_name, phone, stage) VALUES ('${A}', 'api', 'DashLead1', '+971501230001', 'new'), ('${A}', 'api', 'DashLead2', '+971501230002', 'new')`);

const attention = async (t) => (await call("GET", "/api/attention", t)).d.data;
const kinds = (a) => new Set(a.items.map((i) => i.kind));

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;
  r = await call("POST", "/api/finance/checks/run", TA);
  ok(r.s === 200 && one(`SELECT count(*) FROM finance_flags WHERE user_id = '${A}' AND rule = 'overdue' AND status = 'open'`) === "1", "the finance checks find the overdue bill", r.d);

  // ══ Layout ══
  r = await call("GET", "/api/command-center/layout", TA);
  ok(r.s === 200 && r.d.data.custom === false && r.d.data.widgets[0] === "attention" && r.d.data.widgets.includes("pipeline"), "a new account starts with the general layout", r.d.data?.widgets);
  sql(`UPDATE workspaces SET industry = 'holiday_homes' WHERE user_id = '${A}'`);
  r = await call("GET", "/api/command-center/layout", TA);
  ok(r.d.data.widgets[0] === "arrivals" && r.d.data.widgets.includes("cleaning"), "a holiday-homes business starts with arrivals, cleaning and issues", r.d.data.widgets);
  r = await call("PUT", "/api/command-center/layout", TA, { widgets: ["tasks", "attention", "tasks", "appointments"] });
  ok(r.s === 200 && r.d.data.custom === true && JSON.stringify(r.d.data.widgets) === JSON.stringify(["tasks", "attention", "appointments"]), "a person's own layout is saved in their order (duplicates dropped)", r.d.data?.widgets);
  r = await call("PUT", "/api/command-center/layout", TA, { widgets: ["tasks", "bitcoin_price"] });
  ok(r.s === 400 && /Unknown widget/.test(r.d.error), "an unknown widget is refused", r.d);
  r = await call("GET", "/api/command-center/layout", TB);
  ok(r.d.data.custom === false, "another account's layout is its own", r.d.data);
  r = await call("DELETE", "/api/command-center/layout", TA);
  ok(r.s === 200 && r.d.data.custom === false && r.d.data.widgets[0] === "arrivals", "reset: back to the industry default", r.d.data?.widgets);

  // ══ Widgets' data ══
  r = await call("GET", "/api/command-center/widgets?ids=tasks,appointments,arrivals,issues,expenses,pipeline,conversations,nonsense", TA);
  const w = r.d.data?.widgets ?? {};
  ok(r.s === 200 && !("nonsense" in w), "the widgets load together (unknown names are ignored)", Object.keys(w));
  ok(w.tasks?.data?.overdue === 1 && w.tasks.data.dueToday === 1, "Tasks: 1 overdue, 1 due today", w.tasks);
  ok(w.appointments?.data?.today === 1 && w.appointments.data.next7 === 2, "Appointments: 1 today, 2 in the next 7 days", w.appointments);
  ok(w.arrivals?.data?.checkIns?.length === 1 && w.arrivals.data.checkIns[0].guest === "Rami Arrival", "Arrivals: Rami checks in today", w.arrivals);
  ok(w.issues?.data?.emergencies === 1 && w.issues.data.open === 1, "Guest issues: 1 emergency open", w.issues);
  ok(w.expenses?.data?.toApprove === 1 && w.expenses.data.financeFlagsOpen === 1, "Expenses: 1 quote to approve, 1 finance check open", w.expenses);
  ok(w.pipeline?.data?.newLeadsToday === 2, "Pipeline: 2 new leads today", w.pipeline?.data && { newLeadsToday: w.pipeline.data.newLeadsToday });
  ok(w.conversations?.data && typeof w.conversations.data.open === "number", "Conversations: counts load", w.conversations);

  // ══ Briefing ══
  r = await call("GET", "/api/briefing", TA);
  const b = r.d.data;
  ok(r.s === 200 && b.date === TODAY && b.timezone === "Asia/Dubai", "the briefing is for today in the account's time zone", { date: b?.date, tz: b?.timezone });
  ok(b.holidayHomes?.checkIns.length === 1 && b.holidayHomes.emergencies === 1 && b.holidayHomes.openIssues === 1, "it lists today's check-in and the open emergency", b.holidayHomes);
  ok(b.work.overdueTasks === 1 && b.work.tasksDueToday === 1 && b.work.expensesToApprove === 1 && b.work.financeFlagsOpen === 1 && b.work.conversationsWaiting === 1,
    "and what waits: 1 overdue task, 1 due today, 1 expense to approve, 1 finance check, 1 conversation for a person", b.work);
  ok(/Check-ins: 1 — Rami Arrival at Villa Dash/.test(b.text) && /Overdue tasks: 1/.test(b.text) && /Conversations waiting for a person: 1/.test(b.text), "its text reads the same numbers", b.text);
  r = await call("GET", "/api/briefing/performance?from=2026-02-02&to=2026-02-01", TA);
  ok(r.s === 400, "calling results for a period that ends before it starts are refused", r.d);

  // ══ Briefing schedule (never sent here) ══
  for (const [why, body] of [["a time like 25:00", { time: "25:00" }], ["a day 7", { days: [7] }], ["on with no channel", { enabled: true, days: [1], channels: { email: false, whatsapp: false } }], ["on with no day", { enabled: true, days: [], channels: { email: true } }]]) {
    r = await call("PUT", "/api/briefing/schedule", TA, body);
    ok(r.s === 400, `briefing schedule refused: ${why}`, r.d);
  }
  // "Send now" uses the saved channels, never one that's switched off (the page saves its changes first).
  r = await call("PUT", "/api/briefing/schedule", TA, { enabled: false, channels: { email: false, whatsapp: false } });
  r = await call("POST", "/api/briefing/schedule/send", TA);
  ok(r.s === 400 && /Turn on email or WhatsApp/.test(r.d.error), "Send now with email and WhatsApp both off is refused (no email by default)", r.d);
  r = await call("PUT", "/api/briefing/schedule", TA, { enabled: false, channels: { email: false, whatsapp: true } });
  r = await call("POST", "/api/briefing/schedule/send", TA);
  ok(r.s === 400 && /WhatsApp: no number \(add one in Settings → Notifications\)/.test(r.d.error) && !/Email/.test(r.d.error), "Send now on WhatsApp only, with no number: says where to add it, sends no email", r.d);
  r = await call("PUT", "/api/briefing/schedule", TA, { enabled: false, time: "07:30", days: [1, 2, 3, 4, 5], channels: { email: true } });
  ok(r.s === 200 && r.d.data.time === "07:30" && r.d.data.days.length === 5 && r.d.data.enabled === false, "a weekday 07:30 schedule is saved (left off here)", r.d);

  // ══ Notification settings ══
  r = await call("GET", "/api/notification-settings", TA);
  ok(r.s === 200 && r.d.data.types.length > 5 && r.d.data.types.every((t) => t.preference.email === "off" || t.preference.email === undefined), "notification settings list every alert type; by default none is emailed", r.d.data?.types?.slice(0, 3));
  for (const [why, body] of [["an alert email that isn't one", { alertEmail: "not-an-email" }], ["an alert phone without country code", { alertPhone: "0501234567" }], ["quiet hours at 7pm", { quietHours: { enabled: true, start: "7pm", end: "07:00" } }]]) {
    r = await call("PUT", "/api/notification-settings", TA, body);
    ok(r.s === 400, `refused: ${why}`, r.d);
  }
  r = await call("PUT", "/api/notification-settings", TA, { quietHours: { enabled: true, start: "22:00", end: "07:00" } });
  ok(r.s === 200 && r.d.data.quietHours.enabled === true && r.d.data.quietHours.start === "22:00", "quiet hours 22:00–07:00 are saved", r.d.data?.quietHours);
  r = await call("POST", "/api/notification-settings/test", TA, { channel: "pigeon" });
  ok(r.s === 400, "a test alert on an unknown channel is refused", r.d);
  r = await call("GET", "/api/notification-settings/deliveries", TA);
  ok(r.s === 200, "recent sends open", r.s);

  // ══ Needs attention ══
  let a = await attention(TA);
  let k = kinds(a);
  ok(["emergency", "handover", "overdue_task", "finance_flag", "quote_approval"].every((x) => k.has(x)),
    "Needs attention lists the emergency, the conversation, the overdue task, the finance check and the quote", [...k]);
  ok(a.critical >= 1 && a.items.find((i) => i.kind === "emergency")?.severity === "critical", "the emergency is critical", a.critical);
  ok(a.items.find((i) => i.kind === "finance_flag")?.actions.includes("resolve") && a.items.find((i) => i.kind === "quote_approval")?.actions.includes("approve"),
    "the owner gets Resolve and Approve buttons", a.items.map((i) => `${i.kind}:${i.actions}`));
  sql(`UPDATE tasks SET status = 'completed' WHERE user_id = '${A}' AND number = 770001`);
  a = await attention(TA);
  ok(!kinds(a).has("overdue_task"), "an item leaves as soon as it is dealt with (the task is done)", [...kinds(a)]);

  // ══ A team member: dashboard, tasks and finance to read only ══
  const TEAM = one(`INSERT INTO teams (user_id, name) VALUES ('${A}', 'Desk') RETURNING id`);
  const ROLE = one(`INSERT INTO team_roles (team_id, name, display_name) VALUES ('${TEAM}', 'custom_reader', 'Reader') RETURNING id`);
  sql(`INSERT INTO team_permissions (role_id, section, subsection, can_read, can_create, can_update, can_delete) VALUES
    ('${ROLE}', 'dashboard', 'dashboard', true, false, false, false), ('${ROLE}', 'tasks', 'tasks', true, false, false, false), ('${ROLE}', 'finance', 'finance', true, false, false, false)`);
  sql(`INSERT INTO team_members (team_id, email, password_hash, first_name, role_id) VALUES ('${TEAM}', '${M_EMAIL}', '${bcryptHash(PW)}', 'Rana', '${ROLE}')`);
  sql(`UPDATE tasks SET status = 'pending' WHERE user_id = '${A}' AND number = 770001`);
  const TM = (await call("POST", "/api/team/auth/login", null, { email: M_EMAIL, password: PW })).d.token;
  a = await attention(TM);
  k = kinds(a);
  ok(k.has("overdue_task") && k.has("finance_flag") && !k.has("emergency") && !k.has("handover") && !k.has("quote_approval"),
    "the member's Needs attention shows tasks and finance checks only (no emergencies, conversations or approvals)", [...k]);
  ok(a.items.find((i) => i.kind === "finance_flag")?.actions.length === 0, "and no Resolve button: their role can only read finance", a.items.find((i) => i.kind === "finance_flag"));
  r = await call("GET", "/api/command-center/layout", TM);
  const avail = r.d.data.available.map((x) => x.id);
  ok(avail.includes("tasks") && avail.includes("attention") && !avail.includes("arrivals") && !avail.includes("pipeline") && !avail.includes("expenses") && !avail.includes("conversations"),
    "the member can only add widgets for pages they can open", avail);
  r = await call("GET", "/api/command-center/widgets?ids=tasks,arrivals,pipeline", TM);
  ok(Object.keys(r.d.data.widgets).join() === "tasks", "and only those widgets' data loads", Object.keys(r.d.data.widgets));
  await call("PUT", "/api/command-center/layout", TM, { widgets: ["tasks"] });
  r = await call("GET", "/api/command-center/layout", TA);
  ok(r.d.data.custom === false, "the member's own layout doesn't change the owner's", r.d.data.widgets);

  // ══ Another account ══
  r = await call("GET", "/api/briefing", TB);
  ok(r.s === 200 && r.d.data.holidayHomes === null && r.d.data.work.overdueTasks === 0 && r.d.data.work.financeFlagsOpen === 0, "another account's briefing has none of it", r.d.data?.work);
  a = await attention(TB);
  ok(a.total === 0, "and its Needs attention is empty", a.items);
  r = await call("GET", "/api/command-center/widgets?ids=tasks,appointments", TB);
  ok(r.d.data.widgets.tasks?.data?.overdue === 0 && r.d.data.widgets.appointments?.data?.next7 === 0, "and its widgets count none of it", r.d.data.widgets);
} catch (e) {
  crashed(e);
} finally {
  sql(`DELETE FROM appointments WHERE id IN ('e2e-dash-1', 'e2e-dash-2')`);
  dropUsers(A_EMAIL, B_EMAIL);
  finish();
}
