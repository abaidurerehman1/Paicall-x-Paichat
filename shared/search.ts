/**
 * DSH-07: global search — what a query means (text, phone number, record number) and the kinds of records.
 * Pure; the queries are in server/search/service.ts. Unit-tested in server/tests/dashboard-assistant.test.ts.
 */

export const SEARCH_KINDS = [
  "contact", "lead", "call", "conversation", "property", "reservation", "task", "ticket", "invoice", "supplier", "campaign",
] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

export const SEARCH_KIND_LABEL: Record<SearchKind, string> = {
  contact: "Contacts",
  lead: "Leads",
  call: "Calls",
  conversation: "Conversations",
  property: "Properties",
  reservation: "Reservations",
  task: "Tasks",
  ticket: "Maintenance tickets",
  invoice: "Invoices & finance",
  supplier: "Suppliers",
  campaign: "Campaigns",
};

export interface SearchResult {
  kind: SearchKind;
  id: string;
  title: string;
  subtitle: string | null;
  link: string;
}

export interface ParsedQuery {
  text: string;
  /** ILIKE pattern for the text (wildcards in the query are escaped). */
  like: string;
  /** Digits to look for in phone numbers (the last 9, so +971 50… and 050… both match), or null. */
  phoneDigits: string | null;
  /** "#123" or "123": a task / ticket / invoice number. */
  number: number | null;
}

export const MIN_QUERY = 2;
export const MAX_QUERY = 100;

export function parseQuery(raw: string): ParsedQuery | null {
  const text = String(raw ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_QUERY);
  if (text.length < MIN_QUERY) return null;
  const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const digits = text.replace(/\D/g, "");
  const looksLikePhone = /^[+\d\s().-]+$/.test(text) && digits.length >= 5;
  const numberMatch = /^#?(\d{1,7})$/.exec(text);
  return {
    text,
    like,
    phoneDigits: looksLikePhone ? digits.slice(-9) : null,
    number: numberMatch ? Number(numberMatch[1]) : null,
  };
}

/** Recent items are only kept for links inside the app. */
export function isAppLink(link: unknown): link is string {
  return typeof link === "string" && /^\/app(\/|\?|$)/.test(link) && link.length <= 500 && !link.includes("//");
}
