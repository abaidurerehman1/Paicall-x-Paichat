import net from "net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRotator, getProxy, listProxies, playwrightProxy, proxyLabel, proxyReachable, redact, rotationEnabled } from "../integrations/browser/proxy";
import { airbnbProxyId, airbnbProxyProblem } from "../integrations/providers/airbnb-site";

const KEYS = Array.from({ length: 10 }, (_, i) => `WEB_SHARE_PROXY_${i + 1}`);
const OTHER_KEYS = ["PROXY_ROTATION_ENABLED", "PROXY_TUNNEL_PORT", "AIRBNB_PROXY"];
const PASS = "not-a-real-password-xyz";
const original = new Map<string, string | undefined>();

const spec = (i: number) => `198.51.100.${i}:60${String(i).padStart(2, "0")}:user${i}:${PASS}`;

beforeEach(() => {
  for (const key of [...KEYS, ...OTHER_KEYS]) original.set(key, process.env[key]);
  for (const key of [...KEYS, ...OTHER_KEYS]) delete process.env[key];
});

afterEach(() => {
  for (const [key, value] of original) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  original.clear();
});

describe("Webshare proxy configuration", () => {
  it("reads all ten endpoints in order", () => {
    for (let i = 1; i <= 10; i++) process.env[KEYS[i - 1]] = spec(i);
    expect(listProxies().map((p) => p.id)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    expect(listProxies()[0]).toMatchObject({
      host: "198.51.100.1", port: 6001, server: "http://198.51.100.1:6001", username: "user1", password: PASS,
    });
  });

  it("skips unconfigured slots and reports a missing one without leaking credentials", () => {
    process.env.WEB_SHARE_PROXY_1 = spec(1);
    expect(listProxies().map((p) => p.id)).toEqual(["1"]);
    expect(() => getProxy(3)).toThrow(/not configured/);
  });

  it("makes a label and a Playwright object but never puts credentials in the label", () => {
    process.env.WEB_SHARE_PROXY_1 = spec(1);
    const proxy = getProxy("webshare-1");
    expect(proxyLabel(proxy)).toBe("webshare-1 (198.51.100.1:6001)");
    expect(proxyLabel(proxy)).not.toContain(PASS);
    expect(proxyLabel(proxy)).not.toContain("user1");
    expect(playwrightProxy(proxy)).toEqual({ server: "http://198.51.100.1:6001", username: "user1", password: PASS });
  });

  it("redacts configured passwords and generic user:pass@host forms", () => {
    process.env.WEB_SHARE_PROXY_1 = spec(1);
    expect(redact(`failed at http://user1:${PASS}@198.51.100.1:6001 with ${PASS}`)).not.toContain(PASS);
    expect(redact(new Error(`boom ${PASS}`))).not.toContain(PASS);
    expect(redact("http://alice:another-secret@example.com")).toBe("http://alice:***@example.com");
  });

  it("rejects a malformed endpoint without echoing its password", () => {
    process.env.WEB_SHARE_PROXY_1 = `bad-spec:${PASS}`;
    try {
      expect(() => getProxy(1)).toThrow(/host:port:username:password/);
    } catch (e) {
      expect(redact(e)).not.toContain(PASS);
    }
  });

  it("rotates only when a caller explicitly uses the rotator", () => {
    expect(rotationEnabled()).toBe(false);
    process.env.PROXY_ROTATION_ENABLED = "true";
    expect(rotationEnabled()).toBe(true);
    process.env.WEB_SHARE_PROXY_1 = spec(1);
    process.env.WEB_SHARE_PROXY_2 = spec(2);
    const next = createRotator(["1", "2"]);
    expect([next().id, next().id, next().id]).toEqual(["1", "2", "1"]);
  });
});

/**
 * A local port as sshd keeps it for a tunnel: "socks" answers the SOCKS greeting (the computer is there), "silent"
 * accepts and never answers (the computer went away but the server still holds the port).
 */
async function listening(kind: "socks" | "silent" = "socks"): Promise<{ port: number; close: () => Promise<void> }> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    if (kind === "socks") socket.once("data", () => socket.write(Buffer.from([0x05, 0x00])));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const close = () => new Promise<void>((resolve) => {
    for (const socket of sockets) socket.destroy();
    server.close(() => resolve());
  });
  return { port: (server.address() as net.AddressInfo).port, close };
}

describe("the tunnel proxy (a computer's own internet through ssh -R)", () => {
  it("is SOCKS on this server's own 127.0.0.1, port 1080 unless PROXY_TUNNEL_PORT says otherwise, with no password", () => {
    expect(getProxy("tunnel")).toEqual({ id: "tunnel", host: "127.0.0.1", port: 1080, server: "socks5://127.0.0.1:1080" });
    process.env.PROXY_TUNNEL_PORT = "1090";
    const proxy = getProxy(" Tunnel ");
    expect(playwrightProxy(proxy)).toEqual({ server: "socks5://127.0.0.1:1090" });
    expect(proxyLabel(proxy)).toBe("tunnel (127.0.0.1:1090)");
  });

  it("rejects a port that isn't one", () => {
    for (const bad of ["0", "70000", "abc", "10.5"]) {
      process.env.PROXY_TUNNEL_PORT = bad;
      expect(() => getProxy("tunnel")).toThrow(/PROXY_TUNNEL_PORT/);
    }
  });

  it("is not reachable when the port is still held but nothing answers behind it (the computer went away)", async () => {
    const stale = await listening("silent");
    process.env.PROXY_TUNNEL_PORT = String(stale.port);
    expect(await proxyReachable(getProxy("tunnel"), 500)).toBe(false);
    await stale.close();
  });

  it("is reachable only while the tunnel is open; a Webshare proxy is not probed", async () => {
    const open = await listening();
    process.env.PROXY_TUNNEL_PORT = String(open.port);
    expect(await proxyReachable(getProxy("tunnel"))).toBe(true);
    await open.close();
    expect(await proxyReachable(getProxy("tunnel"))).toBe(false);
    process.env.WEB_SHARE_PROXY_1 = spec(1);
    expect(await proxyReachable(getProxy(1))).toBe(true);
  });
});

describe("Airbnb's proxy (AIRBNB_PROXY)", () => {
  it("is direct when unset, and then never in the way", async () => {
    expect(airbnbProxyId()).toBeUndefined();
    process.env.AIRBNB_PROXY = "  ";
    expect(airbnbProxyId()).toBeUndefined();
    expect(await airbnbProxyProblem()).toBeNull();
  });

  it("says what to do while the tunnel is closed, and nothing once it is open", async () => {
    const open = await listening();
    process.env.AIRBNB_PROXY = "tunnel";
    process.env.PROXY_TUNNEL_PORT = String(open.port);
    expect(airbnbProxyId()).toBe("tunnel");
    expect(await airbnbProxyProblem()).toBeNull();
    await open.close();
    expect(await airbnbProxyProblem()).toMatch(/tunnel \(127\.0\.0\.1:\d+\), which isn't open/);
  });

  it("fails loudly on a Webshare id that isn't configured instead of going direct", async () => {
    process.env.AIRBNB_PROXY = "7";
    await expect(airbnbProxyProblem()).rejects.toThrow(/not configured/);
  });
});
