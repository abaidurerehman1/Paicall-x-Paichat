// Browser-session integrations end to end (the way Airbnb connects), against a fake website on this machine:
//   switched off until the admin enables it · the live sign-in window (frames, clicks, typing, keys over the socket)
//   · only the owner can watch or finish their window · "I'm signed in" too early is refused without disturbing the
//   page · a failed sign-in check is reported as a check failure, not "not signed in" · an access quota is reported as a
//   pause, not an immediate retry · the browser can't leave the site's own hosts (this machine's other addresses are
//   refused) · the session is stored encrypted · a check uses the stored cookies · renewed cookies are kept even when
//   the check's work fails · signed out / "confirm it's you" / access quota → Needs attention + notice, with scheduled
//   retries paused for the quota · reconnecting fixes the same connection · cancel · disconnect. Airbnb itself is never opened.
// Needs Chrome (run.sh passes E2E_CHROME as BROWSER_EXECUTABLE_PATH) and the test server's BROWSER_TEST_PROVIDER_URL.
import { WebSocket } from "ws";
import { EMAIL_BOX, OUTSIDE_LINK, startFakeSignInSite } from "./helpers/fake-signin-site.mjs";
import { B, call, crashed, dropUsers, finish, login, makeUser, ok, one, sleep, sql, until } from "./lib.mjs";

const A_EMAIL = "e2e-bs-a@local.test", B_EMAIL = "e2e-bs-b@local.test", PW = "Session12345";
const A = makeUser(A_EMAIL, PW);
makeUser(B_EMAIL, PW, { name: "Other" });
const I = "/api/integrations";

const site = await startFakeSignInSite();
// The tests assert Airbnb is off by default. A developer may have enabled it locally, so park that setting for the
// run and put it back afterwards; the test server shares this database with the normal app.
const airbnbEnabledBefore = one(`SELECT enabled FROM integrations WHERE provider = 'airbnb'`);
sql(`INSERT INTO integrations (provider, enabled) VALUES ('airbnb', false) ON CONFLICT (provider) DO UPDATE SET enabled = false`);

// ── The live window's socket ──
function watch(token, sessionId) {
  const ws = new WebSocket(`${B.replace(/^http/, "ws")}/ws/integrations/live-login?token=${encodeURIComponent(token)}&session=${encodeURIComponent(sessionId)}`);
  const w = { ws, frames: 0, lastFrame: null, notices: [], closed: null, open: new Promise((r) => ws.on("open", r)) };
  ws.on("message", (raw) => {
    const m = JSON.parse(String(raw));
    if (m.type === "frame") { w.frames++; w.lastFrame = m; }
    else if (m.type === "notice") w.notices.push(m.message);
    else if (m.type === "closed") w.closed = m.reason;
  });
  ws.on("close", () => { w.closed ??= "socket closed"; });
  w.send = (m) => ws.send(JSON.stringify(m));
  return w;
}
const connOf = () => one(`SELECT id || '|' || status || '|' || coalesce(external_account_id,'') || '|' || coalesce(last_error,'') FROM integration_connections WHERE user_id = '${A}' AND provider = 'test_browser' ORDER BY connected_at DESC LIMIT 1`).split("|");

async function signIn(TA) {
  const sessionsBefore = site.sessions.size;
  const r = await call("POST", `${I}/test_browser/live-login`, TA);
  const w = watch(TA, r.d.data?.sessionId);
  await w.open;
  await until(() => w.frames > 0, 20000);
  w.send({ type: "click", ...EMAIL_BOX });
  w.send({ type: "type", text: "host@test" });
  w.send({ type: "key", key: "Enter" });
  await until(() => site.sessions.size > sessionsBefore, 15000);
  return { r, w, finish: () => call("POST", `${I}/live-login/${r.d.data.sessionId}/finish`, TA) };
}

try {
  const TA = await login(A_EMAIL, PW), TB = await login(B_EMAIL, PW);
  let r;
  sql(`DELETE FROM integrations WHERE provider = 'test_browser'`);

  // ══ Off until the admin switches it on ══
  r = await call("GET", I, TA);
  const listed = (id) => r.d.data?.providers?.find((p) => p.id === id);
  ok(listed("test_browser")?.auth === "browser" && listed("test_browser")?.available === false, "a browser-session provider is listed, switched off by default", listed("test_browser"));
  ok(listed("airbnb")?.auth === "browser" && listed("airbnb")?.available === false, "Airbnb is listed as a browser sign-in, off by default", listed("airbnb"));
  r = await call("POST", `${I}/test_browser/live-login`, TA);
  ok(r.s === 403 && r.d.code === "PROVIDER_DISABLED", "no sign-in window while it's off", r.d);
  r = await call("POST", `${I}/airbnb/live-login`, TA);
  ok(r.s === 403, "nor for Airbnb (nothing opens airbnb.com in these tests)", r.d);
  r = await call("POST", `${I}/test_browser/connect`, TA);
  ok(r.s === 400 && r.d.code === "USE_BROWSER", "the OAuth connect route points to the sign-in window", r.d);
  sql(`INSERT INTO integrations (provider, enabled) VALUES ('test_browser', true) ON CONFLICT (provider) DO UPDATE SET enabled = true`);
  ok((await call("GET", I, TA)).d.data.providers.find((p) => p.id === "test_browser")?.available === true, "the admin switches it on");

  // ══ The live window ══
  r = await call("POST", `${I}/test_browser/live-login`, TA);
  const S1 = r.d.data?.sessionId;
  ok(r.s === 201 && S1 && r.d.data.width === 1280 && r.d.data.instructions, "a sign-in window opens", r.d);
  const wb = watch(TB, S1);
  await until(() => wb.closed, 5000);
  ok(wb.closed && wb.frames === 0, "another account can't watch it", wb.closed);
  r = await call("POST", `${I}/live-login/${S1}/finish`, TB);
  ok(r.s === 404, "nor finish it", r.d);
  await call("DELETE", `${I}/live-login/${S1}`, TB);
  const w1 = watch(TA, S1);
  await w1.open;
  await until(() => w1.frames > 0, 20000);
  ok(w1.frames > 0 && w1.lastFrame.data.startsWith("/9j/"), "the owner sees the sign-in page (another account's cancel did nothing)", w1.closed);

  r = await call("POST", `${I}/live-login/${S1}/finish`, TA);
  ok(r.s === 200 && r.d.data?.connected === false && /not signed in/i.test(r.d.data.message), "\"I'm signed in\" before signing in is refused with a clear message", r.d);
  ok(!w1.closed, "and the window stays open");

  // The fence: a link and a picture pointing at another address on this machine.
  w1.send({ type: "click", ...OUTSIDE_LINK });
  await sleep(2000);
  ok(site.outsideHits === 0, "the browser never reaches this machine's other addresses (link and picture refused)", site.outsideHits);
  ok(w1.notices.some((n) => n.includes("127.0.0.1 was not opened")), "the owner is told the page didn't open (and stays on the sign-in page)", w1.notices);
  for (const bad of [{ type: "navigate", url: "http://127.0.0.1:7816" }, { type: "click", x: 5, y: 5 }, { type: "key", key: "F12" }]) w1.send(bad);
  await sleep(500);
  ok(!w1.closed && site.outsideHits === 0, "unsupported input is ignored");

  w1.send({ type: "click", ...EMAIL_BOX });
  w1.send({ type: "type", text: "host@test" });
  w1.send({ type: "key", key: "Enter" });
  await until(() => site.sessions.size > 0, 15000);
  ok(site.sessions.size === 1, "clicking, typing and Enter in the window sign in on the site");

  site.mode = "check_error";
  r = await call("POST", `${I}/live-login/${S1}/finish`, TA);
  ok(r.s === 200 && r.d.data?.connected === false && /couldn't check/i.test(r.d.data.message ?? "") && !/not signed in/i.test(r.d.data.message ?? ""),
    "a failed sign-in check is reported as a check failure, not 'not signed in'", r.d);
  ok(!w1.closed, "and the window stays open to retry");

  site.mode = "quota";
  r = await call("POST", `${I}/live-login/${S1}/finish`, TA);
  ok(r.s === 200 && r.d.data?.connected === false && /access quota/i.test(r.d.data.message ?? "") && !/try again in a moment/i.test(r.d.data.message ?? ""),
    "an access quota during sign-in is a paused hard stop, not an immediate retry", r.d);
  ok(!w1.closed, "and the window stays open until the limit is lifted");

  site.mode = "normal";

  r = await call("POST", `${I}/live-login/${S1}/finish`, TA);
  ok(r.s === 201 && r.d.data?.connected === true, "\"I'm signed in\" connects the account", r.d);
  await until(() => w1.closed, 5000);
  ok(w1.closed === "finished", "and the window closes", w1.closed);
  let [CONN, status, account] = connOf();
  ok(status === "connected" && account === "host-42", "the connection is the site's account host-42", connOf());
  const sid = [...site.sessions.keys()][0];
  const stored = one(`SELECT access_token_enc FROM integration_connections WHERE id = '${CONN}'`);
  ok(stored && !stored.includes(sid) && !stored.includes("host-42"), "the session is stored encrypted (the cookie isn't readable in the database)");

  // ══ Checks ══
  const checksBefore = site.accountChecks;
  r = await call("POST", `${I}/connections/${CONN}/sync`, TA, { mode: "incremental" });
  ok(r.s === 200 && r.d.data?.ok !== false, "a check with the stored session works", r.d);
  ok(site.accountChecks > checksBefore, "it used the stored cookies on the site");
  ok(one(`SELECT access_token_enc FROM integration_connections WHERE id = '${CONN}'`) !== stored, "the session is stored again after the check (cookies renewed)");

  site.sessions.clear(); // the site signs everyone out
  r = await call("POST", `${I}/connections/${CONN}/sync`, TA, { mode: "incremental" });
  [, status, , ] = connOf();
  ok(r.s !== 200 && status === "error" && /signed this session out/.test(connOf()[3]), "signed out by the site → Needs attention with the reason", connOf());
  ok(one(`SELECT count(*) FROM notifications WHERE user_id = '${A}' AND type = 'integration_error'`) !== "0", "and the owner is told");

  // ══ Reconnect ══
  const again = await signIn(TA);
  r = await again.finish();
  ok(r.s === 201 && r.d.data?.connected === true, "reconnecting in the window works", r.d);
  ok(connOf()[0] === CONN && connOf()[1] === "connected", "the same connection is healthy again", connOf());
  ok(one(`SELECT count(*) FROM integration_connections WHERE user_id = '${A}' AND provider = 'test_browser'`) === "1", "no duplicate connection");

  // ══ Renewed cookies survive a failed check ══
  const beforeFailedWork = one(`SELECT access_token_enc FROM integration_connections WHERE id = '${CONN}'`);
  site.mode = "fail_work"; // identify() succeeds and renews the cookie; the check's work then throws
  r = await call("POST", `${I}/connections/${CONN}/sync`, TA, { mode: "incremental" });
  ok(r.s !== 200, "a check whose work fails is reported as a failed sync", r.d);
  ok(one(`SELECT access_token_enc FROM integration_connections WHERE id = '${CONN}'`) !== beforeFailedWork,
    "the renewed cookies are stored even though the check failed", r.d);
  site.mode = "normal";
  r = await call("POST", `${I}/connections/${CONN}/sync`, TA, { mode: "incremental" });
  ok(r.s === 200 && r.d.data?.ok !== false, "and the next normal check succeeds", r.d);

  const noticesBeforeQuota = Number(one(`SELECT count(*) FROM notifications WHERE user_id = '${A}' AND type = 'integration_error'`));
  site.mode = "quota"; // Airbnb-style access restriction: a hard stop, not another backoff
  r = await call("POST", `${I}/connections/${CONN}/sync`, TA, { mode: "incremental" });
  ok(r.s !== 200 && connOf()[1] === "error" && /access quota/i.test(connOf()[3]),
    "an access quota → Needs attention with the quota reason", connOf());
  ok(one(`SELECT coalesce(next_sync_at::text,'') FROM integration_connections WHERE id = '${CONN}'`) === "",
    "and scheduled retries are paused (next_sync_at cleared)", connOf());
  ok(Number(one(`SELECT count(*) FROM notifications WHERE user_id = '${A}' AND type = 'integration_error'`)) > noticesBeforeQuota,
    "and the owner is told once");

  site.mode = "normal";
  const afterQuota = await signIn(TA);
  r = await afterQuota.finish();
  ok(r.s === 201 && r.d.data?.connected === true && connOf()[1] === "connected",
    "reconnecting after the quota is lifted makes the same connection healthy again", r.d);

  site.mode = "verify"; // the site asks to confirm it's them
  r = await call("POST", `${I}/connections/${CONN}/sync`, TA, { mode: "incremental" });
  ok(connOf()[1] === "error" && /confirm it's you/.test(connOf()[3]), "a \"confirm it's you\" check → Needs attention, nothing tried on its own", connOf());
  site.mode = "normal";

  // ══ Cancel ══
  r = await call("POST", `${I}/test_browser/live-login`, TA);
  const w3 = watch(TA, r.d.data?.sessionId);
  await w3.open;
  await until(() => w3.frames > 0, 20000);
  r = await call("DELETE", `${I}/live-login/${r.d.data.sessionId}`, TA);
  await until(() => w3.closed, 5000);
  ok(r.s === 200 && w3.closed === "cancelled", "Cancel closes the window and stores nothing", w3.closed);

  // ══ Disconnect ══
  r = await call("DELETE", `${I}/connections/${CONN}`, TA);
  ok(r.s === 200 && connOf()[1] === "disconnected" && one(`SELECT coalesce(access_token_enc,'') FROM integration_connections WHERE id = '${CONN}'`) === "", "disconnecting deletes the stored session", r.d);
} catch (e) {
  crashed(e);
} finally {
  sql(`DELETE FROM integrations WHERE provider = 'test_browser'`);
  if (airbnbEnabledBefore === "") sql(`DELETE FROM integrations WHERE provider = 'airbnb'`);
  else sql(`UPDATE integrations SET enabled = ${airbnbEnabledBefore === "t" ? "true" : "false"} WHERE provider = 'airbnb'`);
  dropUsers(A_EMAIL, B_EMAIL);
  site.close();
  finish();
}
