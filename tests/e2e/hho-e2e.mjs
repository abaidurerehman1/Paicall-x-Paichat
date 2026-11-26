// Holiday homes end to end (HHO-02 / 04 / 05 / 06 / 14 / 16 / 17):
//   properties (checks, archive, what the guest AI is told), owners, reservations (checks, overlaps flagged, edit,
//   cancel), the smart lock (codes per booking, try, manual codes, revoke, events), supplies (usage → restock task,
//   restock → expense), the concierge in approval mode (outbox, preview, reject), the operations calendar, iCal links
//   (private addresses refused), the owner portal link, and account separation.
// Nothing leaves the machine: guests have no email or phone, the concierge stays in approval mode, the portal link is
// made without sending, no public iCal link is added, and the lock is the built-in test lock.
import { call, crashed, dropUsers, finish, login, makeUser, ok, one, sql, until } from "./lib.mjs";

const A_EMAIL = "e2e-hho-a@local.test", B_EMAIL = "e2e-hho-b@local.test", PW = "Homes12345";
const A = makeUser(A_EMAIL, PW), BU = makeUser(B_EMAIL, PW, { name: "Other" });
const day = (n) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai" }).format(new Date(Date.now() + n * 86400000));
const H = "/api/holiday-homes";

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;

  // ══ Owners and properties ══
  r = await call("POST", `${H}/owners`, TA, { name: "Huda Owner", feeType: "percentage", feeValue: 20, feeBasis: "net" });
  const OWNER = r.d.data?.id;
  ok((r.s === 200 || r.s === 201) && OWNER, "an owner is added (20% of net bookings)", r.d);
  const B_OWNER = (await call("POST", `${H}/owners`, TB, { name: "Other Owner", feeType: "percentage", feeValue: 10, feeBasis: "net" })).d.data?.id;
  const villa = { name: "Villa Palm", ownerId: OWNER, city: "Dubai", country: "AE", timezone: "Asia/Dubai", bedrooms: 3, maxGuests: 6,
    checkInTime: "15:00", checkOutTime: "11:00", wifiName: "PalmGuest", wifiPassword: "sunny2026", accessDetails: "Lockbox by the gate" };
  for (const [why, body] of [["a 3-letter country", { ...villa, country: "UAE" }], ["an unknown time zone", { ...villa, timezone: "Dubai" }], ["another account's owner", { ...villa, ownerId: B_OWNER }]]) {
    r = await call("POST", `${H}/properties`, TA, body);
    ok(r.s === 400, `a property is refused with ${why}`, r.d);
  }
  r = await call("POST", `${H}/properties`, TA, villa);
  const VILLA = r.d.data?.id;
  ok((r.s === 200 || r.s === 201) && VILLA, "Villa Palm is added with its owner, times and Wi-Fi", r.d);
  r = await call("PATCH", `${H}/properties/${VILLA}`, TA, { houseRules: "No parties. Quiet after 10 pm." });
  ok(r.s === 200, "house rules are added", r.d);
  r = await call("GET", `${H}/properties/${VILLA}/knowledge?access=1`, TA);
  const know = JSON.stringify(r.d.data ?? "");
  ok(r.s === 200 && know.includes("PalmGuest") && know.includes("sunny2026") && know.includes("Lockbox") && know.includes("No parties"),
    "during a confirmed stay the guest AI is told the Wi-Fi, the access details and the house rules", know.slice(0, 300));
  r = await call("GET", `${H}/properties/${VILLA}/knowledge`, TA);
  const publicKnow = JSON.stringify(r.d.data ?? "");
  ok(r.s === 200 && publicKnow.includes("No parties") && !publicKnow.includes("PalmGuest") && !publicKnow.includes("sunny2026") && !publicKnow.includes("Lockbox"),
    "before that (an inquiry, a stay further away) only the public details: no Wi-Fi, no access details", publicKnow.slice(0, 300));
  const OLD = (await call("POST", `${H}/properties`, TA, { name: "Old Studio", ownerId: OWNER })).d.data?.id;
  r = await call("POST", `${H}/properties/${OLD}/archive`, TA, { archived: true });
  const listed = async (qs = "") => ((await call("GET", `${H}/properties${qs}`, TA)).d.data ?? []).map((p) => p.id);
  ok(r.s === 200 && !(await listed()).includes(OLD) && (await listed("?archived=1")).includes(OLD), "an archived property leaves the list and waits under Archived", r.d);

  // ══ Reservations ══
  const stay = { propertyId: VILLA, guestName: "Sara Guest", checkIn: day(5), checkOut: day(8), guestsCount: 2, totalAmount: 3000, payoutAmount: 2500, currency: "AED" };
  for (const [why, body] of [["check-out before check-in", { ...stay, checkOut: day(4) }], ["a payout above the total", { ...stay, payoutAmount: 3500 }]]) {
    r = await call("POST", `${H}/reservations`, TA, body);
    ok(r.s === 400, `a booking is refused with ${why}`, r.d);
  }
  r = await call("POST", `${H}/reservations`, TB, { ...stay });
  ok(r.s === 400 || r.s === 404, "another account can't book Villa Palm", r.d);
  r = await call("POST", `${H}/reservations`, TA, stay);
  const R1 = r.d.data?.id;
  ok((r.s === 200 || r.s === 201) && R1 && r.d.data.nights === 3 && r.d.data.source === "manual", `Sara is booked ${day(5)} → ${day(8)} (3 nights)`, r.d.data);
  r = await call("POST", `${H}/reservations`, TA, { ...stay, guestName: "Overlap Guest", checkIn: day(6), checkOut: day(9) });
  const R2 = r.d.data?.id;
  ok(R2 && r.d.data.conflictWithId === R1, "an overlapping booking is kept but marked as a double booking", r.d.data);
  ok((await call("GET", "/api/attention", TA)).d.data.items.some((i) => i.kind === "double_booking"), "and it shows in Needs attention");
  r = await call("POST", `${H}/reservations/${R2}/cancel`, TA);
  ok(r.s === 200 && r.d.data.status === "cancelled", "the overlapping booking is cancelled", r.d);
  r = await call("PATCH", `${H}/reservations/${R1}`, TA, { notes: "Arriving late, around 22:00" });
  ok(r.s === 200 && r.d.data.notes === "Arriving late, around 22:00", "a manual booking can be edited", r.d);
  r = await call("GET", `${H}/reservations?propertyId=${VILLA}&from=${day(4)}&to=${day(10)}`, TA);
  ok(r.s === 200 && r.d.data.some((x) => x.id === R1) && !r.d.data.some((x) => x.id === R2), "the property's bookings list leaves out cancelled ones", r.d.data?.map((x) => x.guestName));

  // ══ Operations calendar ══
  r = await call("GET", `${H}/operations?from=${day(5)}&days=4`, TA);
  ok(r.s === 200 && JSON.stringify(r.d.data).includes("Sara Guest"), "the operations calendar shows Sara's arrival and departure", r.s);

  // ══ Smart lock (the built-in test lock) ══
  r = await call("POST", `${H}/properties/${VILLA}/locks`, TA, { provider: "test", name: "Front door" });
  const LOCK = r.d.data?.id ?? r.d.data?.lock?.id;
  ok(r.s === 201 && LOCK, "a test lock is added to the front door", r.d);
  r = await call("POST", `${H}/properties/${VILLA}/locks`, TA, { provider: "test", name: "Second" });
  ok(r.s === 409, "one lock per property", r.d);
  const stayCode = await until(async () => one(`SELECT id FROM lock_access_codes WHERE reservation_id = '${R1}' AND status = 'active'`) || null, 10000);
  ok(stayCode, "Sara's booking gets its own door code");
  const CODE = (await call("GET", `/api/holiday-homes/lock-codes/${stayCode}`, TA)).d.data?.code;
  const at = (d, hhmm) => `${d}T${hhmm}:00+04:00`;
  r = await call("POST", `${H}/locks/${LOCK}/try`, TA, { code: CODE, at: at(day(6), "12:00") });
  ok(r.s === 200 && r.d.data.opens === true, "her code opens the door during her stay", r.d);
  r = await call("POST", `${H}/locks/${LOCK}/try`, TA, { code: CODE, at: at(day(2), "12:00") });
  ok(r.d.data?.opens === false, "but not before it", r.d);
  r = await call("POST", `${H}/locks/${LOCK}/try`, TA, { code: "000000", at: at(day(6), "12:00") });
  ok(r.d.data?.opens === false, "a wrong code doesn't open it", r.d);
  r = await call("POST", `${H}/locks/${LOCK}/codes`, TA, { label: "Cleaner", startsAt: new Date(Date.now() + 3600000).toISOString(), endsAt: new Date(Date.now() + 7200000).toISOString() });
  const MANUAL = r.d.data?.id ?? r.d.data?.code?.id;
  ok(r.s === 201 && MANUAL, "a one-off code for the cleaner", r.d);
  r = await call("POST", `${H}/lock-codes/${MANUAL}/revoke`, TA);
  ok(r.s === 200 && one(`SELECT status FROM lock_access_codes WHERE id = '${MANUAL}'`) !== "active", "and it can be revoked", r.d);
  r = await call("POST", `${H}/locks/${LOCK}/simulate`, TA, { event: "battery", level: 9 });
  ok(r.s === 200 && one(`SELECT battery_level FROM smart_locks WHERE id = '${LOCK}'`) === "9", "a low battery report is recorded on the lock", r.d);

  // ══ Supplies ══
  r = await call("POST", `${H}/properties/${VILLA}/supplies`, TA, { name: "Towels", category: "other", unit: "pcs", parLevel: 20, reorderLevel: 20, onHand: 8 });
  ok(r.s === 400, "a reorder level at or above the par level is refused", r.d);
  r = await call("POST", `${H}/properties/${VILLA}/supplies`, TA, { name: "Towels", category: "other", unit: "pcs", parLevel: 20, reorderLevel: 5, onHand: 8, unitCost: 5 });
  const TOWELS = r.d.data?.id;
  ok(r.s === 201 && TOWELS, "towels: keep 20, restock at 5, 8 on hand", r.d);
  r = await call("POST", `${H}/properties/${VILLA}/supplies/usage`, TA, { items: [{ supplyId: TOWELS, quantity: 5 }] });
  ok(r.s === 200 && one(`SELECT on_hand FROM property_supplies WHERE id = '${TOWELS}'`) === "3", "5 used: 3 left", r.d);
  ok(one(`SELECT count(*) FROM tasks WHERE user_id = '${A}' AND title = 'Restock supplies: Villa Palm' AND status NOT IN ('completed', 'cancelled')`) === "1", "low stock opens a restock task for the villa");
  ok((await call("GET", "/api/attention", TA)).d.data.items.some((i) => i.kind === "low_stock"), "and shows in Needs attention");
  r = await call("POST", `${H}/properties/${VILLA}/supplies/restock`, TA, { items: [{ supplyId: TOWELS, quantity: 17 }], totalCost: 85 });
  ok(r.s === 200 && one(`SELECT on_hand FROM property_supplies WHERE id = '${TOWELS}'`) === "20", "restocked with 17: back to 20", r.d);
  ok(one(`SELECT count(*) FROM finance_records WHERE user_id = '${A}' AND property_id = '${VILLA}' AND type = 'expense' AND total = 85`) === "1", "the restock cost (AED 85) is an expense on the villa");
  ok(one(`SELECT status FROM tasks WHERE user_id = '${A}' AND title = 'Restock supplies: Villa Palm'`) === "completed", "and the restock task is done");
  r = await call("POST", `${H}/properties/${VILLA}/supplies/usage`, TB, { items: [{ supplyId: TOWELS, quantity: 1 }] });
  ok(r.s >= 400 && one(`SELECT on_hand FROM property_supplies WHERE id = '${TOWELS}'`) === "20", "another account can't use them", r.s);

  // ══ Concierge (approval mode: nothing is sent without the host) ══
  r = await call("PUT", `${H}/settings`, TA, { concierge: { enabled: true, approvalMode: true } });
  ok(r.s === 200 && r.d.data.concierge.enabled === true && r.d.data.concierge.approvalMode === true, "the concierge is on, in approval mode", r.d.data?.concierge);
  r = await call("GET", `${H}/concierge/preview?reservationId=${R1}&kind=check_in`, TA);
  ok(r.s === 200 && JSON.stringify(r.d.data).includes("PalmGuest"), "the check-in message preview has the villa's Wi-Fi", r.d.data);
  r = await call("POST", `${H}/reservations`, TA, { propertyId: VILLA, guestName: "Nour New", checkIn: day(20), checkOut: day(22) });
  const R3 = r.d.data?.id;
  // The row is written first and the reason right after: wait for both.
  const msg = await until(async () => ((await call("GET", `${H}/concierge/outbox?status=all`, TA)).d.data ?? []).find((m) => m.reservationId === R3 && m.kind === "confirmation" && m.error), 40000);
  ok(msg && msg.status === "failed" && /No way to reach the guest/.test(msg.error ?? ""), "a new booking's confirmation waits in the outbox: no way to reach this guest, nothing sent", msg);
  r = await call("POST", `${H}/concierge/outbox/${msg?.id}/reject`, TA);
  ok(r.s === 200 && one(`SELECT status FROM guest_message_outbox WHERE id = '${msg?.id}'`) === "rejected", "the host rejects it", r.d);
  await call("PUT", `${H}/settings`, TA, { concierge: { enabled: false } });

  // ══ iCal links ══ (private addresses are refused in production — server/tests/public-url.test.ts; outside production
  // they are allowed for fakes, so this one points at a closed local port and its fetch simply fails)
  r = await call("POST", `${H}/properties/${VILLA}/ical`, TA, { url: "http://127.0.0.1:9/calendar.ics?secret=abc123", channel: "airbnb" });
  const FEED = r.d.data?.id;
  ok((r.s === 200 || r.s === 201) && FEED && r.d.data.lastStatus === "failed" && !JSON.stringify(r.d.data).includes("abc123"),
    "an iCal link is checked at once (this one fails) and only a short hint is ever shown, never the private link", r.d.data);
  ok(!one(`SELECT url_enc FROM property_ical_feeds WHERE id = '${FEED}'`).includes("127.0.0.1"), "the link is stored encrypted");
  r = await call("POST", `${H}/properties/${VILLA}/ical`, TA, { url: "http://127.0.0.1:9/calendar.ics?secret=abc123", channel: "airbnb" });
  ok(r.s === 409, "the same link twice is refused", r.d);
  r = await call("DELETE", `${H}/ical/${FEED}`, TB);
  ok(r.s === 404 && one(`SELECT count(*) FROM property_ical_feeds WHERE id = '${FEED}'`) === "1", "another account can't remove it", r.d);
  r = await call("DELETE", `${H}/ical/${FEED}`, TA);
  ok(r.s === 200 && one(`SELECT count(*) FROM property_ical_feeds WHERE id = '${FEED}'`) === "0", "and it can be removed", r.d);

  // ══ Owner portal ══
  r = await call("POST", `${H}/owners/${OWNER}/portal-link`, TA, { send: false });
  const TOKEN = String(r.d.data?.link ?? "").split("/").pop();
  ok(r.s === 200 && TOKEN && r.d.data.sent !== true, "a private owner portal link is made (not sent)", r.d);
  r = await call("GET", `/api/public/owner-portal/${TOKEN}`, null);
  ok(r.s === 200 && JSON.stringify(r.d.data).includes("Villa Palm") && JSON.stringify(r.d.data).includes("Huda"),
    "the owner sees their properties through it", JSON.stringify(r.d.data ?? {}).slice(0, 300));
  await call("DELETE", `${H}/owners/${OWNER}/portal-link`, TA);
  r = await call("GET", `/api/public/owner-portal/${TOKEN}`, null);
  ok(r.s === 404 || r.s === 401 || r.s === 410, "a revoked link stops working", r.s);

  // ══ Another account ══
  for (const [what, method, path, body] of [
    ["open the property", "GET", `${H}/properties/${VILLA}`], ["change it", "PATCH", `${H}/properties/${VILLA}`, { name: "Hacked" }],
    ["open the booking", "GET", `${H}/reservations/${R1}`], ["cancel it", "POST", `${H}/reservations/${R1}/cancel`],
    ["see the lock", "GET", `${H}/locks/${LOCK}`], ["reveal a door code", "GET", `${H}/lock-codes/${stayCode}`],
    ["try the door", "POST", `${H}/locks/${LOCK}/try`, { code: CODE }],
  ]) {
    r = await call(method, path, TB, body);
    ok(r.s === 404, `another account can't ${what}`, r.s);
  }
  ok(one(`SELECT name FROM properties WHERE id = '${VILLA}'`) === "Villa Palm" && one(`SELECT status FROM reservations WHERE id = '${R1}'`) === "confirmed", "and nothing of A's changed");
  r = await call("GET", `${H}/properties`, TB);
  ok(r.s === 200 && r.d.data.length === 0, "its property list is empty", r.d.data?.length);

  // ══ A cancelled booking loses its door code ══
  await call("POST", `${H}/reservations/${R1}/cancel`, TA);
  ok(await until(async () => one(`SELECT status FROM lock_access_codes WHERE id = '${stayCode}'`) !== "active", 10000), "cancelling Sara's booking revokes her door code");
} catch (e) {
  crashed(e);
} finally {
  dropUsers(A_EMAIL, B_EMAIL);
  finish();
}
