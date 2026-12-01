// A fake HTTP proxy for tests/e2e/browser-proxy-e2e.mjs: asks for a username and password (407 until Chrome sends
// them), forwards plain HTTP and CONNECT tunnels, and records which proxy user every request came through, so the
// suite can tell which client's proxy a session used. It answers CHECK_HOST itself with { ip: CHECK_IP }, standing in
// for the public-address check (PROXY_IP_CHECK_URL=http://ip-check.e2e.test/ in run.sh).
import http from "node:http";
import net from "node:net";

export const PROXY_PORT = 7841;
export const CHECK_HOST = "ip-check.e2e.test";
export const CHECK_IP = "203.0.113.77";

export async function startFakeProxy(users) {
  const seen = []; // { user, host }
  const userOf = (req) => {
    const h = req.headers["proxy-authorization"];
    if (!h?.startsWith("Basic ")) return null;
    const plain = Buffer.from(h.slice(6), "base64").toString();
    const i = plain.indexOf(":");
    const [user, pass] = [plain.slice(0, i), plain.slice(i + 1)];
    return users[user] === pass ? user : null;
  };
  const server = http.createServer((req, res) => {
    const user = userOf(req);
    if (!user) {
      res.writeHead(407, { "Proxy-Authenticate": 'Basic realm="e2e"' });
      return res.end();
    }
    let target;
    try { target = new URL(req.url); } catch { res.writeHead(400); return res.end(); }
    seen.push({ user, host: target.host });
    if (target.hostname === CHECK_HOST) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ip: CHECK_IP }));
    }
    const headers = { ...req.headers, host: target.host };
    delete headers["proxy-authorization"];
    delete headers["proxy-connection"];
    const up = http.request({ host: target.hostname, port: target.port || 80, path: target.pathname + target.search, method: req.method, headers }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.pipe(res);
    });
    up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  server.on("connect", (req, socket, head) => {
    let up = null;
    // Before anything else: a client that drops the connection (e.g. after a 407) must not crash the suite.
    socket.on("error", () => up?.destroy());
    const user = userOf(req);
    if (!user) return socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="e2e"\r\n\r\n');
    seen.push({ user, host: req.url });
    const [host, port] = req.url.split(":");
    up = net.connect(Number(port), host, () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      up.write(head);
      up.pipe(socket);
      socket.pipe(up);
    });
    up.on("error", () => socket.destroy());
  });
  await new Promise((r) => server.listen(PROXY_PORT, r));
  return {
    seen,
    /** Requests that went through this proxy user to the given host (host:port). */
    through: (user, host) => seen.filter((s) => s.user === user && (!host || s.host === host)).length,
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  };
}
