/**
 * Proxies a browser session can use. Per-client proxies are the pool in ./proxy-pool.ts; the platform's own one is a
 * setting in .env (AIRBNB_PROXY), read by platformProxy():
 *
 *   "tunnel"   a SOCKS tunnel on this server's own 127.0.0.1:PROXY_TUNNEL_PORT (default 1080), opened from another
 *              computer with `ssh -R <port> …` so that traffic leaves through that computer's internet. Only this
 *              server can reach it (sshd binds it to 127.0.0.1); it has no password.
 *   an address a proxy provider hands out: "host:port:username:password", "host:port" or "http://user:pass@host:port".
 *
 * This module is deliberately provider-agnostic: it never imports the integration registry, a provider, or Airbnb code.
 * A browser session gets a proxy only when a caller explicitly passes one; nothing here rotates.
 *
 * Labels and errors use proxyLabel()/redact(): host and port at most, never the username or password.
 */
import net from "net";

export const TUNNEL_PROXY_ID = "tunnel";
const PLATFORM_PROXY_ID = "platform";

export interface ProxyConfig {
  /** "tunnel", "platform" (the .env address), or a pool proxy's id */
  id: string;
  /** Shown in labels and messages: "tunnel", "platform", or the pool proxy's label. */
  name: string;
  host: string;
  port: number;
  /** The server string Playwright expects (no credentials embedded in it). */
  server: string;
  /** Absent for the tunnel and for an address without a password. */
  username?: string;
  password?: string;
}

function tunnelProxy(): ProxyConfig {
  const raw = process.env.PROXY_TUNNEL_PORT?.trim();
  const port = raw ? Number(raw) : 1080;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PROXY_TUNNEL_PORT must be a port number");
  return { id: TUNNEL_PROXY_ID, name: "tunnel", host: "127.0.0.1", port, server: `socks5://127.0.0.1:${port}` };
}

/** A proxy address as a provider gives it, read by parseProxyAddress. */
export type ProxyAddress = { protocol: "http" | "socks5"; host: string; port: number; username: string | null; password: string | null };

/**
 * Reads a proxy address in the forms providers hand out: "host:port", "host:port:username:password" (the password may
 * contain ":"), or "http://user:pass@host:port" / "socks5://host:port". Throws a message fit for the admin, never
 * echoing the password. Chrome can't sign in to a SOCKS5 proxy, so one with a password is refused.
 */
export function parseProxyAddress(input: string): ProxyAddress {
  const text = String(input ?? "").trim();
  let protocol: ProxyAddress["protocol"] = "http";
  let host: string, portText: string, username: string | null = null, password: string | null = null;
  if (text.includes("://")) {
    let u: URL;
    try { u = new URL(text); } catch { throw new Error("The proxy address isn't valid"); }
    const scheme = u.protocol.replace(/:$/, "");
    if (scheme !== "http" && scheme !== "socks5") throw new Error("Only http:// and socks5:// proxies are supported");
    protocol = scheme;
    host = u.hostname;
    portText = u.port;
    username = u.username ? decodeURIComponent(u.username) : null;
    password = u.password ? decodeURIComponent(u.password) : null;
  } else {
    const parts = text.split(":");
    if (parts.length !== 2 && parts.length < 4) throw new Error("Use host:port or host:port:username:password");
    [host, portText] = [parts[0].trim(), parts[1].trim()];
    if (parts.length >= 4) {
      username = parts[2].trim() || null;
      password = parts.slice(3).join(":") || null;
    }
  }
  if (!/^[A-Za-z0-9.-]+$/.test(host)) throw new Error("The proxy's host isn't valid");
  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("The proxy's port isn't valid");
  if (!username !== !password) throw new Error("Give both the proxy's username and password, or neither");
  if (protocol === "socks5" && username) throw new Error("Chrome can't use a SOCKS5 proxy with a password: use the provider's HTTP address");
  return { protocol, host: host.toLowerCase(), port, username, password };
}

/**
 * The platform's own proxy from its .env setting: "tunnel" or a provider's address (see the top of this file). An
 * address that can't be read fails loudly instead of going direct.
 */
export function platformProxy(setting: string): ProxyConfig {
  const text = setting.trim();
  if (text.toLowerCase() === TUNNEL_PROXY_ID) return tunnelProxy();
  let address: ProxyAddress;
  try {
    address = parseProxyAddress(text);
  } catch (e) {
    throw new Error(`The platform proxy setting can't be used: ${e instanceof Error ? e.message : String(e)}`);
  }
  const { protocol, host, port, username, password } = address;
  return {
    id: PLATFORM_PROXY_ID, name: PLATFORM_PROXY_ID, host, port, server: `${protocol}://${host}:${port}`,
    ...(username && password ? { username, password } : {}),
  };
}

/** Safe to print: id, host and port only. */
export function proxyLabel(proxy: Pick<ProxyConfig, "name" | "host" | "port">): string {
  return `${proxy.name} (${proxy.host}:${proxy.port})`;
}

/**
 * Only the fields Playwright's `newContext({ proxy })` accepts. Nothing bypasses the proxy, this machine's own
 * addresses included ("<-loopback>" removes Chrome's built-in exemption): every request the session makes leaves
 * through it. Pages on internal addresses are refused by the session's fence anyway (chrome.ts).
 */
export function playwrightProxy(proxy: ProxyConfig): { server: string; bypass: string; username?: string; password?: string } {
  const base = { server: proxy.server, bypass: "<-loopback>" };
  return proxy.username ? { ...base, username: proxy.username, password: proxy.password } : base;
}

/**
 * Whether the proxy can be used right now. The tunnel exists only while the other computer keeps it open, so it is
 * asked for a SOCKS greeting: an open port alone isn't enough, because the server keeps the port for a while after
 * that computer went away (sleep, lost internet), and then nothing answers behind it. A provider's proxy is a paid
 * service that is always there and is not probed.
 */
export async function proxyReachable(proxy: ProxyConfig, timeoutMs = 3_000): Promise<boolean> {
  if (proxy.id !== TUNNEL_PROXY_ID) return true;
  return new Promise((resolve) => {
    const socket = net.connect({ host: proxy.host, port: proxy.port });
    const done = (ok: boolean) => { socket.destroy(); resolve(ok); };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("error", () => done(false));
    socket.once("close", () => done(false));
    // SOCKS5 greeting: version 5, one method, "no authentication". A working tunnel answers version 5, method 0.
    socket.once("connect", () => socket.write(Buffer.from([0x05, 0x01, 0x00])));
    socket.once("data", (reply) => done(reply.length >= 2 && reply[0] === 0x05 && reply[1] === 0x00));
  });
}

/** null when the proxy can be used now; otherwise why not, for the owner and the logs (the tunnel isn't open). */
export async function proxyProblem(proxy: ProxyConfig | null): Promise<string | null> {
  if (!proxy || (await proxyReachable(proxy))) return null;
  return `The connection goes through the tunnel ${proxyLabel(proxy)}, which isn't open. Start the tunnel on the computer that provides it.`;
}

/** The platform proxy's password, if its setting has one (read directly so env-example.test.ts sees the variable). */
function platformPassword(): string | null {
  const setting = process.env.AIRBNB_PROXY?.trim();
  if (!setting || setting.toLowerCase() === TUNNEL_PROXY_ID) return null;
  try {
    return parseProxyAddress(setting).password;
  } catch {
    return null;
  }
}

/** Strips the platform proxy's password (and generic user:pass@host forms) from text before it is shown or logged. */
export function redact(value: unknown): string {
  let text = value instanceof Error ? `${value.name}: ${value.message}` : String(value);
  const password = platformPassword();
  if (password && password.length >= 3) text = text.split(password).join("***");
  return text.replace(/([^\s/@:]+):([^\s/@]+)@/g, "$1:***@");
}
