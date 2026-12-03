import net from "net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  parseProxyAddress, platformProxy, playwrightProxy, proxyLabel, proxyProblem, proxyReachable, redact,
} from "../integrations/browser/proxy";
import { airbnbProxyId } from "../integrations/providers/airbnb-site";

const KEYS = ["PROXY_TUNNEL_PORT", "AIRBNB_PROXY"];
const PASS = "not-a-real-password-xyz";
const ADDRESS = `198.51.100.1:6001:user1:${PASS}`;
const original = new Map<string, string | undefined>();

beforeEach(() => {
  for (const key of KEYS) original.set(key, process.env[key]);
  for (const key of KEYS) delete process.env[key];
});

afterEach(() => {
  for (const [key, value] of original) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  original.clear();
});

describe("the platform proxy (a provider's address in AIRBNB_PROXY)", () => {
  it("reads host:port:username:password into a proxy Playwright can use", () => {
    process.env.AIRBNB_PROXY = ` ${ADDRESS} `;
    const proxy = platformProxy(airbnbProxyId()!);
    expect(proxy).toEqual({
      id: "platform", name: "platform", host: "198.51.100.1", port: 6001, server: "http://198.51.100.1:6001", username: "user1", password: PASS,
    });
    expect(playwrightProxy(proxy)).toEqual({ server: "http://198.51.100.1:6001", bypass: "<-loopback>", username: "user1", password: PASS });
  });

  it("never puts credentials in the label", () => {
    const label = proxyLabel(platformProxy(ADDRESS));
    expect(label).toBe("platform (198.51.100.1:6001)");
    expect(label).not.toContain(PASS);
    expect(label).not.toContain("user1");
  });

  it("takes an address without a password, and socks5 only without one", () => {
    expect(platformProxy("203.0.113.9:8080")).toEqual({ id: "platform", name: "platform", host: "203.0.113.9", port: 8080, server: "http://203.0.113.9:8080" });
    expect(platformProxy("socks5://203.0.113.9:1080").server).toBe("socks5://203.0.113.9:1080");
  });

  it("redacts the platform proxy's password and generic user:pass@host forms", () => {
    process.env.AIRBNB_PROXY = ADDRESS;
    expect(redact(`failed at http://user1:${PASS}@198.51.100.1:6001 with ${PASS}`)).not.toContain(PASS);
    expect(redact(new Error(`boom ${PASS}`))).not.toContain(PASS);
    expect(redact("http://alice:another-secret@example.com")).toBe("http://alice:***@example.com");
  });

  it("fails loudly on a setting it can't read instead of going direct, without echoing a password", () => {
    for (const bad of ["7", `bad-host!:6001:user1:${PASS}`, `198.51.100.1:port:user1:${PASS}`]) {
      let message = "";
      try { platformProxy(bad); } catch (e) { message = String(e); }
      expect(message).toMatch(/platform proxy setting can't be used/);
      expect(message).not.toContain(PASS);
    }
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
    expect(platformProxy("tunnel")).toEqual({ id: "tunnel", name: "tunnel", host: "127.0.0.1", port: 1080, server: "socks5://127.0.0.1:1080" });
    process.env.PROXY_TUNNEL_PORT = "1090";
    const proxy = platformProxy(" Tunnel ");
    expect(playwrightProxy(proxy)).toEqual({ server: "socks5://127.0.0.1:1090", bypass: "<-loopback>" });
    expect(proxyLabel(proxy)).toBe("tunnel (127.0.0.1:1090)");
  });

  it("rejects a port that isn't one", () => {
    for (const bad of ["0", "70000", "abc", "10.5"]) {
      process.env.PROXY_TUNNEL_PORT = bad;
      expect(() => platformProxy("tunnel")).toThrow(/PROXY_TUNNEL_PORT/);
    }
  });

  it("is not reachable when the port is still held but nothing answers behind it (the computer went away)", async () => {
    const stale = await listening("silent");
    process.env.PROXY_TUNNEL_PORT = String(stale.port);
    expect(await proxyReachable(platformProxy("tunnel"), 500)).toBe(false);
    await stale.close();
  });

  it("is reachable only while the tunnel is open; a provider's proxy is not probed", async () => {
    const open = await listening();
    process.env.PROXY_TUNNEL_PORT = String(open.port);
    expect(await proxyReachable(platformProxy("tunnel"))).toBe(true);
    await open.close();
    expect(await proxyReachable(platformProxy("tunnel"))).toBe(false);
    expect(await proxyReachable(platformProxy(ADDRESS))).toBe(true);
  });
});

describe("whether a session's proxy can be used now", () => {
  it("no proxy (direct) is never in the way; AIRBNB_PROXY empty means direct", async () => {
    expect(await proxyProblem(null)).toBeNull();
    process.env.AIRBNB_PROXY = "  ";
    expect(airbnbProxyId()).toBeUndefined();
  });

  it("says what to do while the tunnel is closed, and nothing once it is open", async () => {
    const open = await listening();
    process.env.PROXY_TUNNEL_PORT = String(open.port);
    expect(await proxyProblem(platformProxy("tunnel"))).toBeNull();
    await open.close();
    expect(await proxyProblem(platformProxy("tunnel"))).toMatch(/tunnel \(127\.0\.0\.1:\d+\), which isn't open/);
  });
});

describe("a proxy address as providers hand it out (the admin's pool)", () => {
  it("reads host:port:username:password, with a password that contains ':'", () => {
    expect(parseProxyAddress(" Gate.Example.com:10001:user-1:pa:ss ")).toEqual({ protocol: "http", host: "gate.example.com", port: 10001, username: "user-1", password: "pa:ss" });
  });

  it("reads host:port and URLs, http or socks5", () => {
    expect(parseProxyAddress("10.0.0.5:8080")).toEqual({ protocol: "http", host: "10.0.0.5", port: 8080, username: null, password: null });
    expect(parseProxyAddress("http://us%40r:p%3Ass@proxy.example.net:3128")).toEqual({ protocol: "http", host: "proxy.example.net", port: 3128, username: "us@r", password: "p:ss" });
    expect(parseProxyAddress("socks5://127.0.0.1:1080").protocol).toBe("socks5");
  });

  it("refuses what Chrome can't use, without repeating the password", () => {
    const bad: [string, RegExp][] = [
      ["gate.example.com", /host:port/], ["gate.example.com:99999:u:p", /port/], ["bad host:80", /host/],
      ["gate.example.com:80:user:", /both/], ["ftp://gate.example.com:21", /http:\/\/ and socks5/],
      [`socks5://u:${PASS}@gate.example.com:1080`, /SOCKS5 proxy with a password/],
    ];
    for (const [input, why] of bad) {
      let message = "";
      try { parseProxyAddress(input); } catch (e) { message = (e as Error).message; }
      expect(message, input).toMatch(why);
      expect(message).not.toContain(PASS);
    }
  });

  it("labels a proxy by its name, never its username or password", () => {
    const label = proxyLabel({ name: "Dubai 1", host: "gate.example.com", port: 10001 });
    expect(label).toBe("Dubai 1 (gate.example.com:10001)");
  });
});
