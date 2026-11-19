// Appointments end to end (flow automation appointments + INB-10 scheduling):
//   booking rules (working hours, closed days, overlaps, the buffer, the daily maximum, bad input), the list and its
//   filters, editing (status, and fields that must never change), deleting, the free times the AI offers, the guest's
//   private link (see, move only to a free time, cancel, a bad link), scheduling settings, and account separation.
// Nothing leaves the machine: reminders stay switched off for these accounts, the appointments carry no email address,
// and the accounts have no phone number or WhatsApp connection.
import { B, call, crashed, dropUsers, finish, login, makeUser, ok, one, sql } from "./lib.mjs";

const A_EMAIL = "e2e-appt-a@local.test", B_EMAIL = "e2e-appt-b@local.test", PW = "Appts12345";
const A = makeUser(A_EMAIL, PW), BU = makeUser(B_EMAIL, PW, { name: "Other" });

// Dates in the account's zone (Asia/Dubai): next week's Tuesday and Wednesday, and a Saturday.
const dubai = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai" }).format(d);
const dayOf = (s) => new Date(`${s}T12:00:00Z`).getUTCDay();
const nextDay = (dow, minAhead) => { for (let i = minAhead; ; i++) { const s = dubai(new Date(Date.now() + i * 86400000)); if (dayOf(s) === dow) return s; } };
const TUE = nextDay(2, 7), WED = nextDay(3, 7), SAT = nextDay(6, 7);

const book = (t, date, time, extra = {}) => call("POST", "/api/flow-automation/appointments", t, {
  contactName: "Lina Haddad", contactPhone: "+971501112233", appointmentDate: date, appointmentTime: time, duration: 60, serviceName: "Check-up", ...extra,
});

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;

  // ══ Settings: Mon–Fri 09:00–17:00, 15-minute buffer, at most 3 a day ══
  r = await call("PUT", "/api/flow-automation/appointment-settings", TA, { maxPerDay: 0 });
  ok(r.s === 400, "a daily maximum of 0 is refused", r.d);
  r = await call("PUT", "/api/flow-automation/appointment-settings", TA, { workingHoursStart: "09:00", workingHoursEnd: "17:00", workingDays: ["monday", "tuesday", "wednesday", "thursday", "friday"], bufferMinutes: 15, allowOverlapping: false, maxPerDay: 3 });
  ok(r.s === 200, "booking rules saved: weekdays 9–5, 15-minute buffer, 3 a day", r.d);

  // ══ Booking rules ══
  r = await book(TA, TUE, "10:00");
  const FIRST = r.d?.id;
  ok(r.s === 200 && FIRST && r.d.status === "scheduled", `a 60-minute check-up on ${TUE} at 10:00 is booked`, r.d);
  r = await book(TA, TUE, "10:30");
  ok(r.s === 409 && /already booked|conflicts/.test(r.d.error), "an overlapping time is refused", r.d);
  r = await book(TA, TUE, "11:05");
  ok(r.s === 409 && /15-minute buffer/.test(r.d.error), "a time inside the 15-minute buffer is refused", r.d);
  r = await book(TA, TUE, "11:15");
  const SECOND = r.d?.id;
  ok(r.s === 200, "right after the buffer is fine (11:15)", r.d);
  r = await book(TA, TUE, "16:30");
  ok(r.s === 400 && /outside our available hours/.test(r.d.error), "a booking running past 5 pm is refused", r.d);
  r = await book(TA, SAT, "10:00");
  ok(r.s === 400 && /not available on Saturdays/.test(r.d.error), "Saturday is closed", r.d);
  r = await book(TA, "next tuesday", "10:00");
  ok(r.s === 400, "a date that isn't YYYY-MM-DD is refused", r.d);
  r = await book(TA, TUE, "14:00");
  ok(r.s === 200, "a third booking that day is fine", r.d);
  r = await book(TA, TUE, "15:30");
  ok(r.s === 409 && /Maximum of 3/.test(r.d.error), "a fourth is refused: at most 3 a day", r.d);
  r = await call("POST", "/api/flow-automation/appointments", TA, { appointmentDate: WED, appointmentTime: "10:00" });
  ok(r.s === 400, "a booking without the person's name is refused as bad input (not a server error)", { status: r.s, d: r.d });

  // ══ The list ══
  r = await call("GET", `/api/flow-automation/appointments?startDate=${TUE}&endDate=${TUE}`, TA);
  ok(r.s === 200 && r.d.length === 3 && r.d[0].appointmentTime.startsWith("10:00") && r.d[0].scheduledFor === `${TUE}T${r.d[0].appointmentTime}`, "the day's list is in time order", r.d.map((x) => x.appointmentTime));
  r = await call("GET", `/api/flow-automation/appointments?status=cancelled`, TA);
  ok(r.s === 200 && r.d.length === 0, "the status filter works (no cancelled ones yet)", r.d.length);

  // ══ Free times (what the AI offers) ══
  r = await call("GET", `/api/scheduling/availability?date=${TUE}&duration=60`, TA);
  const slots = r.d.data?.[0]?.slots ?? [];
  ok(r.s === 200 && !slots.includes("10:00") && !slots.includes("10:30") && !slots.includes("11:15") && !slots.includes("14:00"),
    "free times leave out the booked ones and their buffers", slots);
  r = await call("GET", `/api/scheduling/availability?date=${SAT}&duration=60`, TA);
  ok(r.s === 200 && (r.d.data?.[0]?.slots ?? []).length === 0, "and Saturday has none", r.d.data);

  // ══ Editing ══
  r = await call("PATCH", `/api/flow-automation/appointments/${FIRST}`, TA, { status: "confirmed", notes: "Bring the old X-rays" });
  ok(r.s === 200 && r.d.status === "confirmed" && r.d.notes === "Bring the old X-rays", "confirming it and adding a note", r.d);
  r = await call("PATCH", `/api/flow-automation/appointments/${FIRST}`, TA, { userId: BU });
  ok(one(`SELECT user_id FROM appointments WHERE id = '${FIRST}'`) === A, "an edit can't move the appointment into another account", { status: r.s, owner: one(`SELECT user_id FROM appointments WHERE id = '${FIRST}'`) === BU ? "B" : "A" });
  r = await call("PATCH", `/api/flow-automation/appointments/${FIRST}`, TA, { id: "renamed-id" });
  ok(one(`SELECT count(*) FROM appointments WHERE id = '${FIRST}'`) === "1", "or change its id", r.s);
  r = await call("PATCH", `/api/flow-automation/appointments/${FIRST}`, TB, { notes: "Hacked" });
  ok(r.s === 404 && one(`SELECT notes FROM appointments WHERE id = '${FIRST}'`) === "Bring the old X-rays", "another account can't edit it", r.d);

  // ══ The guest's private link ══
  const TOKEN = "ab".repeat(32);
  sql(`UPDATE appointments SET manage_token = '${TOKEN}' WHERE id = '${SECOND}'`);
  r = await call("GET", `/api/public/appointments/${TOKEN}`, null);
  ok(r.s === 200 && r.d.data.appointment.time === "11:15" && r.d.data.appointment.canChange === true && r.d.data.appointment.name === "Lina Haddad" && !("contact_phone" in r.d.data.appointment),
    "the guest's link shows their appointment (no phone number on the page) and free times to move it to", r.d.data?.appointment);
  r = await call("POST", `/api/public/appointments/${TOKEN}/reschedule`, null, { date: TUE, time: "10:00" });
  ok(r.s === 409 && Array.isArray(r.d.alternatives), "moving it onto a taken time is refused, with free times offered", r.d);
  r = await call("POST", `/api/public/appointments/${TOKEN}/reschedule`, null, { date: WED, time: "10:00" });
  ok(r.s === 200 && one(`SELECT appointment_date::text || ' ' || left(appointment_time::text, 5) FROM appointments WHERE id = '${SECOND}'`) === `${WED} 10:00`,
    `moving it to a free time (${WED} 10:00) works`, r.d);
  ok(one(`SELECT count(*) FROM notifications WHERE user_id = '${A}' AND title LIKE 'Rescheduled:%'`) === "1", "and the business is told");
  r = await call("POST", `/api/public/appointments/${TOKEN}/cancel`, null);
  ok(r.s === 200 && one(`SELECT status FROM appointments WHERE id = '${SECOND}'`) === "cancelled", "the guest cancels it from the link", r.d);
  r = await call("POST", `/api/public/appointments/${TOKEN}/reschedule`, null, { date: WED, time: "11:00" });
  ok(r.s === 409, "a cancelled appointment can't be moved any more", r.d);
  r = await call("GET", `/api/public/appointments/${"cd".repeat(32)}`, null);
  ok(r.s === 404, "a link that doesn't exist is refused", r.d);
  r = await call("GET", "/api/public/appointments/not-a-token", null);
  ok(r.s === 404, "and so is a malformed one", r.d);

  // ══ Scheduling settings ══
  r = await call("GET", "/api/scheduling/settings", TA);
  ok(r.s === 200 && r.d.data, "scheduling settings open", r.d);
  r = await call("GET", "/api/scheduling/calendars", TA);
  ok(r.s === 200 && Array.isArray(r.d.data) && r.d.data.length === 0, "no calendar connected yet", r.d);

  r = await call("PATCH", `/api/flow-automation/appointments/${FIRST}`, TA, { appointmentTime: "25:99" });
  ok(r.s === 400, "an edit with an impossible time is refused", r.d);
  r = await call("PATCH", `/api/flow-automation/appointments/${FIRST}`, TA, {});
  ok(r.s === 400, "an edit with nothing to change is refused", r.d);

  // ══ Webhooks: an edit can't move one into another account (it would receive that account's events) ══
  // Switched off, an event nothing fires here, and a closed local port: nothing is ever delivered.
  r = await call("POST", "/api/flow-automation/webhooks", TA, { name: "CRM sync", url: "http://127.0.0.1:9/hook", secret: "s".repeat(32), events: ["test.never"], isActive: false });
  const HOOK = r.d?.id;
  ok(r.s === 200 && HOOK, "a webhook is created", r.d);
  r = await call("PATCH", `/api/flow-automation/webhooks/${HOOK}`, TA, { userId: BU, name: "CRM sync 2" });
  ok(r.s === 200 && one(`SELECT user_id || '|' || name FROM webhook_subscriptions WHERE id = '${HOOK}'`) === `${A}|CRM sync 2`, "editing it changes its name but never its account", r.d);
  r = await call("PATCH", `/api/flow-automation/webhooks/${HOOK}`, TB, { name: "Hacked" });
  ok(r.s === 404 && one(`SELECT name FROM webhook_subscriptions WHERE id = '${HOOK}'`) === "CRM sync 2", "another account can't edit it", r.d);

  // ══ Deleting, separation ══
  r = await call("DELETE", `/api/flow-automation/appointments/${FIRST}`, TB);
  ok(r.s === 404 && one(`SELECT count(*) FROM appointments WHERE id = '${FIRST}'`) === "1", "another account can't delete it", r.d);
  r = await call("GET", "/api/flow-automation/appointments", TB);
  ok(r.s === 200 && r.d.length === 0, "another account's list is empty", r.d.length);
  r = await call("GET", `/api/scheduling/availability?date=${TUE}&duration=60`, TB);
  ok(r.s === 200 && (r.d.data?.[0]?.slots ?? []).includes("10:00"), "and its free times aren't affected by these bookings", r.d.data?.[0]?.slots);
  r = await call("DELETE", `/api/flow-automation/appointments/${FIRST}`, TA);
  ok(r.s === 200 && one(`SELECT count(*) FROM appointments WHERE id = '${FIRST}'`) === "0", "the owner deletes it", r.d);
} catch (e) {
  crashed(e);
} finally {
  sql(`DELETE FROM appointments WHERE user_id IN (SELECT id FROM users WHERE email IN ('${A_EMAIL}', '${B_EMAIL}'))`);
  dropUsers(A_EMAIL, B_EMAIL);
  finish();
}
