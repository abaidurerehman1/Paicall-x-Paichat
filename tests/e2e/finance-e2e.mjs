// Finance end to end (FIN-01 … FIN-05, HHO-17):
//   the ledger chain quote → approved expense → invoice → payments → refund, with every rule that keeps it honest;
//   expense approvals (board, approve, bulk approve within the limit, reject); supplier invoices read by the AI (recorded
//   when sure, flagged when the price differs, sent for review when unsure, "not an invoice"); the anomaly checks
//   (missing invoice, duplicate, overdue, invoice ≠ approved, over budget — dismiss, auto-resolve, reopen); reports and
//   their CSV / Excel export; the owner's monthly statement (management fee, net, PDF); and one account never touching
//   another's money.
// Fakes: the test server's AI address (7814) is this suite's fake, answering each invoice with the reading queued for it.
import http from "http";
import { B, call, crashed, dropUsers, finish, form, login, makeUser, ok, one, sql } from "./lib.mjs";

const readings = [];
const ai = http.createServer(async (rq, rs) => {
  for await (const _ of rq);
  rs.writeHead(200, { "Content-Type": "application/json" });
  if (!rq.url.includes("/chat/completions")) return rs.end("{}");
  const next = readings.shift() ?? { isInvoice: false, confidence: 0.9, lines: [] };
  rs.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ lines: [], ...next }) } }] }));
});
await new Promise((r) => ai.listen(7814, r));

const A_EMAIL = "e2e-fin-a@local.test", B_EMAIL = "e2e-fin-b@local.test", PW = "Finance12345";
const A = makeUser(A_EMAIL, PW), BU = makeUser(B_EMAIL, PW, { name: "Other" });
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai" }).format(new Date());
const MONTH = TODAY.slice(0, 7);
const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");

// The account's world: an owner on 20% of net bookings, their villa, an AC supplier and some jobs.
const OWNER = one(`INSERT INTO property_owners (user_id, name, email, fee_type, fee_value, fee_basis) VALUES ('${A}', 'Huda Owner', 'huda@example.com', 'percentage', 20, 'net') RETURNING id`);
const VILLA = one(`INSERT INTO properties (user_id, name, owner_id) VALUES ('${A}', 'Villa Palm', '${OWNER}') RETURNING id`);
const SUPPLIER = one(`INSERT INTO suppliers (user_id, name, email, categories) VALUES ('${A}', 'Cool Air AC', 'billing@coolair.test', '{hvac}') RETURNING id`);
const ticket = (n, extra = "") => one(`INSERT INTO maintenance_tickets (user_id, number, property_id, category, urgency, title${extra ? ", status, resolved_at" : ""})
  VALUES ('${A}', ${n}, '${VILLA}', 'hvac', 'normal', 'AC not cooling'${extra}) RETURNING id`);
const T41 = ticket(41), T42 = ticket(42), T43 = ticket(43), T44 = ticket(44), T45 = ticket(45, `, 'resolved', now() - interval '10 days'`);

const rec = async (token, body) => call("POST", "/api/finance/records", token, body);
const get = async (token, id) => (await call("GET", `/api/finance/records/${id}`, token, undefined));
const statusOf = async (token, id) => (await get(token, id)).d.data?.record?.status;
/** A supplier quote on a job, approved by a person; returns the approved expense. */
async function approvedCost(token, ticketId, amount, description) {
  const q = await rec(token, { type: "quote", supplierId: SUPPLIER, propertyId: VILLA, ticketId, amount, taxRate: 5, category: "maintenance", description });
  await call("POST", `/api/finance/records/${q.d.data.id}/status`, token, { status: "approved" });
  return one(`SELECT id FROM finance_records WHERE parent_id = '${q.d.data.id}' AND type = 'expense'`);
}
const upload = (token) => form("/api/finance/documents", token, { file: new Blob([PNG], { type: "image/png" }) });

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;

  // ══ The ledger: quote → approved expense → invoice → payments → refund ══
  r = await rec(TA, { type: "quote", supplierId: SUPPLIER, propertyId: VILLA, ticketId: T41, amount: 1000, taxRate: 5, category: "maintenance", description: "AC compressor repair" });
  const QUOTE = r.d.data?.id;
  ok(r.s === 201 && r.d.data.total === 1050 && r.d.data.status === "open" && r.d.data.ownerId === OWNER, "a supplier quote: tax added (AED 1,050), open, the villa's owner filled in", r.d);
  r = await rec(TA, { type: "expense", parentId: QUOTE });
  ok(r.s === 409 && /Approve it first/.test(r.d.error), "an expense can't follow a quote nobody approved", r.d);
  r = await call("GET", "/api/finance/approvals", TA);
  ok(r.d.data.columns.needsApproval.some((x) => x.kind === "quote" && x.id === QUOTE && x.amount === 1050), "the quote waits on the approvals board", r.d.data?.totals);

  r = await call("POST", "/api/finance/approvals/approve", TA, { kind: "quote", id: QUOTE });
  const EXPENSE = one(`SELECT id FROM finance_records WHERE parent_id = '${QUOTE}' AND type = 'expense'`);
  ok(r.s === 200 && await statusOf(TA, QUOTE) === "approved" && r.d.data.columns.approved.some((e) => e.id === EXPENSE && e.amount === 1050),
    "approving it makes the approved expense, shown under Approved", r.d.data?.totals);
  r = await rec(TA, { type: "expense", parentId: QUOTE });
  ok(r.s === 409, "a second expense for the same quote is refused", r.d);

  r = await rec(TA, { type: "invoice", parentId: EXPENSE, reference: "CA-1001" });
  const INVOICE = r.d.data?.id;
  ok(r.s === 201 && r.d.data.total === 1050 && r.d.data.supplierId === SUPPLIER && await statusOf(TA, EXPENSE) === "invoiced",
    "the supplier's invoice carries the amount and links on; the expense becomes Invoiced", r.d);
  r = await rec(TA, { type: "invoice", parentId: QUOTE });
  ok(r.s === 409, "an invoice can't follow a quote directly", r.d);
  r = await rec(TA, { type: "payment", parentId: INVOICE, amount: 2000 });
  ok(r.s === 409 && /more than is left to pay/.test(r.d.error), "paying more than the invoice is refused", r.d);
  r = await rec(TA, { type: "payment", parentId: INVOICE, amount: 500, paymentMethod: "bank_transfer" });
  r = await get(TA, INVOICE);
  ok(r.d.data.record.status === "part_paid" && r.d.data.balance === 550, "a part payment: the invoice is Part paid with AED 550 left", r.d.data?.balance);
  r = await rec(TA, { type: "payment", parentId: INVOICE, paymentMethod: "card" });
  const PAY2 = r.d.data?.id;
  ok(r.s === 201 && r.d.data.total === 550 && await statusOf(TA, INVOICE) === "paid" && await statusOf(TA, EXPENSE) === "paid",
    "a payment without an amount pays the rest; the invoice and the expense are Paid", r.d);
  r = await rec(TA, { type: "payment", parentId: INVOICE, amount: 1 });
  ok(r.s === 409, "a paid invoice takes no more payments", r.d);

  r = await rec(TA, { type: "refund", parentId: PAY2, amount: 100 });
  const REFUND = r.d.data?.id;
  ok(r.s === 201 && await statusOf(TA, INVOICE) === "part_paid" && await statusOf(TA, EXPENSE) === "invoiced",
    "a refund on a payment reopens the invoice (Part paid) and the expense (Invoiced)", r.d);
  r = await rec(TA, { type: "refund", parentId: PAY2, amount: 500 });
  ok(r.s === 409, "refunding more than the payment is refused", r.d);
  r = await rec(TA, { type: "refund", amount: 10, description: "x" });
  ok(r.s === 400, "a refund must belong to a payment", r.d);
  r = await call("POST", `/api/finance/records/${PAY2}/status`, TA, { status: "void" });
  ok(r.s === 409 && /Void the refund/.test(r.d.error), "a payment with a refund can't be voided first", r.d);
  r = await call("POST", `/api/finance/records/${REFUND}/status`, TA, { status: "void" });
  ok(r.s === 200 && await statusOf(TA, INVOICE) === "paid", "voiding the refund makes the invoice Paid again", r.d);
  r = await rec(TA, { type: "payment", parentId: INVOICE, amount: 1, currency: "USD" });
  ok(r.s === 400 || r.s === 409, "a payment in another currency than its invoice is refused", r.d);

  r = await call("PATCH", `/api/finance/records/${INVOICE}`, TA, { notes: "Paid in two parts" });
  ok(r.s === 200 && r.d.data.notes === "Paid in two parts", "wording on a record can be changed", r.d);
  r = await call("PATCH", `/api/finance/records/${INVOICE}`, TA, { amount: 1 });
  ok(r.s === 400 && one(`SELECT total FROM finance_records WHERE id = '${INVOICE}'`) === "1050.00", "amounts can't be edited afterwards", r.d);
  r = await get(TA, INVOICE);
  ok(r.d.data.linked.length >= 3 && r.d.data.history.length >= 2, "a record shows its linked chain and its history", { linked: r.d.data.linked?.length, history: r.d.data.history?.length });

  r = await rec(TA, { type: "revenue", propertyId: VILLA, amount: 4000, taxRate: 0, description: "Booking: Rami, 3 nights", recordDate: TODAY });
  ok(r.s === 201 && r.d.data.direction === "income" && r.d.data.status === "recorded", "booking income is recorded as revenue", r.d);

  // ══ Approvals: bulk within the limit, reject ══
  r = await call("PUT", "/api/finance/approvals/settings", TA, { bulkApproveLimit: 300 });
  ok(r.s === 200 && r.d.data.bulkApproveLimit === 300, "the bulk approval limit is set (AED 300)", r.d);
  const small = (await rec(TA, { type: "quote", supplierId: SUPPLIER, propertyId: VILLA, amount: 200, taxRate: 0, category: "cleaning", description: "Deep clean" })).d.data.id;
  const big = (await rec(TA, { type: "quote", supplierId: SUPPLIER, propertyId: VILLA, amount: 900, taxRate: 0, category: "repairs", description: "New water heater" })).d.data.id;
  r = await call("POST", "/api/finance/approvals/bulk", TA, { items: [{ kind: "quote", id: small }, { kind: "quote", id: big }] });
  ok(r.s === 200 && r.d.data.approved === 1 && r.d.data.skipped[0]?.id === big && /bulk limit/.test(r.d.data.skipped[0].reason),
    "bulk approve: the small quote is approved, the one above the limit is skipped with why", r.d.data);
  r = await call("POST", `/api/finance/records/${big}/status`, TA, { status: "rejected", note: "Too expensive" });
  ok(r.s === 200 && r.d.data.status === "rejected" && one(`SELECT count(*) FROM finance_records WHERE parent_id = '${big}'`) === "0",
    "a rejected quote makes no expense", r.d);
  r = await call("PUT", "/api/finance/approvals/settings", TA, { bulkApproveLimit: null });

  // ══ Supplier invoices read by the AI ══
  const E42 = await approvedCost(TA, T42, 600, "Gas top-up");      // AED 630 with tax
  const E43 = await approvedCost(TA, T43, 500, "Fan motor");       // AED 525
  const E44 = await approvedCost(TA, T44, 400, "Thermostat");      // AED 420
  readings.push({ isInvoice: true, supplierName: "Cool Air AC", invoiceNumber: "INV-77", currency: "AED", subtotal: 600, tax: 30, total: 630, ticketRef: 42, confidence: 0.95 });
  r = await upload(TA);
  const DOC1 = r.d.data?.id;
  const inv42 = one(`SELECT id FROM finance_records WHERE parent_id = '${E42}' AND type = 'invoice'`);
  ok(r.s === 201 && r.d.data.status === "recorded" && r.d.data.supplierId === SUPPLIER && r.d.data.ticketId === T42 && r.d.data.recordId === inv42,
    "a clear invoice photo is read, matched to the supplier and job #42, and recorded on its approved cost", r.d.data);
  ok(one(`SELECT reference || '|' || jsonb_array_length(attachments) FROM finance_records WHERE id = '${inv42}'`) === "INV-77|1",
    "the invoice number becomes its reference and the photo is attached");

  readings.push({ isInvoice: true, supplierName: "Cool Air AC", invoiceNumber: "INV-78", currency: "AED", subtotal: 600, tax: 30, total: 630, ticketRef: 43, confidence: 0.95 });
  r = await upload(TA);
  const inv43 = one(`SELECT id FROM finance_records WHERE parent_id = '${E43}' AND type = 'invoice'`);
  ok(r.d.data?.status === "recorded" && r.d.data.issues.some((i) => /more than the approved/.test(i)) &&
     one(`SELECT count(*) FROM maintenance_ticket_events WHERE ticket_id = '${T43}' AND type = 'alert'`) === "1",
    "an invoice above the approved cost is recorded and flagged on the job", r.d.data);

  readings.push({ isInvoice: true, supplierName: "Cool Air AC", invoiceNumber: "INV-79", currency: "AED", total: 999, ticketRef: 42, confidence: 0.95 });
  r = await upload(TA);
  ok(r.d.data?.status === "needs_review" && r.d.data.issues.some((i) => /already recorded/.test(i)), "a different total for a job already invoiced goes to review", r.d.data);

  readings.push({ isInvoice: true, supplierName: "Cool Air AC", invoiceNumber: "INV-80", currency: "AED", total: 420, ticketRef: 44, confidence: 0.4 });
  r = await upload(TA);
  const UNSURE = r.d.data?.id;
  ok(r.d.data?.status === "needs_review" && r.d.data.issues.some((i) => /not sure/.test(i)) &&
     one(`SELECT count(*) FROM finance_records WHERE parent_id = '${E44}' AND type = 'invoice'`) === "0",
    "an unsure reading records nothing and waits for a person", r.d.data);
  r = await call("GET", "/api/finance/documents", TA);
  ok(r.d.data.some((d) => d.id === UNSURE), "it is listed under Needs a look", r.d.data?.length);
  r = await call("POST", `/api/finance/documents/${UNSURE}/record`, TA, { expenseId: E44, total: 420, invoiceNumber: "INV-80" });
  ok(r.s === 200 && r.d.data.status === "recorded" && one(`SELECT total FROM finance_records WHERE parent_id = '${E44}' AND type = 'invoice'`) === "420.00",
    "the person confirms it and the invoice is recorded", r.d);
  r = await call("POST", `/api/finance/documents/${UNSURE}/record`, TA, { expenseId: E44, total: 420 });
  ok(r.s === 409, "the same document can't be recorded twice", r.d);

  readings.push({ isInvoice: false, confidence: 0.9 });
  r = await upload(TA);
  ok(r.d.data?.status === "not_invoice", "a photo of the finished work is kept as \"not an invoice\"", r.d.data);
  r = await call("GET", `/api/finance/documents/${DOC1}`, TB);
  ok(r.s === 404, "another account can't open a supplier invoice", r.d);

  // ══ Anomaly checks ══
  await rec(TA, { type: "invoice", direction: "cost", supplierId: SUPPLIER, propertyId: VILLA, amount: 250, taxRate: 0, category: "consumables", description: "Filters", recordDate: TODAY, reference: "F-1" });
  const DUP = (await rec(TA, { type: "invoice", direction: "cost", supplierId: SUPPLIER, propertyId: VILLA, amount: 250, taxRate: 0, category: "consumables", description: "Filters", recordDate: TODAY, reference: "F-2" })).d.data.id;
  // Dated 40 days back: always before this month (the owner statement below counts this month only), still overdue.
  await rec(TA, { type: "invoice", direction: "income", propertyId: VILLA, amount: 800, taxRate: 0, category: "service_income", description: "Late checkout fee", recordDate: daysAgo(40), dueDate: daysAgo(5) });
  await approvedCost(TA, T45, 300, "Duct cleaning");   // the job was finished 10 days ago, no invoice yet
  r = await call("POST", "/api/finance/checks/budgets", TA, { propertyId: VILLA, category: "maintenance", monthlyAmount: 100 });
  ok(r.s === 201, "a monthly maintenance budget for the villa", r.d);
  r = await call("POST", "/api/finance/checks/run", TA);
  const flags = (await call("GET", "/api/finance/checks", TA)).d.data.flags;
  const rules = new Set(flags.map((f) => f.rule));
  ok(r.s === 200 && ["missing_invoice", "duplicate", "overdue", "invoice_mismatch", "budget_overrun"].every((x) => rules.has(x)),
    "the checks find a missing invoice, a duplicate, an overdue invoice, a price mismatch and an overspent budget", flags.map((f) => f.rule));
  ok(flags.find((f) => f.rule === "invoice_mismatch")?.recordId === inv43, "the mismatch points at the job #43 invoice", flags.find((f) => f.rule === "invoice_mismatch"));

  const overdueFlag = flags.find((f) => f.rule === "overdue");
  r = await call("POST", `/api/finance/checks/${overdueFlag.id}/dismiss`, TA, {});
  ok(r.s === 400, "dismissing needs a reason", r.d);
  r = await call("POST", `/api/finance/checks/${overdueFlag.id}/dismiss`, TA, { note: "Guest paying cash on Friday" });
  await call("POST", "/api/finance/checks/run", TA);
  ok(one(`SELECT status FROM finance_flags WHERE id = '${overdueFlag.id}'`) === "dismissed", "a dismissed flag stays dismissed on the next run");
  r = await call("POST", `/api/finance/checks/${overdueFlag.id}/reopen`, TA);
  ok(r.s === 200 && r.d.data.status === "open", "it can be reopened", r.d);

  await call("POST", `/api/finance/records/${DUP}/status`, TA, { status: "void" });
  await call("POST", "/api/finance/checks/run", TA);
  ok(one(`SELECT status || '|' || note FROM finance_flags WHERE user_id = '${A}' AND rule = 'duplicate'`) === "resolved|No longer applies",
    "voiding the duplicate resolves its flag by itself");
  r = await call("POST", `/api/finance/checks/${overdueFlag.id}/resolve`, TB, { note: "x" });
  ok(r.s === 409 || r.s === 404, "another account can't touch the flags", r.d);

  // ══ Reports and export ══
  const q = `from=${MONTH}-01&to=${TODAY}&groupBy=property`;
  r = await call("GET", `/api/finance/reports?${q}`, TA);
  ok(r.s === 200 && JSON.stringify(r.d.data.rows).includes("Villa Palm") && r.d.data.entries > 0, "the report groups this month's money by property", r.d.data?.totals);
  const csv = await fetch(`${B}/api/finance/reports/export?${q}&format=csv`, { headers: { Authorization: `Bearer ${TA}` } });
  ok(csv.status === 200 && (await csv.text()).includes("Villa Palm"), "the report exports as CSV");
  const xlsx = await fetch(`${B}/api/finance/reports/export?${q}&format=xlsx`, { headers: { Authorization: `Bearer ${TA}` } });
  ok(xlsx.status === 200 && Buffer.from(await xlsx.arrayBuffer()).subarray(0, 2).toString() === "PK", "and as an Excel file");
  r = await call("GET", `/api/finance/reports?from=${TODAY}&to=${MONTH}-01&groupBy=property`, TA);
  ok(TODAY === `${MONTH}-01` || r.s === 400, "a period that ends before it starts is refused", r.d);
  r = await call("GET", `/api/finance/reports?${q}`, TB);
  ok(r.s === 200 && !JSON.stringify(r.d.data).includes("Villa Palm"), "another account's report has none of it", r.d.data?.totals);

  // ══ The owner's monthly statement ══
  r = await call("GET", `/api/holiday-homes/owners/${OWNER}/statements/${MONTH}`, TA);
  const s = r.d.data?.sections?.find((x) => x.currency === "AED");
  const expected = s && Math.round((s.revenue - s.fee - s.expenseTotal) * 100) / 100;
  ok(r.s === 200 && s && s.revenue === 4000 && s.fee === 800, "the statement shows the bookings (AED 4,000) and the 20% management fee (AED 800)", s);
  ok(s && s.net === expected && s.expenses.some((e) => e.description === "AC compressor repair" && e.amount === 1050),
    "the costs are listed with their invoices and the net to the owner adds up", s && { net: s.net, expected, expenses: s.expenses.length });
  const pdf = await fetch(`${B}/api/holiday-homes/owners/${OWNER}/statements/${MONTH}/pdf`, { headers: { Authorization: `Bearer ${TA}` } });
  ok(pdf.status === 200 && Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString() === "%PDF", "the statement downloads as a PDF");
  r = await call("GET", `/api/holiday-homes/owners/${OWNER}/statements/${MONTH}`, TB);
  ok(r.s === 404, "another account can't read the owner's statement", r.d);

  // ══ Account separation ══
  r = await get(TB, INVOICE);
  ok(r.s === 404, "another account can't open a finance record", r.d);
  r = await call("POST", `/api/finance/records/${INVOICE}/status`, TB, { status: "void" });
  ok(r.s === 404 && await statusOf(TA, INVOICE) === "paid", "or change it", r.d);
  r = await rec(TB, { type: "payment", parentId: INVOICE, amount: 1 });
  ok(r.s === 404, "or pay against it", r.d);
  r = await rec(TB, { type: "expense", propertyId: VILLA, supplierId: SUPPLIER, amount: 10, description: "x" });
  ok(r.s === 400 && /not found/.test(r.d.error), "or link its own records to the other account's villa or supplier", r.d);
  r = await call("GET", "/api/finance/records", TB);
  ok(r.s === 200 && r.d.data.records.length === 0, "another account's ledger is empty", r.d.data?.records?.length);
  r = await call("GET", "/api/finance/approvals", TB);
  ok(r.s === 200 && r.d.data.columns.needsApproval.length === 0 && r.d.data.columns.paid.length === 0, "and its approvals board too", r.d.data?.totals);
} catch (e) {
  crashed(e);
} finally {
  dropUsers(A_EMAIL, B_EMAIL);
  ai.close();
  finish();
}
