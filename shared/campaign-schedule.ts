/**
 * A campaign's calling window as edited on the campaign: on/off, start and end time ("HH:MM", read in the time zone),
 * the days it runs and the time zone. Checked here so a bad value is refused instead of saved.
 */
export const SCHEDULE_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

export interface ScheduleUpdate {
  scheduleEnabled?: boolean;
  scheduleTimeStart?: string;
  scheduleTimeEnd?: string;
  scheduleDays?: string[];
  scheduleTimezone?: string;
}

export class ScheduleInputError extends Error {}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The schedule fields present in an update body, checked; fields that are absent are left out. */
export function scheduleUpdateFrom(body: Record<string, unknown>): ScheduleUpdate {
  const out: ScheduleUpdate = {};
  if (body.scheduleEnabled !== undefined) {
    if (typeof body.scheduleEnabled !== "boolean") throw new ScheduleInputError("Schedule on/off must be true or false");
    out.scheduleEnabled = body.scheduleEnabled;
  }
  for (const key of ["scheduleTimeStart", "scheduleTimeEnd"] as const) {
    if (body[key] === undefined) continue;
    const value = String(body[key]).trim().slice(0, 5); // "15:05:00" → "15:05"
    if (!TIME.test(value)) throw new ScheduleInputError(`${key === "scheduleTimeStart" ? "Start" : "End"} time must be HH:MM (24-hour)`);
    out[key] = value;
  }
  if (body.scheduleDays !== undefined) {
    if (!Array.isArray(body.scheduleDays)) throw new ScheduleInputError("Days must be a list");
    const days = [...new Set(body.scheduleDays.map((d) => String(d).toLowerCase()))];
    const unknown = days.filter((d) => !(SCHEDULE_DAYS as readonly string[]).includes(d));
    if (unknown.length) throw new ScheduleInputError(`Unknown day: ${unknown.join(", ")}`);
    out.scheduleDays = days;
  }
  if (body.scheduleTimezone !== undefined) {
    const zone = String(body.scheduleTimezone).trim();
    if (!zone || !isTimeZone(zone)) throw new ScheduleInputError(`Unknown time zone: ${zone || "(empty)"}`);
    out.scheduleTimezone = zone;
  }
  if (out.scheduleTimeStart && out.scheduleTimeStart === out.scheduleTimeEnd) {
    throw new ScheduleInputError("Start and end time can't be the same");
  }
  return out;
}

const minutesOf = (hhmm: string) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * What the screen warns about in a calling window: an end at or before the start. "18:14 – 17:00" calls overnight
 * until 17:00 the next day (often the default end left in place); "18:00 – 18:00" never calls. `suggestedEnd` is two
 * hours after the start (capped at 23:59), for a one-click fix.
 */
export function scheduleWindowWarning(start: string, end: string): { kind: "overnight" | "empty"; suggestedEnd: string } | null {
  const s = minutesOf(start ?? ""), e = minutesOf(end ?? "");
  if (s === null || e === null || e > s) return null;
  const sug = Math.min(s + 120, 23 * 60 + 59);
  const suggestedEnd = `${String(Math.floor(sug / 60)).padStart(2, "0")}:${String(sug % 60).padStart(2, "0")}`;
  return { kind: e === s ? "empty" : "overnight", suggestedEnd };
}
