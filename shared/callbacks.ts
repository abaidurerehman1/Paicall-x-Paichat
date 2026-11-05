/**
 * CAL-08: when a callback is due — "tomorrow at 3pm", "in 2 hours", "Monday 10:30", or a local date-time from the
 * agent's tool — in the contact's time zone. Pure; unit-tested.
 */

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/** The wall-clock parts of an instant in a time zone. */
function partsIn(at: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "long" });
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour), min: Number(p.minute), s: Number(p.second), weekday: DAYS.indexOf(String(p.weekday).toLowerCase()) };
}

/** The instant of a wall-clock time in a time zone (handles DST by correcting once). */
export function zonedTime(y: number, m: number, d: number, h: number, min: number, timeZone: string): Date {
  const guess = Date.UTC(y, m - 1, d, h, min);
  const p = partsIn(new Date(guess), timeZone);
  const offset = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min) - guess;
  let at = new Date(guess - offset);
  const check = partsIn(at, timeZone);
  if (check.h !== h || check.min !== min) {
    const offset2 = Date.UTC(check.y, check.m - 1, check.d, check.h, check.min) - at.getTime();
    at = new Date(guess - offset2);
  }
  return at;
}

export function isTimeZone(tz: string | null | undefined): tz is string {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** "3pm", "15:30", "3.30 pm", "noon" → [hour, minute] or null. */
function clock(text: string): [number, number] | null {
  const t = text.toLowerCase();
  if (/\bnoon\b|\bmidday\b/.test(t)) return [12, 0];
  if (/\bmidnight\b/.test(t)) return [0, 0];
  const m = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(?=\b|\s|$)/.exec(t.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/, ""));
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  const ap = m[3]?.replace(/\./g, "");
  if (!m[2] && !ap && !/\b(at|around|by)\s+\d/.test(t)) return null; // a bare number isn't a time
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  if (!ap && h >= 1 && h <= 7) h += 12; // "at 3" in business talk means 3 pm
  return h <= 23 && min <= 59 ? [h, min] : null;
}

/**
 * When the person asked to be called back. Understands an ISO local date-time ("2026-11-06T15:00"), "in N minutes /
 * hours / days", "today / tonight / tomorrow / day after tomorrow / <weekday> / next <weekday>" with an optional time,
 * "this afternoon / evening / morning", or a time alone (today if still ahead, else tomorrow). Null: not understood.
 */
export function parseCallbackTime(text: string, now: Date, timeZone: string): Date | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})[t ](\d{2}):(\d{2})(?::\d{2})?(z|[+-]\d{2}:?\d{2})?$/i.exec(t);
  if (iso) {
    if (iso[6]) return new Date(text.trim());
    return zonedTime(+iso[1], +iso[2], +iso[3], +iso[4], +iso[5], timeZone);
  }
  const rel = /\bin\s+(an?|one|\d+(?:\.\d+)?)\s*(minute|min|hour|hr|day)s?\b/.exec(t);
  if (rel) {
    const n = /^(a|an|one)$/.test(rel[1]) ? 1 : Number(rel[1]);
    const ms = rel[2].startsWith("min") ? 60_000 : rel[2].startsWith("h") ? 3_600_000 : 86_400_000;
    return new Date(now.getTime() + n * ms);
  }
  const today = partsIn(now, timeZone);
  let addDays: number | null = null;
  if (/\bday after tomorrow\b/.test(t)) addDays = 2;
  else if (/\btomorrow\b/.test(t)) addDays = 1;
  else if (/\btoday\b|\btonight\b|\bthis (morning|afternoon|evening)\b/.test(t)) addDays = 0;
  else {
    const wd = DAYS.findIndex((d) => new RegExp(`\\b${d}\\b`).test(t));
    // "Monday" / "next Monday" = the coming Monday (a week ahead when today is Monday).
    if (wd >= 0) addDays = (wd - today.weekday + 7) % 7 || 7;
  }
  let hm = clock(t);
  if (!hm) {
    if (/\bmorning\b/.test(t)) hm = [10, 0];
    else if (/\bafternoon\b/.test(t)) hm = [15, 0];
    else if (/\bevening\b|\btonight\b/.test(t)) hm = [18, 0];
  }
  if (addDays === null && !hm) return null;
  if (!hm) hm = [10, 0];
  const base = new Date(Date.UTC(today.y, today.m - 1, today.d + (addDays ?? 0)));
  let at = zonedTime(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), hm[0], hm[1], timeZone);
  if (addDays === null && at.getTime() <= now.getTime()) {
    const next = new Date(Date.UTC(today.y, today.m - 1, today.d + 1));
    at = zonedTime(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate(), hm[0], hm[1], timeZone);
  }
  return at;
}

/** A due time is accepted from a minute from now up to 60 days ahead. */
export function validCallbackTime(at: Date | null, now: Date): at is Date {
  return Boolean(at) && at!.getTime() > now.getTime() + 30_000 && at!.getTime() < now.getTime() + 60 * 86_400_000;
}

/** "Tuesday 5 Nov, 15:00" in the contact's zone (for the agent's confirmation and the UI). */
export function callbackText(at: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}

/** The opening context of the callback call ("as discussed yesterday…"). */
export function callbackContext(c: { requestedAt: Date; now: Date; timeZone: string; reason: string | null; summary: string | null; name: string | null }) {
  const days = Math.round((startOfDay(c.now, c.timeZone) - startOfDay(c.requestedAt, c.timeZone)) / 86_400_000);
  const when = days <= 0 ? "earlier today" : days === 1 ? "yesterday" : `on ${callbackText(c.requestedAt, c.timeZone).split(",")[0]}`;
  return [
    `This is a callback the customer${c.name ? ` (${c.name})` : ""} asked for when you spoke ${when}.`,
    `Open by saying you're calling back as discussed ${when}${c.reason ? ` about ${c.reason}` : ""}, then continue from where you left off.`,
    c.summary ? `What was said last time: ${c.summary}` : "",
  ].filter(Boolean).join(" ");
}

function startOfDay(at: Date, timeZone: string) {
  const p = partsIn(at, timeZone);
  return Date.UTC(p.y, p.m - 1, p.d);
}
