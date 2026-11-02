/**
 * PRO-01: pure helpers for prospecting policy.
 *
 *   identifiers   normalise, hash and mask emails, phones, domains and LinkedIn URLs, so an
 *                 opt-out can be honoured forever without keeping the raw value.
 *   domains       host of a URL and "is this host (or a parent) on a list".
 *   retention     how long a field from a source may be kept.
 *   robots.txt    parse and check, for sources that read web pages.
 */
import crypto from "crypto";

export type IdentifierKind = "email" | "phone" | "domain" | "linkedin";
export type Identifier = { kind: IdentifierKind; value: string };

// ── Identifiers ──────────────────────────────────────────────────────────────────────

export function normalizeEmail(v: string): string | null {
  const s = v.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
}

/** Last 10 digits, like the CRM and the do-not-call list. */
export function normalizePhone(v: string): string | null {
  const d = v.replace(/\D/g, "");
  return d.length >= 7 ? d.slice(-10) : null;
}

/** Registrable-looking host: lower case, no scheme, path, port or leading "www.". */
export function normalizeDomain(v: string): string | null {
  let s = v.trim().toLowerCase();
  if (!s) return null;
  if (s.includes("@")) s = s.split("@").pop()!;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").split(/[/?#]/)[0].split(":")[0].replace(/^www\./, "").replace(/\.$/, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) ? s : null;
}

/** "linkedin.com/in/<slug>" or "linkedin.com/company/<slug>". */
export function normalizeLinkedin(v: string): string | null {
  const m = /linkedin\.com\/(in|company|pub)\/([^/?#\s]+)/i.exec(v.trim());
  return m ? `linkedin.com/${m[1].toLowerCase()}/${decodeURIComponent(m[2]).toLowerCase()}` : null;
}

export function normalizeIdentifier(id: Identifier): string | null {
  switch (id.kind) {
    case "email": return normalizeEmail(id.value);
    case "phone": return normalizePhone(id.value);
    case "domain": return normalizeDomain(id.value);
    case "linkedin": return normalizeLinkedin(id.value);
  }
}

export function hashIdentifier(kind: IdentifierKind, normalized: string): string {
  return crypto.createHash("sha256").update(`${kind}:${normalized}`).digest("hex");
}

/** A hint that shows which entry it is without storing the value: j***@acme.com, ******0123. */
export function maskIdentifier(kind: IdentifierKind, normalized: string): string {
  switch (kind) {
    case "email": {
      const [local, host] = normalized.split("@");
      return `${local.slice(0, 1)}***@${host}`;
    }
    case "phone": return `${"*".repeat(Math.max(normalized.length - 4, 2))}${normalized.slice(-4)}`;
    case "domain": return normalized;
    case "linkedin": return normalized.replace(/\/([^/]{0,2})[^/]*$/, "/$1***");
  }
}

/** Which identifiers a prospect field holds (an email also identifies its company domain). */
export function identifiersOfField(field: string, value: string): Identifier[] {
  const f = field.toLowerCase();
  if (f === "email") return [{ kind: "email", value }, { kind: "domain", value }];
  if (f === "phone" || f === "mobile") return [{ kind: "phone", value }];
  if (f === "website" || f === "domain") return [{ kind: "domain", value }];
  if (f === "linkedin_url" || f === "linkedin") return [{ kind: "linkedin", value }];
  return [];
}

/** Hashes for matching against prospect_suppressions; unreadable identifiers are skipped. */
export function matchHashesOf(ids: Identifier[]): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    const n = normalizeIdentifier(id);
    if (n) out.add(hashIdentifier(id.kind, n));
  }
  return Array.from(out);
}

// ── Domains ──────────────────────────────────────────────────────────────────────────

export function hostOf(url: string): string | null {
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return null;
  }
}

/** True when host is the domain itself or one of its subdomains. */
export function hostMatches(host: string, domain: string): boolean {
  const d = domain.toLowerCase().replace(/^\.+/, "");
  return host === d || host.endsWith(`.${d}`);
}

export function matchingDomain(host: string, domains: string[]): string | null {
  return domains.find((d) => hostMatches(host, d)) ?? null;
}

// ── Retention ────────────────────────────────────────────────────────────────────────

/** Days a field may be kept: null = no limit, 0 = must not be stored. Unknown fields use "*". */
export function retentionDays(fieldRetention: Record<string, number | null> | null | undefined, field: string): number | null {
  const r = fieldRetention ?? {};
  if (Object.prototype.hasOwnProperty.call(r, field)) return r[field] ?? null;
  if (Object.prototype.hasOwnProperty.call(r, "*")) return r["*"] ?? null;
  return null;
}

// ── robots.txt ───────────────────────────────────────────────────────────────────────

export type RobotsGroup = { agents: string[]; rules: { allow: boolean; path: string }[] };

export function parseRobots(text: string): RobotsGroup[] {
  const groups: RobotsGroup[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((key === "allow" || key === "disallow") && current) {
      if (value || key === "allow") current.rules.push({ allow: key === "allow", path: value });
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
    }
  }
  return groups;
}

function ruleMatches(rulePath: string, path: string): boolean {
  if (!rulePath) return false;
  const anchored = rulePath.endsWith("$");
  const pattern = rulePath.replace(/\$$/, "").split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${pattern}${anchored ? "$" : ""}`).test(path);
}

/**
 * RFC 9309: the group for the most specific matching user agent (else "*"); the longest
 * matching rule wins, Allow on a tie. No matching rule = allowed.
 */
export function robotsAllows(groups: RobotsGroup[], userAgent: string, path: string): boolean {
  const ua = userAgent.toLowerCase();
  const named = groups.filter((g) => g.agents.some((a) => a !== "*" && ua.includes(a)));
  const applicable = named.length ? named : groups.filter((g) => g.agents.includes("*"));
  let best: { allow: boolean; length: number } | null = null;
  for (const g of applicable) {
    for (const r of g.rules) {
      if (!ruleMatches(r.path, path)) continue;
      const length = r.path.length;
      if (!best || length > best.length || (length === best.length && r.allow)) best = { allow: r.allow, length };
    }
  }
  return best ? best.allow : true;
}
