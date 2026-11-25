/**
 * Webshare proxy configuration for authorized testing only.
 *
 * Credentials live in .env as `WEB_SHARE_PROXY_1=host:port:username:password` (1..10). This module is deliberately
 * provider-agnostic: it never imports the integration registry, a provider, or Airbnb code. A browser session gets a
 * proxy only when a caller explicitly passes its id; nothing here rotates on its own, and the app's integrations
 * (including Airbnb) keep their direct connection.
 *
 * Labels and errors use proxyLabel()/redact(): host and port at most, never the username or password.
 */

export const PROXY_COUNT = 10;

export interface ProxyConfig {
  /** 1..10 */
  id: string;
  host: string;
  port: number;
  /** The server string Playwright expects (no credentials embedded in it). */
  server: string;
  username: string;
  password: string;
}

/** Direct reads are explicit so env-example.test.ts can see every variable the code uses. */
function rawSpecs(): Record<string, string | undefined> {
  return {
    "1": process.env.WEB_SHARE_PROXY_1,
    "2": process.env.WEB_SHARE_PROXY_2,
    "3": process.env.WEB_SHARE_PROXY_3,
    "4": process.env.WEB_SHARE_PROXY_4,
    "5": process.env.WEB_SHARE_PROXY_5,
    "6": process.env.WEB_SHARE_PROXY_6,
    "7": process.env.WEB_SHARE_PROXY_7,
    "8": process.env.WEB_SHARE_PROXY_8,
    "9": process.env.WEB_SHARE_PROXY_9,
    "10": process.env.WEB_SHARE_PROXY_10,
  };
}

function parseProxy(id: string, spec: string): ProxyConfig {
  const parts = spec.split(":");
  if (parts.length < 4) throw new Error(`Webshare proxy ${id} must be host:port:username:password`);
  const host = parts[0].trim();
  const port = Number(parts[1].trim());
  const username = parts[2].trim();
  const password = parts.slice(3).join(":");
  if (!/^[A-Za-z0-9.-]+$/.test(host)) throw new Error(`Webshare proxy ${id} has an invalid host`);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Webshare proxy ${id} has an invalid port`);
  if (!username) throw new Error(`Webshare proxy ${id} is missing a username`);
  if (!password) throw new Error(`Webshare proxy ${id} is missing a password`);
  return { id, host, port, server: `http://${host}:${port}`, username, password };
}

/** Configured proxies in id order; unconfigured slots are simply absent. */
export function listProxies(): ProxyConfig[] {
  const specs = rawSpecs();
  return Object.keys(specs)
    .sort((a, b) => Number(a) - Number(b))
    .flatMap((id) => {
      const spec = specs[id]?.trim();
      return spec ? [parseProxy(id, spec)] : [];
    });
}

/** One proxy by id ("3" / "webshare-3"), for a single browser session. */
export function getProxy(id: string | number): ProxyConfig {
  const key = String(id).replace(/^webshare-/i, "");
  const spec = rawSpecs()[key]?.trim();
  if (!spec) throw new Error(`Webshare proxy ${key} is not configured in .env`);
  return parseProxy(key, spec);
}

/** Safe to print: id, host and port only. */
export function proxyLabel(proxy: Pick<ProxyConfig, "id" | "host" | "port">): string {
  return `webshare-${proxy.id} (${proxy.host}:${proxy.port})`;
}

/** Only the fields Playwright's `newContext({ proxy })` accepts. */
export function playwrightProxy(proxy: ProxyConfig): { server: string; username: string; password: string } {
  return { server: proxy.server, username: proxy.username, password: proxy.password };
}

/** Strips any configured password (and generic user:pass@host forms) from text before it is shown or logged. */
export function redact(value: unknown): string {
  let text = value instanceof Error ? `${value.name}: ${value.message}` : String(value);
  const passwords = Object.values(rawSpecs())
    .filter((spec): spec is string => typeof spec === "string" && spec.includes(":"))
    .map((spec) => spec.split(":").slice(3).join(":"))
    .filter((password) => password.length >= 3)
    .sort((a, b) => b.length - a.length);
  for (const password of passwords) text = text.split(password).join("***");
  return text.replace(/([^\s/@:]+):([^\s/@]+)@/g, "$1:***@");
}

/** Off unless a platform admin opts in; even then only the standalone test script uses it. */
export function rotationEnabled(): boolean {
  return process.env.PROXY_ROTATION_ENABLED === "true";
}

/** Round-robin selector. Callers must opt in explicitly; nothing in the integrations calls this. */
export function createRotator(ids: string[]): () => ProxyConfig {
  if (ids.length === 0) throw new Error("No Webshare proxies are configured");
  let next = 0;
  return () => {
    const proxy = getProxy(ids[next % ids.length]);
    next++;
    return proxy;
  };
}
