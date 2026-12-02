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
