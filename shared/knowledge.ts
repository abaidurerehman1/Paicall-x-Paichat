/**
 * AGT-04: the shared knowledge library — one place for documents, web pages, FAQs, the product / service catalogue
 * with prices, opening hours and policies, used by every AI employee, chatbot and voice agent. Structured entries are
 * written out as text and indexed like a document (server/knowledge-library/service.ts). Pure; unit-tested.
 */

export const KNOWLEDGE_KINDS = ["document", "website", "text", "faq", "catalog", "hours", "policy"] as const;
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number];
export const KNOWLEDGE_KIND_LABEL: Record<KnowledgeKind, string> = {
  document: "Document", website: "Web page", text: "Text", faq: "FAQ", catalog: "Products & prices", hours: "Opening hours", policy: "Policy",
};
/** Kinds edited as a form here (the rest are uploads). */
export const STRUCTURED_KINDS: KnowledgeKind[] = ["text", "faq", "catalog", "hours", "policy", "website"];
export const REFRESH_CHOICES = ["off", "daily", "weekly"] as const;
export type Refresh = (typeof REFRESH_CHOICES)[number];

export interface FaqItem { question: string; answer: string }
export interface CatalogItem { name: string; description: string | null; price: number | null; currency: string | null; unit: string | null; url: string | null }
export interface HoursDay { day: string; closed: boolean; open: string | null; close: string | null }
export interface Hours { days: HoursDay[]; note: string | null; timezone: string | null }

export type Structured =
  | { kind: "text" | "policy"; text: string }
  | { kind: "faq"; items: FaqItem[] }
  | { kind: "catalog"; items: CatalogItem[] }
  | { kind: "hours"; hours: Hours }
  | { kind: "website"; url: string; refresh: Refresh };

export class KnowledgeInputError extends Error {}

export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function str(v: unknown, max: number, what: string, required = false): string | null {
  if (v === undefined || v === null || (typeof v === "string" && !v.trim())) {
    if (required) throw new KnowledgeInputError(`${what} is required`);
    return null;
  }
  if (typeof v !== "string" && typeof v !== "number") throw new KnowledgeInputError(`${what}: text`);
  const s = String(v).trim();
  if (s.length > max) throw new KnowledgeInputError(`${what}: at most ${max} characters`);
  return s;
}

export function normalizeStructured(kind: unknown, raw: unknown): Structured {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  switch (kind) {
    case "text":
    case "policy":
      return { kind, text: str(r.text, 100_000, kind === "policy" ? "Policy" : "Text", true)! };
    case "faq": {
      if (!Array.isArray(r.items) || !r.items.length) throw new KnowledgeInputError("Add at least one question");
      if (r.items.length > 300) throw new KnowledgeInputError("At most 300 questions per FAQ");
      return { kind, items: r.items.map((x: any, i: number) => ({ question: str(x?.question, 500, `Question ${i + 1}`, true)!, answer: str(x?.answer, 4000, `Answer ${i + 1}`, true)! })) };
    }
    case "catalog": {
      if (!Array.isArray(r.items) || !r.items.length) throw new KnowledgeInputError("Add at least one product or service");
      if (r.items.length > 1000) throw new KnowledgeInputError("At most 1000 items per catalogue");
      return {
        kind, items: r.items.map((x: any, i: number) => {
          let price: number | null = null;
          if (x?.price !== undefined && x?.price !== null && String(x.price).trim() !== "") {
            price = /\d/.test(String(x.price)) ? Number(String(x.price).replace(/[^\d.]/g, "")) : NaN;
            if (!Number.isFinite(price) || price < 0) throw new KnowledgeInputError(`Item ${i + 1}: the price is a number`);
          }
          const currency = str(x?.currency, 5, `Item ${i + 1} currency`);
          if (currency && !/^[A-Za-z]{3}$/.test(currency)) throw new KnowledgeInputError(`Item ${i + 1}: currency like AED or USD`);
          return {
            name: str(x?.name, 200, `Item ${i + 1} name`, true)!, description: str(x?.description, 2000, `Item ${i + 1} description`),
            price, currency: currency ? currency.toUpperCase() : null, unit: str(x?.unit, 40, `Item ${i + 1} unit`), url: str(x?.url, 500, `Item ${i + 1} link`),
          };
        }),
      };
    }
    case "hours": {
      const h = (r.hours && typeof r.hours === "object" ? r.hours : r) as Record<string, any>;
      const given = Array.isArray(h.days) ? h.days : [];
      const days = WEEKDAYS.map((day) => {
        const d = given.find((x: any) => String(x?.day).toLowerCase() === day.toLowerCase()) ?? { closed: true };
        const closed = d.closed === true || (!d.open && !d.close);
        if (!closed && (!TIME.test(String(d.open)) || !TIME.test(String(d.close)))) throw new KnowledgeInputError(`${day}: opening and closing time as HH:MM`);
        return { day, closed, open: closed ? null : String(d.open), close: closed ? null : String(d.close) };
      });
      return { kind, hours: { days, note: str(h.note, 1000, "Note"), timezone: str(h.timezone, 60, "Time zone") } };
    }
    case "website": {
      const url = str(r.url, 2000, "Web address", true)!;
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^https?:\/\//i.test(url)) throw new KnowledgeInputError("Web address: http or https");
      let u: URL;
      try { u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`); } catch { throw new KnowledgeInputError("Web address: a valid URL"); }
      if (!/^https?:$/.test(u.protocol)) throw new KnowledgeInputError("Web address: http or https");
      const refresh = (REFRESH_CHOICES as readonly string[]).includes(r.refresh) ? r.refresh : "off";
      return { kind, url: u.toString(), refresh };
    }
    default:
      throw new KnowledgeInputError("Unknown kind of knowledge");
  }
}

const money = (n: number, currency: string | null) => `${currency ? `${currency} ` : ""}${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/** The text an entry is indexed as (each FAQ answer / product stays together in a chunk-sized block). */
export function structuredText(title: string, s: Structured): string {
  switch (s.kind) {
    case "text":
    case "policy":
      return `${title}\n\n${s.text}`;
    case "faq":
      return [`${title} (frequently asked questions)`, ...s.items.map((x) => `Q: ${x.question}\nA: ${x.answer}`)].join("\n\n");
    case "catalog":
      return [`${title} (products and services with current prices)`, ...s.items.map((x) => [
        `${x.name}${x.price !== null ? ` — price: ${money(x.price, x.currency)}${x.unit ? ` per ${x.unit}` : ""}` : " — price on request"}`,
        x.description, x.url ? `More: ${x.url}` : null,
      ].filter(Boolean).join("\n"))].join("\n\n");
    case "hours":
      return [`${title} (opening hours${s.hours.timezone ? `, ${s.hours.timezone} time` : ""})`,
        ...s.hours.days.map((d) => `${d.day}: ${d.closed ? "closed" : `${d.open} – ${d.close}`}`), s.hours.note ?? ""].filter(Boolean).join("\n");
    case "website":
      return "";
  }
}

/** A stable fingerprint of text (website re-crawl: re-index only when the page changed). */
export function textHash(text: string): string {
  const s = text.replace(/\s+/g, " ").trim();
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return `${h1.toString(16)}${h2.toString(16)}:${s.length}`;
}

/** Whether a website item is due for a re-crawl. */
export function refreshDue(refresh: string, refreshedAt: Date | null, now: Date = new Date()) {
  if (refresh !== "daily" && refresh !== "weekly") return false;
  if (!refreshedAt) return true;
  return now.getTime() - refreshedAt.getTime() >= (refresh === "daily" ? 1 : 7) * 86_400_000;
}

/** The sources shown under an AI answer: unique document names, best first. */
export function answerSources(sources: Array<{ file_name?: string | null; score?: number | null }> | null | undefined, max = 3): string[] {
  const seen: string[] = [];
  for (const s of [...(sources ?? [])].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) {
    const n = String(s.file_name ?? "").trim();
    if (n && !seen.includes(n)) seen.push(n);
    if (seen.length >= max) break;
  }
  return seen;
}
