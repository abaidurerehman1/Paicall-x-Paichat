/**
 * A booking moves the person's lead to the appointment stage, whichever channel booked it (calls on every engine,
 * flows, website chat / WhatsApp / SMS / Messenger, the widget, prospecting replies, or by hand).
 *
 * Appointments are written in many places, so instead of each of them doing it, this job picks up appointments
 * not yet put on a lead (appointments.lead_synced_at is null), from the last 30 days — every path, including future ones,
 * is covered, and older history is left as it is.
 * Each booking is handled in one transaction: the lead (found by the person, or created), its stage, a timeline
 * entry and the "done" mark are saved together, so a booking is never applied twice or half.
 *
 *   - The lead moves to the appointment stage of its own pipeline; a lead already won only gets "has appointment".
 *   - A person without a lead gets one (source: Appointment booking), so the booking shows on the board.
 *   - Cancelled bookings, and bookings without a person (no phone or email), are marked done and left alone.
 */
import { pool } from "../db";
import { getFunnelSettings } from "../inbound/funnel";
import { ensureDefaultPipeline, stageKey } from "../pipelines/service";

export const APPOINTMENT_STAGE = "appointment";
const BATCH = 25;
const SYNC_EVERY_MS = 15_000;
const CANCELLED = new Set(["cancelled", "canceled"]);
/** Bookings older than this are history: never put on a lead. */
const LOOKBACK = "30 days";

type Db = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> };

export interface BookedAppointment {
  id: string;
  user_id: string;
  global_contact_id: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  status: string | null;
  appointment_date: string | null;
  appointment_time: string | null;
  service_name: string | null;
}

/** What happened to one booking (for logs and tests). */
export type LeadSyncResult = "moved" | "created" | "flagged" | "skipped";

/** "Abdul Rahman" → first "Abdul", last "Rahman". */
export function splitName(name: string | null): { first: string | null; last: string | null } {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  return { first: parts[0] ?? null, last: parts.slice(1).join(" ") || null };
}

/** The pipeline stage a booked lead goes to: the stage of its pipeline whose key is "appointment", if it has one. */
async function appointmentStageOf(db: Db, pipelineId: string): Promise<string | null> {
  const { rows } = await db.query(`SELECT id, name FROM lead_stages WHERE pipeline_id = $1 ORDER BY "order"`, [pipelineId]);
  return rows.find((s) => stageKey(s.name) === APPOINTMENT_STAGE)?.id ?? null;
}

/** Puts one booking on the person's lead, inside the caller's transaction. */
export async function applyBookingToLead(db: Db, a: BookedAppointment, wonStages: string[]): Promise<LeadSyncResult> {
  if (CANCELLED.has(String(a.status ?? "").toLowerCase()) || !a.global_contact_id) return "skipped";

  let { rows: [lead] } = await db.query(
    `SELECT id, stage, pipeline_id FROM leads WHERE user_id = $1 AND global_contact_id = $2 ORDER BY updated_at DESC LIMIT 1 FOR UPDATE`,
    [a.user_id, a.global_contact_id]);
  let result: LeadSyncResult = "moved";
  if (!lead) {
    const { first, last } = splitName(a.contact_name);
    ({ rows: [lead] } = await db.query(
      `INSERT INTO leads (user_id, source_type, source_label, first_name, last_name, phone, email, global_contact_id, stage, total_calls, created_at)
       VALUES ($1, 'booking', 'Appointment booking', $2, $3, coalesce($4, ''), $5, $6, 'new', 0, now() AT TIME ZONE 'UTC')
       RETURNING id, stage, pipeline_id`,
      [a.user_id, first, last, a.contact_phone?.trim() || null, a.contact_email?.trim() || null, a.global_contact_id]));
    result = "created";
  }

  const won = wonStages.includes(lead.stage);
  const pipelineId = lead.pipeline_id ?? (await ensureDefaultPipeline(a.user_id, db));
  const stageId = won ? null : await appointmentStageOf(db, pipelineId);
  // No appointment stage: the default pipeline still places the lead by its stage key; a custom pipeline keeps it put.
  const move = !won && (stageId !== null || !lead.pipeline_id);
  if (move) {
    await db.query(
      `UPDATE leads SET has_appointment = true, stage = $3, stage_id = $4, pipeline_id = $5, updated_at = now() AT TIME ZONE 'UTC'
       WHERE id = $1 AND user_id = $2`,
      [lead.id, a.user_id, APPOINTMENT_STAGE, stageId, pipelineId]);
  } else {
    await db.query(`UPDATE leads SET has_appointment = true, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1 AND user_id = $2`, [lead.id, a.user_id]);
    if (result === "moved") result = "flagged";
  }

  const when = [a.appointment_date, a.appointment_time?.slice(0, 5)].filter(Boolean).join(" ");
  await db.query(
    `INSERT INTO lead_activities (user_id, lead_id, activity_type, title, description, metadata) VALUES ($1, $2, 'appointment', $3, $4, $5::jsonb)`,
    [a.user_id, lead.id, "Appointment booked", [a.service_name, when].filter(Boolean).join(" · ") || null,
      JSON.stringify({ appointmentId: a.id, movedToStage: move ? APPOINTMENT_STAGE : null })]);
  return result;
}

/**
 * Bookings that could not even be marked done (the transaction failed): skipped until the app restarts, so one
 * bad row never holds up the bookings behind it.
 */
const failedBookings = new Set<string>();

/** Handles the bookings waiting to be put on a lead. Returns how many were handled. */
export async function runBookedLeadSync(): Promise<number> {
  let handled = 0;
  const wonByUser = new Map<string, string[]>();
  for (let i = 0; i < BATCH; i++) {
    const client = await pool.connect();
    let bookingId: string | null = null;
    try {
      await client.query("BEGIN");
      // One booking per transaction; SKIP LOCKED lets several app instances share the work.
      const { rows: [a] } = await client.query(
        `SELECT id, user_id, global_contact_id, contact_name, contact_phone, contact_email, status,
                appointment_date::text AS appointment_date, appointment_time::text AS appointment_time, service_name
         FROM appointments
         WHERE lead_synced_at IS NULL AND created_at > now() - $1::interval AND NOT (id = ANY ($2::varchar[]))
           AND EXISTS (SELECT 1 FROM users u WHERE u.id = appointments.user_id)
         ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`, [LOOKBACK, [...failedBookings]]);
      if (!a) {
        await client.query("ROLLBACK");
        break;
      }
      bookingId = a.id;
      if (!wonByUser.has(a.user_id)) wonByUser.set(a.user_id, (await getFunnelSettings(a.user_id)).wonStages);
      try {
        await client.query("SAVEPOINT booking");
        const result = await applyBookingToLead(client, a, wonByUser.get(a.user_id)!);
        if (result !== "skipped") console.log(`📅 [Booking → lead] appointment ${a.id}: ${result}`);
      } catch (e: any) {
        // Not retried forever: the booking stays booked; only its lead update is given up (and logged).
        await client.query("ROLLBACK TO SAVEPOINT booking");
        console.error(`[Booking → lead] appointment ${a.id}:`, e?.message ?? e);
      }
      await client.query(`UPDATE appointments SET lead_synced_at = now() WHERE id = $1`, [a.id]);
      await client.query("COMMIT");
      handled++;
    } catch (e: any) {
      await client.query("ROLLBACK").catch(() => {});
      console.error(`[Booking → lead]${bookingId ? ` appointment ${bookingId} skipped:` : ""}`, e?.message ?? e);
      if (!bookingId) break; // the database itself failed: try again next time
      failedBookings.add(bookingId);
    } finally {
      client.release();
    }
  }
  return handled;
}

let started = false;
export function startBookedLeadSync() {
  if (started) return;
  started = true;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runBookedLeadSync(); } catch (e) { console.error("[Booking → lead]", e); } finally { running = false; }
  };
  setTimeout(tick, 20_000).unref?.();
  setInterval(tick, SYNC_EVERY_MS).unref?.();
}
