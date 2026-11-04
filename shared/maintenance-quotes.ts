/**
 * HHO-10 / HHO-11 / HHO-13: reading suppliers' replies and choosing between quotes. Pure: the
 * server, the supplier's link page and the tests share it.
 *
 *   parseQuoteReply()   "can come at 6pm, 350 AED" → price, earliest time, inclusions, warranty,
 *                       validity — or a decline ("sorry, fully booked"). Rules first; the server
 *                       asks the AI only when they find no price.
 *   parseJobReply()     what a booked supplier says about the job: confirmed, can't make it, on
 *                       the way, arrived, done (with the final cost, if they give one).
 *   rankQuotes()        best first by price, how soon they can come and their track record —
 *                       weighted by the ticket's urgency — with a one-sentence reason.
 * Times are read in the property's time zone.
 */

export const QUOTE_REQUEST_STATUSES = ["sent", "failed", "quoted", "declined", "no_response", "booked", "lost", "withdrawn"] as const;
export type QuoteRequestStatus = (typeof QUOTE_REQUEST_STATUSES)[number];
export const QUOTE_REQUEST_STATUS_LABEL: Record<QuoteRequestStatus, string> = {
  sent: "Waiting for reply", failed: "Not delivered", quoted: "Quoted", declined: "Declined", no_response: "No reply",
  booked: "Booked", lost: "Not chosen", withdrawn: "Withdrawn",
};

/** Reply time per urgency, in minutes (the quote round closes then). */
export const DEFAULT_REPLY_MINUTES = { emergency: 30, same_day: 120, can_wait: 24 * 60 } as const;

// ── Time ─────────────────────────────────────────────────────────────────────────────

type Parts = { y: number; m: number; d: number; h: number; min: number; weekday: number };

export function localParts(at: Date, zone: string): Parts {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short",
  }).formatToParts(at).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute, weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday) };
}

/** The instant of a wall-clock time in `zone` (day overflow allowed: d = 32 is the next month). */
export function zonedInstant(y: number, m: number, d: number, h: number, min: number, zone: string): Date {
  const wanted = Date.UTC(y, m - 1, d, h, min);
  let at = wanted;
  for (let i = 0; i < 2; i++) {
    const p = localParts(new Date(at), zone);
    at += wanted - Date.UTC(p.y, p.m - 1, p.d, p.h, p.min);
  }
  return new Date(at);
}

/** "today 18:00", "tomorrow 09:30", "Thu 6 Nov, 10:00" — in the property's zone. */
export function formatWhen(at: Date, now: Date, zone: string) {
  const a = localParts(at, zone);
  const n = localParts(now, zone);
  const hm = `${String(a.h).padStart(2, "0")}:${String(a.min).padStart(2, "0")}`;
  const days = Math.round((Date.UTC(a.y, a.m - 1, a.d) - Date.UTC(n.y, n.m - 1, n.d)) / 86_400_000);
  if (days === 0) return `today ${hm}`;
  if (days === 1) return `tomorrow ${hm}`;
  return `${new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short" }).format(at)}, ${hm}`;
}

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const UNIT_MIN: Record<string, number> = { m: 1, min: 1, mins: 1, minute: 1, minutes: 1, h: 60, hr: 60, hrs: 60, hour: 60, hours: 60 };

/**
 * When they say they can come: an instant (null when only vague) and the words for people.
 * A time already past today means tomorrow; a day without a time means 09:00 that day (or now).
 */
export function parseWhen(text: string, now: Date, zone: string): { at: Date | null; text: string } | null {
  const t = ` ${text.toLowerCase().replace(/\s+/g, " ")} `;
  if (/\b(right now|now|asap|right away|immediately|straight away)\b/.test(t) && !/\b(not|can'?t)\b[^.]*\bnow\b/.test(t)) {
    return { at: now, text: "right away" };
  }
  const inRel = /\b(?:in|within)\s+(an?|half an|\d+(?:\.\d+)?)\s*(m|mins?|minutes?|h|hrs?|hours?)\b/.exec(t);
  if (inRel) {
    const n = inRel[1].startsWith("half") ? 0.5 : /^an?$/.test(inRel[1]) ? 1 : Number(inRel[1]);
    const at = new Date(now.getTime() + n * UNIT_MIN[inRel[2]] * 60_000);
    return { at, text: formatWhen(at, now, zone) };
  }

  const n = localParts(now, zone);
  let dayOffset: number | null = null;
  if (/\b(tomorrow|tmrw|tmr|tomorow)\b/.test(t)) dayOffset = 1;
  else if (/\b(today|tonight|this (morning|afternoon|evening))\b/.test(t)) dayOffset = 0;
  else {
    const named = DAYS.findIndex((d) => new RegExp(`\\b(${d}|${d.slice(0, 3)})\\b`).test(t));
    if (named >= 0) dayOffset = (named - n.weekday + 7) % 7 || 7;
  }

  let h: number | null = null;
  let min = 0;
  const clock = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\s*(am|pm|a\.m\.|p\.m\.)?(?![\d])/.exec(t);
  const ampm = /\b(1[0-2]|0?[1-9])\s*(am|pm|a\.m\.|p\.m\.)/.exec(t);
  const at = /\b(?:at|by|around|after|from)\s+(1[0-2]|0?[1-9])(?![\d:.]|\s*(?:aed|dhs?|usd|\$|eur|gbp|%|days?|months?|years?|weeks?))\b/.exec(t);
  if (clock) {
    h = Number(clock[1]); min = Number(clock[2]);
    if (clock[3]?.startsWith("p") && h < 12) h += 12;
    if (clock[3]?.startsWith("a") && h === 12) h = 0;
  } else if (ampm) {
    h = Number(ampm[1]) % 12 + (ampm[2].startsWith("p") ? 12 : 0);
  } else if (at) {
    h = Number(at[1]);
    if (h <= 7 || /\b(tonight|evening|afternoon)\b/.test(t)) h += 12; // "at 6" = 18:00
  } else if (/\bnoon|midday\b/.test(t)) h = 12;
  else if (/\b(tonight|evening)\b/.test(t)) h = 18;
  else if (/\bafternoon\b/.test(t)) h = 14;
  else if (/\bmorning\b/.test(t)) h = 9;

  if (h == null && dayOffset == null) return null;
  if (h == null) {
    // A day only: from 09:00 that day (today: from now).
    const start = zonedInstant(n.y, n.m, n.d + (dayOffset ?? 0), 9, 0, zone);
    const when = dayOffset === 0 && start < now ? now : start;
    return { at: when, text: dayOffset === 0 ? "today" : dayOffset === 1 ? "tomorrow" : formatWhen(when, now, zone).replace(/, 09:00$/, "") };
  }
  let instant = zonedInstant(n.y, n.m, n.d + (dayOffset ?? 0), h, min, zone);
  if (dayOffset == null && instant.getTime() < now.getTime() - 15 * 60_000) instant = zonedInstant(n.y, n.m, n.d + 1, h, min, zone);
  return { at: instant, text: formatWhen(instant, now, zone) };
}

// ── Prices ───────────────────────────────────────────────────────────────────────────

const CURRENCY_WORDS: Array<[RegExp, string]> = [
  [/^(aed|dhs?|dirhams?|dirham)$/i, "AED"], [/^(usd|\$|dollars?)$/i, "USD"], [/^(eur|€|euros?)$/i, "EUR"], [/^(gbp|£|pounds?)$/i, "GBP"],
  [/^(sar|riyals?)$/i, "SAR"], [/^qar$/i, "QAR"], [/^omr$/i, "OMR"], [/^kwd$/i, "KWD"], [/^bhd$/i, "BHD"], [/^(inr|rs\.?|rupees?)$/i, "INR"], [/^pkr$/i, "PKR"],
];
const CUR = String.raw`aed|dhs?|dirhams?|usd|\$|dollars?|eur|€|euros?|gbp|£|pounds?|sar|riyals?|qar|omr|kwd|bhd|inr|rs\.?|rupees?|pkr`;
const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const currencyOf = (word: string) => CURRENCY_WORDS.find(([re]) => re.test(word.trim()))?.[1] ?? null;
const toNumber = (s: string) => Number(s.replace(/,/g, ""));

/** The price in a message ("350 AED", "AED 1,200", "price 400", "it will be 250"), or null. */
export function parseAmount(text: string): { amount: number; currency: string | null } | null {
  // Times, durations and warranty terms first, so "6pm" or "3 months" is never a price.
  const t = ` ${text.toLowerCase()} `
    .replace(/\b([01]?\d|2[0-3])[:.][0-5]\d\b/g, " ")
    .replace(/\b\d{1,2}\s*(am|pm|a\.m\.|p\.m\.)/g, " ")
    .replace(new RegExp(String.raw`\b(\d+(?:\.\d+)?)\s*(m|mins?|minutes?|h|hrs?|hours?|days?|weeks?|months?|years?|yrs?)\b`, "g"), " ")
    .replace(/#\d+/g, " ")
    .replace(/\+?\d[\d\s-]{8,}\d/g, " "); // phone numbers
  const tagged = new RegExp(String.raw`(?:(${CUR})\s*(${NUM}))|(?:(${NUM})\s*(${CUR}))(?![a-z])`, "i").exec(t);
  if (tagged) {
    const amount = toNumber(tagged[2] ?? tagged[3]);
    if (Number.isFinite(amount) && amount > 0) return { amount, currency: currencyOf(tagged[1] ?? tagged[4]) };
  }
  const worded = new RegExp(String.raw`\b(?:price|cost|costs|charge|charges|quote|total|fee|for|is|be|pay)\s*(?:is|of|will be|would be|:|=|-)?\s*(${NUM})\b`, "i").exec(t);
  if (worded && toNumber(worded[1]) >= 10) return { amount: toNumber(worded[1]), currency: null };
  const lone = [...t.matchAll(new RegExp(String.raw`(?<![\w.])(${NUM})(?![\w.])`, "g"))].map((m) => toNumber(m[1])).filter((n) => n >= 20 && n < 1e7);
  return lone.length === 1 ? { amount: lone[0], currency: null } : null;
}

// ── Supplier replies ─────────────────────────────────────────────────────────────────

export type ParsedQuote = {
  decline: boolean;
  amount: number | null;
  currency: string | null;
  when: { at: string | null; text: string } | null;
  inclusions: string | null;
  warranty: string | null;
  validDays: number | null;
};

const DECLINE = /\b(no|nope|not available|unavailable|can'?t|cannot|can not|busy|fully booked|booked up|sorry|decline|pass|not possible|don'?t do|do not do|not interested|out of town)\b/;

/** A supplier's answer to a quote request. A price makes it a quote, whatever else it says. */
export function parseQuoteReply(text: string, ctx: { now: Date; timeZone: string }): ParsedQuote {
  const t = text.toLowerCase();
  const price = parseAmount(text);
  const when = parseWhen(text, ctx.now, ctx.timeZone);
  const warranty = /(\d+)\s*(day|week|month|year)s?\s*(?:of\s+)?(?:warranty|guarantee)|(?:warranty|guarantee)\s*(?:of|for|:)?\s*(\d+)\s*(day|week|month|year)s?/.exec(t);
  const valid = /valid(?:\s+for)?\s+(\d+)\s*(day|week)s?/.exec(t);
  const incl = /\b(?:incl(?:uding|udes|uded|\.)?|with)\s+([a-z][a-z ,&/+-]{2,60}?)(?=[.;!\n]|,\s*(?:can|will|valid|warranty|available)|$)/.exec(t);
  const extra = /\b(parts?|materials?|spares?)\s+(?:are\s+|is\s+)?(extra|not included|separate|additional)/.exec(t);
  const n = warranty ? Number(warranty[1] ?? warranty[3]) : 0;
  return {
    decline: !price && DECLINE.test(t),
    amount: price?.amount ?? null,
    currency: price?.currency ?? null,
    when: when ? { at: when.at ? when.at.toISOString() : null, text: when.text } : null,
    inclusions: [incl ? `including ${incl[1].trim()}` : null, extra ? `${extra[1]} ${extra[2]}` : null].filter(Boolean).join("; ") || null,
    warranty: warranty ? `${n} ${warranty[2] ?? warranty[4]}${n === 1 ? "" : "s"}` : null,
    validDays: valid ? Number(valid[1]) * (valid[2] === "week" ? 7 : 1) : null,
  };
}

export type JobReply = "cant_make_it" | "done" | "started" | "on_way" | "confirm";

/** What a booked supplier's message means for the job (null = just a comment). */
export function parseJobReply(text: string): JobReply | null {
  const t = ` ${text.toLowerCase().replace(/\s+/g, " ")} `;
  if (/\b(can'?t|cannot|can not|won'?t be able to|not able to)\s+(make it|come|attend|do it)|\b(cancel|reschedule|postpone)\b/.test(t)) return "cant_make_it";
  if (/\b(done|finished|completed|complete now|fixed|repaired|sorted|all good now|working now|job (is )?(done|complete))\b/.test(t) && !/\b(not|isn'?t|wasn'?t)\s+(done|finished|fixed|completed)\b/.test(t)) return "done";
  if (/\b(arrived|i'?m here|we'?re here|on site|at the (property|door|villa|apartment|building)|starting( now)?|started|working on it)\b/.test(t)) return "started";
  if (/\b(on (my|the|our) way|omw|leaving now|coming now|be there in|heading (there|over))\b/.test(t)) return "on_way";
  if (/(^|\s)(ok|okay|k|confirm(ed)?|yes|yep|sure|noted|will be there|see you|done deal|fine|agreed|👍)(\s|[.!]|$)/.test(t)) return "confirm";
  return null;
}

// ── Choosing ─────────────────────────────────────────────────────────────────────────

export type RankableQuote = {
  id: string;
  supplierName: string;
  amount: number;
  currency: string;
  earliestAt: string | null;
  earliestText: string | null;
  rating: number | null;
  completionRate: number | null;
  jobs: number;
  warranty: string | null;
  preferred: boolean;
  expiredDocuments: boolean;
};

const WEIGHTS: Record<string, { price: number; time: number; quality: number }> = {
  emergency: { price: 0.2, time: 0.5, quality: 0.3 },
  same_day: { price: 0.35, time: 0.35, quality: 0.3 },
  can_wait: { price: 0.5, time: 0.15, quality: 0.35 },
};
/** How many hours of waiting halve the time score, per urgency. */
const PATIENCE_HOURS: Record<string, number> = { emergency: 1, same_day: 4, can_wait: 24 };

const money = (amount: number, currency: string) => `${currency} ${amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const joinAnd = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/**
 * Best first. Price: the cheapest scores 1. Time: sooner is better, the more so the more urgent.
 * Track record: rating and completion rate (no history = neutral), preferred +0.1; expired
 * documents cost 20%. The reason says why the first one, in one sentence.
 */
export function rankQuotes<Q extends RankableQuote>(quotes: Q[], urgency: string, now: Date): { ranked: Array<Q & { score: number }>; reason: string | null } {
  if (!quotes.length) return { ranked: [], reason: null };
  const w = WEIGHTS[urgency] ?? WEIGHTS.same_day;
  const patience = PATIENCE_HOURS[urgency] ?? 4;
  const cheapest = Math.min(...quotes.map((q) => q.amount));
  const hoursOf = (q: RankableQuote) => (q.earliestAt ? Math.max(0, (Date.parse(q.earliestAt) - now.getTime()) / 3_600_000) : null);
  const scored = quotes.map((q) => {
    const price = q.amount > 0 ? cheapest / q.amount : 1;
    const hours = hoursOf(q);
    const time = hours == null ? 0.3 : 1 / (1 + hours / patience);
    const parts = [q.rating != null ? q.rating / 5 : null, q.completionRate != null && q.jobs >= 2 ? q.completionRate / 100 : null].filter((x): x is number => x != null);
    const quality = Math.min(1, (parts.length ? parts.reduce((a, b) => a + b, 0) / parts.length : 0.7) + (q.preferred ? 0.1 : 0));
    const score = (w.price * price + w.time * time + w.quality * quality + (q.warranty ? 0.03 : 0)) * (q.expiredDocuments ? 0.8 : 1);
    return { ...q, score: Math.round(score * 1000) / 1000 };
  });
  const ranked = scored.sort((a, b) => b.score - a.score || a.amount - b.amount || a.supplierName.localeCompare(b.supplierName));
  return { ranked, reason: recommendationReason(ranked) };
}

function recommendationReason(ranked: RankableQuote[]) {
  const [best, ...rest] = ranked;
  const when = best.earliestText ? `can come ${best.earliestText}` : null;
  if (!rest.length) return `${best.supplierName} is the only supplier who quoted: ${joinAnd([money(best.amount, best.currency), when].filter((x): x is string => !!x))}.`;
  const minOther = Math.min(...rest.map((q) => q.amount));
  const at = (q: RankableQuote) => (q.earliestAt ? Date.parse(q.earliestAt) : Infinity);
  const soonest = at(best) < Infinity && rest.every((q) => at(best) < at(q));
  const bestRated = best.rating != null && rest.every((q) => q.rating == null || best.rating! > q.rating);
  const strengths = [
    best.amount <= minOther ? `the cheapest (${money(best.amount, best.currency)})` : null,
    soonest ? `can come soonest (${best.earliestText})` : null,
    bestRated ? `is the best rated (★ ${best.rating!.toFixed(1)})` : null,
    best.preferred ? "is your preferred supplier" : null,
    best.warranty && !rest.some((q) => q.warranty) ? `gives a ${best.warranty} warranty` : null,
  ].filter((x): x is string => !!x);
  // "is the cheapest" reads better with its verb.
  if (strengths[0]?.startsWith("the cheapest")) strengths[0] = `is ${strengths[0]}`;
  const cheaper = rest.filter((q) => q.amount < best.amount).sort((a, b) => a.amount - b.amount)[0];
  const tradeOff = cheaper ? `costs ${money(best.amount - cheaper.amount, best.currency)} more than ${cheaper.supplierName} but ` : "";
  const why = strengths.length ? joinAnd(strengths.slice(0, 3)) : "has the best balance of price, timing and track record";
  return `${best.supplierName} ${tradeOff}${why}.`;
}
