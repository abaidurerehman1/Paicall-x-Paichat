/**
 * HHO-09: the supplier directory — who may be sent a job (category + area), how they rank, their
 * documents' expiry and reading a CSV row. Pure: the server, the page, the AI tool and the tests
 * share it. Area matching is the field-staff rule (coversArea): an area names the property's city
 * or appears in its address; a supplier with no areas serves everywhere.
 */
import { coversArea, isAvailable, type WorkingHours } from "./staff";

export const SUPPLIER_CATEGORIES = ["ac", "wifi", "plumbing", "electrical", "appliance", "lock_access", "cleaning", "pest", "other"] as const;
export type SupplierCategory = (typeof SUPPLIER_CATEGORIES)[number];
export const SUPPLIER_CATEGORY_LABEL: Record<SupplierCategory, string> = {
  ac: "AC / heating", wifi: "Wi-Fi", plumbing: "Plumbing", electrical: "Electrical", appliance: "Appliance", lock_access: "Door / access",
  cleaning: "Cleaning", pest: "Pest", other: "Other",
};

export const DOCUMENT_KINDS = ["trade_licence", "insurance", "certificate", "contract", "other"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const DOCUMENT_KIND_LABEL: Record<DocumentKind, string> = {
  trade_licence: "Trade licence", insurance: "Insurance", certificate: "Certificate", contract: "Contract", other: "Other",
};

/** Performance from completed jobs (computed from tickets, quotes and costs — never typed in). */
export type SupplierStats = {
  jobs: number; completed: number; cancelled: number; completionRate: number | null;
  avgArriveMinutes: number | null; avgFixMinutes: number | null;
  quotes: number; quotesAccepted: number; quoteAcceptanceRate: number | null;
  averageCost: number | null; rating: number | null; ratings: number;
};
export const EMPTY_STATS: SupplierStats = {
  jobs: 0, completed: 0, cancelled: 0, completionRate: null, avgArriveMinutes: null, avgFixMinutes: null,
  quotes: 0, quotesAccepted: 0, quoteAcceptanceRate: null, averageCost: null, rating: null, ratings: 0,
};

export type MatchableSupplier = { name: string; categories: string[]; serviceAreas: string[]; archivedAt?: string | Date | null; preferred: boolean };
export type Place = { city?: string | null; address?: string | null };

/** Whether a supplier may be sent this job, and why (or why not). */
export function supplierFits(s: MatchableSupplier, category: string, place: Place): { fits: true; reasons: string[] } | { fits: false; why: string } {
  const label = SUPPLIER_CATEGORY_LABEL[category as SupplierCategory] ?? category;
  if (s.archivedAt) return { fits: false, why: "Archived" };
  if (!s.categories.includes(category)) return { fits: false, why: `Doesn't do ${label}` };
  const areas = s.serviceAreas.filter((a) => a.trim());
  if (areas.length && !coversArea(areas, place)) return { fits: false, why: `Doesn't serve ${place.city || "this area"} (serves ${areas.join(", ")})` };
  return { fits: true, reasons: [`Does ${label}`, areas.length ? `Serves ${place.city || areas.join(", ")}` : "Serves all areas"] };
}

/** Best first: preferred, then rating, completion, quicker arrival, then name. */
export function compareSuppliers(a: { preferred: boolean; name: string; stats: SupplierStats }, b: { preferred: boolean; name: string; stats: SupplierStats }) {
  if (a.preferred !== b.preferred) return a.preferred ? -1 : 1;
  const by = (x: number | null, y: number | null, higherFirst: boolean) => (x == null && y == null ? 0 : x == null ? 1 : y == null ? -1 : higherFirst ? y - x : x - y);
  return by(a.stats.rating, b.stats.rating, true) || by(a.stats.completionRate, b.stats.completionRate, true)
    || by(a.stats.avgArriveMinutes, b.stats.avgArriveMinutes, false) || a.name.localeCompare(b.name);
}

const hours = (m: number) => (m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`);

/** What the stats say, in words ("★ 4.5 from 4 jobs", "arrives in ~2 h on average", "completes 90% of jobs"). */
export function statsReasons(s: SupplierStats) {
  const out: string[] = [];
  if (s.rating != null) out.push(`★ ${s.rating.toFixed(1)} from ${s.ratings} rated job${s.ratings === 1 ? "" : "s"}`);
  if (s.avgArriveMinutes != null) out.push(`arrives in ~${hours(s.avgArriveMinutes)} on average`);
  if (s.completionRate != null && s.jobs >= 2) out.push(`completes ${s.completionRate}% of jobs`);
  if (!s.jobs) out.push("no jobs with you yet");
  return out;
}

/** Open now? No hours set = any time. */
export function openNow(working: WorkingHours | null, local: { date: string; day: number; time: string }) {
  if (!working) return { open: true, why: "Any time" };
  const r = isAvailable(working, [], local);
  return { open: r.available, why: r.available ? `Open until ${working.end}` : r.why === "Day off" ? "Closed today" : `Open ${working.start}–${working.end}` };
}

export type DocumentState = "valid" | "expiring" | "expired" | "no_expiry";
/** A document's state on `today` (YYYY-MM-DD): expiring = within 30 days. */
export function documentState(expiresOn: string | null, today: string): DocumentState {
  if (!expiresOn) return "no_expiry";
  if (expiresOn < today) return "expired";
  const days = Math.round((Date.parse(`${expiresOn}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
  return days <= 30 ? "expiring" : "valid";
}

// ── CSV import ───────────────────────────────────────────────────────────────────────

const HEADER: Record<string, string> = {
  name: "name", company: "name", supplier: "name",
  contact: "contactName", "contact name": "contactName", "contact person": "contactName",
  phone: "phone", mobile: "phone", whatsapp: "whatsapp", "whatsapp number": "whatsapp", email: "email", "e-mail": "email",
  categories: "categories", category: "categories", covers: "categories", trades: "categories",
  areas: "serviceAreas", area: "serviceAreas", "service areas": "serviceAreas", "service area": "serviceAreas",
  "callout fee": "calloutFee", "call-out fee": "calloutFee", callout: "calloutFee", currency: "currency",
  preferred: "preferred", "typical rates": "typicalRates", rates: "typicalRates", "payment terms": "paymentTerms", terms: "paymentTerms", notes: "notes",
};
const LIST = /\s*[;|]\s*|\s*,\s*/;

const SYNONYMS: Record<string, SupplierCategory> = {
  ac: "ac", "air conditioning": "ac", "air con": "ac", aircon: "ac", hvac: "ac", heating: "ac", "ac technician": "ac",
  plumber: "plumbing", leak: "plumbing", "water leak": "plumbing", drain: "plumbing",
  electrician: "electrical", "power cut": "electrical",
  locksmith: "lock_access", locks: "lock_access", lock: "lock_access", "door lock": "lock_access", keys: "lock_access", "smart lock": "lock_access",
  "pest control": "pest", exterminator: "pest",
  internet: "wifi", "wi-fi": "wifi", router: "wifi",
  appliances: "appliance", "washing machine": "appliance", fridge: "appliance", oven: "appliance",
  cleaner: "cleaning", "deep clean": "cleaning", housekeeping: "cleaning",
};

function categoryOf(v: string): SupplierCategory | null {
  const t = v.trim().toLowerCase();
  if (!t) return null;
  const key = (SUPPLIER_CATEGORIES as readonly string[]).find((c) => c === t || c.replace("_", " ") === t);
  if (key) return key as SupplierCategory;
  const byLabel = (Object.entries(SUPPLIER_CATEGORY_LABEL) as Array<[SupplierCategory, string]>).find(([, l]) => l.toLowerCase() === t || l.toLowerCase().split(" / ").includes(t));
  if (byLabel) return byLabel[0];
  return SYNONYMS[t] ?? null;
}

/**
 * DSH-06: the supplier category for a trade in plain words ("a locksmith", "plumber", "AC repair"), or null.
 * Exact names and labels first, then the longest known phrase found in the text.
 */
export function supplierCategoryFor(text: string): SupplierCategory | null {
  const t = text.trim().toLowerCase().replace(/^(a|an|the)\s+/, "").replace(/s$/, "");
  const direct = categoryOf(t) ?? categoryOf(text);
  if (direct) return direct;
  // Whole words only ("lock" in "a lock is broken", not in "blocked drain"), plural or not.
  const words = ` ${text.toLowerCase().replace(/[^a-z0-9-]+/g, " ").trim()} `;
  const found = Object.keys(SYNONYMS)
    .filter((k) => words.includes(` ${k} `) || words.includes(` ${k}s `))
    .sort((a, b) => b.length - a.length)[0];
  return found ? SYNONYMS[found] : null;
}

/** One CSV row (any header case / common names) → supplier input, or why it can't be imported. */
export function parseSupplierRow(row: Record<string, string>): { input: Record<string, unknown> } | { error: string } {
  const f: Record<string, string> = {};
  for (const [k, v] of Object.entries(row)) {
    const key = HEADER[k.trim().toLowerCase()];
    if (key && typeof v === "string" && v.trim()) f[key] = v.trim();
  }
  if (!f.name) return { error: "No company name" };
  const unknown: string[] = [];
  const categories = (f.categories ?? "").split(LIST).filter(Boolean).map((c) => {
    const k = categoryOf(c);
    if (!k) unknown.push(c);
    return k;
  }).filter((c): c is SupplierCategory => Boolean(c));
  if (unknown.length) return { error: `Unknown categor${unknown.length === 1 ? "y" : "ies"}: ${unknown.join(", ")} (use e.g. Plumbing, AC, Electrical, Locksmith)` };
  // "AED 120" → 120; a cell without a number ("free", "ask") is reported, not read as 0.
  const digits = f.calloutFee?.replace(/[^0-9.]/g, "") ?? "";
  const fee = f.calloutFee ? (digits ? Number(digits) : NaN) : null;
  if (f.calloutFee && !Number.isFinite(fee)) return { error: `Call-out fee "${f.calloutFee}" is not a number` };
  return {
    input: {
      name: f.name, contactName: f.contactName ?? null, phone: f.phone ?? null, whatsapp: f.whatsapp ?? null, email: f.email ?? null,
      categories: [...new Set(categories)], serviceAreas: (f.serviceAreas ?? "").split(/\s*[;|]\s*/).flatMap((a) => (a.includes(",") ? a.split(",") : [a])).map((a) => a.trim()).filter(Boolean),
      calloutFee: fee, currency: f.currency ?? null, preferred: /^(y|yes|true|1|x|preferred)$/i.test(f.preferred ?? ""),
      typicalRates: f.typicalRates ?? null, paymentTerms: f.paymentTerms ?? null, notes: f.notes ?? null,
    },
  };
}
