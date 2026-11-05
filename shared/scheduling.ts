/**
 * INB-10: booking into real calendars — free slots (working hours, existing appointments with their buffer, the
 * staff calendar's busy times, max per day), and the confirmation / reminders plan. Pure; unit-tested in
 * server/tests/inbound.test.ts.
 */
import { localParts, zonedInstant } from "./maintenance-quotes";

export type DayKey = "sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday";
export const DAY_KEYS: DayKey[] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
export type WeekHours = Partial<Record<DayKey, { start: string; end: string; enabled: boolean }>>;

export interface Interval { start: Date; end: Date }

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** The instant a local date + time is in `zone`. */
export function localInstant(date: string, time: string, zone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return zonedInstant(y, m, d, Number(time.slice(0, 2)), Number(time.slice(3, 5)), zone);
}

export function weekdayOf(date: string): DayKey {
  const [y, m, d] = date.split("-").map(Number);
  return DAY_KEYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
}

const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;

/**
 * Free start times (local HH:MM) on a local date: within the day's working hours, not in the past (+ notice),
 * not overlapping busy times (calendar) or appointments (each widened by the buffer), and under max per day.
 */
export function freeSlots(input: {
  date: string; zone: string; hours: WeekHours | null; durationMin: number; stepMin: number; bufferMin: number;
  busy: Interval[]; appointments: Interval[]; maxPerDay: number | null; now: Date; minNoticeMin?: number;
}): string[] {
  if (!DATE.test(input.date)) return [];
  const day = input.hours ? input.hours[weekdayOf(input.date)] : { start: "00:00", end: "23:59", enabled: true };
  if (!day?.enabled || !HHMM.test(day.start) || !HHMM.test(day.end)) return [];
  if (input.maxPerDay != null && input.appointments.length >= input.maxPerDay) return [];
  const earliest = input.now.getTime() + (input.minNoticeMin ?? 0) * 60_000;
  const buffer = input.bufferMin * 60_000;
  const blocked = [
    ...input.busy,
    ...input.appointments.map((a) => ({ start: new Date(a.start.getTime() - buffer), end: new Date(a.end.getTime() + buffer) })),
  ];
  const out: string[] = [];
  for (let m = mins(day.start); m + input.durationMin <= mins(day.end); m += input.stepMin) {
    const start = localInstant(input.date, hhmm(m), input.zone);
    if (start.getTime() < earliest) continue;
    const slot = { start, end: new Date(start.getTime() + input.durationMin * 60_000) };
    if (!blocked.some((b) => overlaps(slot, b))) out.push(hhmm(m));
  }
  return out;
}

/** The local date (YYYY-MM-DD) of an instant in `zone`, n days later. */
export function localDate(at: Date, zone: string, plusDays = 0) {
  const p = localParts(at, zone);
  const mid = zonedInstant(p.y, p.m, p.d + plusDays, 12, 0, zone);
  const q = localParts(mid, zone);
  return `${q.y}-${String(q.m).padStart(2, "0")}-${String(q.d).padStart(2, "0")}`;
}

// ── Settings: calendars, reminders, no-shows ─────────────────────────────────────────

export const REMINDER_CHANNELS = ["whatsapp", "sms", "email"] as const;
export type ReminderChannel = (typeof REMINDER_CHANNELS)[number];

export interface SchedulingSettings {
  /** The calendar new bookings go into (and whose busy times count) when the lead's rep has none. */
  calendarConnectionId: string | null;
  slotMinutes: number;
  minNoticeMinutes: number;
  reminders: {
    confirmation: boolean;
    /** Minutes before the start, e.g. 1440 (24 h) and 60 (1 h). */
    beforeMinutes: number[];
    channels: ReminderChannel[];
    whatsappTemplate: string | null;
    whatsappLanguage: string;
    smsFromPhoneNumberId: string | null;
    confirmationText: string;
    reminderText: string;
  };
  noShow: { enabled: boolean; graceMinutes: number };
}

export const DEFAULT_SCHEDULING_SETTINGS: SchedulingSettings = {
  calendarConnectionId: null,
  slotMinutes: 30,
  minNoticeMinutes: 60,
  reminders: {
    confirmation: true,
    beforeMinutes: [1440, 60],
    channels: ["whatsapp", "sms", "email"],
    whatsappTemplate: null,
    whatsappLanguage: "en_US",
    smsFromPhoneNumberId: null,
    confirmationText: "Hi {{name}}, your {{service}} is booked for {{date}} at {{time}}. To reschedule or cancel: {{link}}",
    reminderText: "Reminder: your {{service}} is on {{date}} at {{time}}. To reschedule or cancel: {{link}}",
  },
  noShow: { enabled: false, graceMinutes: 30 },
};

export class SchedulingInputError extends Error {}

export function normalizeSchedulingSettings(raw: unknown, base: SchedulingSettings = DEFAULT_SCHEDULING_SETTINGS): SchedulingSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const out: SchedulingSettings = JSON.parse(JSON.stringify(base));
  if (r.calendarConnectionId !== undefined) out.calendarConnectionId = typeof r.calendarConnectionId === "string" && r.calendarConnectionId ? r.calendarConnectionId : null;
  if (r.slotMinutes !== undefined) {
    const v = Number(r.slotMinutes);
    if (![10, 15, 20, 30, 45, 60, 90, 120].includes(v)) throw new SchedulingInputError("Slots every 10, 15, 20, 30, 45, 60, 90 or 120 minutes");
    out.slotMinutes = v;
  }
  if (r.minNoticeMinutes !== undefined) {
    const v = Number(r.minNoticeMinutes);
    if (!Number.isInteger(v) || v < 0 || v > 10_080) throw new SchedulingInputError("Notice: 0–10080 minutes");
    out.minNoticeMinutes = v;
  }
  if (r.reminders && typeof r.reminders === "object") {
    const x = r.reminders;
    const rem = out.reminders;
    if (x.confirmation !== undefined) rem.confirmation = x.confirmation === true;
    if (x.beforeMinutes !== undefined) {
      if (!Array.isArray(x.beforeMinutes) || x.beforeMinutes.length > 5) throw new SchedulingInputError("Up to 5 reminders");
      const list = [...new Set<number>(x.beforeMinutes.map(Number))];
      if (list.some((m) => !Number.isInteger(m) || m < 5 || m > 20_160)) throw new SchedulingInputError("Reminders: 5 minutes to 14 days before");
      rem.beforeMinutes = list.sort((a, b) => b - a);
    }
    if (x.channels !== undefined) {
      if (!Array.isArray(x.channels) || !x.channels.every((c: unknown) => (REMINDER_CHANNELS as readonly string[]).includes(c as string))) {
        throw new SchedulingInputError(`Channels: ${REMINDER_CHANNELS.join(", ")}`);
      }
      rem.channels = [...new Set(x.channels as ReminderChannel[])];
    }
    if (x.whatsappTemplate !== undefined) rem.whatsappTemplate = typeof x.whatsappTemplate === "string" && x.whatsappTemplate.trim() ? x.whatsappTemplate.trim().slice(0, 200) : null;
    if (typeof x.whatsappLanguage === "string" && /^[a-z]{2}(_[A-Z]{2})?$/.test(x.whatsappLanguage)) rem.whatsappLanguage = x.whatsappLanguage;
    if (x.smsFromPhoneNumberId !== undefined) rem.smsFromPhoneNumberId = typeof x.smsFromPhoneNumberId === "string" && x.smsFromPhoneNumberId ? x.smsFromPhoneNumberId : null;
    if (typeof x.confirmationText === "string") rem.confirmationText = x.confirmationText.slice(0, 600);
    if (typeof x.reminderText === "string") rem.reminderText = x.reminderText.slice(0, 600);
  }
  if (r.noShow && typeof r.noShow === "object") {
    const g = r.noShow.graceMinutes === undefined ? out.noShow.graceMinutes : Number(r.noShow.graceMinutes);
    if (!Number.isInteger(g) || g < 5 || g > 1440) throw new SchedulingInputError("No-show after 5–1440 minutes");
    out.noShow = { enabled: r.noShow.enabled === undefined ? out.noShow.enabled : r.noShow.enabled === true, graceMinutes: g };
  }
  return out;
}

/** The confirmation (now) and each reminder still ahead, for an appointment starting at `start`. */
export function reminderPlan(s: SchedulingSettings, start: Date, now: Date): Array<{ kind: string; dueAt: Date }> {
  const out: Array<{ kind: string; dueAt: Date }> = [];
  if (s.reminders.confirmation) out.push({ kind: "confirmation", dueAt: now });
  for (const m of s.reminders.beforeMinutes) {
    const due = new Date(start.getTime() - m * 60_000);
    // A reminder whose time has already passed (booked at short notice) is skipped.
    if (due.getTime() > now.getTime()) out.push({ kind: `before:${m}`, dueAt: due });
  }
  return out;
}

/** {{name}}, {{service}}, {{date}}, {{time}}, {{link}} in a reminder text. */
export function fillReminder(text: string, v: { name: string; service: string; date: string; time: string; link: string }) {
  return text
    .replace(/\{\{\s*name\s*\}\}/g, v.name || "there")
    .replace(/\{\{\s*service\s*\}\}/g, v.service || "appointment")
    .replace(/\{\{\s*date\s*\}\}/g, v.date)
    .replace(/\{\{\s*time\s*\}\}/g, v.time)
    .replace(/\{\{\s*link\s*\}\}/g, v.link);
}
