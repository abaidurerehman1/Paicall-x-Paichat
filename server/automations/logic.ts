/**
 * PLT-09: pure helpers (unit tested in server/tests/automations-logic.test.ts).
 *   - conditions on the run context
 *   - allowed hours in the contact's time zone
 *   - next time for schedule triggers
 *   - {{placeholders}} in messages
 */
import type { ConditionRule } from "./definition";

// ── Conditions ───────────────────────────────────────────────────────────────────────

/** Reads "contact.tags", "trigger.outcome", "steps.<nodeId>.status" ... from the context. */
export function readPath(ctx: unknown, path: string): unknown {
  let cur: unknown = ctx;
  for (const part of path.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const norm = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : v);
const isEmpty = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.length === 0);

export function evaluateRule(ctx: unknown, rule: ConditionRule): boolean {
  const actual = readPath(ctx, rule.field);
  const expected = norm(rule.value);
  switch (rule.op) {
    case "exists": return !isEmpty(actual);
    case "not_exists": return isEmpty(actual);
    case "eq": return Array.isArray(actual) ? actual.map(norm).includes(expected) : norm(actual) === expected || String(norm(actual)) === String(expected);
    case "neq": return !evaluateRule(ctx, { ...rule, op: "eq" });
    case "contains":
      if (Array.isArray(actual)) return actual.map(norm).includes(expected);
      return typeof actual === "string" && expected != null && actual.toLowerCase().includes(String(expected));
    case "not_contains": return !evaluateRule(ctx, { ...rule, op: "contains" });
    case "gt":
    case "lt": {
      const a = Number(actual), b = Number(rule.value);
      if (actual == null || actual === "" || !Number.isFinite(a) || !Number.isFinite(b)) return false;
      return rule.op === "gt" ? a > b : a < b;
    }
  }
}

export function evaluateCondition(ctx: unknown, match: "all" | "any", rules: ConditionRule[]): boolean {
  return match === "any" ? rules.some((r) => evaluateRule(ctx, r)) : rules.every((r) => evaluateRule(ctx, r));
}

// ── Time zones ───────────────────────────────────────────────────────────────────────

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Wall-clock parts of `date` in `tz`. */
export function localParts(date: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { year: +get("year"), month: +get("month"), day: +get("day"), hour: +get("hour"), minute: +get("minute"), second: +get("second"), weekday };
}

/** The instant when the wall clock in `tz` shows the given date and time (DST-safe). */
export function zonedTime(tz: string, year: number, month: number, day: number, hour: number, minute: number): Date {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  let guess = wanted;
  for (let i = 0; i < 3; i++) {
    const p = localParts(new Date(guess), tz);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    if (shown === wanted) break;
    guess += wanted - shown;
  }
  return new Date(guess);
}

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

export interface AllowedHours { enabled: boolean; start: string; end: string; days: number[] }

/** True when `at` falls inside the allowed window. start > end means the window runs past midnight. */
export function isAllowedTime(at: Date, tz: string, w: AllowedHours): boolean {
  if (!w.enabled) return true;
  const p = localParts(at, tz);
  const now = p.hour * 60 + p.minute;
  const s = toMin(w.start), e = toMin(w.end);
  if (s === e) return w.days.includes(p.weekday);
  if (s < e) return w.days.includes(p.weekday) && now >= s && now < e;
  // Overnight: the part after midnight belongs to the previous day's window.
  if (now >= s) return w.days.includes(p.weekday);
  if (now < e) return w.days.includes((p.weekday + 6) % 7);
  return false;
}

/** `at` itself when allowed, otherwise the next moment the window opens. */
export function nextAllowedTime(at: Date, tz: string, w: AllowedHours): Date {
  if (isAllowedTime(at, tz, w)) return at;
  const [sh, sm] = w.start.split(":").map(Number);
  const today = localParts(at, tz);
  for (let i = 0; i <= 8; i++) {
    const d = new Date(Date.UTC(today.year, today.month - 1, today.day + i));
    const candidate = zonedTime(tz, d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), sh, sm);
    if (candidate > at && isAllowedTime(candidate, tz, w)) return candidate;
  }
  return new Date(at.getTime() + 24 * 3600_000); // unreachable with at least one allowed day
}

/**
 * CMP-04: the first moment from `at` that is inside the allowed hours in every one of these time zones (a phone
 * number can belong to several; a message must not land outside the window in any of them).
 */
export function nextAllowedTimeAll(at: Date, zones: string[], w: AllowedHours): Date {
  const list = zones.length ? zones : ["UTC"];
  let t = at;
  for (let i = 0; i < 16; i++) {
    for (const z of list) t = nextAllowedTime(t, z, w);
    if (list.every((z) => isAllowedTime(t, z, w))) return t;
    t = new Date(t.getTime() + 60_000);
  }
  return nextAllowedTime(at, list[0], w);
}

/** Next run of a schedule trigger after `after`. */
export function nextScheduleTime(after: Date, tz: string, s: { frequency: "daily" | "weekly"; time: string; weekday?: number }): Date {
  const [h, m] = s.time.split(":").map(Number);
  const today = localParts(after, tz);
  for (let i = 0; i <= 8; i++) {
    const d = new Date(Date.UTC(today.year, today.month - 1, today.day + i));
    const candidate = zonedTime(tz, d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), h, m);
    if (candidate <= after) continue;
    if (s.frequency === "weekly" && localParts(candidate, tz).weekday !== (s.weekday ?? 1)) continue;
    return candidate;
  }
  return new Date(after.getTime() + 7 * 24 * 3600_000);
}

// ── Templates ────────────────────────────────────────────────────────────────────────

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * Replaces {{contact.firstName}}-style placeholders; unknown or empty ones become empty, or the fallback after a
 * bar: {{contact.firstName|there}} → "there" when the contact has no first name (CMP-03).
 */
export function renderTemplate(text: string, ctx: unknown, opts: { html?: boolean } = {}): string {
  return text.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*(?:\|([^{}]*))?\}\}/g, (_m, path: string, fallback?: string) => {
    const v = readPath(ctx, path);
    let s = v == null ? "" : Array.isArray(v) ? v.join(", ") : typeof v === "object" ? "" : String(v);
    if (!s.trim() && fallback !== undefined) s = fallback.trim();
    return opts.html ? escapeHtml(s) : s;
  });
}
