// Maintenance end to end (HHO-07 / 08 / 09 / 10 / 12 / 13):
//   suppliers (contact required, matching by trade and area, archive, import preview), tickets (checks, status, notes,
//   history), quote rounds refused when nobody can be messaged, booking a supplier under the spend rules (auto-approved
//   below the limit; above it an approval request the owner approves or rejects, with the ledger following), rating,
//   "fixed" closing the ticket, and account separation.
// Nothing leaves the machine: suppliers have a phone only (never messaged: the ticket says "not delivered"), status
// changes never notify a guest, and approvals are decided in the app. (An approval request also emails the owner's
// e2e-…@local.test address, which can't be delivered; email isn't configured on this machine anyway.)
import { call, crashed, dropUsers, finish, login, makeUser, ok, one, sql } from "./lib.mjs";

const A_EMAIL = "e2e-mnt-a@local.test", B_EMAIL = "e2e-mnt-b@local.test", PW = "Maint12345";
const A = makeUser(A_EMAIL, PW), BU = makeUser(B_EMAIL, PW, { name: "Other" });
const H = "/api/holiday-homes";
const VILLA = one(`INSERT INTO properties (user_id, name, city) VALUES ('${A}', 'Villa Fix', 'Dubai') RETURNING id`);
const B_VILLA = one(`INSERT INTO properties (user_id, name, city) VALUES ('${BU}', 'Other Villa', 'Dubai') RETURNING id`);

const supplier = (t, name, categories, extra = {}) => call("POST", `${H}/suppliers`, t, { name, phone: "+971501234500", categories, serviceAreas: ["Dubai"], calloutFee: 100, currency: "AED", ...extra });
const ticket = async (t, title, extra = {}) => (await call("POST", `${H}/tickets`, t, { propertyId: VILLA, category: "plumbing", urgency: "same_day", title, ...extra }));
const status = (t, id, s, extra = {}) => call("POST", `${H}/tickets/${id}/status`, t, { status: s, notifyGuest: false, ...extra });
const tkt = (id) => one(`SELECT status || '|' || coalesce(supplier_id, '') FROM maintenance_tickets WHERE id = '${id}'`);

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;

  // ══ Suppliers ══
  r = await call("POST", `${H}/suppliers`, TA, { name: "No Contact Co", categories: ["plumbing"] });
  ok(r.s === 400 && /WhatsApp number, phone or email/.test(r.d.error), "a supplier without any contact is refused", r.d);
  const GULF = (await supplier(TA, "Gulf Plumbing", ["plumbing"], { preferred: true })).d.data?.id;
  const QUICK = (await supplier(TA, "Quick Fix", ["plumbing", "electrical"])).d.data?.id;
  const COOL = (await supplier(TA, "Cool Air", ["ac"])).d.data?.id;
  const OLD = (await supplier(TA, "Old Pipes", ["plumbing"])).d.data?.id;
  ok(GULF && QUICK && COOL && OLD, "four suppliers are added (phone only)");
  await call("POST", `${H}/suppliers/${OLD}/archive`, TA, { archived: true });
  r = await call("GET", `${H}/suppliers/match?category=plumbing&propertyId=${VILLA}`, TA);
  const matched = (r.d.data?.matches ?? []).map((m) => m.supplier.id);
  ok(r.s === 200 && matched.includes(GULF) && matched.includes(QUICK) && !matched.includes(COOL) && !matched.includes(OLD),
    "matching a plumbing job finds the plumbers, not the AC company or the archived one", r.d.data?.matches?.map((m) => m.supplier.name));
  ok(matched[0] === GULF, "the preferred supplier comes first", matched);
  r = await call("POST", `${H}/suppliers/import`, TA, { dryRun: true, rows: [{ Name: "Imported Electric", Phone: "+971501112299", Categories: "electrical" }, { Name: "" }] });
  ok(r.s === 200 && one(`SELECT count(*) FROM suppliers WHERE user_id = '${A}' AND name = 'Imported Electric'`) === "0", "an import preview saves nothing", r.d);

  // ══ Tickets ══
  r = await ticket(TA, "ab");
  ok(r.s === 400, "a ticket title of 2 letters is refused", r.d);
  r = await call("POST", `${H}/tickets`, TA, { propertyId: B_VILLA, category: "plumbing", urgency: "same_day", title: "Not mine" });
  ok(r.s === 400 || r.s === 404, "a ticket for another account's property is refused", r.d);
  r = await ticket(TA, "Kitchen sink leaking");
  const T1 = r.d.data?.id;
  ok(r.s === 201 && T1 && r.d.data.status === "reported", "a staff-reported ticket starts as reported", r.d.data);
  r = await status(TA, T1, "triaged", { note: "Checked the photos" });
  ok(r.s === 200 && r.d.data.status === "triaged", "it is triaged, with a note", r.d);
  r = await call("POST", `${H}/tickets/${T1}/notes`, TA, { note: "" });
  ok(r.s === 400, "an empty note is refused", r.d);
  await call("POST", `${H}/tickets/${T1}/notes`, TA, { note: "Guest is out until 6 pm" });

  // ══ Quote rounds need a supplier who can be messaged ══
  r = await call("POST", `${H}/tickets/${T1}/quotes`, TA, { supplierIds: [GULF] });
  ok(r.s === 400 && /no WhatsApp or email: call them/.test(r.d.error), "asking a phone-only supplier for a quote says: call them, then type their quote", r.d);
  r = await call("POST", `${H}/tickets/${T1}/quotes`, TA, {});
  ok(r.s === 409 && /with WhatsApp or email/.test(r.d.error) && tkt(T1).startsWith("triaged"), "with nobody reachable no round starts and the ticket stays as it was", r.d);

  // ══ Booking under the spend rules ══
  r = await call("POST", `${H}/spend-rules`, TA, { category: "plumbing", autoApproveBelow: 500, approvers: [{ type: "user" }] });
  ok(r.s === 201, "spend rule: plumbing jobs under AED 500 are approved automatically", r.d);
  r = await call("POST", `${H}/tickets/${T1}/book`, TA, { options: [{ supplierId: GULF, amount: 300, note: "Replace the trap" }], etaNote: "Today 5–7 pm" });
  ok(r.s === 200 && tkt(T1) === `scheduled|${GULF}`, "a AED 300 job is under the limit: Gulf Plumbing is booked at once", { d: r.d, t: tkt(T1) });
  ok(one(`SELECT count(*) FROM finance_records WHERE user_id = '${A}' AND ticket_id = '${T1}' AND type = 'expense' AND total = 300 AND approved_via = 'auto_rule'`) === "1",
    "the ledger has the approved expense (approved by the rule)");
  ok(one(`SELECT count(*) FROM maintenance_ticket_events WHERE ticket_id = '${T1}' AND type = 'supplier_message' AND message LIKE 'Not delivered to Gulf Plumbing%'`) === "1",
    "the job could not be messaged to a phone-only supplier, and the ticket says so (nothing sent)");

  const T2 = (await ticket(TA, "Water heater broken")).d.data?.id;
  r = await call("POST", `${H}/tickets/${T2}/book`, TA, { options: [{ supplierId: GULF, amount: 1200 }, { supplierId: QUICK, amount: 950 }], reason: "Gulf has the part in stock" });
  const REQ = one(`SELECT id FROM approval_requests WHERE user_id = '${A}' AND status = 'pending' ORDER BY created_at DESC LIMIT 1`);
  ok(r.s === 200 && tkt(T2).startsWith("awaiting_approval") && REQ, "a AED 1,200 job is over the limit: it waits for approval", { d: r.d, t: tkt(T2) });
  ok((await call("GET", "/api/attention", TA)).d.data.items.some((i) => i.kind === "approval"), "and shows in Needs attention");
  r = await call("POST", `${H}/tickets/${T2}/book`, TA, { options: [{ supplierId: COOL, amount: 10 }] });
  ok(r.s === 409, "a second booking while one waits for approval is refused", r.d);
  const QUICK_OPTION = one(`SELECT o->>'id' FROM approval_requests, jsonb_array_elements(payload->'options') o WHERE id = '${REQ}' AND o->>'supplierId' = '${QUICK}'`);
  r = await call("POST", `/api/approvals/${REQ}/decide`, TA, { decision: "approve", optionId: QUICK_OPTION });
  ok(r.s === 200 && tkt(T2) === `scheduled|${QUICK}`, "the owner approves the cheaper option: Quick Fix is booked", { d: r.d, t: tkt(T2) });
  ok(one(`SELECT string_agg(f.status, ',' ORDER BY f.total) FROM finance_records f WHERE f.ticket_id = '${T2}' AND f.type = 'quote'`) === "approved,rejected" &&
     one(`SELECT total FROM finance_records WHERE ticket_id = '${T2}' AND type = 'expense'`) === "950.00",
    "the chosen quote is approved (AED 950 expense), the other rejected");

  const T3 = (await ticket(TA, "Shower drain blocked")).d.data?.id;
  await call("POST", `${H}/tickets/${T3}/book`, TA, { options: [{ supplierId: GULF, amount: 800 }] });
  const REQ3 = one(`SELECT id FROM approval_requests WHERE user_id = '${A}' AND status = 'pending' ORDER BY created_at DESC LIMIT 1`);
  r = await call("POST", `/api/approvals/${REQ3}/decide`, TA, { decision: "reject", note: "Too expensive" });
  ok(r.s === 200 && tkt(T3).startsWith("triaged") && one(`SELECT status FROM finance_records WHERE ticket_id = '${T3}' AND type = 'quote'`) === "rejected" &&
     one(`SELECT count(*) FROM finance_records WHERE ticket_id = '${T3}' AND type = 'expense'`) === "0", "rejected: no expense, the ticket goes back to triaged", { t: tkt(T3) });

  // ══ Finishing a job ══
  r = await call("POST", `${H}/tickets/${T2}/rate`, TA, { rating: 5 });
  ok(r.s === 409, "a supplier can't be rated before the job is resolved", r.d);
  await status(TA, T1, "in_progress");
  await status(TA, T1, "resolved", { note: "Trap replaced" });
  r = await call("POST", `${H}/tickets/${T1}/rate`, TA, { rating: 4, note: "On time, a bit messy" });
  ok(r.s === 200 && one(`SELECT supplier_rating FROM maintenance_tickets WHERE id = '${T1}'`) === "4", "once resolved, Gulf Plumbing is rated 4/5", r.d);
  r = await call("GET", `${H}/suppliers/${GULF}`, TA);
  ok(r.s === 200 && JSON.stringify(r.d.data).includes("Kitchen sink leaking"), "the supplier's page lists the job", r.s);
  r = await call("POST", `${H}/tickets/${T1}/fixed`, TA, { fixed: true });
  ok(r.s === 200 && tkt(T1).startsWith("closed"), "\"fixed\" closes the ticket", r.d);
  r = await status(TA, T1, "in_progress");
  ok(r.s === 409, "a closed ticket can't be reopened by a status change", r.d);
  r = await call("GET", `${H}/tickets/${T1}`, TA);
  const detail = JSON.stringify(r.d.data);
  ok(r.s === 200 && detail.includes("Guest is out until 6 pm") && detail.includes("Trap replaced") && r.d.data.finance?.length >= 1,
    "the ticket keeps its whole history, notes and finance records", Object.keys(r.d.data ?? {}));
  await status(TA, T3, "cancelled", { note: "Guest fixed it" });
  ok(tkt(T3).startsWith("cancelled"), "a ticket can be cancelled");

  // ══ Another account ══
  for (const [what, method, path, body] of [
    ["open a ticket", "GET", `${H}/tickets/${T2}`], ["change its status", "POST", `${H}/tickets/${T2}/status`, { status: "cancelled", notifyGuest: false }],
    ["book a supplier on it", "POST", `${H}/tickets/${T3}/book`, { options: [{ supplierId: GULF, amount: 1 }] }],
    ["open a supplier", "GET", `${H}/suppliers/${GULF}`], ["archive it", "POST", `${H}/suppliers/${GULF}/archive`, { archived: true }],
  ]) {
    r = await call(method, path, TB, body);
    ok(r.s === 404, `another account can't ${what}`, r.s);
  }
  ok(tkt(T2) === `scheduled|${QUICK}` && one(`SELECT archived_at IS NULL FROM suppliers WHERE id = '${GULF}'`) === "t", "and nothing of A's changed");
  r = await call("POST", `${H}/tickets`, TB, { propertyId: B_VILLA, category: "plumbing", urgency: "can_wait", title: "Dripping tap" });
  const BT = r.d.data?.id;
  r = await call("POST", `${H}/tickets/${BT}/book`, TB, { options: [{ supplierId: GULF, amount: 50 }] });
  ok(r.s === 404 || r.s === 400, "another account can't book A's supplier on its own ticket", r.d);
  r = await call("GET", `${H}/suppliers/match?category=plumbing&propertyId=${B_VILLA}`, TB);
  ok(r.s === 200 && !(r.d.data?.matches ?? []).some((m) => [GULF, QUICK].includes(m.supplier.id)), "its supplier matches never include A's suppliers", r.d.data?.matches);
} catch (e) {
  crashed(e);
} finally {
  dropUsers(A_EMAIL, B_EMAIL);
  finish();
}
