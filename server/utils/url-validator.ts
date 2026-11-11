import { URL } from "url";
import dns from "dns";
import { promisify } from "util";
import net from "net";
import http from "http";
import https from "https";

const dnsLookup = promisify(dns.lookup);

const BLOCKED_HOSTNAMES = [
  "localhost",
  "127.0.0.1",
  "[::1]",
  "0.0.0.0",
  "169.254.169.254",
  "metadata.google.internal",
];

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true; // malformed → refuse
  if (parts[0] === 10) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 127) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 0) return true;
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true; // CGNAT 100.64/10
  if (parts[0] >= 224) return true; // multicast + reserved
  return false;
}

/**
 * An IPv6 address can carry an IPv4 one inside it. `::ffff:169.254.169.254` (and its
 * `::ffff:a9fe:a9fe` / `0:0:0:0:0:ffff:7f00:1` spellings) reach exactly the same host as the bare
 * IPv4 address, as does the NAT64 prefix 64:ff9b::/96. Checking only the IPv6 text prefix therefore
 * let `http://[::ffff:169.254.169.254]/` through to cloud metadata and `[::ffff:127.0.0.1]` through
 * to loopback. Pull any embedded IPv4 back out so it gets judged by the IPv4 rules.
 */
function embeddedIPv4(ip: string): string | null {
  const lower = ip.toLowerCase();

  // Dotted tail form: ::ffff:127.0.0.1 / ::127.0.0.1 / 64:ff9b::127.0.0.1
  const dotted = lower.match(/:((?:\d{1,3}\.){3}\d{1,3})$/);
  if (dotted && net.isIPv4(dotted[1])) return dotted[1];

  // Hex form: ::ffff:7f00:1, 0:0:0:0:0:ffff:7f00:1, 64:ff9b::7f00:1
  const hex = lower.match(/^(?:::ffff:|::|0{1,4}(?::0{1,4}){4}:ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    if (Number.isInteger(hi) && Number.isInteger(lo)) {
      return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    }
  }
  return null;
}

export function isPrivateIP(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateIPv4(ip);

  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();

    // Judge any IPv4 smuggled inside the IPv6 address by the IPv4 rules.
    const inner = embeddedIPv4(lower);
    if (inner) return isPrivateIPv4(inner);

    if (lower === "::1" || lower === "::") return true;
    // Unique-local fc00::/7 and link-local fe80::/10. Lowercased first so FC00::/FE80:: cannot slip
    // past the prefix test the way they did when this compared the raw, case-sensitive string.
    if (/^f[cd]/.test(lower)) return true;
    if (/^fe[89ab]/.test(lower)) return true;
    if (lower.startsWith("64:ff9b:")) return true; // NAT64 well-known prefix
    return false;
  }

  // Not parseable as either family — refuse rather than guess.
  return true;
}

export interface WebhookUrlValidation {
  valid: boolean;
  error?: string;
  /**
   * The IP address the hostname resolved to during validation. Callers should make the actual
   * request against this pinned address (see fetchPinnedWebhookUrl) instead of letting the HTTP
   * client re-resolve DNS, which would reopen a DNS-rebinding window between this check and the
   * real request.
   */
  resolvedIp?: string;
}

export async function validateWebhookUrl(url: string): Promise<WebhookUrlValidation> {
  try {
    const parsed = new URL(url);

    if (!["http:", "https:"].includes(parsed.protocol)) {
      return { valid: false, error: "Only HTTP and HTTPS URLs are allowed" };
    }

    const hostname = parsed.hostname.replace(/^\[|\]$/g, "");

    if (BLOCKED_HOSTNAMES.includes(hostname)) {
      return { valid: false, error: "Webhook URL must not point to a local or internal address" };
    }

    if (net.isIP(hostname)) {
      if (isPrivateIP(hostname)) {
        return { valid: false, error: "Webhook URL must not point to a private IP address" };
      }
      return { valid: true, resolvedIp: hostname };
    } else {
      try {
        const { address } = await dnsLookup(hostname);
        if (isPrivateIP(address)) {
          return { valid: false, error: "Webhook URL resolves to a private IP address" };
        }
        return { valid: true, resolvedIp: address };
      } catch {
        return { valid: false, error: "Could not resolve webhook URL hostname" };
      }
    }
  } catch {
    return { valid: false, error: "Invalid URL format" };
  }
}

export interface PinnedFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export interface PinnedFetchResult {
  status: number;
  ok: boolean;
  body: string;
}

/**
 * Performs the actual outbound webhook request against a pre-validated IP address instead
 * of re-resolving DNS for the hostname. This closes the DNS-rebinding window that would
 * otherwise exist between validateWebhookUrl()'s check and a normal fetch()'s own lookup.
 * Does not follow redirects (matches a `redirect: 'error'` fetch() behavior).
 */
export function fetchPinnedWebhookUrl(
  url: string,
  resolvedIp: string,
  options: PinnedFetchOptions = {}
): Promise<PinnedFetchResult> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const isHttps = parsed.protocol === "https:";
    const transport = isHttps ? https : http;
    const hostname = parsed.hostname.replace(/^\[|\]$/g, "");

    const req = transport.request(
      {
        host: resolvedIp,
        port: parsed.port || (isHttps ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: options.method || "POST",
        headers: {
          ...options.headers,
          Host: hostname,
        },
        servername: isHttps ? hostname : undefined,
        timeout: options.timeoutMs ?? 30000,
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => {
          resolve({
            status: res.statusCode || 0,
            ok: (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300,
            body,
          });
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error("Webhook request timed out"));
    });
    req.on("error", reject);

    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}
