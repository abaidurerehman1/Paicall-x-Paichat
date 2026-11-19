// In the browser — holiday homes, maintenance, staff, tasks and prospecting screens (Priority 3):
//   every screen loads with its data, without page errors, native popups or the error screen, and one real action on
//   each is checked in the database. The staff app and the guest's appointment link are checked at phone size.
// Nothing leaves the machine: guests and suppliers have no email, staff can't be reached from this account, the staff
// app link is made without sending, and nothing is sent from the pages.
import { createRequire } from "module";
import { B, HERE, browserSession, call, crashed, dropUsers, finish, login, makeUser, ok, one, SHOTS, sql } from "../lib.mjs";

const EMAIL = "e2e-uip3@local.test", PW = "UiPriority3!x";
const U = makeUser(EMAIL, PW);
const day = (n) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai" }).format(new Date(Date.now() + n * 86400000));
const H = "/api/holiday-homes";
let browser, phone;

try {
  // ── Data, through the API as the app makes it ──
  const T = await login(EMAIL, PW);
  const VILLA = (await call("POST", `${H}/properties`, T, { name: "Villa Browser", city: "Dubai", country: "AE", timezone: "Asia/Dubai", wifiName: "BrowserGuest", wifiPassword: "pw123456", checkInTime: "15:00", checkOutTime: "11:00" })).d.data.id;
  await call("POST", `${H}/reservations`, T, { propertyId: VILLA, guestName: "Sara Browser", checkIn: day(1), checkOut: day(4) });
  await call("POST", `${H}/reservations`, T, { propertyId: VILLA, guestName: "Overlap Browser", checkIn: day(2), checkOut: day(5) });
  const TICKET = (await call("POST", `${H}/tickets`, T, { propertyId: VILLA, category: "plumbing", urgency: "emergency", title: "Browser burst pipe" })).d.data.id;
  const SUPPLIER = (await call("POST", `${H}/suppliers`, T, { name: "Browser Plumbing", phone: "+971501234599", categories: ["plumbing"], serviceAreas: ["Dubai"] })).d.data.id;
  const JOSE = (await call("POST", "/api/staff", T, { name: "Jose Browser", role: "cleaner", phone: "+971501110177", skills: ["cleaning"], areas: ["Dubai"] })).d.data.id;
  const TASK = (await call("POST", "/api/tasks", T, { title: "Browser turnover clean", type: "cleaning", propertyId: VILLA, assignee: { type: "staff", id: JOSE },
    dueAt: `${day(1)}T12:00:00+04:00`, checklist: ["Change linen", "Restock towels", "Take photos"] })).d.data;
  const TASK_NO = TASK.number;
  const fd = new FormData();
  fd.append("file", new Blob(["Company Name,Email Address,City\nBrowser Realty,info@browserrealty.example,Dubai\n"], { type: "text/csv" }), "list.csv");
  await fetch(`${B}/api/prospecting/prospects/import`, { method: "POST", headers: { Authorization: `Bearer ${T}` }, body: fd });
  const MANAGE = "ef".repeat(32);
  await call("PUT", "/api/flow-automation/appointment-settings", T, { workingHoursStart: "09:00", workingHoursEnd: "17:00", workingDays: ["monday", "tuesday", "wednesday", "thursday", "friday"] });
  let apptDay = day(8); for (let i = 8; [0, 6].includes(new Date(`${apptDay}T12:00:00Z`).getUTCDay()); i++) apptDay = day(i + 1);
  sql(`INSERT INTO appointments (id, user_id, contact_name, contact_phone, appointment_date, appointment_time, duration, status, service_name, manage_token)
       VALUES ('e2e-uip3-appt', '${U}', 'Lina Browser', '+971500000003', '${apptDay}', '10:00', 30, 'scheduled', 'Viewing', '${MANAGE}')`);

  const s = await browserSession(EMAIL, PW);
  browser = s.browser;
  const { page, errors, nativeDialogs } = s;
  const errorScreen = async () => /Something went wrong/i.test(await page.locator("body").innerText());
  const visit = async (path, text, label) => {
    const before = errors.length;
    await page.goto(`${B}${path}`);
    try {
      await page.getByText(text, { exact: false }).first().waitFor({ timeout: 25000 });
    } catch (e) {
      const shot = `${SHOTS}/p3-failed-${label.replace(/\W+/g, "-")}.png`;
      await page.screenshot({ path: shot, fullPage: true });
      throw new Error(`${label}: "${text}" never appeared (screenshot ${shot}); page errors: ${JSON.stringify(errors.slice(before))}`);
    }
    ok(errors.length === before && !(await errorScreen()), `${label} loads with its data, without errors`, errors.slice(before));
  };

  // ══ Holiday homes ══
  await visit("/app/properties", "Villa Browser", "Properties");
  await visit(`/app/properties/${VILLA}`, "Villa Browser", "The property page");
  await page.getByTestId("input-wifi-name").waitFor({ timeout: 15000 });
  ok(await page.getByTestId("input-wifi-name").inputValue() === "BrowserGuest", "it shows the Wi-Fi name");
  await page.getByTestId("input-wifi-name").fill("BrowserGuest5G");
  await page.getByTestId("button-save-property").click();
  await page.waitForTimeout(1500);
  ok(one(`SELECT wifi_name FROM properties WHERE id = '${VILLA}'`) === "BrowserGuest5G", "changing the Wi-Fi name and saving updates the property");
  await visit("/app/reservations", "Sara Browser", "Reservations");
  ok(await page.getByTestId("banner-conflicts").isVisible(), "the double booking warning shows");
  await page.screenshot({ path: `${SHOTS}/p3-reservations.png` });
  await visit("/app/operations", "No arrivals, departures or cleans today", "The operations calendar (today: nothing yet, Sara arrives tomorrow)");
  await page.getByTestId("tab-ops-week").click();
  await page.getByTestId("ops-week").waitFor({ timeout: 15000 });
  ok(/Sara/.test(await page.getByTestId("ops-week").innerText()) && !(await errorScreen()), "its week view shows Sara's arrival", (await page.getByTestId("ops-week").innerText()).slice(0, 300));
  await page.screenshot({ path: `${SHOTS}/p3-operations.png` });

  // ══ Maintenance ══
  await visit("/app/maintenance", "Browser burst pipe", "Maintenance");
  ok(await page.getByTestId("banner-emergencies").isVisible(), "the emergency banner shows");
  await visit(`/app/maintenance/${TICKET}`, "Browser burst pipe", "The ticket page");
  await page.getByTestId("input-ticket-note").fill("Water is turned off at the main valve");
  await page.getByTestId("input-ticket-note").press("Enter");
  await page.getByText("Water is turned off at the main valve").first().waitFor({ timeout: 10000 });
  ok(one(`SELECT count(*) FROM maintenance_ticket_events WHERE ticket_id = '${TICKET}' AND type = 'note' AND message = 'Water is turned off at the main valve'`) === "1",
    "a note added on the ticket page is saved and shows in the history");
  await page.screenshot({ path: `${SHOTS}/p3-ticket.png` });
  await visit(`/app/maintenance/suppliers/${SUPPLIER}`, "Browser Plumbing", "The supplier page");

  // ══ Staff and tasks ══
  await visit("/app/staff", "Jose Browser", "Staff");
  await visit(`/app/tasks/${TASK.id}`, "Browser turnover clean", "The task page");
  ok((await page.getByTestId("checklist-progress").innerText()).includes("0/3") || (await page.getByTestId("checklist-progress").innerText()).includes("0 of 3"),
    "it shows the checklist progress (0 of 3)", await page.getByTestId("checklist-progress").innerText());
  ok(await page.getByTestId("dispatch-error").count() > 0 || /Not sent/.test(await page.locator("body").innerText()), "it says the task could not be sent to Jose");
  await page.getByTestId("input-task-comment").fill("Guest leaves at 11");
  await page.getByTestId("button-add-comment").click();
  await page.getByText("Guest leaves at 11").first().waitFor({ timeout: 10000 });
  ok(one(`SELECT count(*) FROM task_events WHERE task_id = '${TASK.id}' AND kind = 'comment' AND message = 'Guest leaves at 11'`) === "1", "a comment added on the task page is saved");

  // ══ Prospecting ══
  await visit("/app/prospecting", "No searches yet", "Prospecting (opens on Searches)");
  await page.getByTestId("tab-prospects").click();
  await page.getByText("Browser Realty").first().waitFor({ timeout: 15000 });
  ok(!(await errorScreen()), "the Prospects tab lists the imported company");
  await page.screenshot({ path: `${SHOTS}/p3-prospects.png` });
  await page.getByTestId("tab-opt-outs").click();
  await page.getByTestId("panel-opt-outs").waitFor({ timeout: 10000 });
  ok(await page.getByTestId("panel-opt-outs").isVisible() && !(await errorScreen()), "the opt-outs tab opens");
  ok(nativeDialogs.length === 0, "no browser popups anywhere", nativeDialogs);

  // ══ Public pages at phone size ══
  const LINK = (await call("POST", `/api/staff/${JOSE}/app-link`, T, { send: false })).d.data.link;
  const { chromium } = createRequire(`${HERE}/.tools/package.json`)("playwright-core");
  phone = await chromium.launch({ executablePath: process.env.E2E_CHROME || undefined });
  const m = await (await phone.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })).newPage();
  const mErrors = [];
  m.on("pageerror", (e) => mErrors.push(e.message));
  await m.goto(`${B}/s/${LINK.split("/").pop()}`);
  await m.getByTestId(`app-item-${TASK_NO}`).waitFor({ timeout: 25000 });
  ok(mErrors.length === 0, "the staff app opens on a phone with Jose's task", mErrors);
  await m.getByTestId(`app-item-${TASK_NO}`).click();
  await m.getByTestId("app-action-accept").click();
  await m.waitForTimeout(1500);
  ok(one(`SELECT status FROM tasks WHERE id = '${TASK.id}'`) === "accepted", "tapping Accept in the staff app accepts the task");
  await m.getByTestId("app-clock-in").click();
  await m.getByTestId("app-clock-out").waitFor({ timeout: 10000 });
  ok(one(`SELECT count(*) FROM task_time_entries WHERE task_id = '${TASK.id}' AND clock_in_at IS NOT NULL`) === "1", "Clock in is recorded");
  ok(await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "the staff app fits the phone screen (no sideways scrolling)");
  await m.screenshot({ path: `${SHOTS}/p3-staff-app.png` });

  await m.goto(`${B}/a/${MANAGE}`);
  await m.getByTestId("appointment-manage").waitFor({ timeout: 25000 });
  ok((await m.getByTestId("appointment-when").innerText()).length > 0 && mErrors.length === 0, "the guest's appointment link opens on a phone", await m.getByTestId("appointment-when").innerText());
  await m.getByTestId("button-reschedule").click();
  await m.getByTestId("free-times").waitFor({ timeout: 10000 });
  ok(await m.getByTestId("free-times").isVisible(), "tapping \"Change the time\" shows free times to move it to");
  ok(await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "and fits the phone screen");
  await m.screenshot({ path: `${SHOTS}/p3-appointment-link.png` });
} catch (e) {
  crashed(e);
} finally {
  await browser?.close().catch(() => {});
  await phone?.close().catch(() => {});
  sql(`DELETE FROM appointments WHERE id = 'e2e-uip3-appt'`);
  dropUsers(EMAIL);
  finish();
}
