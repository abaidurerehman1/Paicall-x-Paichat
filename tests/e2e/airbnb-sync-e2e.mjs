// Airbnb sync end to end (messages and bookings), against a fake Airbnb site (helpers/fake-airbnb-site.mjs on 7831; the
// test server runs with AIRBNB_BASE_URL pointing at it and BROWSER_LOGIN_MODE=live, see run.sh). Real airbnb.com is
// never opened.
//   connect in the live window → first sync: every listing on the Listings page (all pages) becomes a property with its
//   name, place and photos, bookings (upcoming, cancelled) go to Reservations, the recent conversation goes to the Inbox
//   tied to its booking, nothing is answered → an Airbnb inbox
//   page stays open → a new guest message is noticed there at once: the AI, told about the guest's stay, answers within
//   seconds and the reply is typed and sent in the Airbnb thread → the next sync duplicates nothing and doesn't re-read
//   the reservation lists → a staff reply from the Inbox reaches Airbnb → a message the host wrote on Airbnb itself is
//   imported as outgoing → a changed booking is updated, while the property the host renamed keeps their name → Airbnb
//   signing the session out is noticed by the open page: the connection needs reconnecting and the page closes.
// The AI is a fake model on 7814 (OPENAI_API_URL in run.sh).
import http from "http";
import { WebSocket } from "ws";
import { startFakeAirbnb } from "./helpers/fake-airbnb-site.mjs";
import { B, call, crashed, dropUsers, finish, login, makeUser, ok, one, sql, until } from "./lib.mjs";

const EMAIL = "e2e-airbnb-sync@local.test", PW = "Airbnb12345";
const SITE = "http://localhost:7831";
const AI_TEXT = "Yes, free parking is right in front of the villa.";
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
let aiCalls = 0, aiRequest = "";
const ai = http.createServer(async (rq, rs) => {
  let body = "";
  for await (const c of rq) body += c;
  rs.writeHead(200, { "content-type": "application/json" });
  if (!rq.url.includes("/chat/completions")) return rs.end("{}");
  aiCalls++;
  aiRequest = body;
  rs.end(JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: "fake", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: AI_TEXT } }] }));
});
await new Promise((r) => ai.listen(7814, r));
const site = await startFakeAirbnb(7831);
const post = (path, body) => fetch(SITE + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }).then((r) => r.json());
const sentOnAirbnb = () => fetch(`${SITE}/_test/sent`).then((r) => r.json());

const enabledBefore = one(`SELECT enabled FROM integrations WHERE provider = 'airbnb'`);
sql(`INSERT INTO integrations (provider, enabled) VALUES ('airbnb', true) ON CONFLICT (provider) DO UPDATE SET enabled = true`);
const A = makeUser(EMAIL, PW);
const I = "/api/integrations";

try {
  const T = await login(EMAIL, PW);
  const BOT = one(`INSERT INTO chat_chatbots (user_id, name, system_prompt, status) VALUES ('${A}', 'Guest bot', 'You answer guests.', true) RETURNING id`);
  let r = await call("PUT", "/api/holiday-homes/settings", T, { aiGuestReplies: { enabled: true, chatbotId: BOT } });
  ok(r.s === 200, "the AI answers booking guests (holiday homes settings)", r.d);

  // A conversation already on "Airbnb": the guest asked an hour ago, the host answered.
  await post("/_test/thread", { threadId: "4242", guestId: "777", guestName: "Gabe Guest" });
  await post("/_test/guest", { threadId: "4242", text: "Hi! What time is check-in?", at: Date.now() - 3_600_000 });
  await post("/_test/host", { threadId: "4242", text: "Check-in is from 3 pm.", at: Date.now() - 3_000_000 });
  // Gabe's booking (shown in that conversation), another upcoming one, and a cancelled one on a second listing.
  const GABE = { code: "HMGABE1234", threadId: "4242", listingId: "111", listingName: "Palm Villa", guestName: "Gabe Guest", adults: 2, children: 1,
    checkIn: day(10), checkOut: day(14), status: "accepted", payoutMicros: 1_250_500_000, currency: "AED" };
  await post("/_test/reservation", GABE);
  await post("/_test/reservation", { code: "HMSARA5678", listingId: "111", listingName: "Palm Villa", guestName: "Sara Solo", adults: 1, checkIn: day(20), checkOut: day(22), status: "accepted" });
  await post("/_test/reservation", { code: "HMCANC0001", listingId: "222", listingName: "Marina Loft", guestName: "Carl Cancel", adults: 2, checkIn: day(30), checkOut: day(33), status: "cancelled_by_guest" });
  // The host's Listings page: 3 listings, 2 shown at first (the third appears when scrolled). Marina Loft (222) isn't
  // listed yet: it comes in through its booking.
  const PHOTO = (n) => `https://a0.muscache.com/im/pictures/hosting/Hosting-111/original/p${n}.jpeg`;
  await post("/_test/listing", { id: "111", name: "Palm Villa", place: "Dubai, United Arab Emirates", status: "LISTED", photos: [PHOTO(1), PHOTO(2)] });
  await post("/_test/listing", { id: "333", name: "Desert Tent", place: "Abu Dhabi, United Arab Emirates", status: "NEW" });
  await post("/_test/listing", { id: "444", name: "Marina Studio", place: "Dubai, United Arab Emirates", status: "UNLISTED" });

  // ── Connect in the live window ──
  r = await call("POST", `${I}/airbnb/live-login`, T);
  ok(r.s === 201 && r.d.data?.mode === "live", "the Airbnb sign-in window opens (streamed, on the fake site)", r.d);
  const SID = r.d.data.sessionId;
  const ws = new WebSocket(`${B.replace(/^http/, "ws")}/ws/integrations/live-login?token=${encodeURIComponent(T)}&session=${encodeURIComponent(SID)}`);
  let frames = 0;
  ws.on("message", (raw) => { if (JSON.parse(String(raw)).type === "frame") frames++; });
  await new Promise((res) => ws.on("open", res));
  await until(() => frames > 0, 20000);
  ws.send(JSON.stringify({ type: "click", x: 0.5, y: 0.5 })); // the fake sign-in page is one big "Sign in" button
  r = await until(async () => { const x = await call("POST", `${I}/live-login/${SID}/finish`, T); return x.d.data?.connected ? x : null; }, 20000);
  ok(r?.d.data?.connected === true, "\"I'm signed in\" stores the Airbnb session", r?.d);
  ws.close();
  const CONN = one(`SELECT id FROM integration_connections WHERE user_id = '${A}' AND provider = 'airbnb'`);
  ok(!!CONN && one(`SELECT status FROM integration_connections WHERE id = '${CONN}'`) === "connected", "the connection is Connected", CONN);
  ok(!one(`SELECT access_token_enc FROM integration_connections WHERE id = '${CONN}'`).includes("fake_abnb"), "the stored cookies are encrypted");

  // ── First sync: the recent conversation comes in, nothing is answered ──
  const synced = await until(() => one(`SELECT sync_cursor->>'inbox' FROM integration_connections WHERE id = '${CONN}'`) === "host", 60000);
  ok(synced, "the first sync runs right after connecting and finds the host inbox",
    sql(`SELECT level || ' ' || event || ': ' || message FROM integration_logs WHERE connection_id = '${CONN}' ORDER BY created_at`));
  const CONV = one(`SELECT id FROM conversations WHERE user_id = '${A}' AND channel = 'pms' AND source_id = 'airbnb:${CONN}:4242'`);
  ok(!!CONV, "the Airbnb conversation is in the Inbox (one thread per Airbnb conversation)");
  ok(one(`SELECT contact_name FROM conversations WHERE id = '${CONV}'`) === "Gabe Guest", "it shows the guest's name", one(`SELECT contact_name FROM conversations WHERE id = '${CONV}'`));
  const rows = () => sql(`SELECT direction || '|' || sender_type || '|' || body FROM conversation_messages WHERE conversation_id = '${CONV}' AND direction <> 'internal' ORDER BY occurred_at, id`).split("\n").filter(Boolean);
  ok(JSON.stringify(rows()) === JSON.stringify(["inbound|contact|Hi! What time is check-in?", "outbound|staff|Check-in is from 3 pm."]),
    "both messages are imported in order: the guest's as incoming, the host's as outgoing", rows());
  ok(aiCalls === 0 && (await sentOnAirbnb()).length === 0, "old messages are not answered on the first sync");
  ok(one(`SELECT handled_by FROM conversations WHERE id = '${CONV}'`) === "ai", "the host's earlier Airbnb reply doesn't take the conversation away from the AI");

  // ── First sync: listings → properties, bookings → Reservations ──
  const props = sql(`SELECT p.name || '|' || l.external_id FROM property_external_links l JOIN properties p ON p.id = l.property_id
    WHERE l.user_id = '${A}' AND l.source = 'airbnb' ORDER BY p.name`).split("\n").filter(Boolean);
  ok(JSON.stringify(props) === JSON.stringify(["Desert Tent|333", "Marina Loft|222", "Marina Studio|444", "Palm Villa|111"]),
    "every listing on the Listings page becomes a property (all pages, also ones still being set up or unlisted), plus the one a booking names", props);
  const PALM = one(`SELECT property_id FROM property_external_links WHERE user_id = '${A}' AND source = 'airbnb' AND external_id = '111'`);
  const palm = one(`SELECT name || '|' || coalesce(city, '') || '|' || coalesce(country, '') || '|' || jsonb_array_length(photos) FROM properties WHERE id = '${PALM}'`);
  ok(palm === "Palm Villa|Dubai|AE|2", "a property gets the listing's name, city, country and photos", palm);
  const res = (code) => one(`SELECT p.name || '|' || r.status || '|' || r.channel || '|' || coalesce(r.guest_name, '') || '|' || coalesce(r.guests_count::text, '') || '|' ||
    r.check_in || '|' || r.check_out || '|' || coalesce(r.payout_amount::text, '') || '|' || coalesce(r.currency, '')
    FROM reservations r JOIN properties p ON p.id = r.property_id WHERE r.user_id = '${A}' AND r.source = 'airbnb' AND r.external_id = '${code}'`);
  ok(res("HMGABE1234") === `Palm Villa|confirmed|airbnb|Gabe Guest|3|${day(10)}|${day(14)}|1250.50|AED`,
    "a booking comes in with its guest, party size, dates and payout, on its property", res("HMGABE1234"));
  ok(res("HMSARA5678")?.startsWith(`Palm Villa|confirmed|airbnb|Sara Solo|1|${day(20)}|${day(22)}`), "another upcoming booking on the same listing", res("HMSARA5678"));
  ok(res("HMCANC0001")?.startsWith("Marina Loft|cancelled|"), "a cancelled booking is stored as cancelled", res("HMCANC0001"));
  r = await call("GET", "/api/holiday-homes/reservations?includeCancelled=1", T);
  const listed = (r.d.data ?? []).filter((x) => x.channel === "airbnb").map((x) => x.notes).sort();
  ok(JSON.stringify(listed) === JSON.stringify(["Airbnb code HMCANC0001", "Airbnb code HMGABE1234", "Airbnb code HMSARA5678"]), "they show on the Reservations screen", listed);
  const GABE_ID = one(`SELECT id FROM reservations WHERE user_id = '${A}' AND external_id = 'HMGABE1234'`);
  const tied = sql(`SELECT DISTINCT coalesce(metadata->>'reservationId', '') FROM conversation_messages WHERE conversation_id = '${CONV}' AND direction = 'inbound'`);
  ok(tied === GABE_ID, "the conversation's messages are tied to Gabe's booking", { tied, GABE_ID });

  // ── Live: an Airbnb inbox page stays open; a new guest message is answered within seconds, with no sync asked ──
  const inboxReads = async () => (await (await fetch(`${SITE}/_test/requests`)).json()).filter((x) => x.startsWith("/api/v3/ViaductInboxData")).length;
  const readsAtStart = await inboxReads();
  const watching = await until(async () => (await inboxReads()) >= readsAtStart + 3, 30000);
  ok(watching, "an Airbnb inbox page stays open for the connection after its first sync (it keeps loading its data)");
  const nextScheduled = one(`SELECT extract(epoch from next_sync_at - now())::int FROM integration_connections WHERE id = '${CONN}'`);
  ok(Number(nextScheduled) > 120, "the regular sync isn't due for minutes, so only the open page can explain a quick answer", nextScheduled);
  const wroteAt = Date.now();
  await post("/_test/guest", { threadId: "4242", text: "Is there parking at the villa?" });
  const answered = await until(async () => (await sentOnAirbnb()).find((m) => m.body === AI_TEXT), 45000);
  const took = Math.round((Date.now() - wroteAt) / 1000);
  console.log(`      (the AI's answer reached Airbnb ${took} s after the guest wrote)`);
  ok(!!answered && answered.threadId === "4242" && took <= 20, "the guest's message is picked up at once and the AI's reply is sent on Airbnb within 20 s",
    { took, sent: await sentOnAirbnb(), aiCalls, rows: rows() });
  const aiRow = await until(() => one(`SELECT provider_message_id FROM conversation_messages WHERE conversation_id = '${CONV}' AND sender_type = 'ai'`), 15000);
  ok(aiRow === `${CONN}:${answered?.id}`, "the Inbox keeps the AI reply with Airbnb's own message id", aiRow);
  ok(aiRequest.includes("Gabe Guest") && aiRequest.includes(`check-in ${day(10)}`) && aiRequest.includes("Villa") ,
    "the AI was told about the guest's booking and property when answering", aiRequest.slice(0, 600));

  // ── Next sync: nothing is duplicated, nothing answered twice, the host's lists aren't read again yet ──
  const before = rows().length, aiBefore = aiCalls;
  const reservationsBefore = one(`SELECT count(*) FROM reservations WHERE user_id = '${A}'`);
  const hostListReads = async () => {
    const all = await (await fetch(`${SITE}/_test/requests`)).json();
    return { reservations: all.filter((x) => x.startsWith("/api/v3/ReservationsList")).length, listings: all.filter((x) => x.startsWith("/api/v3/UnifiedListOfListingsQuery")).length };
  };
  const listReadsBefore = await hostListReads();
  r = await call("POST", `${I}/connections/${CONN}/sync`, T);
  await new Promise((res) => setTimeout(res, 2500));
  ok(r.s === 200 && rows().length === before && aiCalls === aiBefore, "the next sync adds nothing twice (the AI's own reply isn't imported again)", rows());
  ok(one(`SELECT count(*) FROM reservations WHERE user_id = '${A}'`) === reservationsBefore, "no booking is added twice");
  const listReadsAfter = await hostListReads();
  ok(listReadsBefore.reservations === 3 && listReadsBefore.listings === 2 && JSON.stringify(listReadsAfter) === JSON.stringify(listReadsBefore),
    "the listings (both pages) and reservation lists were read once, and aren't read again on every sync", { listReadsBefore, listReadsAfter });

  // ── Staff reply from the Inbox ──
  r = await call("POST", `/api/conversations/${CONV}/reply`, T, { text: "We'll also leave a parking pass at the door." });
  ok(r.s === 200, "a staff reply from the Inbox is accepted", r.d);
  ok((await sentOnAirbnb()).some((m) => m.body === "We'll also leave a parking pass at the door."), "and is sent in the Airbnb conversation");

  // ── The host writes on Airbnb itself ──
  await post("/_test/host", { threadId: "4242", text: "Enjoy your stay!" });
  r = await call("POST", `${I}/connections/${CONN}/sync`, T);
  ok(rows().at(-1) === "outbound|staff|Enjoy your stay!", "a message the host sent on Airbnb shows in the Inbox as outgoing", rows().slice(-2));
  ok(aiCalls === aiBefore, "and the AI doesn't answer the host");

  // ── Changes on Airbnb: a booking, a listing's title; the host renamed a property in the app ──
  sql(`UPDATE properties SET name = 'Palm Villa (Jumeirah)', city = 'Jumeirah' WHERE id = '${PALM}'`);
  await post("/_test/reservation", { ...GABE, checkOut: day(15) });
  await post("/_test/reservation", { code: "HMSARA5678", status: "cancelled_by_guest" });
  await post("/_test/listing", { id: "111", name: "Palm Villa with pool" });
  // Marina Loft, so far known only from its booking (a name), now appears on the Listings page with its details.
  await post("/_test/listing", { id: "222", name: "Marina Loft by the sea", place: "Dubai, United Arab Emirates", status: "LISTED", photos: [PHOTO(9)] });
  r = await call("POST", `${I}/connections/${CONN}/sync`, T, { mode: "full" });
  ok(r.s === 200, "a full sync reads the listings and reservation lists again", r.d);
  ok(res("HMGABE1234")?.includes(`|${day(10)}|${day(15)}|`), "the changed check-out date is updated", res("HMGABE1234"));
  ok(res("HMSARA5678")?.includes("|cancelled|"), "a booking cancelled on Airbnb is cancelled here", res("HMSARA5678"));
  ok(one(`SELECT name || '|' || city FROM properties WHERE id = '${PALM}'`) === "Palm Villa (Jumeirah)|Jumeirah",
    "a property keeps what the host set (name, city), even when the listing changes on Airbnb", one(`SELECT name || '|' || city FROM properties WHERE id = '${PALM}'`));
  const loft = one(`SELECT p.name || '|' || coalesce(p.city, '') || '|' || coalesce(p.country, '') || '|' || jsonb_array_length(p.photos) FROM properties p
    JOIN property_external_links l ON l.property_id = p.id WHERE l.user_id = '${A}' AND l.source = 'airbnb' AND l.external_id = '222'`);
  ok(loft === "Marina Loft|Dubai|AE|1", "a property made from a booking gets the listing's missing city, country and photos, and keeps its name", loft);
  ok(one(`SELECT count(*) FROM properties WHERE user_id = '${A}'`) === "4", "and no property is created twice");
  ok(aiCalls === aiBefore, "a full sync doesn't answer old messages");

  // ── Airbnb signs the session out: the open page notices on its next reload, no sync asked ──
  await post("/_test/signout");
  const broken = await until(() => one(`SELECT status FROM integration_connections WHERE id = '${CONN}'`) === "error", 45000);
  const st = one(`SELECT status || '|' || coalesce(last_error, '') FROM integration_connections WHERE id = '${CONN}'`);
  ok(broken && /reconnect airbnb/i.test(st), "signed out on Airbnb: the open page notices, and the connection needs reconnecting, with the reason", st);
  const readsWhenBroken = await inboxReads();
  await new Promise((res) => setTimeout(res, 5000));
  ok((await inboxReads()) === readsWhenBroken, "the open Airbnb page is closed (nothing keeps knocking on Airbnb's door)", { before: readsWhenBroken, after: await inboxReads() });
  r = await call("POST", `/api/conversations/${CONV}/reply`, T, { text: "Are you there?" });
  ok(r.s === 409, "replies are refused while the connection needs reconnecting (nothing is lost silently)", r.d);
} catch (e) {
  crashed(e);
} finally {
  dropUsers(EMAIL);
  sql(`UPDATE integrations SET enabled = ${enabledBefore === "t" ? "true" : "false"} WHERE provider = 'airbnb'`);
  await site.close();
  ai.close();
  finish();
}
