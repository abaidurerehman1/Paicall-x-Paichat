// The proxy pool for browser-session integrations (Admin → Integrations), end to end, with the test browser provider
// and a fake sign-in site: the admin adds proxies (passwords encrypted, never sent back, bad addresses refused) and
// checks them · a client's first sign-in takes a free proxy, in their country first · sign-in and syncs really go
// through that client's proxy, with its password · each client gets their own · when the pool is full a new client
// can't connect (clear reason) · an assigned proxy can't be removed · the admin frees and assigns · a reconnect keeps
// the same proxy. Uses a fake proxy on 7841 (helpers/fake-proxy.mjs); nothing leaves this machine.
import { WebSocket } from "ws";
import { EMAIL_BOX, SITE_PORT, startFakeSignInSite } from "./helpers/fake-signin-site.mjs";
import { CHECK_IP, PROXY_PORT, startFakeProxy } from "./helpers/fake-proxy.mjs";
import { B, call, crashed, dropUsers, finish, login, makeUser, ok, one, sql, until } from "./lib.mjs";

const EMAILS = ["e2e-px-admin@local.test", "e2e-px-a@local.test", "e2e-px-b@local.test", "e2e-px-c@local.test"];
const PW = "Proxies12345";
const [ADMIN, A, Bu, C] = EMAILS.map((e) => makeUser(e, PW));
sql(`UPDATE users SET role = 'admin' WHERE id = '${ADMIN}'`);
sql(`UPDATE users SET billing_country = 'AE' WHERE id = '${A}'`);
const I = "/api/integrations", AP = "/api/admin/integrations/proxies";
const SITE = `localhost:${SITE_PORT}`;

// The pool is shared by everyone on this database: the suite only runs on an empty one, so it never hands a real
// proxy to a test account (nor frees one).
const othersInPool = one(`SELECT count(*) FROM browser_proxies WHERE host <> '127.0.0.1' OR port <> ${PROXY_PORT}`);
if (othersInPool !== "0") {
  console.log(`SKIP: browser_proxies has ${othersInPool} proxies that aren't this suite's; run on a database whose pool is empty.`);
  dropUsers(...EMAILS);
  process.exit(1);
}
sql(`DELETE FROM browser_proxies`);
// Whatever happens (even a crash), the suite's proxies leave the pool: left behind, every account other suites create
// would be given one of them.
const removeOurProxies = () => sql(`DELETE FROM browser_proxies WHERE host = '127.0.0.1' AND port = ${PROXY_PORT}`);
process.on("exit", removeOurProxies);

const site = await startFakeSignInSite();
const fake = await startFakeProxy({ "e2e-ae": "ae-secret-pass", "e2e-any": "any-secret-pass" });
const testBrowserBefore = one(`SELECT enabled FROM integrations WHERE provider = 'test_browser'`);
sql(`INSERT INTO integrations (provider, enabled) VALUES ('test_browser', true) ON CONFLICT (provider) DO UPDATE SET enabled = true`);

function watch(token, sessionId) {
  const ws = new WebSocket(`${B.replace(/^http/, "ws")}/ws/integrations/live-login?token=${encodeURIComponent(token)}&session=${encodeURIComponent(sessionId)}`);
  const w = { frames: 0, closed: null, open: new Promise((r) => ws.on("open", r)) };
  ws.on("error", () => { w.closed ??= "socket error"; });
  ws.on("message", (raw) => { const m = JSON.parse(String(raw)); if (m.type === "frame") w.frames++; else if (m.type === "closed") w.closed = m.reason; });
  w.send = (m) => ws.send(JSON.stringify(m));
  w.close = () => ws.close();
  return w;
}
/** Opens the sign-in window; signs in on the fake site when asked. */
async function openWindow(token, { signIn = false } = {}) {
  const r = await call("POST", `${I}/test_browser/live-login`, token);
  if (r.s !== 201) return { r };
  const w = watch(token, r.d.data.sessionId);
  await w.open;
  await until(() => w.frames > 0, 20000);
  if (signIn) {
    const before = site.sessions.size;
    w.send({ type: "click", ...EMAIL_BOX });
    w.send({ type: "type", text: "host@test" });
    w.send({ type: "key", key: "Enter" });
    await until(() => site.sessions.size > before, 15000);
  }
  return {
    r, w,
    finish: () => call("POST", `${I}/live-login/${r.d.data.sessionId}/finish`, token),
    cancel: async () => { await call("DELETE", `${I}/live-login/${r.d.data.sessionId}`, token); w.close(); },
  };
}
const assignedTo = (id) => one(`SELECT coalesce(u.email, '') FROM browser_proxies bp LEFT JOIN users u ON u.id = bp.user_id WHERE bp.id = '${id}'`);

try {
  const [TADMIN, TA, TB, TC] = await Promise.all(EMAILS.map((e) => login(e, PW)));
  let r;

  // ══ The admin's pool ══
  r = await call("GET", AP, TA);
  ok(r.s === 401 || r.s === 403, "a client can't see the proxy pool", r.s);
  r = await call("POST", AP, TADMIN, { address: `127.0.0.1:${PROXY_PORT}:e2e-any:any-secret-pass`, label: "Anywhere 1" });
  const ANY = r.d.data?.id;
  ok(r.s === 201 && ANY && r.d.data.hasPassword && !JSON.stringify(r.d).includes("any-secret-pass"), "the admin adds a proxy; its password is never sent back", r.d);
  r = await call("POST", AP, TADMIN, { address: `http://e2e-ae:ae-secret-pass@127.0.0.1:${PROXY_PORT}`, label: "Dubai 1", country: "ae" });
  const AE = r.d.data?.id;
  ok(r.s === 201 && r.d.data?.country === "AE", "a proxy can be given as a URL, with its country", r.d);
  ok(!one(`SELECT password_enc FROM browser_proxies WHERE id = '${AE}'`).includes("ae-secret-pass"), "the password is stored encrypted");
  for (const [body, why] of [[{ address: "not a proxy" }, "a bad address"], [{ address: `127.0.0.1:${PROXY_PORT}:e2e-ae:ae-secret-pass` }, "the same proxy twice"],
    [{ address: "127.0.0.1:9:u:p", country: "UAE" }, "a country that isn't a 2-letter code"]]) {
    r = await call("POST", AP, TADMIN, body);
    ok(r.s >= 400 && r.s < 500 && !JSON.stringify(r.d).includes("ae-secret-pass"), `${why} is refused, with a reason`, r.d);
  }
  r = await call("POST", `${AP}/${AE}/check`, TADMIN);
  ok(r.s === 200 && r.d.data?.lastCheck?.ip === CHECK_IP && fake.through("e2e-ae") > 0, "Check shows the address the world sees through the proxy (Chrome, through it, with its password)", r.d.data?.lastCheck);

  // ══ A client's first sign-in takes a proxy, in their country first, and everything goes through it ══
  const viaAe = fake.through("e2e-ae", SITE);
  let win = await openWindow(TA, { signIn: true });
  ok(win.r.s === 201, "client A's sign-in window opens", win.r.d);
  ok(assignedTo(AE) === EMAILS[1], "A (billing country AE) is given the Dubai proxy, not the first free one", assignedTo(AE));
  ok(fake.through("e2e-ae", SITE) > viaAe && fake.through("e2e-any", SITE) === 0, "the sign-in page loads through A's proxy, signed in to it with its password");
  r = await win.finish();
  ok(r.s === 201 && r.d.data?.connected === true, "A connects", r.d);
  const CONN = one(`SELECT id FROM integration_connections WHERE user_id = '${A}' AND provider = 'test_browser'`);
  const beforeSync = fake.through("e2e-ae", SITE);
  r = await call("POST", `${I}/connections/${CONN}/sync`, TA, { mode: "incremental" });
  ok(r.s === 200 && fake.through("e2e-ae", SITE) > beforeSync && fake.through("e2e-any", SITE) === 0, "A's sync goes through A's proxy too", { s: r.s, d: r.d });

  // ══ Each client their own; a full pool stops a new client, with the reason ══
  win = await openWindow(TB);
  ok(win.r.s === 201 && assignedTo(ANY) === EMAILS[2], "client B is given the other proxy", assignedTo(ANY));
  await win.cancel();
  ok(assignedTo(ANY) === EMAILS[2], "closing the window keeps B's proxy for B (the next try uses the same address)");
  r = await call("POST", `${I}/test_browser/live-login`, TC);
  ok(r.s === 503 && /no connection address is free/i.test(r.d.error ?? ""), "with no proxy free, client C can't connect, and is told why", r.d);
  r = await call("GET", AP, TADMIN);
  ok(r.s === 200 && r.d.data.every((p) => p.assigned) && r.d.data.find((p) => p.id === AE)?.assigned?.connectionStatus === "connected",
    "the admin sees who uses each proxy and whether that connection works", r.d.data?.map((p) => p.assigned));

  // ══ The admin frees, assigns, can't remove an assigned proxy ══
  r = await call("DELETE", `${AP}/${AE}`, TADMIN);
  ok(r.s === 409, "a proxy in use can't be removed (it would change that client's address)", r.d);
  r = await call("POST", `${AP}/${ANY}/assign`, TADMIN, { email: EMAILS[3], provider: "test_browser" });
  ok(r.s === 409, "a proxy in use can't be given to another client before it is freed", r.d);
  r = await call("POST", `${AP}/${ANY}/unassign`, TADMIN);
  ok(r.s === 200 && !r.d.data?.assigned, "the admin frees B's proxy", r.d);
  r = await call("POST", `${AP}/${ANY}/assign`, TADMIN, { email: EMAILS[3], provider: "test_browser" });
  ok(r.s === 200 && assignedTo(ANY) === EMAILS[3], "and gives it to C by email", r.d);
  r = await call("POST", `${AP}/${ANY}/assign`, TADMIN, { email: "nobody@local.test", provider: "test_browser" });
  ok(r.s === 404, "assigning to an unknown email is refused", r.d);
  win = await openWindow(TC);
  ok(win.r.s === 201, "C can connect now, through the proxy assigned to them", win.r.d);
  await win.cancel();

  // ══ A reconnect keeps the same address ══
  r = await call("DELETE", `${I}/connections/${CONN}`, TA);
  ok(r.s === 200, "A disconnects", r.d);
  ok(assignedTo(AE) === EMAILS[1], "A keeps their proxy after disconnecting");
  const viaAeAgain = fake.through("e2e-ae", SITE);
  win = await openWindow(TA, { signIn: true });
  r = await win.finish();
  ok(r.s === 201 && fake.through("e2e-ae", SITE) > viaAeAgain && assignedTo(AE) === EMAILS[1], "A reconnects through the same proxy", r.d);

  // ══ Freed proxies can be removed; a deleted client's proxy returns to the pool ══
  dropUsers(EMAILS[3]);
  ok(assignedTo(ANY) === "", "a deleted client's proxy is free again");
  r = await call("DELETE", `${AP}/${ANY}`, TADMIN);
  ok(r.s === 200 && one(`SELECT count(*) FROM browser_proxies WHERE id = '${ANY}'`) === "0", "a free proxy can be removed", r.d);
} catch (e) {
  crashed(e);
} finally {
  removeOurProxies();
  dropUsers(...EMAILS);
  if (testBrowserBefore === "") sql(`DELETE FROM integrations WHERE provider = 'test_browser'`);
  else sql(`UPDATE integrations SET enabled = ${testBrowserBefore === "t"} WHERE provider = 'test_browser'`);
  await site.close();
  await fake.close();
  finish();
}
