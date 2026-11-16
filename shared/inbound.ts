/**
 * INB-01 / INB-02 / INB-05 / INB-07: the rules for inbound leads — reading any payload into a lead, spam checks,
 * business hours, which channels answer a new lead, and which sales rep gets it. Pure (no database); used by
 * server/inbound/ and the settings pages. Unit-tested in server/tests/inbound.test.ts.
 */
import { localParts } from "./maintenance-quotes";

// ── Sources ──────────────────────────────────────────────────────────────────────────

export const SOURCE_KINDS = [
  "api", "webhook", "website_form", "chat", "whatsapp", "sms", "messenger", "meta_lead_ads", "email_inbox", "campaign_reply", "crm_sync",
  "google_ads", "tiktok_lead_ads", "linkedin_lead_gen",
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];
/** Kinds created in Lead intake → Sources (Meta lead ads sources come from enabling a form, INB-03). INB-04: ad platforms. */
export const CREATABLE_SOURCE_KINDS = ["api", "webhook", "website_form", "chat", "google_ads", "tiktok_lead_ads", "linkedin_lead_gen"] as const;
export const SOURCE_KIND_LABEL: Record<SourceKind, string> = {
  api: "API", webhook: "Webhook", website_form: "Website form", chat: "Website chat",
  whatsapp: "WhatsApp", sms: "SMS", messenger: "Messenger & Instagram",
  meta_lead_ads: "Facebook / Instagram lead ads", email_inbox: "Email inbox",
  campaign_reply: "Campaign replies", crm_sync: "External CRM", google_ads: "Google Ads lead forms", tiktok_lead_ads: "TikTok lead ads",
  linkedin_lead_gen: "LinkedIn lead gen forms",
};

/**
 * The CRM's channel filter: how leads reached us. Calls ("campaign", "incoming") match the leads a campaign or an
 * incoming number reached — also a lead that came from another channel and was called later (one person, one lead);
 * the other channels match where the lead first came from.
 */
export const LEAD_CHANNELS = ["campaign", "incoming", ...SOURCE_KINDS] as const;
export type LeadChannel = (typeof LEAD_CHANNELS)[number];
export const LEAD_CHANNEL_LABEL: Record<LeadChannel, string> = { campaign: "Call campaigns", incoming: "Incoming calls", ...SOURCE_KIND_LABEL };
export const isLeadChannel = (v: unknown): v is LeadChannel => typeof v === "string" && (LEAD_CHANNELS as readonly string[]).includes(v);

/** Lead fields a source can map from its payload. */
export const LEAD_FIELDS = [
  "name", "firstName", "lastName", "email", "phone", "company", "message", "language", "country", "city", "product", "value",
  "externalId", "utmSource", "utmMedium", "utmCampaign", "utmTerm", "utmContent", "formName", "pageUrl", "referrer",
] as const;
export type LeadField = (typeof LEAD_FIELDS)[number];

/** Names senders commonly use for each field (Zapier, Make, Facebook / Google lead forms, HTML forms). */
const ALIASES: Record<LeadField, string[]> = {
  name: ["name", "full_name", "fullname", "fullName", "your-name", "contact_name"],
  firstName: ["first_name", "firstname", "firstName", "given_name", "fname"],
  lastName: ["last_name", "lastname", "lastName", "family_name", "surname", "lname"],
  email: ["email", "email_address", "emailAddress", "e-mail", "your-email", "mail"],
  phone: ["phone", "phone_number", "phoneNumber", "mobile", "mobile_number", "tel", "telephone", "whatsapp", "your-phone"],
  company: ["company", "company_name", "companyName", "business", "organization"],
  message: ["message", "notes", "note", "comments", "comment", "enquiry", "inquiry", "your-message", "details"],
  language: ["language", "lang", "locale"],
  country: ["country", "country_code", "countryCode"],
  city: ["city", "town", "area", "location"],
  product: ["product", "service", "interest", "interested_in", "property_type"],
  value: ["value", "deal_value", "budget", "amount", "price"],
  externalId: ["external_id", "externalId", "lead_id", "leadgen_id", "id"],
  utmSource: ["utm_source", "utmSource"],
  utmMedium: ["utm_medium", "utmMedium"],
  utmCampaign: ["utm_campaign", "utmCampaign", "campaign", "campaign_name", "ad_campaign"],
  utmTerm: ["utm_term", "utmTerm", "keyword"],
  utmContent: ["utm_content", "utmContent", "ad_name"],
  formName: ["form_name", "formName", "form", "form_id"],
  pageUrl: ["page_url", "pageUrl", "landing_page", "landingPage", "url", "page"],
  referrer: ["referrer", "referer", "http_referer"],
};

/** The names a standard field may arrive under (e.g. "budget" for the deal value). */
export const fieldAliases = (field: LeadField): readonly string[] => ALIASES[field];

/** Internal form fields (spam checks) never kept as custom fields. */
export const HONEYPOT_FIELD = "_hp_website";
export const STARTED_FIELD = "_started";
const INTERNAL = new Set([HONEYPOT_FIELD, STARTED_FIELD, "_captcha", "cf-turnstile-response", "g-recaptcha-response", "_source", "_ad"]);

/** INB-04: which ad brought the lead (from the ad platform, not editable by the sender of a generic webhook). */
export interface AdAttributionInfo {
  platform: string; campaignId?: string; campaignName?: string; adGroupId?: string; adGroupName?: string; adId?: string; adName?: string;
  formId?: string; formName?: string; clickId?: string; test?: boolean;
}

export interface Attribution {
  utm?: { source?: string; medium?: string; campaign?: string; term?: string; content?: string };
  formName?: string;
  pageUrl?: string;
  referrer?: string;
  ad?: AdAttributionInfo;
}

export interface NormalizedLead {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  message: string | null;
  language: string | null;
  country: string | null;
  city: string | null;
  product: string | null;
  value: number | null;
  externalId: string | null;
  attribution: Attribution;
  customFields: Record<string, string>;
}

export class LeadInputError extends Error {}

const MAX_TEXT = 500;
const MAX_CUSTOM = 30;

/** Reads `a.b.c` (or a key with dots in it) from a payload. */
export function pick(payload: unknown, path: string): unknown {
  if (!payload || typeof payload !== "object") return undefined;
  const obj = payload as Record<string, unknown>;
  if (path in obj) return obj[path];
  return path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), payload);
}

function str(v: unknown, max = MAX_TEXT): string | null {
  if (v == null) return null;
  if (Array.isArray(v)) return str(v[0], max);
  if (typeof v === "object") return null;
  const s = String(v).replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
}

/**
 * Facebook / Google lead forms send answers as [{ name, values: [..] }] or [{ column_id / key, string_value }];
 * flattened into plain fields first.
 */
function flatten(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...payload };
  for (const key of ["field_data", "user_column_data", "fields", "answers"]) {
    const list = payload[key];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const it = item as Record<string, any>;
      const k = it.name ?? it.column_id ?? it.key ?? it.field ?? it.label;
      const v = Array.isArray(it.values) ? it.values[0] : it.string_value ?? it.value ?? it.answer;
      if (typeof k === "string" && v != null && !(k in out)) out[k] = v;
    }
  }
  return out;
}

/** A phone as +digits (or digits when no country code is given), or null when it is not a phone number. */
export function normalizePhone(raw: unknown): string | null {
  const s = str(raw, 40);
  if (!s) return null;
  const digits = s.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  if (/^\s*\+/.test(s)) return `+${digits}`;
  if (digits.startsWith("00")) return `+${digits.slice(2)}`;
  return digits;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** "AED 1,500,000", "250k", "1.5M" → a number; null when there is no amount. */
export function parseAmount(raw: string | null): number | null {
  if (!raw) return null;
  const m = /(\d+(?:\.\d+)?)\s*([kmb])?(?![a-z])/i.exec(raw.replace(/,/g, ""));
  if (!m) return null;
  const n = Number(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] ?? "").toLowerCase() as "k" | "m" | "b"] ?? 1);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function utmFromUrl(url: string | null): Attribution["utm"] {
  if (!url) return {};
  try {
    const u = new URL(url);
    const g = (k: string) => str(u.searchParams.get(k), 200) ?? undefined;
    return { source: g("utm_source"), medium: g("utm_medium"), campaign: g("utm_campaign"), term: g("utm_term"), content: g("utm_content") };
  } catch {
    return {};
  }
}

const compact = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== "")) as Partial<T>;

/** Any payload → a lead. `mapping` (lead field → path) wins over the usual names. Needs a phone or an email. */
export function normalizeLead(raw: unknown, mapping: Record<string, string> = {}): NormalizedLead {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new LeadInputError("Send the lead as a JSON object (or form fields)");
  const payload = flatten(raw as Record<string, unknown>);
  const used = new Set<string>();
  const get = (field: LeadField): unknown => {
    // The source's mapping first; the usual names when the mapped path is not in this payload.
    const mapped = mapping[field];
    if (mapped) {
      const v = pick(payload, mapped);
      if (v != null && v !== "") {
        used.add(mapped.split(".")[0]);
        return v;
      }
    }
    for (const alias of ALIASES[field]) {
      if (payload[alias] != null && payload[alias] !== "") {
        used.add(alias);
        return payload[alias];
      }
    }
    return undefined;
  };

  let firstName = str(get("firstName"), 100);
  let lastName = str(get("lastName"), 100);
  const full = str(get("name"), 200);
  if (full && !firstName) {
    const parts = full.split(" ");
    firstName = parts[0];
    lastName = lastName ?? (parts.slice(1).join(" ") || null);
  }
  const emailRaw = str(get("email"), 200)?.toLowerCase() ?? null;
  const email = emailRaw && EMAIL.test(emailRaw) ? emailRaw : null;
  const phoneRaw = get("phone");
  const phone = normalizePhone(phoneRaw);
  if (!phone && !email) {
    throw new LeadInputError(phoneRaw || emailRaw ? "The phone number or email is not valid" : "A lead needs a phone number or an email");
  }
  const value = parseAmount(str(get("value"), 40));

  const pageUrl = str(get("pageUrl"), 1000);
  const fromUrl = utmFromUrl(pageUrl);
  const nested = (raw as Record<string, any>).utm && typeof (raw as Record<string, any>).utm === "object" ? (raw as Record<string, any>).utm : {};
  const utm = compact({
    source: str(get("utmSource"), 200) ?? str(nested.source, 200) ?? fromUrl?.source,
    medium: str(get("utmMedium"), 200) ?? str(nested.medium, 200) ?? fromUrl?.medium,
    campaign: str(get("utmCampaign"), 200) ?? str(nested.campaign, 200) ?? fromUrl?.campaign,
    term: str(get("utmTerm"), 200) ?? str(nested.term, 200) ?? fromUrl?.term,
    content: str(get("utmContent"), 200) ?? str(nested.content, 200) ?? fromUrl?.content,
  });
  const adRaw = (raw as Record<string, any>)._ad;
  const ad = adRaw && typeof adRaw === "object" && typeof adRaw.platform === "string"
    ? compact({
        ...Object.fromEntries(["platform", "campaignId", "campaignName", "adGroupId", "adGroupName", "adId", "adName", "formId", "formName", "clickId"]
          .map((k) => [k, str(adRaw[k], 200) ?? undefined])),
        test: adRaw.test === true ? true : undefined,
      }) as AdAttributionInfo
    : undefined;
  const attribution = compact({
    utm: Object.keys(utm).length ? utm : undefined,
    formName: str(get("formName"), 200) ?? undefined,
    pageUrl: pageUrl ?? undefined,
    referrer: str(get("referrer"), 1000) ?? undefined,
    ad,
  }) as Attribution;

  // Everything else the sender included is kept as custom fields (simple values only).
  const customFields: Record<string, string> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (used.has(k) || INTERNAL.has(k) || k === "utm" || Object.keys(customFields).length >= MAX_CUSTOM) continue;
    if (["field_data", "user_column_data", "fields", "answers"].includes(k)) continue;
    const s = str(v);
    if (s && /^[\w .-]{1,60}$/.test(k)) customFields[k] = s;
  }

  return {
    firstName, lastName, email, phone,
    company: str(get("company"), 200), message: str(get("message"), 2000),
    language: str(get("language"), 20)?.toLowerCase() ?? null, country: str(get("country"), 60) ?? null, city: str(get("city"), 100),
    product: str(get("product"), 100), value, externalId: str(get("externalId"), 200), attribution, customFields,
  };
}

/** Website forms: a filled honeypot or a form sent faster than a person can fill it is spam. */
export function looksLikeSpam(raw: Record<string, unknown>, now = Date.now()): string | null {
  if (str(raw[HONEYPOT_FIELD])) return "honeypot";
  const started = Number(raw[STARTED_FIELD]);
  if (Number.isFinite(started) && started > 0 && now - started < 2000) return "too fast";
  return null;
}

/** Is `origin` one of the allowed sites (exact origin, or any subdomain of a "*.example.com" entry)? */
export function originAllowed(origin: string | null | undefined, allowed: string[]): boolean {
  if (!allowed.length) return true;
  if (!origin) return false;
  let host: string;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  return allowed.some((a) => {
    const entry = a.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (entry.startsWith("*.")) return host === entry.slice(2) || host.endsWith(`.${entry.slice(2)}`);
    return host === entry;
  });
}

// ── Hours ────────────────────────────────────────────────────────────────────────────

export type Hours = { days: number[]; start: string; end: string };
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Within `hours` in `zone` at `at`. Overnight hours (22:00–06:00) count for the day they start. */
export function withinHours(at: Date, zone: string, hours: Hours | null | undefined): boolean {
  if (!hours) return true;
  const p = localParts(at, zone);
  const now = p.h * 60 + p.min;
  const s = minutes(hours.start);
  const e = minutes(hours.end);
  if (s === e) return hours.days.includes(p.weekday);
  if (s < e) return hours.days.includes(p.weekday) && now >= s && now < e;
  const yesterday = (p.weekday + 6) % 7;
  return (hours.days.includes(p.weekday) && now >= s) || (hours.days.includes(yesterday) && now < e);
}

function validHours(raw: any, label: string): Hours {
  if (!raw || typeof raw !== "object") throw new LeadInputError(`${label}: set days, start and end`);
  const days = Array.isArray(raw.days) ? [...new Set<number>(raw.days.map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort() : [];
  if (!HHMM.test(raw.start ?? "") || !HHMM.test(raw.end ?? "")) throw new LeadInputError(`${label}: times must be HH:MM`);
  return { days, start: raw.start, end: raw.end };
}

// ── INB-05: instant response ─────────────────────────────────────────────────────────

export const RESPONSE_CHANNELS = ["call", "whatsapp", "sms", "email"] as const;
export type ResponseChannel = (typeof RESPONSE_CHANNELS)[number];

export interface ResponseRule {
  /** Lead sources (ids) this rule is for; empty = every source. */
  sourceIds: string[];
  inHours: ResponseChannel[];
  afterHours: ResponseChannel[];
}

export interface ResponseSettings {
  enabled: boolean;
  /** Seconds to wait before the first answer (0 = at once). */
  delaySeconds: number;
  businessHours: Hours;
  /** First matching rule wins; the last fallback is `defaultRule`. */
  rules: ResponseRule[];
  defaultRule: Omit<ResponseRule, "sourceIds">;
  /** A call nobody answers counts as not reached after this many minutes → the next channel. */
  noAnswerMinutes: number;
  call: { campaignId: string | null };
  whatsapp: { templateName: string | null; language: string; includeName: boolean; afterHoursTemplateName: string | null };
  sms: { fromPhoneNumberId: string | null; body: string; afterHoursBody: string };
  email: { subject: string; body: string; afterHoursBody: string };
}

export const DEFAULT_RESPONSE_SETTINGS: ResponseSettings = {
  enabled: false,
  delaySeconds: 0,
  businessHours: { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" },
  rules: [],
  defaultRule: { inHours: ["call", "whatsapp", "sms", "email"], afterHours: ["whatsapp", "sms", "email"] },
  noAnswerMinutes: 3,
  call: { campaignId: null },
  whatsapp: { templateName: null, language: "en_US", includeName: false, afterHoursTemplateName: null },
  sms: {
    fromPhoneNumberId: null,
    body: "Hi {{firstName}}, thanks for your enquiry! We'll be in touch in a few minutes.",
    afterHoursBody: "Hi {{firstName}}, thanks for your enquiry! Our team is offline now and will contact you first thing tomorrow.",
  },
  email: {
    subject: "Thanks for your enquiry",
    body: "Hi {{firstName}},\n\nThanks for getting in touch. We'll contact you in a few minutes.",
    afterHoursBody: "Hi {{firstName}},\n\nThanks for getting in touch. Our team is offline now and will contact you first thing tomorrow.",
  },
};

const channels = (raw: unknown, label: string): ResponseChannel[] => {
  if (!Array.isArray(raw)) throw new LeadInputError(`${label}: a list of channels`);
  const out = [...new Set(raw)].filter((c): c is ResponseChannel => (RESPONSE_CHANNELS as readonly string[]).includes(c as string));
  if (out.length !== raw.length) throw new LeadInputError(`${label}: channels are ${RESPONSE_CHANNELS.join(", ")}`);
  return out;
};
const text = (v: unknown, fallback: string, max: number) => (typeof v === "string" ? v.slice(0, max) : fallback);

export function normalizeResponseSettings(raw: unknown, base: ResponseSettings = DEFAULT_RESPONSE_SETTINGS): ResponseSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const out: ResponseSettings = JSON.parse(JSON.stringify(base));
  if (r.enabled !== undefined) out.enabled = r.enabled === true;
  if (r.delaySeconds !== undefined) {
    const d = Number(r.delaySeconds);
    if (!Number.isInteger(d) || d < 0 || d > 600) throw new LeadInputError("Delay must be 0–600 seconds");
    out.delaySeconds = d;
  }
  if (r.businessHours !== undefined) out.businessHours = validHours(r.businessHours, "Business hours");
  if (r.noAnswerMinutes !== undefined) {
    const m = Number(r.noAnswerMinutes);
    if (!Number.isInteger(m) || m < 1 || m > 60) throw new LeadInputError("No-answer wait must be 1–60 minutes");
    out.noAnswerMinutes = m;
  }
  if (r.defaultRule !== undefined) {
    out.defaultRule = { inHours: channels(r.defaultRule?.inHours, "In hours"), afterHours: channels(r.defaultRule?.afterHours, "After hours") };
  }
  if (r.rules !== undefined) {
    if (!Array.isArray(r.rules) || r.rules.length > 50) throw new LeadInputError("Rules must be a list (at most 50)");
    out.rules = r.rules.map((x: any, i: number) => ({
      sourceIds: Array.isArray(x?.sourceIds) ? x.sourceIds.filter((s: unknown) => typeof s === "string").slice(0, 50) : [],
      inHours: channels(x?.inHours, `Rule ${i + 1}, in hours`),
      afterHours: channels(x?.afterHours, `Rule ${i + 1}, after hours`),
    }));
  }
  if (r.call) out.call = { campaignId: typeof r.call.campaignId === "string" && r.call.campaignId ? r.call.campaignId : null };
  if (r.whatsapp) {
    out.whatsapp = {
      templateName: typeof r.whatsapp.templateName === "string" && r.whatsapp.templateName.trim() ? r.whatsapp.templateName.trim().slice(0, 200) : null,
      language: typeof r.whatsapp.language === "string" && /^[a-z]{2}(_[A-Z]{2})?$/.test(r.whatsapp.language) ? r.whatsapp.language : out.whatsapp.language,
      includeName: r.whatsapp.includeName === true,
      afterHoursTemplateName: typeof r.whatsapp.afterHoursTemplateName === "string" && r.whatsapp.afterHoursTemplateName.trim() ? r.whatsapp.afterHoursTemplateName.trim().slice(0, 200) : null,
    };
  }
  if (r.sms) {
    out.sms = {
      fromPhoneNumberId: typeof r.sms.fromPhoneNumberId === "string" && r.sms.fromPhoneNumberId ? r.sms.fromPhoneNumberId : null,
      body: text(r.sms.body, out.sms.body, 600), afterHoursBody: text(r.sms.afterHoursBody, out.sms.afterHoursBody, 600),
    };
  }
  if (r.email) {
    out.email = { subject: text(r.email.subject, out.email.subject, 200), body: text(r.email.body, out.email.body, 5000), afterHoursBody: text(r.email.afterHoursBody, out.email.afterHoursBody, 5000) };
  }
  return out;
}

/** Which flow and which channels (in order) answer this lead now. */
export function planResponse(s: ResponseSettings, lead: { sourceId: string | null }, at: Date, zone: string) {
  const rule = s.rules.find((r) => !r.sourceIds.length || (lead.sourceId != null && r.sourceIds.includes(lead.sourceId))) ?? s.defaultRule;
  const inHours = withinHours(at, zone, s.businessHours);
  return { flow: inHours ? ("in_hours" as const) : ("after_hours" as const), channels: inHours ? rule.inHours : rule.afterHours };
}

/** {{firstName}}, {{lastName}}, {{name}}, {{company}} in a message. */
export function fillTemplate(template: string, lead: { firstName?: string | null; lastName?: string | null; company?: string | null }) {
  const name = [lead.firstName, lead.lastName].filter(Boolean).join(" ");
  return template
    .replace(/\{\{\s*firstName\s*\}\}/g, lead.firstName || "there")
    .replace(/\{\{\s*lastName\s*\}\}/g, lead.lastName || "")
    .replace(/\{\{\s*name\s*\}\}/g, name || "there")
    .replace(/\{\{\s*company\s*\}\}/g, lead.company || "")
    .replace(/[ \t]+([,.!?])/g, "$1");
}

// ── INB-07: routing ──────────────────────────────────────────────────────────────────

export interface RoutingSettings {
  enabled: boolean;
  /** created: every new lead; qualified: when the AI marks it hot / warm / booked (calls) or it comes in (inbound). */
  assignOn: "created" | "qualified";
  /** Not contacted within this many minutes → the next rep (0 = no SLA). */
  slaMinutes: number;
  maxReassignments: number;
  /** Nobody matching is on shift: wait for the next one, or give it to the owner now. */
  whenNobody: "wait" | "owner";
}

export const DEFAULT_ROUTING_SETTINGS: RoutingSettings = { enabled: false, assignOn: "created", slaMinutes: 15, maxReassignments: 2, whenNobody: "wait" };

export function normalizeRoutingSettings(raw: unknown, base: RoutingSettings = DEFAULT_ROUTING_SETTINGS): RoutingSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const out = { ...base };
  if (r.enabled !== undefined) out.enabled = r.enabled === true;
  if (r.assignOn !== undefined) {
    if (!["created", "qualified"].includes(r.assignOn)) throw new LeadInputError("Assign on must be created or qualified");
    out.assignOn = r.assignOn;
  }
  if (r.slaMinutes !== undefined) {
    const m = Number(r.slaMinutes);
    if (!Number.isInteger(m) || m < 0 || m > 1440) throw new LeadInputError("SLA must be 0–1440 minutes");
    out.slaMinutes = m;
  }
  if (r.maxReassignments !== undefined) {
    const m = Number(r.maxReassignments);
    if (!Number.isInteger(m) || m < 0 || m > 10) throw new LeadInputError("Reassignments must be 0–10");
    out.maxReassignments = m;
  }
  if (r.whenNobody !== undefined) {
    if (!["wait", "owner"].includes(r.whenNobody)) throw new LeadInputError("When nobody is on shift: wait or owner");
    out.whenNobody = r.whenNobody;
  }
  return out;
}

export interface RuleMatch {
  sourceIds?: string[];
  languages?: string[];
  countries?: string[];
  products?: string[];
  minValue?: number | null;
  maxValue?: number | null;
}

export interface RoutableLead {
  sourceId: string | null;
  language: string | null;
  country: string | null;
  product: string | null;
  value: number | null;
}

const lowerList = (xs?: string[]) => (xs ?? []).map((x) => x.trim().toLowerCase()).filter(Boolean);

/** Does the lead fit the rule? Empty conditions match everything. */
export function ruleMatches(m: RuleMatch, lead: RoutableLead): boolean {
  if (m.sourceIds?.length && !(lead.sourceId && m.sourceIds.includes(lead.sourceId))) return false;
  const inList = (xs: string[] | undefined, v: string | null) => !lowerList(xs).length || (v != null && lowerList(xs).includes(v.trim().toLowerCase()));
  if (!inList(m.languages, lead.language)) return false;
  if (!inList(m.countries, lead.country)) return false;
  if (!inList(m.products, lead.product)) return false;
  if (m.minValue != null && !(lead.value != null && lead.value >= m.minValue)) return false;
  if (m.maxValue != null && !(lead.value != null && lead.value <= m.maxValue)) return false;
  return true;
}

export interface RepState {
  id: string;
  active: boolean;
  away: boolean;
  workingHours: Hours | null;
  languages: string[];
  countries: string[];
  products: string[];
  maxOpenLeads: number | null;
  openLeads: number;
}

/** Can the rep take this lead now: active, not away, on shift, under their limit, and covering it (when they list skills). */
export function repCanTake(rep: RepState, lead: RoutableLead, at: Date, zone: string): string | null {
  if (!rep.active) return "inactive";
  if (rep.away) return "away";
  if (!withinHours(at, zone, rep.workingHours)) return "off shift";
  if (rep.maxOpenLeads != null && rep.openLeads >= rep.maxOpenLeads) return "at their limit";
  const covers = (xs: string[], v: string | null) => !xs.length || (v != null && lowerList(xs).includes(v.toLowerCase()));
  if (!covers(rep.languages, lead.language)) return "other language";
  if (!covers(rep.countries, lead.country)) return "other country";
  if (!covers(rep.products, lead.product)) return "other product";
  return null;
}

/**
 * Picks the rep for a rule. round_robin: the next available after the cursor (and the new cursor);
 * least_open: the available rep with the fewest open leads (ties: the rule's order). `exclude`: reps who
 * already had it (SLA reassignment).
 */
export function pickRep(
  rule: { strategy: "round_robin" | "least_open"; repIds: string[]; cursor: number },
  reps: RepState[], lead: RoutableLead, at: Date, zone: string, exclude: string[] = [],
): { repId: string; cursor: number } | null {
  const byId = new Map(reps.map((r) => [r.id, r]));
  const ok = (id: string) => {
    const r = byId.get(id);
    return Boolean(r) && !exclude.includes(id) && repCanTake(r!, lead, at, zone) === null;
  };
  const n = rule.repIds.length;
  if (!n) return null;
  if (rule.strategy === "least_open") {
    const candidates = rule.repIds.filter(ok);
    if (!candidates.length) return null;
    const best = candidates.reduce((a, b) => (byId.get(b)!.openLeads < byId.get(a)!.openLeads ? b : a));
    return { repId: best, cursor: rule.cursor };
  }
  for (let i = 1; i <= n; i++) {
    const idx = (((rule.cursor + i) % n) + n) % n;
    if (ok(rule.repIds[idx])) return { repId: rule.repIds[idx], cursor: idx };
  }
  return null;
}
