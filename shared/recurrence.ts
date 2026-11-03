/**
 * OPS-06: recurrence rules for repeating tasks — the iCalendar RRULE subset people use for
 * operations work ("every month on the 1st", "every 2 weeks on Mon and Thu", "every year in March"):
 *
 *   FREQ=DAILY|WEEKLY|MONTHLY|YEARLY;INTERVAL=n;BYDAY=MO,TH;BYMONTHDAY=1,15,-1;BYMONTH=3;COUNT=n;UNTIL=YYYYMMDD
 *
 * Works on calendar dates ("YYYY-MM-DD", local to the account / property), so time zones and
 * daylight saving never shift an occurrence to another day. A month day that does not exist that
 * month (31 in April) is skipped, as RFC 5545 says; -1 = the last day of the month.
 */

export const FREQS = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as const;
export type Freq = (typeof FREQS)[number];
export const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export type Recurrence = {
  freq: Freq;
  interval: number;
  byDay?: Weekday[];
  byMonthDay?: number[];
  byMonth?: number[];
  count?: number;
  until?: string; // YYYY-MM-DD, inclusive
};

export class RecurrenceError extends Error {}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const toMs = (d: string) => Date.parse(`${d}T12:00:00Z`);
const toDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); // m: 0-11
const ymd = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

export function parseRRule(text: string): Recurrence {
  const parts = Object.fromEntries(
    text.trim().replace(/^RRULE:/i, "").split(";").filter(Boolean).map((p) => {
      const [k, v] = p.split("=");
      if (!k || v === undefined) throw new RecurrenceError(`Not a rule part: "${p}"`);
      return [k.toUpperCase(), v.toUpperCase()];
    }),
  );
  const known = new Set(["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "BYMONTH", "COUNT", "UNTIL"]);
  for (const k of Object.keys(parts)) if (!known.has(k)) throw new RecurrenceError(`${k} is not supported`);
  const freq = parts.FREQ as Freq;
  if (!(FREQS as readonly string[]).includes(freq)) throw new RecurrenceError("FREQ must be DAILY, WEEKLY, MONTHLY or YEARLY");
  const int = (v: string, min: number, max: number, what: string) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) throw new RecurrenceError(`${what} must be a whole number from ${min} to ${max}`);
    return n;
  };
  const rule: Recurrence = { freq, interval: parts.INTERVAL ? int(parts.INTERVAL, 1, 366, "INTERVAL") : 1 };
  if (parts.BYDAY) {
    const days = parts.BYDAY.split(",");
    if (days.some((d) => !(WEEKDAYS as readonly string[]).includes(d))) throw new RecurrenceError("BYDAY takes MO, TU, WE, TH, FR, SA, SU");
    rule.byDay = [...new Set(days)] as Weekday[];
  }
  if (parts.BYMONTHDAY) {
    rule.byMonthDay = [...new Set(parts.BYMONTHDAY.split(",").map((d) => int(d, -31, 31, "BYMONTHDAY")))];
    if (rule.byMonthDay.includes(0)) throw new RecurrenceError("BYMONTHDAY cannot be 0");
  }
  if (parts.BYMONTH) rule.byMonth = [...new Set(parts.BYMONTH.split(",").map((m) => int(m, 1, 12, "BYMONTH")))];
  if (parts.COUNT) rule.count = int(parts.COUNT, 1, 10_000, "COUNT");
  if (parts.UNTIL) {
    const u = parts.UNTIL.slice(0, 8);
    if (!/^\d{8}$/.test(u)) throw new RecurrenceError("UNTIL must be a date (YYYYMMDD)");
    rule.until = `${u.slice(0, 4)}-${u.slice(4, 6)}-${u.slice(6, 8)}`;
  }
  if (rule.byDay && rule.freq !== "WEEKLY" && rule.freq !== "DAILY") throw new RecurrenceError("BYDAY is only supported with WEEKLY or DAILY");
  return rule;
}

export function formatRRule(r: Recurrence): string {
  return [
    `FREQ=${r.freq}`,
    r.interval > 1 ? `INTERVAL=${r.interval}` : null,
    r.byDay?.length ? `BYDAY=${r.byDay.join(",")}` : null,
    r.byMonthDay?.length ? `BYMONTHDAY=${r.byMonthDay.join(",")}` : null,
    r.byMonth?.length ? `BYMONTH=${r.byMonth.join(",")}` : null,
    r.count ? `COUNT=${r.count}` : null,
    r.until ? `UNTIL=${r.until.replace(/-/g, "")}` : null,
  ].filter(Boolean).join(";");
}

const DAY_NAME: Record<Weekday, string> = { MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" };
const MONTH_NAME = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ordinal = (n: number) => (n === -1 ? "last day" : `${n}${[, "st", "nd", "rd"][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] ?? "th"}`);

/** "Every month on the 1st", "Every 2 weeks on Mon, Thu", "Every year on 15th Mar". */
export function describeRule(r: Recurrence, start?: string) {
  const unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[r.freq];
  const every = r.interval > 1 ? `Every ${r.interval} ${unit}s` : `Every ${unit}`;
  const startDate = start && DATE.test(start) ? new Date(toMs(start)) : null;
  let on = "";
  if (r.freq === "WEEKLY") on = ` on ${(r.byDay?.length ? r.byDay : startDate ? [WEEKDAYS[startDate.getUTCDay()]] : []).map((d) => DAY_NAME[d]).join(", ")}`;
  if (r.freq === "DAILY" && r.byDay?.length) on = ` on ${r.byDay.map((d) => DAY_NAME[d]).join(", ")}`;
  const monthDays = r.byMonthDay?.length ? r.byMonthDay : startDate ? [startDate.getUTCDate()] : [];
  if (r.freq === "MONTHLY") on = ` on the ${monthDays.map(ordinal).join(", ")}`;
  if (r.freq === "YEARLY") {
    const months = r.byMonth?.length ? r.byMonth : startDate ? [startDate.getUTCMonth() + 1] : [];
    on = ` on the ${monthDays.map(ordinal).join(", ")} of ${months.map((m) => MONTH_NAME[m - 1]).join(", ")}`;
  }
  const end = r.count ? `, ${r.count} times` : r.until ? `, until ${r.until}` : "";
  return `${every}${on}${end}`;
}

/** Days of the period (week / month / year) starting at `anchor` that the rule picks, in order. */
function periodDays(r: Recurrence, start: string, periodStartMs: number): string[] {
  const s = new Date(toMs(start));
  if (r.freq === "DAILY") {
    const d = toDate(periodStartMs);
    return !r.byDay?.length || r.byDay.includes(WEEKDAYS[new Date(periodStartMs).getUTCDay()]) ? [d] : [];
  }
  if (r.freq === "WEEKLY") {
    const days = r.byDay?.length ? r.byDay : [WEEKDAYS[s.getUTCDay()]];
    // Week runs Monday..Sunday (RFC 5545 default WKST=MO).
    return Array.from({ length: 7 }, (_, i) => periodStartMs + i * DAY_MS)
      .filter((ms) => days.includes(WEEKDAYS[new Date(ms).getUTCDay()]))
      .map(toDate);
  }
  const p = new Date(periodStartMs);
  const monthDays = r.byMonthDay?.length ? r.byMonthDay : [s.getUTCDate()];
  const pick = (y: number, m: number) => monthDays
    .map((d) => (d > 0 ? d : daysInMonth(y, m) + d + 1))
    .filter((d) => d >= 1 && d <= daysInMonth(y, m))
    .sort((a, b) => a - b)
    .map((d) => ymd(y, m, d));
  if (r.freq === "MONTHLY") return [...new Set(pick(p.getUTCFullYear(), p.getUTCMonth()))];
  const months = r.byMonth?.length ? r.byMonth : [s.getUTCMonth() + 1];
  return [...new Set(months.sort((a, b) => a - b).flatMap((m) => pick(p.getUTCFullYear(), m - 1)))];
}

/**
 * Occurrence dates of the rule, starting from `start` (the first possible date), that fall in
 * [from, to] (inclusive). COUNT counts from `start`. At most `limit` dates.
 */
export function occurrences(r: Recurrence, start: string, from: string, to: string, limit = 400): string[] {
  if (!DATE.test(start) || !DATE.test(from) || !DATE.test(to)) throw new RecurrenceError("Dates must be YYYY-MM-DD");
  const s = new Date(toMs(start));
  const last = r.until && r.until < to ? r.until : to;
  const out: string[] = [];
  let counted = 0;
  // Period starts: day / Monday of start's week / 1st of start's month / 1st Jan of start's year.
  let k = 0;
  for (let guard = 0; guard < 20_000; guard++, k++) {
    let periodStart: number;
    if (r.freq === "DAILY") periodStart = toMs(start) + k * r.interval * DAY_MS;
    else if (r.freq === "WEEKLY") periodStart = toMs(start) - ((s.getUTCDay() + 6) % 7) * DAY_MS + k * r.interval * 7 * DAY_MS;
    else if (r.freq === "MONTHLY") periodStart = Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + k * r.interval, 1, 12);
    else periodStart = Date.UTC(s.getUTCFullYear() + k * r.interval, 0, 1, 12);
    if (toDate(periodStart) > last) break;
    for (const d of periodDays(r, start, periodStart)) {
      if (d < start) continue;
      if (d > last) return out;
      counted++;
      if (r.count && counted > r.count) return out;
      if (d >= from) {
        out.push(d);
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

/** Common choices for the editor. */
export const RULE_PRESETS: Array<{ label: string; rrule: string }> = [
  { label: "Every day", rrule: "FREQ=DAILY" },
  { label: "Every week", rrule: "FREQ=WEEKLY" },
  { label: "Every 2 weeks", rrule: "FREQ=WEEKLY;INTERVAL=2" },
  { label: "Every month on the 1st", rrule: "FREQ=MONTHLY;BYMONTHDAY=1" },
  { label: "Every 3 months", rrule: "FREQ=MONTHLY;INTERVAL=3" },
  { label: "Every year", rrule: "FREQ=YEARLY" },
];
