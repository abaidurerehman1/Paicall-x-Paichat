/**
 * PRO-02 / PRO-03 / PRO-04 / PRO-06: the pure parts of prospecting: statuses, search criteria (and reading them from
 * a brief in plain words), which sources fit a search, de-duplication keys, listing filters, the next action of a
 * prospect, and the draft outreach campaign. No database; unit-tested in server/tests/pro02-03-04-06.test.ts.
 */
import type { CampaignStep } from "./messaging-campaigns";

// ── Statuses (PRO-02) ────────────────────────────────────────────────────────────────

export const PROSPECT_STATUSES = [
  "new", "reviewed", "approved", "rejected", "contacted", "replied", "interested", "meeting_booked", "won", "lost", "opted_out",
] as const;
export type ProspectStatus = (typeof PROSPECT_STATUSES)[number];

export const STATUS_LABEL: Record<ProspectStatus, string> = {
  new: "New", reviewed: "Reviewed", approved: "Approved", rejected: "Rejected", contacted: "Contacted", replied: "Replied",
  interested: "Interested", meeting_booked: "Meeting booked", won: "Won", lost: "Lost", opted_out: "Opted out",
};

/** Statuses a user may set by hand. The others follow from outreach (contacted, replied, meeting booked, opted out). */
export const MANUAL_STATUSES: ProspectStatus[] = ["new", "reviewed", "approved", "rejected", "interested", "won", "lost"];

/** Once outreach started, review statuses can't be set again (the history would no longer add up). */
export const OUTREACH_STATUSES: ProspectStatus[] = ["contacted", "replied", "interested", "meeting_booked", "won", "lost", "opted_out"];

export function canSetStatus(from: string, to: string): boolean {
  if (!(MANUAL_STATUSES as string[]).includes(to) || from === to) return false;
  if (from === "opted_out") return false;
  if ((OUTREACH_STATUSES as string[]).includes(from)) return ["interested", "won", "lost"].includes(to);
  return true;
}

// ── Fields ───────────────────────────────────────────────────────────────────────────

/** Listing fields (property feeds) on top of PRO-01's prospect fields. */
export const LISTING_FIELDS = ["listing_id", "listing_url", "property_type", "bedrooms", "listing_type", "price", "currency", "area"] as const;

/** Fields shown as columns and offered as filters on the review screen. */
export const FILTER_FIELDS = ["area", "city", "country", "property_type", "bedrooms", "listing_type", "price", "industry"] as const;

/** Fields copied onto the contact (custom fields) when a prospect is contacted, for {{contact.customFields.<field>}}. */
export const PROSPECT_TOKEN_FIELDS = ["area", "city", "property_type", "bedrooms", "listing_type", "price", "currency", "listing_id", "listing_url", "industry", "website", "intro"] as const;

// ── Search criteria (PRO-03) ─────────────────────────────────────────────────────────

export const TARGETS = ["property_owners", "businesses", "companies", "people"] as const;
export type Target = (typeof TARGETS)[number];

export interface ProspectCriteria {
  target: Target;
  locations: string[];
  country: string | null; // ISO-2
  propertyType: string | null;
  bedroomsMin: number | null;
  bedroomsMax: number | null;
  listingType: "rent" | "sale" | null;
  priceMin: number | null;
  priceMax: number | null;
  currency: string | null;
  category: string | null; // business category / industry
  keywords: string[];
  limit: number;
}

/** What the brief asks for besides the search: the offer and the campaign's goal. */
export interface BriefIntent { offer: string | null; objective: string | null }

export const DEFAULT_LIMIT = 100;
export const MAX_LIMIT = 500;

export const PROPERTY_TYPES = ["apartment", "villa", "townhouse", "penthouse", "studio", "office", "shop", "warehouse", "land", "house", "duplex", "hotel apartment"] as const;

const str = (v: unknown, max = 200) => (v === undefined || v === null ? "" : String(v)).replace(/\s+/g, " ").trim().slice(0, max);
const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : parseAmount(String(v));
  return n !== null && Number.isFinite(n) && n >= 0 ? n : null;
};

/** "2M", "2.5 million", "80k", "120,000" → number. */
export function parseAmount(raw: string): number | null {
  const m = /^\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k|thousand|m|mn|million|b|bn|billion)?\b/i.exec(raw.replace(/^[^0-9]*/, ""));
  if (!m) return null;
  const base = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(base)) return null;
  const unit = (m[2] ?? "").toLowerCase();
  const mult = unit.startsWith("k") || unit === "thousand" ? 1e3 : unit.startsWith("m") ? 1e6 : unit.startsWith("b") ? 1e9 : 1;
  return Math.round(base * mult);
}

/**
 * Each location is one place, written with its city if the user gave one ("Gulberg 3, Lahore"), so a comma belongs
 * to the place; several places are separated with ";" or new lines.
 */
export function parseAreas(text: string): string[] {
  return text.split(/[;\n]/).map((x) => x.trim()).filter(Boolean);
}

/** Cities, as opposed to the areas inside them. */
const CITIES = new Set([
  "dubai", "abu dhabi", "sharjah", "ajman", "ras al khaimah", "riyadh", "jeddah", "doha", "london", "manchester", "birmingham",
  "edinburgh", "new york", "los angeles", "miami", "karachi", "lahore", "islamabad", "rawalpindi", "faisalabad", "multan", "peshawar",
]);

/**
 * An area split from its city ("Gulberg 3", "Lahore") would also search the whole city, so with exactly one city
 * among areas the city goes back onto each area: ["Gulberg 3, Lahore"]. Places that are all cities stay as they are.
 */
export function joinAreasWithCity(locations: string[]): string[] {
  const isCity = (l: string) => CITIES.has(l.trim().toLowerCase());
  const cities = locations.filter(isCity);
  if (cities.length !== 1 || cities.length === locations.length) return locations;
  const city = cities[0];
  return locations.filter((l) => !isCity(l))
    .map((l) => (l.toLowerCase().includes(city.toLowerCase()) ? l : `${l}, ${city}`));
}

export function normalizeCriteria(raw: any): ProspectCriteria {
  const r = raw && typeof raw === "object" ? raw : {};
  const list = (v: unknown, max: number) =>
    [...new Set((Array.isArray(v) ? v : typeof v === "string" && v ? v.split(",") : []).map((x) => str(x, 100)).filter(Boolean))].slice(0, max);
  const target = (TARGETS as readonly string[]).includes(r.target) ? r.target as Target : "businesses";
  let bedroomsMin = num(r.bedroomsMin), bedroomsMax = num(r.bedroomsMax);
  if (bedroomsMin !== null) bedroomsMin = Math.min(Math.round(bedroomsMin), 20);
  if (bedroomsMax !== null) bedroomsMax = Math.min(Math.round(bedroomsMax), 20);
  if (bedroomsMin !== null && bedroomsMax !== null && bedroomsMin > bedroomsMax) [bedroomsMin, bedroomsMax] = [bedroomsMax, bedroomsMin];
  let priceMin = num(r.priceMin), priceMax = num(r.priceMax);
  if (priceMin !== null && priceMax !== null && priceMin > priceMax) [priceMin, priceMax] = [priceMax, priceMin];
  const country = /^[A-Za-z]{2}$/.test(str(r.country)) ? str(r.country).toUpperCase() : null;
  const propertyType = str(r.propertyType, 40).toLowerCase() || null;
  const listingType = r.listingType === "rent" || r.listingType === "sale" ? r.listingType : null;
  const limit = Math.max(1, Math.min(MAX_LIMIT, Math.round(Number(r.limit) || DEFAULT_LIMIT)));
  return {
    target, locations: list(typeof r.locations === "string" ? parseAreas(r.locations) : r.locations, 10), country, propertyType, bedroomsMin, bedroomsMax, listingType,
    priceMin, priceMax, currency: /^[A-Za-z]{3}$/.test(str(r.currency)) ? str(r.currency).toUpperCase() : null,
    category: str(r.category, 100) || null, keywords: list(r.keywords, 10), limit,
  };
}

/** Places the rules recognise without AI, with their country. */
const PLACES: Array<[string, string]> = [
  ["Business Bay", "AE"], ["Dubai Marina", "AE"], ["Downtown Dubai", "AE"], ["Palm Jumeirah", "AE"], ["Jumeirah Village Circle", "AE"],
  ["JVC", "AE"], ["Jumeirah Lake Towers", "AE"], ["JLT", "AE"], ["Dubai Hills", "AE"], ["Arabian Ranches", "AE"], ["Al Barsha", "AE"],
  ["DIFC", "AE"], ["Jumeirah", "AE"], ["Deira", "AE"], ["Bur Dubai", "AE"], ["Dubai Creek Harbour", "AE"], ["Dubai", "AE"],
  ["Abu Dhabi", "AE"], ["Sharjah", "AE"], ["Ajman", "AE"], ["Ras Al Khaimah", "AE"], ["Riyadh", "SA"], ["Jeddah", "SA"], ["Doha", "QA"],
  ["London", "GB"], ["Manchester", "GB"], ["Birmingham", "GB"], ["Edinburgh", "GB"], ["New York", "US"], ["Los Angeles", "US"], ["Miami", "US"],
  ["Karachi", "PK"], ["Lahore", "PK"], ["Islamabad", "PK"],
];
const COUNTRY_WORDS: Array<[RegExp, string]> = [
  [/\b(uae|united arab emirates|emirates)\b/i, "AE"], [/\b(uk|united kingdom|england|britain)\b/i, "GB"], [/\b(usa|united states|america)\b/i, "US"],
  [/\b(saudi( arabia)?|ksa)\b/i, "SA"], [/\bqatar\b/i, "QA"], [/\bpakistan\b/i, "PK"],
];
const CURRENCY_OF: Record<string, string> = { AE: "AED", GB: "GBP", US: "USD", SA: "SAR", QA: "QAR", PK: "PKR" };
const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

/**
 * Reads criteria from a brief in plain words, without AI (used when the AI is unavailable, and to check it).
 * "Find 1-bedroom apartments for rent in Business Bay and prepare a campaign offering owners our holiday-home
 * management" → property owners · Business Bay (AE) · apartment · 1 bedroom · rent; offer "our holiday-home management".
 */
export function parseBriefRules(brief: string): { criteria: ProspectCriteria; intent: BriefIntent } {
  const text = str(brief, 2000);
  const lower = text.toLowerCase();
  const raw: Record<string, unknown> = {};

  // Bedrooms: "1-bedroom", "2 bed", "3BR", "two bedroom", "studio", "2-3 bedrooms"
  const beds = /\b(\d{1,2}|one|two|three|four|five|six)(?:\s*(?:-|to)\s*(\d{1,2}))?[\s-]*(?:bed(?:room)?s?|br|bhk)\b/i.exec(text);
  if (beds) {
    const a = NUMBER_WORDS[beds[1].toLowerCase()] ?? Number(beds[1]);
    raw.bedroomsMin = a;
    raw.bedroomsMax = beds[2] ? Number(beds[2]) : a;
  } else if (/\bstudios?\b/i.test(text)) {
    raw.bedroomsMin = 0; raw.bedroomsMax = 0;
  }
  const type = [...PROPERTY_TYPES].sort((a, b) => b.length - a.length).find((t) => new RegExp(`\\b${t}s?\\b`, "i").test(lower) || (t === "apartment" && /\bflats?\b/i.test(lower)));
  if (type) raw.propertyType = type === "studio" ? "apartment" : type;
  if (/\b(for rent|to rent|for lease|rental|rented|letting|to let)\b/i.test(text)) raw.listingType = "rent";
  else if (/\b(for sale|to buy|on sale|selling|resale)\b/i.test(text)) raw.listingType = "sale";

  const property = !!type || !!beds || /\b(listing|landlord|propert(y|ies)|owners?)\b/i.test(text) && !!raw.listingType;
  raw.target = property ? "property_owners" : /\b(compan(y|ies)|firms?|ltd|limited|registered)\b/i.test(text) ? "companies" : "businesses";

  // Locations: known places first, else the words after "in" / "near" / "around".
  const found: string[] = [];
  let country: string | null = null;
  for (const [place, cc] of PLACES) {
    if (new RegExp(`\\b${place.replace(/ /g, "\\s+")}\\b`, "i").test(text) && !found.some((f) => f.toLowerCase().includes(place.toLowerCase()))) {
      found.push(place);
      country ??= cc;
    }
  }
  if (!found.length) {
    const m = /\b(?:in|near|around|across)\s+([A-Z][\w'-]*(?:\s+(?:[A-Z][\w'-]*|al|el|de|of))*)/.exec(text);
    if (m) found.push(m[1].trim());
  }
  raw.locations = found;
  for (const [re, cc] of COUNTRY_WORDS) if (re.test(text)) { country = cc; break; }
  raw.country = country;

  // Price: "under AED 2M", "below 120k", "between 80k and 120k", "AED 80,000 - 120,000", "from 1M"
  const amount = String.raw`(?:[A-Z]{3}\s*)?([0-9][0-9,.]*\s*(?:k|m|mn|million|thousand|b|bn)?)\b`;
  const range = new RegExp(String.raw`(?:between|from)?\s*${amount}\s*(?:-|to|and)\s*${amount}`, "i").exec(text.replace(/\d+[\s-]*(?:bed(?:room)?s?|br|bhk)\b/gi, ""));
  const under = new RegExp(String.raw`\b(?:under|below|less than|up to|max(?:imum)?|budget(?: of)?)\s+${amount}`, "i").exec(text);
  const over = new RegExp(String.raw`\b(?:over|above|more than|at least|min(?:imum)?|from)\s+${amount}`, "i").exec(text);
  if (range && parseAmount(range[1]) !== null && parseAmount(range[2]) !== null && /[a-z]{3}|k\b|m\b|million|,|\d{4}/i.test(range[0])) {
    raw.priceMin = parseAmount(range[1]); raw.priceMax = parseAmount(range[2]);
  } else {
    if (under) raw.priceMax = parseAmount(under[1]);
    if (over && !under) raw.priceMin = parseAmount(over[1]);
  }
  const cur = /\b(AED|USD|GBP|EUR|SAR|QAR|PKR)\b/i.exec(text)?.[1];
  raw.currency = cur ? cur.toUpperCase() : (raw.priceMin || raw.priceMax) && country ? CURRENCY_OF[country] ?? null : null;

  // Business category: "Find <category> in <place>" when it isn't a property search.
  if (!property) {
    const c = /\b(?:find|list|get|search for|look for|prospect)\s+(?:all\s+|the\s+)?(.+?)\s+(?:in|near|around|across|that|which|with|and)\b/i.exec(text);
    if (c) raw.category = c[1].replace(/^(?:some|new|local|top|best)\s+/i, "").trim();
  }
  const limit = /\b(?:top|first|up to|max(?:imum)?)\s+(\d{1,3})\b/i.exec(text) ?? /\b(\d{1,3})\s+(?!bed|br\b|bhk)(?:[a-z-]+\s+){0,2}(?:leads|prospects|businesses|companies|firms|owners|landlords|listings)\b/i.exec(text);
  if (limit) raw.limit = Number(limit[1]);

  // The campaign part: "… and prepare a campaign offering owners our holiday-home management"
  const offerM = /\b(?:offering|offer|to offer|pitch(?:ing)?|selling|promot(?:e|ing))\s+(?:(?:the\s+)?(?:owners?|landlords?|them|businesses|companies|people)\s+)?(.+?)(?:[.;]|$)/i.exec(text);
  const offer = offerM ? offerM[1].trim().slice(0, 500) : null;
  const who = raw.target === "property_owners" ? "owners" : raw.target === "companies" ? "companies" : "businesses";
  const objective = offer ? `Offer ${who} ${offer.replace(/^our\s+/i, "our ")} and book a meeting` : null;
  return { criteria: normalizeCriteria(raw), intent: { offer, objective } };
}

/** "Property owners · Business Bay (AE) · apartment · 1 bedroom · for rent" */
export function describeCriteria(c: ProspectCriteria): string {
  const parts: string[] = [c.target === "property_owners" ? "Property owners" : c.target === "companies" ? "Companies" : c.target === "people" ? "People" : "Businesses"];
  if (c.category) parts.push(c.category);
  if (c.locations.length) parts.push(`${c.locations.join("; ")}${c.country ? ` (${c.country})` : ""}`);
  else if (c.country) parts.push(c.country);
  if (c.propertyType) parts.push(c.propertyType);
  if (c.bedroomsMin !== null || c.bedroomsMax !== null) {
    const a = c.bedroomsMin ?? 0, b = c.bedroomsMax ?? a;
    parts.push(a === b ? (a === 0 ? "studio" : `${a} bedroom${a === 1 ? "" : "s"}`) : `${a}–${b} bedrooms`);
  }
  if (c.listingType) parts.push(c.listingType === "rent" ? "for rent" : "for sale");
  const money = (n: number) => `${c.currency ? `${c.currency} ` : ""}${n.toLocaleString("en-US")}`;
  if (c.priceMin !== null && c.priceMax !== null) parts.push(`${money(c.priceMin)}–${money(c.priceMax)}`);
  else if (c.priceMax !== null) parts.push(`up to ${money(c.priceMax)}`);
  else if (c.priceMin !== null) parts.push(`from ${money(c.priceMin)}`);
  if (c.keywords.length) parts.push(`"${c.keywords.join(", ")}"`);
  return parts.join(" · ");
}

// ── Area matching (PRO-04) ───────────────────────────────────────────────────────────

const ROMAN: Record<string, string> = {
  i: "1", ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9", x: "10", xi: "11", xii: "12",
};
const AREA_FILLER = new Set(["in", "near", "the", "of", "and", "area", "town", "city"]);

/** Lower-case words and numbers, accents removed, "Gulberg-III" / "gulberg3" → ["gulberg", "3"], "3rd" → "3". */
function areaTokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .flatMap((t) => t.match(/[a-z]+|\d+/g) ?? [])
    // Listings often type Roman numerals with the letter L ("Gulberg lll"); a single "l" stays a letter (Block L).
    .map((t) => (/^[il]{2,3}$/.test(t) ? t.replace(/l/g, "i") : t))
    .map((t) => ROMAN[t] ?? t)
    .filter((t, i, all) => !(/^(st|nd|rd|th)$/.test(t) && /^\d+$/.test(all[i - 1] ?? "")));
}

/**
 * Whether a place's address is inside the area the user typed. Every word of the area must be in the address,
 * and a number stays with the word before it, so "Gulberg 3" matches "Gulberg III, Lahore" but not
 * "Gulberg 2, Lahore" (and not an address that merely has a house number 3). "Phase V" equals "Phase 5".
 * Filler words and two-letter codes ("PK", "AE") are not required. An area with nothing left to check matches.
 */
export function addressMatchesArea(area: string, address: string): boolean {
  const phrases: string[][] = [];
  for (const t of areaTokens(area)) {
    if (AREA_FILLER.has(t) || /^[a-z]{1,2}$/.test(t)) continue;
    if (/^\d+$/.test(t) && phrases.length) phrases[phrases.length - 1].push(t);
    else phrases.push([t]);
  }
  if (!phrases.length) return true;
  const haystack = ` ${areaTokens(address).join(" ")} `;
  return phrases.every((p) => haystack.includes(` ${p.join(" ")} `));
}

/** What kind of business a directory search looks for: "restaurants", "villa real estate agencies". */
export function businessWhat(c: ProspectCriteria): string {
  return c.category || c.keywords.join(" ") || (c.propertyType ? `${c.propertyType} real estate agencies` : "businesses");
}

/** The text query for a business directory (Google Places): "restaurants in Dubai Marina, AE". */
export function businessQuery(c: ProspectCriteria): string {
  const what = businessWhat(c);
  const where = c.locations.join(", ") || "";
  return `${what}${where ? ` in ${where}` : ""}${c.country && where ? `, ${c.country}` : !where && c.country ? ` in ${c.country}` : ""}`.trim();
}

/** UK SIC 2007 codes for common categories (Companies House search by industry). */
const SIC: Array<[RegExp, string[]]> = [
  [/real estate|property|propert(y|ies) management|letting|estate agen/i, ["68100", "68201", "68209", "68310", "68320"]],
  [/holiday|short[- ]?(let|stay)|hotel|hospitality|guest ?house|serviced apartment/i, ["55100", "55201", "55202", "55209"]],
  [/restaurant|caf[eé]|coffee|food service|takeaway/i, ["56101", "56102", "56103"]],
  [/dent(al|ist)/i, ["86230"]],
  [/clinic|doctor|medical|healthcare|physio/i, ["86210", "86220", "86900"]],
  [/law|legal|solicitor|barrister/i, ["69101", "69102", "69109"]],
  [/account(ant|ing)|bookkeep|audit|tax advis/i, ["69201", "69202", "69203"]],
  [/marketing|advertising|agency|digital media/i, ["73110", "73120", "73200"]],
  [/software|saas|\bit\b|tech(nology)? (company|firm)|web develop/i, ["62012", "62020", "62090"]],
  [/construction|builder|contractor/i, ["41201", "41202", "43999"]],
  [/cleaning|facilit(y|ies) management/i, ["81210", "81221", "81222", "81229"]],
  [/recruit|staffing|employment agenc/i, ["78109", "78200", "78300"]],
  [/consult/i, ["70229"]],
  [/gym|fitness/i, ["93130"]],
  [/beauty|salon|hair|barber|spa\b/i, ["96020", "96040"]],
  [/architect/i, ["71111"]],
  [/insurance/i, ["65120", "66220"]],
  [/travel agen|tour operator/i, ["79110", "79120"]],
];

export function sicCodesFor(c: Pick<ProspectCriteria, "category" | "keywords" | "propertyType" | "target">): string[] {
  const text = [c.category, ...c.keywords, c.target === "property_owners" ? "real estate" : ""].filter(Boolean).join(" ");
  return [...new Set(SIC.filter(([re]) => re.test(text)).flatMap(([, codes]) => codes))];
}

// ── Choosing sources (PRO-03 / PRO-04) ───────────────────────────────────────────────

export interface SourceOption { key: string; name: string; status: string; category: string; regions: string[]; configured: boolean }
export interface SourceChoice { key: string; name: string; available: boolean; recommended: boolean; reason: string }

/** Which sources fit the criteria: the ones offered (allowed and set up) first, with a reason for each. */
export function chooseSources(c: ProspectCriteria, sources: SourceOption[]): SourceChoice[] {
  const by = new Map(sources.map((s) => [s.key, s]));
  const out: SourceChoice[] = [];
  const add = (key: string, recommended: boolean, why: string) => {
    const s = by.get(key);
    if (!s) return;
    const regionOk = !s.regions.length || !c.country || s.regions.includes(c.country);
    const available = s.status === "allowed" && s.configured && regionOk;
    const reason = s.status !== "allowed"
      ? `${why} Not offered yet: ${s.status === "not_allowed" ? "not allowed" : "waiting for a contract and the admin's approval"}.`
      : !s.configured ? `${why} The admin hasn't connected it yet.`
      : !regionOk ? `Covers ${s.regions.join(", ")} only.`
      : why;
    out.push({ key, name: s.name, available, recommended: recommended && available, reason });
  };
  if (c.target === "property_owners") {
    for (const s of sources.filter((x) => x.category === "licensed_feed")) {
      add(s.key, true, "Property listings with their owners or agents, from a licensed partner feed.");
    }
    add("google_places", false, "Finds real-estate agencies and property managers as businesses, not individual listings.");
  } else if (c.target === "companies") {
    add("companies_house", c.country === "GB" || !c.country, "Registered UK companies by area and industry (SIC code).");
    add("apify", true, "Businesses on Google Maps by category and area, with the emails on their websites (Apify).");
    add("google_places", !c.country || c.country !== "GB", "Businesses on Google Maps by category and area.");
  } else {
    add("google_places", true, "Businesses on Google Maps by category and area.");
    add("apify", c.target === "people", "Businesses on Google Maps by category and area, with the emails on their websites (Apify).");
    add("companies_house", false, "Registered UK companies by area and industry (SIC code).");
  }
  add("user_import", false, "Upload your own list (CSV or Excel) into this search.");
  const seen = new Set<string>();
  return out.filter((x) => (seen.has(x.key) ? false : (seen.add(x.key), true)))
    .sort((a, b) => Number(b.recommended) - Number(a.recommended) || Number(b.available) - Number(a.available));
}

// ── De-duplication (PRO-02) ──────────────────────────────────────────────────────────

const normEmail = (v: string) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()) ? v.trim().toLowerCase() : null);
const normPhone = (v: string) => { const d = v.replace(/\D/g, ""); return d.length >= 7 ? d.slice(-10) : null; };
const normDomain = (v: string) => {
  const h = v.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#:]/)[0];
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h) ? h : null;
};
const COMPANY_SUFFIX = /\b(llc|l\.l\.c|ltd|limited|plc|inc|incorporated|fze|fzco|fz-llc|fz llc|dmcc|co|company|corp|corporation|gmbh|llp|pvt|private|est|establishment|trading)\b\.?/g;
export function normalizeCompany(v: string): string | null {
  const n = v.toLowerCase().replace(/&/g, " and ").replace(COMPANY_SUFFIX, " ").replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();
  return n.length >= 2 ? n : null;
}

/**
 * Keys that mean "the same prospect": an email, a phone number, a listing ID (per source), or for companies the
 * company name or website. Two records sharing any key are merged.
 */
export function dedupeKeysOf(kind: "company" | "person", fields: Record<string, string | null | undefined>, sourceKey?: string): string[] {
  const keys = new Set<string>();
  const get = (f: string) => (typeof fields[f] === "string" ? String(fields[f]) : "");
  const e = normEmail(get("email"));
  if (e) keys.add(`e:${e}`);
  const p = normPhone(get("phone"));
  if (p) keys.add(`p:${p}`);
  if (get("listing_id").trim()) keys.add(`l:${sourceKey ?? ""}:${get("listing_id").trim().toLowerCase()}`);
  if (get("place_id").trim()) keys.add(`g:${get("place_id").trim()}`);
  if (get("company_number").trim()) keys.add(`n:${get("company_number").trim().toUpperCase()}`);
  if (kind === "company") {
    const c = normalizeCompany(get("company") || get("name"));
    if (c) keys.add(`c:${c}`);
    const d = normDomain(get("website"));
    if (d) keys.add(`d:${d}`);
  }
  return [...keys];
}

// ── Listings (PRO-04 property feed) ──────────────────────────────────────────────────

const SYNONYMS: Record<string, string[]> = {
  apartment: ["apartment", "flat", "studio", "hotel apartment", "condo", "unit"],
  villa: ["villa", "house", "detached"],
  townhouse: ["townhouse", "town house"],
  office: ["office", "commercial office"],
};

/** Whether a listing matches the criteria (area / city, type, bedrooms, rent or sale, price). */
export function listingMatches(l: Record<string, string | undefined>, c: ProspectCriteria): boolean {
  const has = (v: string | undefined) => typeof v === "string" && v.trim() !== "";
  if (c.locations.length) {
    const where = `${l.area ?? ""} ${l.city ?? ""} ${l.address ?? ""}`.toLowerCase();
    if (!c.locations.some((loc) => where.includes(loc.toLowerCase()))) return false;
  }
  if (c.country && has(l.country) && l.country!.trim().toUpperCase() !== c.country) return false;
  if (c.propertyType) {
    const t = (l.property_type ?? "").toLowerCase();
    if (!(SYNONYMS[c.propertyType] ?? [c.propertyType]).some((s) => t.includes(s))) return false;
  }
  if (c.bedroomsMin !== null || c.bedroomsMax !== null) {
    const raw = (l.bedrooms ?? "").toLowerCase();
    const b = /studio/.test(raw) ? 0 : Number.parseInt(raw, 10);
    if (!Number.isFinite(b)) return false;
    if (c.bedroomsMin !== null && b < c.bedroomsMin) return false;
    if (c.bedroomsMax !== null && b > c.bedroomsMax) return false;
  }
  if (c.listingType) {
    const t = (l.listing_type ?? "").toLowerCase();
    const isRent = /rent|lease|let/.test(t), isSale = /sale|sell|buy/.test(t);
    if (c.listingType === "rent" ? !isRent : !isSale) return false;
  }
  if (c.priceMin !== null || c.priceMax !== null) {
    const price = parseAmount(l.price ?? "");
    if (price === null) return false;
    if (c.priceMin !== null && price < c.priceMin) return false;
    if (c.priceMax !== null && price > c.priceMax) return false;
  }
  if (c.keywords.length) {
    const all = Object.values(l).join(" ").toLowerCase();
    if (!c.keywords.every((k) => all.includes(k.toLowerCase()))) return false;
  }
  return true;
}

/** Maps a feed item to prospect fields with the admin's mapping ({ field: "path.in.item" }); unmapped fields keep their name. */
export function mapFeedItem(item: Record<string, unknown>, mapping: Record<string, string>): Record<string, string> {
  const pick = (path: string): unknown => path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as any)[k] : undefined), item);
  const out: Record<string, string> = {};
  const fields = ["listing_id", "listing_url", "property_type", "bedrooms", "listing_type", "price", "currency", "area", "city", "country", "address", "name", "company", "email", "phone", "title", "website"];
  for (const f of fields) {
    const v = pick(mapping[f] ?? f);
    if (v !== undefined && v !== null && typeof v !== "object" && String(v).trim()) out[f] = String(v).trim().slice(0, 500);
  }
  return out;
}

// ── Next action (PRO-02) ─────────────────────────────────────────────────────────────

export interface RunInfo { status: string; nextRunAt: string | null; nextStep: string | null }

export function nextAction(status: string, reachable: boolean, run: RunInfo | null): string {
  if (run && (run.status === "active" || run.status === "waiting")) {
    return run.nextStep ? `${run.nextStep}${run.nextRunAt ? ` · ${run.nextRunAt}` : ""}` : "In the sequence";
  }
  switch (status) {
    case "new": return "Review the details";
    case "reviewed": return "Approve or reject";
    case "approved": return reachable ? "Waiting to be contacted by a campaign" : "Add an email or phone number (Edit or Find emails)";
    case "contacted": return "Sequence finished: follow up or mark lost";
    case "replied": return "Read the reply and answer";
    case "interested": return "Book a meeting";
    case "meeting_booked": return "Hold the meeting, then mark won or lost";
    default: return "None";
  }
}

// ── Draft campaign (PRO-03 / PRO-06) ─────────────────────────────────────────────────

export const CHANNELS = ["email", "whatsapp", "sms", "call"] as const;
export type Channel = (typeof CHANNELS)[number];

export interface ProspectDraft {
  objective: string;
  offer: string;
  proposal: string;
  agent: { name: string; persona: string; firstMessage: string; script: string };
  channels: Channel[];
  dailyCap: number;
  messages: {
    firstEmail: { subject: string; body: string };
    followUp: string; // WhatsApp / SMS
    finalEmail: { subject: string; body: string };
  };
}

export const DEFAULT_DAILY_CAP = 50;
export const MAX_DAILY_CAP = 1000;

/** "objectionHandling" / "opt_out" → "Objection handling" / "Opt out". */
const sectionLabel = (key: string) => {
  const words = key.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * Text from an AI answer that should be text but sometimes comes structured: a list becomes numbered lines, an
 * object ({ opening, value, … }) numbered "Section: text" lines, so a call script never shows as "[object Object]".
 */
export function draftText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v !== "object") return String(v).trim();
  const parts: Array<[string | null, string]> = Array.isArray(v)
    ? v.map((x) => [null, draftText(x)])
    : Object.entries(v as Record<string, unknown>).map(([k, x]) => [sectionLabel(k), draftText(x)]);
  return parts.filter(([, t]) => t)
    .map(([label, t], i) => (label ? `${i + 1}. ${label}: ${t}` : /^\d+[.)]\s/.test(t) ? t : `${i + 1}. ${t}`))
    .join("\n");
}

export function normalizeDraft(raw: any, base?: ProspectDraft): ProspectDraft {
  const r = raw && typeof raw === "object" ? raw : {};
  const b = base ?? fallbackDraft(normalizeCriteria({}), { offer: null, objective: null }, "");
  const pick = (v: unknown, d: string, max: number) => (v === undefined ? d : str(v, max) || d);
  const text = (v: unknown, d: string, max: number) => (v === undefined ? d : draftText(v).slice(0, max) || d);
  const channels = Array.isArray(r.channels) ? [...new Set(r.channels.filter((c: unknown) => (CHANNELS as readonly unknown[]).includes(c)))] as Channel[] : b.channels;
  const cap = r.dailyCap === undefined ? b.dailyCap : Math.max(1, Math.min(MAX_DAILY_CAP, Math.round(Number(r.dailyCap) || b.dailyCap)));
  const m = r.messages ?? {};
  return {
    objective: pick(r.objective, b.objective, 500),
    offer: pick(r.offer, b.offer, 1000),
    proposal: text(r.proposal, b.proposal, 4000),
    agent: {
      name: pick(r.agent?.name, b.agent.name, 80),
      persona: text(r.agent?.persona, b.agent.persona, 1000),
      firstMessage: text(r.agent?.firstMessage, b.agent.firstMessage, 500),
      script: text(r.agent?.script, b.agent.script, 6000),
    },
    channels: channels.length ? channels : b.channels,
    dailyCap: cap,
    messages: {
      firstEmail: { subject: pick(m.firstEmail?.subject, b.messages.firstEmail.subject, 200), body: text(m.firstEmail?.body, b.messages.firstEmail.body, 6000) },
      followUp: text(m.followUp, b.messages.followUp, 1000),
      finalEmail: { subject: pick(m.finalEmail?.subject, b.messages.finalEmail.subject, 200), body: text(m.finalEmail?.body, b.messages.finalEmail.body, 6000) },
    },
  };
}

/** A draft without AI: plain, honest copy from the brief. */
export function fallbackDraft(c: ProspectCriteria, intent: BriefIntent, business: string): ProspectDraft {
  const offer = intent.offer || "our services";
  const who = c.target === "property_owners" ? "property owners" : c.category || "businesses";
  const place = c.locations[0] ?? "your area";
  const me = business || "our team";
  const subject = c.target === "property_owners" ? `Your ${c.propertyType ?? "property"} in ${place}` : `A quick idea for {{contact.company|your business}}`;
  return {
    objective: intent.objective || `Offer ${who} ${offer} and book a meeting`,
    offer,
    proposal: `${me} offers ${offer} to ${who} in ${place}. We take care of the work end to end, report clearly, and you stay in control. A short call is enough to see whether it fits.`,
    agent: {
      name: `${(intent.offer ? offer.replace(/^our\s+/i, "") : "Outreach").replace(/\b\w/g, (x) => x.toUpperCase()).slice(0, 40)} caller`,
      persona: `A polite, concise representative of ${me} calling ${who}. Says early that it is an AI assistant calling for ${me}. Never pushy; ends the call at once if the person isn't interested and offers to remove them from the list.`,
      firstMessage: `Hello, this is the AI assistant of ${me}. Is this a good moment for a short question about your ${c.target === "property_owners" ? "property" : "business"} in ${place}?`,
      script: [
        `1. Introduce ${me} and why you are calling: ${offer}.`,
        "2. Ask one question to check whether it is relevant (for example whether they manage it themselves today).",
        "3. If relevant: explain the main benefit in one or two sentences and offer a short meeting; book it with the booking tool.",
        "4. Objections: answer briefly and honestly; never invent prices or promises. If unsure, offer to send details by email.",
        "5. Not interested or asks to stop: thank them, confirm they won't be contacted again, end the call.",
      ].join("\n"),
    },
    channels: ["email", "whatsapp", "call"],
    dailyCap: DEFAULT_DAILY_CAP,
    messages: {
      firstEmail: {
        subject,
        body: `Hi {{contact.firstName|there}},\n\n{{contact.customFields.intro|I came across your details while looking at ${who} in ${place}.}}\n\n${me} offers ${offer}. Would a 15-minute call this week be useful to see whether it fits?\n\nBest regards,\n${me}`,
      },
      followUp: `Hi {{contact.firstName|there}}, I emailed you about ${offer} for your ${c.target === "property_owners" ? "property" : "business"} in ${place}. Would a short call this week suit you?`,
      finalEmail: {
        subject: `Last note: ${offer}`.slice(0, 120),
        body: `Hi {{contact.firstName|there}},\n\nI won't keep writing. If ${offer} becomes interesting later, just reply to this email and we'll set up a short call.\n\nBest regards,\n${me}`,
      },
    },
  };
}

/**
 * The sequence for a prospect campaign (PRO-06): Day 0 email → Day 1 WhatsApp or SMS → Day 3 AI call → Day 7 final
 * email, keeping only the chosen channels. `callCampaignId` is the call campaign whose agent makes the call.
 */
export function draftSteps(d: ProspectDraft, opts: { callCampaignId?: string | null; followUpChannel?: "whatsapp" | "sms"; whatsappTemplate?: string | null } = {}): CampaignStep[] {
  const steps: CampaignStep[] = [];
  let day = 0;
  const waitUntil = (target: number) => {
    if (steps.length && target > day) steps.push({ key: `w${target}`, type: "wait", days: target - day, hours: 0 });
    day = Math.max(day, target);
  };
  if (d.channels.includes("email")) steps.push({ key: "email1", type: "email", subject: d.messages.firstEmail.subject, body: d.messages.firstEmail.body });
  const follow = opts.followUpChannel ?? (d.channels.includes("whatsapp") ? "whatsapp" : d.channels.includes("sms") ? "sms" : null);
  if (follow && d.channels.includes(follow)) {
    waitUntil(1);
    steps.push(follow === "whatsapp"
      ? { key: "wa1", type: "whatsapp", templateName: opts.whatsappTemplate ?? "", language: "en_US", bodyParams: ["{{contact.firstName|there}}"] }
      : { key: "sms1", type: "sms", body: d.messages.followUp });
  }
  if (d.channels.includes("call")) {
    waitUntil(3);
    steps.push({ key: "call1", type: "call", campaignId: opts.callCampaignId ?? "" });
  }
  if (d.channels.includes("email")) {
    waitUntil(7);
    steps.push({ key: "email2", type: "email", subject: d.messages.finalEmail.subject, body: d.messages.finalEmail.body });
  }
  return steps;
}

/** A one-line opening without AI from the prospect's own details. */
export function templateIntro(f: Record<string, string | undefined>): string {
  if (f.property_type || f.area) {
    const beds = f.bedrooms ? (/^0$|studio/i.test(f.bedrooms) ? "studio " : `${f.bedrooms}-bedroom `) : "";
    const what = `${beds}${(f.property_type ?? "property").toLowerCase()}`.trim();
    return `I saw your ${what}${f.area ? ` in ${f.area}` : ""}${f.listing_type ? ` listed for ${/rent|lease/i.test(f.listing_type) ? "rent" : "sale"}` : ""}.`;
  }
  if (f.company) return `I came across ${f.company}${f.city ? ` in ${f.city}` : ""}${f.industry ? ` while looking at ${f.industry} businesses` : ""}.`;
  return "";
}
