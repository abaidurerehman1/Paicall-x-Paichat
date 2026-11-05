/**
 * INB-10: appointments in real staff calendars (Google / Microsoft 365, PLT-08 connections).
 *
 *   Which calendar  the lead's sales rep's calendar (INB-07 reps), else the account's booking calendar (settings).
 *   Busy times      read live from that calendar (cached a minute) for free slots.
 *   Events          each appointment becomes an event (pushed by the scheduling job right after booking, then kept
 *                   in step: moved / cancelled here → the event follows).
 *   Two-way         each calendar sync checks the events of upcoming appointments: deleted / cancelled in the
 *                   calendar → the appointment is cancelled; moved → the appointment moves (reminders follow).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOrCreateWorkspace, getWorkspaceSettings } from "../services/workspace";
import { contextForConnection } from "../integrations/service";
import { getProvider } from "../integrations/registry";
import type { IntegrationProvider, ProviderContext } from "../integrations/types";
import {
  DEFAULT_SCHEDULING_SETTINGS, localInstant, normalizeSchedulingSettings, SchedulingInputError, type Interval, type SchedulingSettings,
} from "@shared/scheduling";
import { localParts } from "@shared/maintenance-quotes";

export class SchedulingError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// ── Settings ─────────────────────────────────────────────────────────────────────────

export async function getSchedulingSettings(userId: string): Promise<SchedulingSettings & { remindersSince: string | null; noShowSince: string | null }> {
  const { rows } = await utcQuery(pool, `SELECT scheduling_settings FROM workspaces WHERE user_id = $1`, [userId]);
  const raw = rows[0]?.scheduling_settings ?? {};
  let s: SchedulingSettings;
  try { s = normalizeSchedulingSettings(raw); } catch { s = DEFAULT_SCHEDULING_SETTINGS; }
  return { ...s, remindersSince: raw.remindersSince ?? null, noShowSince: raw.noShowSince ?? null };
}

/** Calendars this account can book into (connected, with calendar support). */
export async function bookableCalendars(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT id, provider, account_label, status FROM integration_connections WHERE user_id = $1 ORDER BY created_at`, [userId]);
  return rows.filter((r) => getProvider(r.provider)?.calendar).map((r) => ({
    id: r.id as string, provider: r.provider as string, providerName: getProvider(r.provider)!.name, label: r.account_label as string, status: r.status as string,
  }));
}

export async function assertCalendar(userId: string, connectionId: string | null) {
  if (!connectionId) return;
  if (!(await bookableCalendars(userId)).some((c) => c.id === connectionId)) throw new SchedulingError(400, "That calendar is not connected to this account");
}

export async function saveSchedulingSettings(userId: string, raw: unknown) {
  const current = await getSchedulingSettings(userId);
  let next: SchedulingSettings;
  try {
    next = normalizeSchedulingSettings(raw, current);
  } catch (e) {
    if (e instanceof SchedulingInputError) throw new SchedulingError(400, e.message);
    throw e;
  }
  await assertCalendar(userId, next.calendarConnectionId);
  if (next.reminders.smsFromPhoneNumberId) {
    const { rows } = await utcQuery(pool, `SELECT 1 FROM phone_numbers WHERE id = $1 AND user_id = $2`, [next.reminders.smsFromPhoneNumberId, userId]);
    if (!rows[0]) throw new SchedulingError(400, "The SMS number is not in this account");
  }
  // Reminders and no-show detection only apply to appointments booked after they were switched on
  // (switching them on never messages, or marks, older bookings).
  const remindersOn = (raw as any)?.remindersEnabled ?? (current.remindersSince != null);
  const noShowOn = next.noShow.enabled;
  const stored = {
    ...next,
    remindersSince: remindersOn ? current.remindersSince ?? new Date().toISOString() : null,
    noShowSince: noShowOn ? current.noShowSince ?? new Date().toISOString() : null,
  };
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET scheduling_settings = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(stored)]);
  return stored;
}

// ── Which calendar ───────────────────────────────────────────────────────────────────

const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").slice(-9);

/** The calendar for a booking: the rep of the person's open lead, else the account's booking calendar. */
export async function calendarFor(userId: string, who: { globalContactId?: string | null; phone?: string | null }): Promise<string | null> {
  const { rows } = await utcQuery(pool,
    `SELECT r.calendar_connection_id FROM leads l JOIN sales_reps r ON r.id = l.assigned_rep_id
     WHERE l.user_id = $1 AND r.calendar_connection_id IS NOT NULL
       AND (($2::varchar IS NOT NULL AND l.global_contact_id = $2::varchar) OR ($3::text <> '' AND right(regexp_replace(l.phone, '\\D', '', 'g'), 9) = $3::text))
     ORDER BY l.created_at DESC LIMIT 1`,
    [userId, who.globalContactId ?? null, digits(who.phone)]);
  if (rows[0]?.calendar_connection_id) return rows[0].calendar_connection_id;
  return (await getSchedulingSettings(userId)).calendarConnectionId;
}

async function calendarApi(connectionId: string): Promise<{ ctx: ProviderContext; provider: IntegrationProvider } | null> {
  const ctx = await contextForConnection(connectionId);
  if (!ctx) return null;
  const { rows } = await utcQuery(pool, `SELECT provider FROM integration_connections WHERE id = $1`, [connectionId]);
  const provider = rows[0] ? getProvider(rows[0].provider) : undefined;
  return provider?.calendar ? { ctx, provider } : null;
}

const busyCache = new Map<string, { at: number; busy: Interval[] }>();
const BUSY_TTL_MS = 60_000;

/** Busy times of a calendar (null when it can't be read: the caller must not offer slots then). */
export async function busyTimes(connectionId: string, from: Date, to: Date): Promise<Interval[] | null> {
  const key = `${connectionId}:${from.toISOString()}:${to.toISOString()}`;
  const hit = busyCache.get(key);
  if (hit && Date.now() - hit.at < BUSY_TTL_MS) return hit.busy;
  const api = await calendarApi(connectionId);
  if (!api) return null;
  try {
    const busy = await api.provider.calendar!.freeBusy(api.ctx, from, to);
    busyCache.set(key, { at: Date.now(), busy });
    if (busyCache.size > 500) busyCache.clear();
    return busy;
  } catch (e: any) {
    await api.ctx.log("warn", "calendar.freebusy", `Busy times not read: ${e?.message ?? e}`).catch(() => {});
    return null;
  }
}

/** A booking changed the calendar: busy times are read again. */
export const forgetBusy = (connectionId: string) => { for (const k of busyCache.keys()) if (k.startsWith(`${connectionId}:`)) busyCache.delete(k); };

// ── Appointments ↔ events ────────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");
const timeOf = (t: unknown) => String(t ?? "").slice(0, 5);
const dateOf = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d ?? "").slice(0, 10));

export async function zoneOf(userId: string) {
  return (await getWorkspaceSettings(userId)).timezone || "UTC";
}

export function appointmentWindow(a: any, zone: string): Interval {
  const start = localInstant(dateOf(a.appointment_date), timeOf(a.appointment_time), zone);
  return { start, end: new Date(start.getTime() + Number(a.duration || 30) * 60_000) };
}

function eventFor(a: any, zone: string) {
  const w = appointmentWindow(a, zone);
  const lines = [a.contact_name, a.contact_phone, a.contact_email, a.notes].filter(Boolean);
  return {
    appointmentId: a.id, title: `${a.service_name || "Appointment"}: ${a.contact_name}`.slice(0, 200),
    description: `${lines.join("\n")}\n\nBooked through the platform.`.slice(0, 2000), start: w.start, end: w.end, attendeeEmail: a.contact_email || null,
  };
}

/**
 * Puts the appointment in its calendar, keeps the event in step, or removes it when cancelled. `a.seen_updated_at`
 * (the row's updated_at as read, text for full precision) becomes calendar_synced_at, so a change made while this
 * runs is pushed on the next run. A failure is stamped now and tried again later.
 */
export async function pushAppointment(a: any): Promise<"created" | "updated" | "deleted" | "skipped"> {
  const connectionId = a.calendar_connection_id || (await calendarFor(a.user_id, { globalContactId: a.global_contact_id, phone: a.contact_phone }));
  const mark = (fields: { eventId?: string | null; connectionId?: string | null; error?: string | null }) => utcQuery(pool,
    `UPDATE appointments SET calendar_event_id = $2, calendar_connection_id = $3, calendar_error = $4,
       calendar_synced_at = CASE WHEN $4::text IS NULL AND $5::text IS NOT NULL THEN $5::timestamp ELSE (now() AT TIME ZONE 'UTC') END,
       updated_at = updated_at WHERE id = $1`,
    [a.id, fields.eventId === undefined ? a.calendar_event_id : fields.eventId, fields.connectionId === undefined ? connectionId : fields.connectionId,
      fields.error ?? null, a.seen_updated_at ?? null]);
  if (!connectionId) { await mark({ connectionId: null, error: null }); return "skipped"; }
  const api = await calendarApi(connectionId);
  if (!api) { await mark({ error: "The calendar is not connected (reconnect it in Integrations)" }); return "skipped"; }
  const zone = await zoneOf(a.user_id);
  const cancelled = ["cancelled", "canceled"].includes(String(a.status));
  try {
    if (cancelled) {
      if (a.calendar_event_id) await api.provider.calendar!.deleteEvent(api.ctx, a.calendar_event_id);
      await mark({ eventId: a.calendar_event_id });
      forgetBusy(connectionId);
      return "deleted";
    }
    if (a.calendar_event_id) {
      await api.provider.calendar!.updateEvent(api.ctx, a.calendar_event_id, eventFor(a, zone));
      await mark({});
      forgetBusy(connectionId);
      return "updated";
    }
    const id = await api.provider.calendar!.createEvent(api.ctx, eventFor(a, zone));
    await mark({ eventId: id });
    forgetBusy(connectionId);
    await api.ctx.log("info", "calendar.event", `Appointment added to the calendar (${a.contact_name}, ${dateOf(a.appointment_date)} ${timeOf(a.appointment_time)})`).catch(() => {});
    return "created";
  } catch (e: any) {
    await mark({ error: String(e?.message ?? e).slice(0, 500) });
    return "skipped";
  }
}

/**
 * Two-way: the calendar is the truth for upcoming appointments it holds. Called from each calendar sync.
 * Returns how many appointments changed.
 */
export async function reconcileCalendar(ctx: ProviderContext, provider: IntegrationProvider): Promise<number> {
  if (!provider.calendar) return 0;
  const zone = await zoneOf(ctx.userId);
  const { rows } = await utcQuery(pool,
    `SELECT * FROM appointments WHERE user_id = $1 AND calendar_connection_id = $2 AND calendar_event_id IS NOT NULL
       AND status = 'scheduled' AND appointment_date >= (now() AT TIME ZONE 'UTC')::date - 1 ORDER BY appointment_date LIMIT 200`,
    [ctx.userId, ctx.connectionId]);
  let changed = 0;
  for (const a of rows) {
    const ev = await provider.calendar.getEvent(ctx, a.calendar_event_id).catch(() => undefined);
    if (ev === undefined) continue; // not reachable now: next sync
    if (ev === null || ev.cancelled) {
      // updated_at = calendar_synced_at: the change came from the calendar, so it is not pushed back.
      await utcQuery(pool, `UPDATE appointments SET status = 'cancelled', notes = concat_ws(E'\\n', notes, 'Cancelled in the calendar'), updated_at = (now() AT TIME ZONE 'UTC'), calendar_synced_at = (now() AT TIME ZONE 'UTC') WHERE id = $1`, [a.id]);
      changed++;
      continue;
    }
    const w = appointmentWindow(a, zone);
    if (Math.abs(ev.start.getTime() - w.start.getTime()) >= 60_000 || Math.abs(ev.end.getTime() - w.end.getTime()) >= 60_000) {
      const p = localParts(ev.start, zone);
      const duration = Math.max(5, Math.round((ev.end.getTime() - ev.start.getTime()) / 60_000));
      // updated_at = calendar_synced_at: the job does not push this change back to the calendar.
      await utcQuery(pool,
        `UPDATE appointments SET appointment_date = $2, appointment_time = $3, duration = $4, updated_at = (now() AT TIME ZONE 'UTC'), calendar_synced_at = (now() AT TIME ZONE 'UTC') WHERE id = $1`,
        [a.id, `${p.y}-${pad(p.m)}-${pad(p.d)}`, `${pad(p.h)}:${pad(p.min)}`, duration]);
      changed++;
    }
  }
  if (changed) await ctx.log("info", "calendar.reconcile", `${changed} appointment(s) changed in the calendar`).catch(() => {});
  return changed;
}
