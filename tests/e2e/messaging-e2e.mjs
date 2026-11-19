// Unsubscribes and consent end to end (CMP-02):
//   consent settings; the suppression list (add, duplicate, all-channels entries, CSV import and export, remove); the check
//   before every message (suppressed, opted out, opt-in required, transactional messages still allowed, invalid
//   addresses); unsubscribe links (one-click and the preference centre, resubscribe, a bad link); SMS STOP / START from a
//   customer; and one account never touching another's list.
// Fakes: Twilio (7816) receives any confirmation text, which the helper process sends there, never to Twilio.
import http from "http";
import { B, call, crashed, dropUsers, finish, login, makeUser, ok, one, runHelper, sql } from "./lib.mjs";

const fakeTwilio = { messages: [] };
const twilio = http.createServer(async (rq, rs) => {
  let body = ""; for await (const c of rq) body += c;
  if (rq.method === "POST" && rq.url.includes("/Messages.json")) fakeTwilio.messages.push(Object.fromEntries(new URLSearchParams(body)));
  rs.writeHead(201, { "Content-Type": "application/json" });
  rs.end(JSON.stringify({ sid: `SM${Date.now()}`, status: "queued" }));
});
await new Promise((r) => twilio.listen(7816, r));

const A_EMAIL = "e2e-msg-a@local.test", B_EMAIL = "e2e-msg-b@local.test", PW = "Messaging12345";
const A = makeUser(A_EMAIL, PW), BU = makeUser(B_EMAIL, PW, { name: "Other" });
const OUR_NUMBER = "+971555000111", CUSTOMER = "+971501119900";
const pre = async (token, channel, addresses, category = "marketing") => (await call("POST", "/api/messaging-compliance/precheck", token, { channel, addresses, category })).d.data;
const rows = (r) => r.d.data ?? r.d.suppressions ?? r.d.items ?? [];

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;

  // ══ Consent settings ══
  r = await call("GET", "/api/messaging-compliance/settings", TA);
  ok(r.s === 200 && r.d.data.requireOptIn.sms === false, "consent settings start permissive (marketing unless opted out)", r.d);

  // ══ Suppression list ══
  let p = await pre(TA, "email", ["lina@example.com", "omar@example.com"]);
  ok(p.every((x) => x.allowed), "nobody is suppressed at first", p);
  r = await call("POST", "/api/messaging-compliance/suppressions", TA, { channel: "email", address: "Lina@Example.com", detail: "Asked by phone" });
  ok(r.s === 201, "an address is added to the email suppression list", r.d);
  r = await call("POST", "/api/messaging-compliance/suppressions", TA, { channel: "email", address: "lina@example.com" });
  ok(r.s === 409, "the same address twice is refused", r.d);
  p = await pre(TA, "email", ["lina@example.com", "omar@example.com"]);
  ok(p[0].allowed === false && p[0].reason === "suppressed" && p[1].allowed === true, "the check before sending skips the suppressed address only", p);
  r = await call("POST", "/api/messaging-compliance/suppressions", TA, { channel: "all", address: "+971 50 111 9901" });
  p = [...await pre(TA, "sms", ["+971501119901"]), ...await pre(TA, "whatsapp", ["+971501119901"])];
  ok(r.s === 201 && p.every((x) => x.reason === "suppressed"), "an all-channels entry blocks SMS and WhatsApp", p);
  p = await pre(TA, "email", ["not-an-email"]);
  ok(p[0].allowed === false && p[0].reason === "invalid_address", "an invalid address is refused", p);

  const fd = new FormData();
  fd.append("file", new Blob(["address,reason\nbulk1@example.com,old list\nbulk2@example.com,\n"], { type: "text/csv" }), "list.csv");
  const imp = await fetch(`${B}/api/messaging-compliance/suppressions/import?channel=email`, { method: "POST", headers: { Authorization: `Bearer ${TA}` }, body: fd });
  p = await pre(TA, "email", ["bulk1@example.com", "bulk2@example.com"]);
  ok(imp.status === 200 && p.every((x) => x.reason === "suppressed"), "a CSV import suppresses its addresses", await imp.text().catch(() => ""));
  const exp = await (await fetch(`${B}/api/messaging-compliance/suppressions/export`, { headers: { Authorization: `Bearer ${TA}` } })).text();
  ok(exp.includes("lina@example.com") && exp.includes("bulk1@example.com"), "the list exports as CSV");

  const LINA = one(`SELECT id FROM messaging_suppressions WHERE user_id = '${A}' AND match_key = 'lina@example.com'`);
  await call("DELETE", `/api/messaging-compliance/suppressions/${LINA}`, TB);
  ok(one(`SELECT count(*) FROM messaging_suppressions WHERE id = '${LINA}'`) === "1", "another account can't remove the entry");
  p = await pre(TB, "email", ["lina@example.com"]);
  ok(p[0].allowed === true, "and another account's sending isn't affected by this list", p);
  r = await call("DELETE", `/api/messaging-compliance/suppressions/${LINA}`, TA);
  p = await pre(TA, "email", ["lina@example.com"]);
  ok(r.s === 200 && p[0].allowed === true, "removed: the address can be messaged again", p);

  // ══ Consent: opt-in required, opted out, transactional ══
  r = await call("PUT", "/api/messaging-compliance/settings", TA, { requireOptIn: { email: false, sms: true, whatsapp: false }, doubleOptInEmail: false });
  ok(r.s === 200 && r.d.data.requireOptIn.sms === true, "SMS marketing now needs opt-in", r.d);
  // Consent becomes a person's current consent on their contact (an unknown address only keeps the proof).
  const KNOWN = one(`SELECT gc_resolve('${A}', '+971501119902', NULL, NULL, NULL, 'Rania Opt-in', NULL, 'manual', false)`);
  one(`SELECT gc_resolve('${A}', '+971501119903', NULL, NULL, NULL, 'Sami No-consent', NULL, 'manual', false)`);
  r = await call("POST", "/api/messaging-compliance/consent", TA, { contactId: KNOWN, channel: "sms", status: "granted", source: "Signed the clinic form", proof: "Form #12" });
  ok(r.s === 200, "consent recorded on the contact, with its source and proof", r.d);
  r = await call("GET", `/api/messaging-compliance/contacts/${KNOWN}/consent`, TA);
  ok(r.s === 200 && JSON.stringify(r.d.data).includes("Form #12"), "the contact's consent history keeps the proof", r.d);
  r = await call("GET", `/api/messaging-compliance/contacts/${KNOWN}/consent`, TB);
  ok(r.s === 404, "another account can't read it", r.d);
  p = await pre(TA, "sms", ["+971501119902", "+971501119903"]);
  ok(p[0].allowed === true && p[1].allowed === false && p[1].reason === "no_consent", "with opt-in required, only the opted-in number gets marketing", p);
  p = await pre(TA, "sms", ["+971501119903"], "transactional");
  ok(p[0].allowed === true, "a transactional text (e.g. a booking confirmation) still goes out", p);
  await call("POST", "/api/messaging-compliance/consent", TA, { contactId: KNOWN, channel: "sms", status: "denied", source: "Called to opt out" });
  p = await pre(TA, "sms", ["+971501119902"]);
  ok(p[0].allowed === false && p[0].reason === "opted_out", "an opted-out number gets no marketing", p);
  await call("PUT", "/api/messaging-compliance/settings", TA, { requireOptIn: { email: false, sms: false, whatsapp: false }, doubleOptInEmail: false });

  // ══ Unsubscribe links ══
  const { token } = runHelper("link-token", ["unsub", A, "email", "noor@example.com"]);
  ok(token, "a signed unsubscribe link token");
  r = await fetch(`${B}/u/${token}`, { method: "POST" });
  p = await pre(TA, "email", ["noor@example.com"]);
  ok(r.status === 200 && p[0].reason === "suppressed", "one-click unsubscribe suppresses the address", p);
  r = await call("GET", `/api/public/messaging/preferences/${token}`, null);
  ok(r.s === 200 && r.d.data.subscribed === false && r.d.data.canResubscribe === true && !r.d.data.address.includes("noor"), "the preference centre shows it unsubscribed, with the address masked", r.d);
  r = await call("POST", `/api/public/messaging/preferences/${token}`, null, { subscribed: true });
  p = await pre(TA, "email", ["noor@example.com"]);
  ok(r.s === 200 && p[0].allowed === true, "the person can resubscribe there", p);
  r = await call("GET", `/api/public/messaging/preferences/${token}x`, null);
  ok(r.s === 404, "a tampered link is refused", r.d);
  r = await call("POST", "/api/messaging-compliance/suppressions", TA, { channel: "email", address: "bounced@example.com" });
  sql(`UPDATE messaging_suppressions SET reason = 'bounce' WHERE user_id = '${A}' AND match_key = 'bounced@example.com'`);
  const bounced = runHelper("link-token", ["unsub", A, "email", "bounced@example.com"]).token;
  r = await call("POST", `/api/public/messaging/preferences/${bounced}`, null, { subscribed: true });
  ok(r.s === 409, "a bounced address can't be resubscribed from a link", r.d);

  // ══ SMS STOP / START from a customer ══
  sql(`INSERT INTO phone_numbers (user_id, phone_number, twilio_sid, is_system_pool) VALUES ('${A}', '${OUR_NUMBER}', 'PNe2e${Date.now()}', false)`);
  let s = runHelper("inbound-sms", [CUSTOMER, OUR_NUMBER, "STOP"]);
  p = await pre(TA, "sms", [CUSTOMER]);
  ok(s.handled !== false && p[0].allowed === false && p[0].reason === "suppressed", "a customer texting STOP is unsubscribed from SMS", { s, p });
  ok(one(`SELECT reason FROM messaging_suppressions WHERE user_id = '${A}' AND channel = 'sms' AND match_key = right('${CUSTOMER.replace(/\D/g, "")}', 10)`) === "stop", "recorded as a STOP");
  s = runHelper("inbound-sms", [CUSTOMER, OUR_NUMBER, "START"]);
  p = await pre(TA, "sms", [CUSTOMER]);
  ok(p[0].allowed === true, "START subscribes them again", { s, p });
  s = runHelper("inbound-sms", [CUSTOMER, OUR_NUMBER, "yes please"]);
  ok(one(`SELECT count(*) FROM messaging_suppressions WHERE user_id = '${A}' AND channel = 'sms' AND match_key = right('${CUSTOMER.replace(/\D/g, "")}', 10)`) === "0",
    "an ordinary reply changes nothing");
  ok(fakeTwilio.messages.every((m) => !String(m.To ?? "").length || m.To === CUSTOMER), "any confirmation text went to the fake provider only", fakeTwilio.messages);
} catch (e) {
  crashed(e);
} finally {
  sql(`DELETE FROM phone_numbers WHERE user_id = '${A}'`);
  dropUsers(A_EMAIL, B_EMAIL);
  twilio.close();
  finish();
}
