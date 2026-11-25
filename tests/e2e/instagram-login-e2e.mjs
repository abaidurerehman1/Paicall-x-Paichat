// "Connect Instagram" with Meta's Instagram API with Unified Login (no Facebook Page), against a fake Graph API:
//   Connect      the login goes to Facebook Login for Business with the Unified login configuration (config_id, no scope,
//                no PKCE, both Instagram and Facebook offered); the code is swapped with the Meta app's secret; the
//                connection is the business, and every Instagram account it shared is saved and subscribed to DMs; the
//                browser returns to Settings → Messaging
//   Receive      a DM (signed with the Meta app's secret) reaches the Inbox as an Instagram conversation with the sender's
//                name; a bad signature is refused; the same account also linked to a Facebook Page is received once
//   Reply        an Inbox reply leaves from the account, with the business's token; "Allow access to messages" off is
//                explained on the account
//   Switch       DMs off unsubscribes the account (a Facebook Page linked to the same account, if on, takes them);
//                on subscribes again
//   Catch-up     a DM the webhook didn't deliver is taken in by the sync (every minute), once; a minute that finds
//                nothing isn't logged and doesn't re-read the accounts (every 30 minutes, or a full sync)
//   Access       access removed by the business asks to connect again
//   Messenger    unchanged: a Page's DM arrives through the Page, the reply leaves through it
//   Disconnect   unsubscribes and removes the accounts
// Fakes: Meta Graph (7811, META_GRAPH_BASE_URL in tests/e2e/run.sh; META_INSTAGRAM_CONFIG_ID=test-ig-config). Nothing
// reaches Meta.
import crypto from "crypto";
import http from "http";
import { B, call, crashed, dropUsers, finish, login, makeUser, ok, one, runHelper, sql, until } from "./lib.mjs";

const META_SECRET = "test-meta-app-secret";
const IGID = "17841400000000001", IGID2 = "17841400000000002", SENDER = "IGSID-sara";
const calls = []; // { method, path, query, auth, body }
let refuseMessages = false, revoked = false;
let missed = []; // conversations the fake returns for the catch-up
const fake = http.createServer(async (rq, rs) => {
  let raw = ""; for await (const c of rq) raw += c;
  const url = new URL(rq.url, "http://x");
  const body = (rq.headers["content-type"] ?? "").includes("json") ? JSON.parse(raw || "{}") : Object.fromEntries(new URLSearchParams(raw));
  const p = url.pathname.replace(/^\/v\d+\.\d+/, "");
  calls.push({ method: rq.method, path: p, query: Object.fromEntries(url.searchParams), auth: rq.headers.authorization ?? null, body });
  const send = (j, status = 200) => { rs.writeHead(status, { "Content-Type": "application/json" }); rs.end(JSON.stringify(j)); };
  if (revoked && p !== "/oauth/access_token") return send({ error: { message: "Error validating access token: the user has not authorized application", code: 190 } }, 400);
  if (rq.method === "POST" && p === "/oauth/access_token") {
    return body.code === "good-code" && body.client_secret === META_SECRET ? send({ access_token: "suat-1", token_type: "bearer" })
      : send({ error: { message: "Invalid verification code format.", code: 100 } }, 400);
  }
  if (p === "/me" && url.searchParams.get("fields") === "client_business_id") return send({ client_business_id: "BIZ-1", id: "SU-1" });
  if (p === "/me/assigned_instagram_accounts") return send({ data: [{ id: IGID, username: "palmhomes" }, { id: IGID2, username: "palmvillas" }] });
  if (/^\/\d+\/subscribed_apps$/.test(p)) return send({ success: true });
  if (p === `/${SENDER}`) return send({ name: "Sara Khan", username: "sara.k", id: SENDER });
  if (rq.method === "POST" && p === `/${IGID}/messages`) {
    return refuseMessages ? send({ error: { message: "The user has not enabled access to messages", code: 200 } }, 400) : send({ recipient_id: body.recipient?.id, message_id: `m-out-${calls.length}` });
  }
  if (p === `/${IGID}/conversations`) return send({ data: missed });
  if (p === `/${IGID2}/conversations`) return send({ data: [] });
  // Messenger (a Facebook Page): the page's replies and the sender's profile.
  if (p === "/pg-1/messages") return send({ recipient_id: "PSID-omar", message_id: "fb-out-1" });
  if (p === "/PSID-omar") return send({ first_name: "Omar", last_name: "Ali" });
  send({ error: { message: `fake: ${rq.method} ${p}` } }, 404);
});
await new Promise((r) => fake.listen(7811, r));

const EMAIL = "e2e-iglogin@local.test", PW = "IgLogin12345";
const A = makeUser(EMAIL, PW);
const signed = (body, secret) => `sha256=${crypto.createHmac("sha256", secret).update(body).digest("hex")}`;
async function webhook(object, payload, secret = META_SECRET) {
  const body = JSON.stringify({ object, entry: [payload] });
  return (await fetch(`${B}/api/webhooks/messaging/meta`, { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signed(body, secret) }, body })).status;
}
const dm = (text, mid, secret) => webhook("instagram", { id: IGID, time: Date.now(), messaging: [{ sender: { id: SENDER }, recipient: { id: IGID }, timestamp: Date.now(), message: { mid, text } }] }, secret);
const inbound = (mid) => one(`SELECT count(*) || '|' || coalesce(max(metadata->>'igAccountRowId'), '') || '|' || coalesce(max(metadata->>'pageRowId'), '')
  FROM conversation_messages WHERE user_id = '${A}' AND source_type = 'instagram_message' AND source_id = 'meta:${mid}'`);
const last = (pred) => [...calls].reverse().find(pred);
const accountRow = (ig) => one(`SELECT id FROM instagram_accounts WHERE user_id = '${A}' AND ig_user_id = '${ig}'`);

try {
  const T = await login(EMAIL, PW);
  let r;

  // ══ Connect ══
  r = await call("GET", "/api/integrations", T);
  ok(r.d.data?.providers?.find((p) => p.id === "instagram_login")?.available === true, "Instagram is offered (the platform has its Unified login configuration)");
  r = await call("POST", "/api/integrations/instagram_login/connect", T);
  const auth = new URL(r.d.data?.authorizeUrl ?? "http://x");
  ok(r.s === 200 && auth.origin === "https://www.facebook.com" && auth.pathname === "/dialog/oauth" && auth.searchParams.get("client_id") === "test-meta-app"
    && auth.searchParams.get("config_id") === "test-ig-config" && auth.searchParams.get("prompt") === "login" && auth.searchParams.get("response_type") === "code"
    && !auth.searchParams.has("scope") && !auth.searchParams.has("code_challenge") && /\/api\/integrations\/oauth\/callback$/.test(auth.searchParams.get("redirect_uri")),
  "Connect Instagram opens Meta's login with the Unified login configuration (Instagram or Facebook), no scope or PKCE", auth.toString());

  let res = await fetch(`${B}/api/integrations/oauth/callback?code=good-code&state=${auth.searchParams.get("state")}`, { redirect: "manual" });
  ok(res.status === 302 && res.headers.get("location") === "/app/settings?tab=messaging&provider=instagram_login&result=connected", "back to Settings → Messaging, connected", res.headers.get("location"));
  const tokenCall = calls.find((c) => c.path === "/oauth/access_token");
  ok(tokenCall?.body.client_id === "test-meta-app" && tokenCall.body.client_secret === META_SECRET && !("code_verifier" in tokenCall.body), "the code is swapped with the Meta app's ID and secret", tokenCall?.body);
  const CONN = one(`SELECT id FROM integration_connections WHERE user_id = '${A}' AND provider = 'instagram_login'`);
  ok(one(`SELECT external_account_id || '|' || account_label || '|' || (token_expires_at IS NULL) FROM integration_connections WHERE id = '${CONN}'`) === "BIZ-1|@palmhomes, @palmvillas (Instagram)|true",
    "the connection is the business (its token doesn't expire), labelled with its Instagram accounts");
  ok([IGID, IGID2].every((ig) => calls.some((c) => c.path === `/${ig}/subscribed_apps` && c.method === "POST" && c.query.subscribed_fields === "messages" && c.auth === "Bearer suat-1")),
    "each shared account is subscribed to its DMs with the business's token");
  r = await call("GET", "/api/social/instagram-accounts", T);
  ok(r.s === 200 && r.d.data.map((a) => `${a.username}:${a.messagingEnabled}`).join() === "palmhomes:true,palmvillas:true", "Settings → Messaging lists both accounts with DMs on", r.d.data);
  res = await fetch(`${B}/api/integrations/oauth/callback?code=good-code&state=nope`, { redirect: "manual" });
  ok(res.status === 302 && /result=error/.test(res.headers.get("location")), "a used or unknown link is refused");
  const ACC = accountRow(IGID);

  // ══ Receive ══
  ok(await dm("Hi, price for a villa?", "mid-1") === 200, "a DM signed with the Meta app's secret is accepted");
  await until(() => inbound("mid-1").startsWith("1|") || null, 15000);
  ok(inbound("mid-1") === `1|${ACC}|`, "it reaches the Inbox as an Instagram conversation, from that account", inbound("mid-1"));
  ok(one(`SELECT display_name FROM global_contacts WHERE id = (SELECT global_contact_id FROM conversations WHERE user_id = '${A}' AND channel = 'instagram')`) === "Sara Khan",
    "the sender becomes a contact with their Instagram name");
  ok(await dm("forged", "mid-x", "wrong-secret") === 403, "a bad signature is refused");

  // The same account also linked to a Facebook Page of this workspace: received once, by the Instagram connection.
  const FB = one(`INSERT INTO integration_connections (user_id, provider, external_account_id, account_label, status, access_token_enc)
    VALUES ('${A}', 'meta_lead_ads', 'fb-e2e', 'Palm (Facebook)', 'connected', '${runHelper("encrypt", ["fb-user"]).value}') RETURNING id`);
  const PAGE = one(`INSERT INTO meta_lead_pages (user_id, connection_id, page_id, page_name, access_token_enc, ig_account_id, ig_username, messaging_enabled)
    VALUES ('${A}', '${FB}', 'pg-1', 'Palm Homes', '${runHelper("encrypt", ["page-token"]).value}', '${IGID}', 'palmhomes', true) RETURNING id`);
  await dm("both ways", "mid-2");
  await until(() => inbound("mid-2").startsWith("1|") || null, 15000);
  ok(inbound("mid-2") === `1|${ACC}|`, "an account also linked to a Facebook Page is received once, by the Instagram connection", inbound("mid-2"));

  // ══ Reply ══
  const CONV = one(`SELECT id FROM conversations WHERE user_id = '${A}' AND channel = 'instagram'`);
  r = await call("POST", `/api/conversations/${CONV}/reply`, T, { text: "Hi Sara! A villa starts at 900 AED a night." });
  const sent = last((c) => c.path === `/${IGID}/messages`);
  ok(r.s === 200 && sent?.auth === "Bearer suat-1" && sent.body.recipient?.id === SENDER && sent.body.message?.text === "Hi Sara! A villa starts at 900 AED a night.",
    "an Inbox reply leaves from the account, with the business's token", { s: r.s, sent });
  ok(one(`SELECT count(*) FROM conversation_messages WHERE conversation_id = '${CONV}' AND direction = 'outbound' AND metadata->>'igAccountRowId' = '${ACC}'`) === "1", "and is stored in the conversation");
  refuseMessages = true;
  r = await call("POST", `/api/conversations/${CONV}/reply`, T, { text: "Are you there?" });
  refuseMessages = false;
  ok(r.s === 409 && /Allow access to messages/.test(r.d.error ?? ""), "Instagram refusing messages says how to allow them", r.d);
  r = await call("GET", "/api/social/instagram-accounts", T);
  ok(/Allow access to messages/.test(r.d.data?.find((a) => a.igUserId === IGID)?.lastError ?? ""), "and shows on the account in Settings → Messaging");

  // ══ Switch ══
  r = await call("PUT", `/api/social/instagram-accounts/${ACC}/messaging`, T, { enabled: false });
  ok(r.s === 200 && last((c) => c.path === `/${IGID}/subscribed_apps`)?.method === "DELETE" && one(`SELECT subscribed FROM instagram_accounts WHERE id = '${ACC}'`) === "f",
    "DMs off: the account is unsubscribed", r.d);
  await dm("while off", "mid-3");
  await until(() => inbound("mid-3").startsWith("1|") || null, 15000);
  ok(inbound("mid-3") === `1||${PAGE}`, "its DMs now go to the Facebook Page linked to the same account (still on), once", inbound("mid-3"));
  r = await call("PUT", `/api/social/instagram-accounts/${ACC}/messaging`, T, { enabled: true });
  ok(r.s === 200 && last((c) => c.path === `/${IGID}/subscribed_apps`)?.method === "POST", "DMs on: subscribed again", r.d);

  // ══ Catch-up ══
  missed = [{ id: "c1", messages: { data: [
    { id: "mid-missed", created_time: new Date(Date.now() - 60_000).toISOString(), from: { id: SENDER, username: "sara.k" }, message: "Did you get my message?" },
    { id: "mid-1", created_time: new Date(Date.now() - 120_000).toISOString(), from: { id: SENDER }, message: "Hi, price for a villa?" },
    { id: "mid-ours", created_time: new Date(Date.now() - 30_000).toISOString(), from: { id: IGID }, message: "our own reply" },
    { id: "mid-old", created_time: new Date(Date.now() - 3 * 86_400_000).toISOString(), from: { id: SENDER }, message: "three days ago" },
  ] } }];
  r = await call("POST", `/api/integrations/connections/${CONN}/sync`, T, {});
  ok(r.s === 200 && inbound("mid-missed") === `1|${ACC}|` && inbound("mid-1").startsWith("1|") && inbound("mid-ours").startsWith("0|") && inbound("mid-old").startsWith("0|"),
    "the sync takes in a DM the webhook didn't deliver (not ones already in, our own, or older than a day)", { s: r.s, d: r.d, missed: inbound("mid-missed") });
  const logsBefore = one(`SELECT count(*) FROM integration_logs WHERE connection_id = '${CONN}'`);
  const listedBefore = calls.filter((c) => c.path === "/me/assigned_instagram_accounts").length;
  r = await call("POST", `/api/integrations/connections/${CONN}/sync`, T, {});
  ok(r.s === 200 && inbound("mid-missed").startsWith("1|"), "and only once", inbound("mid-missed"));
  ok(one(`SELECT count(*) FROM integration_logs WHERE connection_id = '${CONN}'`) === logsBefore
    && calls.filter((c) => c.path === "/me/assigned_instagram_accounts").length === listedBefore,
  "a minute's sync that finds nothing isn't logged, and doesn't re-read the accounts (that's every 30 minutes)");
  ok(one(`SELECT next_sync_at < now() + interval '70 seconds' FROM integration_connections WHERE id = '${CONN}'`) === "t", "the next check is within a minute");
  r = await call("POST", `/api/integrations/connections/${CONN}/sync`, T, { mode: "full" });
  ok(r.s === 200 && calls.filter((c) => c.path === "/me/assigned_instagram_accounts").length === listedBefore + 1, "a full sync re-reads the accounts", r.d);

  // ══ Messenger is unchanged ══
  const fbBody = JSON.stringify({ object: "page", entry: [{ id: "pg-1", time: Date.now(), messaging: [{ sender: { id: "PSID-omar" }, recipient: { id: "pg-1" }, timestamp: Date.now(), message: { mid: "fb-mid-1", text: "Hello on Messenger" } }] }] });
  res = await fetch(`${B}/api/webhooks/messaging/meta`, { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Signature-256": signed(fbBody, META_SECRET) }, body: fbBody });
  const MSN = await until(() => one(`SELECT conversation_id FROM conversation_messages WHERE user_id = '${A}' AND source_type = 'messenger_message' AND metadata->>'pageRowId' = '${PAGE}' LIMIT 1`) || null, 15000);
  ok(res.status === 200 && MSN, "a Messenger DM still arrives through its Facebook Page", res.status);
  r = await call("POST", `/api/conversations/${MSN}/reply`, T, { text: "Hi Omar!" });
  const fbSent = last((c) => c.path === "/pg-1/messages");
  ok(r.s === 200 && fbSent && JSON.parse(fbSent.query.recipient).id === "PSID-omar" && JSON.parse(fbSent.query.message).text === "Hi Omar!", "and its reply still leaves through the page", { s: r.s, fbSent });

  // ══ Access removed ══
  revoked = true;
  r = await call("PUT", `/api/social/instagram-accounts/${ACC}/messaging`, T, { enabled: true });
  revoked = false;
  ok(r.s === 409 && /Connect Instagram again/.test(r.d.error ?? "") && one(`SELECT status FROM integration_connections WHERE id = '${CONN}'`) === "error", "access removed by the business asks to connect again", r.d);
  r = await call("GET", "/api/social/instagram-accounts", T);
  ok(r.d.data?.every((a) => a.needsReconnect === true), "and the accounts show it");

  // ══ Disconnect ══
  sql(`UPDATE integration_connections SET status = 'connected' WHERE id = '${CONN}'`);
  const before = calls.length;
  r = await call("DELETE", `/api/integrations/connections/${CONN}`, T);
  ok(r.s === 200 && [IGID, IGID2].every((ig) => calls.slice(before).some((c) => c.path === `/${ig}/subscribed_apps` && c.method === "DELETE"))
    && one(`SELECT count(*) FROM instagram_accounts WHERE user_id = '${A}'`) === "0", "disconnecting unsubscribes and removes the accounts", r.d);
} catch (e) {
  crashed(e);
} finally {
  dropUsers(EMAIL);
  fake.close();
  finish();
}
