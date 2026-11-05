/**
 * INB-10: free slots for booking — the account's appointment hours (Appointments → settings: working hours, buffer,
 * max per day), its existing appointments, and the staff calendar's busy times (Google / Microsoft 365).
 *
 * When a calendar is set but can't be read right now, nothing is offered (fail closed): a double booking in a
 * real calendar is worse than asking the person to try again.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { freeSlots, localDate, localInstant, type WeekHours } from "@shared/scheduling";
import { appointmentWindow, busyTimes, calendarFor, getSchedulingSettings, zoneOf } from "./calendar";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const DEFAULT_HOURS: WeekHours = {
  monday: { start: "09:00", end: "17:00", enabled: true }, tuesday: { start: "09:00", end: "17:00", enabled: true },
  wednesday: { start: "09:00", end: "17:00", enabled: true }, thursday: { start: "09:00", end: "17:00", enabled: true },
  friday: { start: "09:00", end: "17:00", enabled: true }, saturday: { start: "09:00", end: "17:00", enabled: false },
  sunday: { start: "09:00", end: "17:00", enabled: false },
};

export interface Who { globalContactId?: string | null; phone?: string | null }

export interface DayAvailability {
  date: string;
  slots: string[];
  /** Why there are none (closed, full, the calendar couldn't be read). */
  note: string | null;
  calendarConnectionId: string | null;
}

/** Free start times on a local date for a booking of `durationMin`. */
export async function availability(userId: string, date: string, durationMin: number, who: Who = {}, exclude: string | null = null): Promise<DayAvailability> {
  if (!DATE.test(date)) return { date, slots: [], note: "Use a date as YYYY-MM-DD", calendarConnectionId: null };
  const [zone, scheduling, settingsRows, connectionId] = await Promise.all([
    zoneOf(userId), getSchedulingSettings(userId),
    utcQuery(pool, `SELECT working_hours, buffer_minutes, max_per_day, allow_overlapping FROM appointment_settings WHERE user_id = $1`, [userId]).then((r) => r.rows),
    calendarFor(userId, who),
  ]);
  const st = settingsRows[0];
  const hours: WeekHours = st?.working_hours ? { ...DEFAULT_HOURS, ...st.working_hours } : DEFAULT_HOURS;
  const dayStart = localInstant(date, "00:00", zone);
  const dayEnd = new Date(dayStart.getTime() + 36 * 3600_000); // covers DST and late slots
  const { rows: appts } = await utcQuery(pool,
    `SELECT id, appointment_date, appointment_time, duration FROM appointments
     WHERE user_id = $1 AND appointment_date BETWEEN ($2::date - 1) AND ($2::date + 1) AND status NOT IN ('cancelled', 'canceled', 'no_show')
       AND ($3::varchar IS NULL OR id <> $3::varchar)`, [userId, date, exclude]);
  const busy = connectionId ? await busyTimes(connectionId, dayStart, dayEnd) : [];
  if (busy === null) return { date, slots: [], note: "The calendar can't be checked right now", calendarConnectionId: connectionId };
  const sameDay = appts.filter((a) => String(a.appointment_date instanceof Date ? a.appointment_date.toISOString().slice(0, 10) : a.appointment_date).slice(0, 10) === date);
  const slots = freeSlots({
    date, zone, hours, durationMin, stepMin: scheduling.slotMinutes, bufferMin: Number(st?.buffer_minutes ?? 0),
    busy, appointments: st?.allow_overlapping ? [] : appts.map((a) => appointmentWindow(a, zone)),
    maxPerDay: st?.max_per_day ?? null, now: new Date(), minNoticeMin: scheduling.minNoticeMinutes,
  });
  const day = hours[(["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const)[new Date(`${date}T12:00:00Z`).getUTCDay()]];
  const note = slots.length ? null
    : !day?.enabled ? "Closed that day"
    : st?.max_per_day != null && sameDay.length >= st.max_per_day ? "Fully booked that day"
    : "No free times that day";
  return { date, slots, note, calendarConnectionId: connectionId };
}

/** The next days with free times (for "when can you do?"). */
export async function nextAvailable(userId: string, fromDate: string | null, durationMin: number, who: Who = {}, days = 7, exclude: string | null = null) {
  const zone = await zoneOf(userId);
  const start = fromDate && DATE.test(fromDate) ? fromDate : localDate(new Date(), zone);
  const out: DayAvailability[] = [];
  for (let i = 0; i < 21 && out.length < days; i++) {
    const [y, m, d] = start.split("-").map(Number);
    const date = new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10);
    const a = await availability(userId, date, durationMin, who, exclude);
    if (a.note === "The calendar can't be checked right now") return [a];
    if (a.slots.length) out.push(a);
  }
  return out;
}

/** Is this exact time free? If not, says why and offers free times that day (and the next days when it is full). */
export async function checkSlot(userId: string, input: { date: string; time: string; durationMin: number } & Who, exclude: string | null = null) {
  if (!DATE.test(input.date) || !TIME.test(input.time)) return { ok: false, message: "Use the date as YYYY-MM-DD and the time as HH:MM.", alternatives: [] as string[] };
  const day = await availability(userId, input.date, input.durationMin, input, exclude);
  if (day.slots.includes(input.time)) return { ok: true, message: "Free", alternatives: [] as string[], calendarConnectionId: day.calendarConnectionId };
  if (day.note === "The calendar can't be checked right now") {
    return { ok: false, message: "I can't check the calendar right now, so I can't confirm a time. A team member will contact you to book it.", alternatives: [] };
  }
  if (day.slots.length) {
    return { ok: false, message: `${input.time} on ${input.date} is not available. Free times that day: ${day.slots.slice(0, 8).join(", ")}.`, alternatives: day.slots };
  }
  const next = await nextAvailable(userId, input.date, input.durationMin, input, 3, exclude);
  const offer = next.map((d) => `${d.date}: ${d.slots.slice(0, 4).join(", ")}`).join("; ");
  return { ok: false, message: `${input.date} has no free times (${day.note?.toLowerCase()}).${offer ? ` Next free times — ${offer}.` : ""}`, alternatives: [] };
}

/** For an AI agent's check_availability tool: one day, or the next days with free times. */
export async function availabilityForAgent(userId: string, params: { date?: unknown; duration?: unknown }, who: Who) {
  const durationMin = Math.min(Math.max(Number(params.duration) || 30, 5), 480);
  const date = typeof params.date === "string" && DATE.test(params.date) ? params.date : null;
  if (date) {
    const a = await availability(userId, date, durationMin, who);
    return a.slots.length
      ? { success: true, date, freeTimes: a.slots, message: `Free times on ${date}: ${a.slots.join(", ")}. Only offer these.` }
      : { success: true, date, freeTimes: [], message: `${date}: ${a.note}. ${a.note === "The calendar can't be checked right now" ? "Don't offer a time; say a team member will contact them." : "Try another day."}` };
  }
  const days = await nextAvailable(userId, null, durationMin, who, 3);
  return { success: true, days: days.map((d) => ({ date: d.date, freeTimes: d.slots.slice(0, 8) })), message: days.length ? "Only offer these times." : "No free times in the next weeks." };
}
