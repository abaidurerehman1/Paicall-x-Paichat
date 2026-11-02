/**
 * CAL-02: calling windows in the contact's local time. Pure functions, no database.
 *
 * A window is days of the week + a time range + holiday dates. A contact may be in several
 * possible zones (see shared/phone-timezone.ts); a time is allowed only when it is inside the
 * window in every one of them.
 */

export type CallingWindow = {
  /** 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** "HH:MM", local time. */
  start: string;
  /** "HH:MM", local time, exclusive. An end before the start crosses midnight. */
  end: string;
  /** "YYYY-MM-DD" local dates with no calls. */
  holidays?: string[];
};

export type LocalTime = { date: string; day: number; minutes: number };

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone, hourCycle: "h23", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    });
    formatters.set(zone, f);
  }
  return f;
}

export function localTime(at: Date, zone: string): LocalTime {
  const parts = Object.fromEntries(formatter(zone).formatToParts(at).map((p) => [p.type, p.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    day: WEEKDAY[parts.weekday],
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

export function toMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) throw new Error(`Invalid time "${hhmm}" (use HH:MM)`);
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min > 0)) throw new Error(`Invalid time "${hhmm}"`);
  return h * 60 + min;
}

/** Inside the window at this local time. Overnight windows belong to the day they start. */
export function inWindowLocal(t: LocalTime, w: CallingWindow): boolean {
  if (w.holidays?.includes(t.date)) return false;
  const start = toMinutes(w.start), end = toMinutes(w.end);
  if (start === end) return false;
  if (start < end) return w.days.includes(t.day) && t.minutes >= start && t.minutes < end;
  // Crosses midnight: evening part on a listed day, or early-morning part after a listed day.
  if (t.minutes >= start) return w.days.includes(t.day);
  return t.minutes < end && w.days.includes((t.day + 6) % 7);
}

/** A window that must hold in every one of these zones. */
export type WindowConstraint = { zones: string[]; window: CallingWindow };

/** Allowed when every constraint holds. A constraint with no zones can't be checked: not allowed. */
export function allowedFor(at: Date, constraints: WindowConstraint[]): boolean {
  return constraints.every(({ zones, window }) => zones.length > 0 && zones.every((zone) => inWindowLocal(localTime(at, zone), window)));
}

/** Allowed in every zone and every window. No zones means nothing is known: not allowed. */
export function allowedAt(at: Date, zones: string[], windows: CallingWindow[]): boolean {
  if (zones.length === 0) return false;
  return allowedFor(at, windows.map((window) => ({ zones, window })));
}

const STEP_MS = 5 * 60_000;
const HORIZON_MS = 15 * 24 * 60 * 60_000;

/**
 * The first moment from `from` (rounded up to 5 minutes) when every constraint holds, or null
 * when there is none within 15 days (e.g. windows that never overlap across the zones).
 */
export function nextAllowedFor(from: Date, constraints: WindowConstraint[]): Date | null {
  if (constraints.some((c) => c.zones.length === 0)) return null;
  let t = Math.ceil(from.getTime() / STEP_MS) * STEP_MS;
  const stop = from.getTime() + HORIZON_MS;
  for (; t <= stop; t += STEP_MS) {
    if (allowedFor(new Date(t), constraints)) return new Date(t);
  }
  return null;
}

export function nextAllowedAt(from: Date, zones: string[], windows: CallingWindow[]): Date | null {
  if (zones.length === 0) return null;
  return nextAllowedFor(from, windows.map((window) => ({ zones, window })));
}
