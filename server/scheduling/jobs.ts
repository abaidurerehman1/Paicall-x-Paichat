/**
 * INB-10 background work (every SCHEDULING_JOB_MS, 15 s):
 *   1. every appointment gets its private reschedule / cancel link (manage token)
 *   2. calendar: new appointments become events within seconds; changed / cancelled ones update or remove their event
 *   3. reminders: the confirmation and each reminder (e.g. 24 h and 1 h before) are planned per appointment, follow
 *      reschedules, and go out when due on the first channel that reaches the guest (WhatsApp → SMS → email)
 *   4. no-shows: still "scheduled" a grace period after the end → "no_show" (fires the booking automation trigger
 *      with event no_show, so a follow-up workflow can run) and the owner is told
 * Reminders and no-show detection only touch appointments booked after they were switched on.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getDomain } from "../utils/domain";
import { NotificationService } from "../services/notification-service";
import { sendEmailTo, sendSmsTo, sendWhatsAppTemplateTo, type OutreachResult } from "../outreach/channels";
import { fillReminder, normalizeSchedulingSettings, reminderPlan, type SchedulingSettings } from "@shared/scheduling";
import { appointmentWindow, pushAppointment, zoneOf } from "./calendar";

const BATCH = 25;
const time5 = (t: unknown) => String(t ?? "").slice(0, 5);
const date10 = (d: unknown) => String(d ?? "").slice(0, 10);

export const manageLink = (token: string) => `${getDomain().replace(/\/+$/, "")}/a/${token}`;

async function accountsWithScheduling() {
  const { rows } = await utcQuery(pool, `SELECT user_id, scheduling_settings FROM workspaces WHERE scheduling_settings IS NOT NULL`);
  return rows.map((r) => {
    let s: SchedulingSettings | null = null;
    try { s = normalizeSchedulingSettings(r.scheduling_settings); } catch { s = null; }
    return { userId: r.user_id as string, s, remindersSince: r.scheduling_settings?.remindersSince ?? null, noShowSince: r.scheduling_settings?.noShowSince ?? null };
  }).filter((a) => a.s);
}

/** 1. Manage links. One row at a time: a row that can't be updated (e.g. its account was deleted) never blocks the rest. */
async function ensureTokens() {
  const { rows } = await utcQuery(pool,
    `SELECT a.id FROM appointments a WHERE a.manage_token IS NULL AND a.appointment_date >= (now() AT TIME ZONE 'UTC')::date - 1
       AND EXISTS (SELECT 1 FROM users u WHERE u.id = a.user_id) LIMIT 200`);
  for (const r of rows) {
    await utcQuery(pool,
      `UPDATE appointments SET manage_token = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '') WHERE id = $1 AND manage_token IS NULL`,
      [r.id]).catch((e) => console.error("[Scheduling] link not created:", r.id, e?.message ?? e));
  }
}

/**
 * 2. Calendar events: new, changed since the last push (updated_at after calendar_synced_at) or cancelled with an
 * event; failed pushes are tried again after 10 minutes.
 */
async function syncCalendars() {
  const { rows } = await utcQuery(pool,
    `SELECT a.*, a.updated_at::text AS seen_updated_at FROM appointments a
     WHERE a.appointment_date >= (now() AT TIME ZONE 'UTC')::date - 1
       AND (
         (a.status = 'scheduled' AND a.calendar_event_id IS NULL AND a.calendar_synced_at IS NULL)
         OR (a.calendar_event_id IS NOT NULL AND a.calendar_synced_at IS NOT NULL AND a.updated_at > a.calendar_synced_at)
         OR (a.calendar_error IS NOT NULL AND a.calendar_synced_at < (now() AT TIME ZONE 'UTC') - interval '10 minutes'
             AND (a.status = 'scheduled' OR a.calendar_event_id IS NOT NULL))
       )
       AND (EXISTS (SELECT 1 FROM workspaces w WHERE w.user_id = a.user_id AND w.scheduling_settings->>'calendarConnectionId' IS NOT NULL)
            OR EXISTS (SELECT 1 FROM sales_reps r WHERE r.user_id = a.user_id AND r.calendar_connection_id IS NOT NULL)
            OR a.calendar_connection_id IS NOT NULL)
     ORDER BY a.created_at LIMIT ${BATCH}`);
  let n = 0;
  for (const a of rows) {
    try { if ((await pushAppointment(a)) !== "skipped") n++; } catch (e) { console.error("[Scheduling] calendar push failed:", a.id, e); }
  }
  return n;
}

/** 3a. Plan reminders for new appointments; follow moves; cancel with the appointment. */
async function planReminders(accounts: Awaited<ReturnType<typeof accountsWithScheduling>>) {
  for (const acc of accounts) {
    if (!acc.remindersSince || !acc.s) continue;
    const zone = await zoneOf(acc.userId);
    const { rows } = await utcQuery(pool,
      `SELECT a.* FROM appointments a WHERE a.user_id = $1 AND a.status = 'scheduled' AND a.created_at >= $2::timestamptz AT TIME ZONE 'UTC'
         AND a.appointment_date >= (now() AT TIME ZONE 'UTC')::date - 1
         AND NOT EXISTS (SELECT 1 FROM appointment_reminders r WHERE r.appointment_id = a.id) LIMIT ${BATCH}`, [acc.userId, acc.remindersSince]);
    for (const a of rows) {
      const w = appointmentWindow(a, zone);
      if (w.start.getTime() <= Date.now()) continue;
      for (const r of reminderPlan(acc.s, w.start, new Date())) {
        await utcQuery(pool,
          `INSERT INTO appointment_reminders (user_id, appointment_id, kind, due_at, planned_for) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
          [acc.userId, a.id, r.kind, r.dueAt, w.start]);
      }
    }
    // Cancelled → pending reminders stop. Rescheduled (a different start than planned) → pending "before"
    // reminders move with it, or are dropped when their time has already passed.
    const { rows: pending } = await utcQuery(pool,
      `SELECT r.id, r.kind, r.planned_for, a.appointment_date, a.appointment_time, a.duration, a.status AS appointment_status FROM appointment_reminders r
       JOIN appointments a ON a.id = r.appointment_id WHERE r.user_id = $1 AND r.status = 'pending' LIMIT 500`, [acc.userId]);
    for (const r of pending) {
      if (r.appointment_status !== "scheduled") {
        await utcQuery(pool, `UPDATE appointment_reminders SET status = 'cancelled', detail = 'Appointment ' || $2 WHERE id = $1`, [r.id, r.appointment_status]);
        continue;
      }
      const start = appointmentWindow(r, zone).start;
      if (!r.planned_for || Math.abs(start.getTime() - new Date(r.planned_for).getTime()) < 60_000 || !String(r.kind).startsWith("before:")) continue;
      const due = new Date(start.getTime() - Number(String(r.kind).slice(7)) * 60_000);
      if (due.getTime() <= Date.now()) {
        await utcQuery(pool, `UPDATE appointment_reminders SET status = 'cancelled', detail = 'Rescheduled: this reminder''s time had passed', planned_for = $2 WHERE id = $1`, [r.id, start]);
      } else {
        await utcQuery(pool, `UPDATE appointment_reminders SET due_at = $2, planned_for = $3 WHERE id = $1`, [r.id, due, start]);
      }
    }
  }
}

async function sendOne(userId: string, s: SchedulingSettings, a: any, kind: string): Promise<{ channel: string | null; result: OutreachResult }> {
  const text = fillReminder(kind === "confirmation" ? s.reminders.confirmationText : s.reminders.reminderText, {
    name: a.contact_name, service: a.service_name || "appointment", date: date10(a.appointment_date), time: time5(a.appointment_time), link: manageLink(a.manage_token),
  });
  const meta = { source: "appointment_reminder", appointmentId: a.id, kind };
  let last: OutreachResult = { status: "skipped", detail: "No reminder channel is set" };
  for (const channel of s.reminders.channels) {
    if (channel === "whatsapp") {
      last = await sendWhatsAppTemplateTo(userId, {
        to: a.contact_phone || null, contactName: a.contact_name, templateName: s.reminders.whatsappTemplate, language: s.reminders.whatsappLanguage,
        // Template body: {{1}} name, {{2}} date, {{3}} time, {{4}} reschedule / cancel link
        bodyParams: [a.contact_name || "there", date10(a.appointment_date), time5(a.appointment_time), manageLink(a.manage_token)], category: "transactional", metadata: meta,
      });
    } else if (channel === "sms") {
      last = await sendSmsTo(userId, { to: a.contact_phone || null, body: text, fromPhoneNumberId: s.reminders.smsFromPhoneNumberId, category: "transactional", metadata: meta });
    } else {
      const esc = text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
      last = await sendEmailTo(userId, {
        to: a.contact_email || null, subject: kind === "confirmation" ? `Booked: ${a.service_name || "your appointment"}` : `Reminder: ${a.service_name || "your appointment"}`,
        html: `<div style="font-family:Arial,sans-serif;line-height:1.5">${esc.replace(/\n/g, "<br>")}</div>`, text, category: "transactional",
        reference: `appointment:${a.id}:${kind}`, providerRef: `appointment:${a.id}:${kind}`, metadata: meta,
      });
    }
    if (last.status === "sent") return { channel, result: last };
  }
  return { channel: null, result: last };
}

/** 3b. Send what is due (claimed, so one server sends each). */
async function sendReminders(accounts: Awaited<ReturnType<typeof accountsWithScheduling>>) {
  const settings = new Map(accounts.map((a) => [a.userId, a.s!]));
  const { rows } = await utcQuery(pool,
    `UPDATE appointment_reminders SET due_at = (now() AT TIME ZONE 'UTC') + interval '5 minutes'
     WHERE id IN (SELECT id FROM appointment_reminders WHERE status = 'pending' AND due_at <= (now() AT TIME ZONE 'UTC') ORDER BY due_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
     RETURNING id, user_id, appointment_id, kind`);
  let sent = 0;
  for (const r of rows) {
    const s = settings.get(r.user_id);
    const { rows: ap } = await utcQuery(pool, `SELECT * FROM appointments WHERE id = $1`, [r.appointment_id]);
    const a = ap[0];
    if (!s || !a || a.status !== "scheduled" || !a.manage_token) {
      await utcQuery(pool, `UPDATE appointment_reminders SET status = 'cancelled', detail = $2 WHERE id = $1`, [r.id, !a?.manage_token && a ? "No link yet" : "Appointment no longer scheduled"]);
      continue;
    }
    try {
      const out = await sendOne(r.user_id, s, a, r.kind);
      await utcQuery(pool,
        `UPDATE appointment_reminders SET status = $2, channel = $3, detail = $4, sent_at = CASE WHEN $2 = 'sent' THEN now() AT TIME ZONE 'UTC' END WHERE id = $1`,
        [r.id, out.result.status === "sent" ? "sent" : out.result.status === "skipped" ? "skipped" : "failed", out.channel, out.result.detail.slice(0, 500)]);
      if (out.result.status === "sent") sent++;
    } catch (e: any) {
      await utcQuery(pool, `UPDATE appointment_reminders SET status = 'failed', detail = $2 WHERE id = $1`, [r.id, String(e?.message ?? e).slice(0, 500)]);
    }
  }
  return sent;
}

/** 4. No-shows. */
async function detectNoShows(accounts: Awaited<ReturnType<typeof accountsWithScheduling>>) {
  let n = 0;
  for (const acc of accounts) {
    if (!acc.s?.noShow.enabled || !acc.noShowSince) continue;
    const zone = await zoneOf(acc.userId);
    const { rows } = await utcQuery(pool,
      `SELECT * FROM appointments WHERE user_id = $1 AND status = 'scheduled' AND created_at >= $2::timestamptz AT TIME ZONE 'UTC'
         AND appointment_date BETWEEN (now() AT TIME ZONE 'UTC')::date - 7 AND (now() AT TIME ZONE 'UTC')::date + 1 LIMIT 100`,
      [acc.userId, acc.noShowSince]);
    for (const a of rows) {
      const end = appointmentWindow(a, zone).end;
      if (end.getTime() + acc.s.noShow.graceMinutes * 60_000 > Date.now()) continue;
      // The status change fires the "booking" automation event with event = no_show (PLT-09).
      const { rowCount } = await utcQuery(pool, `UPDATE appointments SET status = 'no_show', updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1 AND status = 'scheduled'`, [a.id]);
      if (!rowCount) continue;
      n++;
      await NotificationService.create({
        userId: acc.userId, type: "appointment", priority: 1, title: `No-show: ${a.contact_name}`.slice(0, 200),
        message: `${a.service_name || "Appointment"} on ${date10(a.appointment_date)} at ${time5(a.appointment_time)} wasn't marked done. Follow up, or mark it completed if they came.`,
        link: "/app/flows/appointments",
      }).catch(() => {});
    }
  }
  return n;
}

export async function runScheduling() {
  await ensureTokens();
  const accounts = await accountsWithScheduling();
  const events = await syncCalendars();
  await planReminders(accounts);
  const reminders = await sendReminders(accounts);
  const noShows = await detectNoShows(accounts);
  return { events, reminders, noShows };
}

let started = false;
export function startSchedulingJobs() {
  if (started) return;
  started = true;
  const every = Math.max(Number(process.env.SCHEDULING_JOB_MS) || 15_000, 1000);
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try { await runScheduling(); } catch (e) { console.error("[Scheduling]", e); } finally { running = false; }
  }, every).unref?.();
}
