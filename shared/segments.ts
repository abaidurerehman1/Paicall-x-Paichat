/**
 * CAL-04: contact lists — static lists (people added by hand or by an import) and segments (saved filters that
 * update by themselves, e.g. "interested, not booked, last 30 days"). Pure validation and labels; the filter is
 * turned into SQL by server/contact-lists/service.ts. Unit-tested in server/tests/cal03-06.test.ts.
 */

export const LIST_KINDS = ["static", "segment"] as const;
export type ListKind = (typeof LIST_KINDS)[number];

export interface CustomFieldRule { key: string; op: "equals" | "contains" | "exists"; value: string | null }

export interface SegmentFilter {
  tagsAny: string[];
  tagsNone: string[];
  sources: string[];
  /** The stage of the person's latest lead. */
  leadStages: string[];
  /** The outcome of the person's latest call (CAL-07). */
  lastOutcomes: string[];
  /** true: booked an appointment in the window; false: did not. null: either. */
  booked: boolean | null;
  /** Active (any message, call, form…) in the last N days. */
  activeWithinDays: number | null;
  /** Not called in the last N days (or never). */
  notCalledWithinDays: number | null;
  /** Countries, from the phone number (ISO codes, e.g. AE). */
  countries: string[];
  customFields: CustomFieldRule[];
  /** Only people with a phone number (needed for call campaigns). */
  hasPhone: boolean;
}

export const EMPTY_FILTER: SegmentFilter = {
  tagsAny: [], tagsNone: [], sources: [], leadStages: [], lastOutcomes: [], booked: null, activeWithinDays: null,
  notCalledWithinDays: null, countries: [], customFields: [], hasPhone: true,
};

export class SegmentInputError extends Error {}

const strings = (v: unknown, what: string, max = 50, re = /^[\w .:+/-]{1,60}$/u) => {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > max) throw new SegmentInputError(`${what}: a list (at most ${max})`);
  const out = [...new Set(v.map((x) => String(x ?? "").trim()).filter(Boolean))];
  const bad = out.find((x) => !re.test(x));
  if (bad) throw new SegmentInputError(`${what}: "${bad.slice(0, 30)}" is not valid`);
  return out;
};
const days = (v: unknown, what: string) => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 3650) throw new SegmentInputError(`${what}: 1 to 3650 days`);
  return n;
};

export function normalizeFilter(raw: unknown): SegmentFilter {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const customFields = (Array.isArray(r.customFields) ? r.customFields : []).slice(0, 10).map((c: any, i: number) => {
    const key = String(c?.key ?? "").trim();
    if (!/^[A-Za-z0-9_.-]{1,60}$/.test(key)) throw new SegmentInputError(`Custom field ${i + 1}: the field name`);
    const op = c?.op === "contains" || c?.op === "exists" ? c.op : "equals";
    const value = op === "exists" ? null : String(c?.value ?? "").trim().slice(0, 200);
    if (op !== "exists" && !value) throw new SegmentInputError(`Custom field ${key}: the value`);
    return { key, op, value } as CustomFieldRule;
  });
  return {
    tagsAny: strings(r.tagsAny, "Tags").map((t) => t.toLowerCase()),
    tagsNone: strings(r.tagsNone, "Excluded tags").map((t) => t.toLowerCase()),
    sources: strings(r.sources, "Sources"),
    leadStages: strings(r.leadStages, "Lead stages").map((s) => s.toLowerCase().replace(/\s+/g, "_")),
    lastOutcomes: strings(r.lastOutcomes, "Call outcomes").map((s) => s.toLowerCase()),
    booked: typeof r.booked === "boolean" ? r.booked : null,
    activeWithinDays: days(r.activeWithinDays, "Active within"),
    notCalledWithinDays: days(r.notCalledWithinDays, "Not called within"),
    countries: strings(r.countries, "Countries", 50, /^[A-Za-z]{2}$/).map((c) => c.toUpperCase()),
    customFields,
    hasPhone: typeof r.hasPhone === "boolean" ? r.hasPhone : true,
  };
}

/** A one-line description of a segment ("interested · not booked · active in the last 30 days"). */
export function describeFilter(f: SegmentFilter): string {
  const parts: string[] = [];
  if (f.lastOutcomes.length) parts.push(`last call: ${f.lastOutcomes.join(" / ").replace(/_/g, " ")}`);
  if (f.leadStages.length) parts.push(`stage: ${f.leadStages.join(" / ").replace(/_/g, " ")}`);
  if (f.booked === true) parts.push("booked");
  if (f.booked === false) parts.push("not booked");
  if (f.activeWithinDays) parts.push(`active in the last ${f.activeWithinDays} days`);
  if (f.notCalledWithinDays) parts.push(`not called in ${f.notCalledWithinDays} days`);
  if (f.tagsAny.length) parts.push(`tagged ${f.tagsAny.join(" or ")}`);
  if (f.tagsNone.length) parts.push(`not tagged ${f.tagsNone.join(", ")}`);
  if (f.sources.length) parts.push(`from ${f.sources.join(" / ")}`);
  if (f.countries.length) parts.push(`in ${f.countries.join(", ")}`);
  for (const c of f.customFields) parts.push(c.op === "exists" ? `has ${c.key}` : `${c.key} ${c.op === "contains" ? "contains" : "="} ${c.value}`);
  if (f.hasPhone) parts.push("with a phone");
  return parts.join(" · ") || "everyone";
}

/** A campaign's audience: the people of the included lists, minus those of the excluded lists. */
export interface Audience { include: string[]; exclude: string[] }
export function normalizeAudience(raw: unknown): Audience {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const ids = (v: unknown, what: string) => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v) || v.length > 50 || v.some((x) => !/^[0-9a-f-]{36}$/i.test(String(x)))) throw new SegmentInputError(`${what}: list ids`);
    return [...new Set(v.map(String))];
  };
  const include = ids(r.include, "Lists to call");
  const exclude = ids(r.exclude, "Lists to leave out").filter((x) => !include.includes(x));
  return { include, exclude };
}
