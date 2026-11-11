/**
 * PRO-05: the pure parts of web research on public company websites: reading a page (text, links, mailto / tel),
 * keeping to the allow-listed domains, choosing which pages to read (contact, about, team …), and checking that what
 * the AI extracted really is on the page it cites (so every value links to its evidence). Unit-tested in
 * server/tests/pro05-07-cmp08-inb04.test.ts.
 */

export const RESEARCH_FIELDS = ["company", "email", "phone", "name", "title", "address", "city", "country", "industry", "website"] as const;
export type ResearchField = (typeof RESEARCH_FIELDS)[number];

/** Findings at or above this confidence are added at once; lower ones wait in the review queue. */
export const DEFAULT_MIN_CONFIDENCE = 80;
export const MAX_PAGES_PER_SITE = 6;

export interface Page { url: string; title: string; text: string; links: Array<{ url: string; text: string }>; emails: string[]; phones: string[] }

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Host without www, lower case; null for anything that isn't http(s). */
export function hostOfUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.hostname.toLowerCase().replace(/^www\./, "");
  } catch { return null; }
}

/** The domain or one of its subdomains. */
export const onDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/** A site from a website / email / URL: "https://www.Acme.ae/about" → "acme.ae". */
export function siteDomain(raw: string): string | null {
  const v = String(raw ?? "").trim().toLowerCase();
  if (!v) return null;
  if (/^[^\s@]+@([a-z0-9-]+(\.[a-z0-9-]+)+)$/.test(v)) return v.split("@")[1];
  const h = hostOfUrl(/^[a-z]+:\/\//.test(v) ? v : `https://${v}`);
  return h && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ? h : null;
}

/** Reads an HTML page: visible text, links (absolute, without fragments), mailto / tel addresses. */
export function parsePage(html: string, pageUrl: string): Page {
  const title = decodeEntities((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim()).slice(0, 300);
  const links: Page["links"] = [];
  const emails = new Set<string>();
  const phones = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*?href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = decodeEntities((m[2] ?? m[3] ?? m[4] ?? "").trim());
    const text = decodeEntities(m[5].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 200);
    if (/^mailto:/i.test(href)) { const e = href.slice(7).split("?")[0].trim().toLowerCase(); if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) emails.add(decodeURIComponent(e)); continue; }
    if (/^tel:/i.test(href)) { const p = href.slice(4).replace(/[^\d+]/g, ""); if (p.replace(/\D/g, "").length >= 7) phones.add(p); continue; }
    try {
      const u = new URL(href, pageUrl);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      u.hash = "";
      links.push({ url: u.toString(), text });
    } catch { /* not a URL */ }
  }
  const text = decodeEntities(html
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/footer|\/header)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " "))
    .replace(/[ \t\f\v\r]+/g, " ").replace(/\n\s*/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  for (const m of text.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) if (!/\.(png|jpe?g|gif|webp|svg)$/i.test(m[0])) emails.add(m[0].toLowerCase());
  return { url: pageUrl, title, text: text.slice(0, 200_000), links, emails: [...emails].slice(0, 50), phones: [...phones].slice(0, 20) };
}

const PRIORITY: Array<[RegExp, number]> = [
  [/contact|get-in-touch|reach-us|enquir|inquir/i, 10], [/about|who-we-are|company|our-story/i, 8], [/team|people|leadership|management|staff/i, 7],
  [/imprint|impressum|legal-notice/i, 6], [/services|what-we-do/i, 3],
];
const SKIP = /\.(pdf|jpe?g|png|gif|webp|svg|zip|docx?|xlsx?|pptx?|mp4|mp3)(\?|$)|\/(login|signin|signup|register|cart|checkout|account|wp-admin|search)\b|[?&](q|s|search)=/i;

/** The pages worth reading after the home page, best first, on the allowed domain only, at most `max`. */
export function pickPages(home: Page, domain: string, max = MAX_PAGES_PER_SITE - 1): string[] {
  const scored = new Map<string, number>();
  for (const l of home.links) {
    const h = hostOfUrl(l.url);
    if (!h || !onDomain(h, domain) || SKIP.test(l.url)) continue;
    const u = l.url.replace(/\/$/, "");
    if (u === home.url.replace(/\/$/, "")) continue;
    const score = Math.max(0, ...PRIORITY.filter(([re]) => re.test(l.url) || re.test(l.text)).map(([, s]) => s));
    if (score > 0) scored.set(u, Math.max(score, scored.get(u) ?? 0));
  }
  return [...scored.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).slice(0, max).map(([u]) => u);
}

export interface Finding { field: ResearchField; value: string; confidence: number; url: string; quote: string }

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const digits = (s: string) => s.replace(/\D/g, "");

/**
 * Keeps only findings that point at a page we read and whose value (or quoted evidence) is on that page; the
 * confidence drops when only the quote matches. Duplicates keep the best one.
 */
export function verifyFindings(raw: unknown, pages: Page[]): Finding[] {
  const byUrl = new Map(pages.map((p) => [p.url.replace(/\/$/, ""), p]));
  const out = new Map<string, Finding>();
  for (const f of Array.isArray(raw) ? raw : []) {
    const field = String((f as any)?.field ?? "") as ResearchField;
    const value = String((f as any)?.value ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
    const url = String((f as any)?.url ?? "").replace(/\/$/, "");
    const quote = String((f as any)?.quote ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    let confidence = Math.max(0, Math.min(100, Math.round(Number((f as any)?.confidence) || 0)));
    if (!(RESEARCH_FIELDS as readonly string[]).includes(field) || !value) continue;
    const page = byUrl.get(url);
    if (!page) continue;
    const text = norm(page.text);
    // Phones: compare without the trunk zero, so "04 555 1234" matches "+971 4 555 1234".
    const tail = digits(value).replace(/^0+/, "").slice(-9);
    const onPage = field === "phone"
      ? tail.length >= 7 && (digits(page.text).includes(tail) || page.phones.some((p) => digits(p).endsWith(tail)))
      : field === "email"
        ? page.emails.includes(value.toLowerCase()) || text.includes(value.toLowerCase())
        : text.includes(norm(value));
    if (!onPage) {
      if (!quote || !text.includes(norm(quote))) continue;
      confidence = Math.min(confidence, 60);
    }
    if (field === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) continue;
    const key = `${field}:${norm(value)}`;
    const prev = out.get(key);
    if (!prev || prev.confidence < confidence) out.set(key, { field, value, confidence, url: page.url, quote: quote || value });
  }
  return [...out.values()];
}

/** What the rules alone can find (no AI): emails and phones from mailto / tel links and the text, on the company's domain. */
export function ruleFindings(pages: Page[], domain: string): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (const p of pages) {
    for (const e of p.emails) {
      const d = e.split("@")[1];
      if (!d || !onDomain(d, domain) || seen.has(e)) continue;
      seen.add(e);
      out.push({ field: "email", value: e, confidence: /^(info|hello|contact|sales|enquiries|office|admin)@/.test(e) ? 90 : 75, url: p.url, quote: e });
    }
    for (const ph of p.phones) {
      if (seen.has(ph)) continue;
      seen.add(ph);
      out.push({ field: "phone", value: ph, confidence: 85, url: p.url, quote: ph });
    }
  }
  return out;
}
