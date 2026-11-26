// A fake website to sign in to, for the browser-session suites (the test server's BROWSER_TEST_PROVIDER_URL,
// server/integrations/providers/test-browser-provider.ts), and an "outside" address on this machine the browser must
// never reach.
//   /login    an email box filling the window's top-left (0–640 × 0–80 px); "host@test" + Enter signs in (cookie sid).
//             Lower down (y 400–500 px) a link to the outside address; the page also asks it for a picture.
//   /account  signed in: <div data-account="host-42">; signed out: → /login; mode "verify": → /verify
//             mode "check_error": 500; mode "quota": access-quota page; mode "fail_work": also renders <div data-work-fail>.
//             Each successful check renews the sid cookie so tests can tell whether a renewed session was stored.
import http from "node:http";

export const SITE_PORT = 7815, OUTSIDE_PORT = 7816;
/** The live window's size (server/integrations/browser/chrome.ts VIEWPORT) and the boxes on /login, as fractions. */
export const EMAIL_BOX = { x: 320 / 1280, y: 40 / 800 };
export const OUTSIDE_LINK = { x: 320 / 1280, y: 450 / 800 };

export async function startFakeSignInSite() {
  const site = { sessions: new Map(), mode: "normal", accountChecks: 0, outsideHits: 0 };
  const cookieOf = (req) => /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
  const page = (body) => `<!doctype html><html><body style="margin:0;font:16px sans-serif">${body}</body></html>`;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://localhost:${SITE_PORT}`);
    const html = (body, headers = {}) => { res.writeHead(200, { "content-type": "text/html", ...headers }); res.end(page(body)); };
    const go = (to, headers = {}) => { res.writeHead(302, { location: to, ...headers }); res.end(); };
    if (url.pathname === "/login" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        if (new URLSearchParams(raw).get("email") !== "host@test") return html(`<p id="error">Unknown account</p>`);
        const sid = `sid-${Math.random().toString(36).slice(2)}`;
        site.sessions.set(sid, "host-42");
        go("/account", { "set-cookie": `sid=${sid}; Path=/; HttpOnly` });
      });
      return;
    }
    if (url.pathname === "/login") {
      return html(
        `<form method="post" action="/login"><input id="email" name="email" autocomplete="off" style="position:absolute;left:0;top:0;width:640px;height:80px;font-size:24px"></form>` +
        `<a id="away" href="http://127.0.0.1:${OUTSIDE_PORT}/away" style="position:absolute;left:0;top:400px;width:640px;height:100px;display:block;background:#eee">Leave</a>` +
        `<img src="http://127.0.0.1:${OUTSIDE_PORT}/pixel.png" alt="">`,
      );
    }
    if (url.pathname === "/account") {
      const oldSid = cookieOf(req);
      const account = site.sessions.get(oldSid);
      if (!account) return go("/login");
      site.accountChecks++;
      if (site.mode === "check_error") { res.writeHead(500); res.end("check failed"); return; }
      if (site.mode === "quota") return html(`<p id="quota">You have reached your access quota. Please contact the test site support if you continue to receive this error.</p>`);
      if (site.mode === "verify") return go("/verify");
      const sid = `sid-${Math.random().toString(36).slice(2)}`;
      site.sessions.delete(oldSid);
      site.sessions.set(sid, account);
      const workFail = site.mode === "fail_work" ? `<div data-work-fail></div>` : "";
      return html(`<div data-account="${account}">Signed in as ${account}</div>${workFail}`, { "set-cookie": `sid=${sid}; Path=/; HttpOnly` });
    }
    if (url.pathname === "/verify") return html(`<p>Confirm it's you</p>`);
    res.writeHead(404);
    res.end();
  });
  const outside = http.createServer((req, res) => { site.outsideHits++; res.writeHead(200); res.end("outside"); });
  await new Promise((r) => server.listen(SITE_PORT, r));
  await new Promise((r) => outside.listen(OUTSIDE_PORT, "127.0.0.1", r));
  site.close = () => { server.close(); outside.close(); };
  return site;
}
