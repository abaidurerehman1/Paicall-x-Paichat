/**
 * INB-10 API.
 *
 * Signed in (/api/scheduling):
 *   GET PUT  /settings        booking calendar, slot length, notice, reminders (channels, texts, template), no-shows
 *   GET      /calendars       connected calendars (Google / Microsoft 365) bookings can go into
 *   GET      /availability    ?date&duration&phone → free times (preview of what the AI offers)
 *
 * Public (the guest's private link /a/<token>, /api/public/appointments/<token>):
 *   GET            details, and free times (?date) to move it to
 *   POST /cancel   cancel
 *   POST /reschedule { date, time }   only to a free time; the calendar event and reminders follow
 */
import { Router, type Request, type Response } from "express";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { NotificationService } from "../services/notification-service";
import { availability, checkSlot, nextAvailable } from "./availability";
import { bookableCalendars, getSchedulingSettings, saveSchedulingSettings, SchedulingError, zoneOf } from "./calendar";

type AuthedRequest = Request & { userId?: string };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof SchedulingError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Scheduling]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new SchedulingError(401, "Authentication required");
  return req.userId;
}

export function createSchedulingRoutes(): Router {
  const router = Router();
  router.get("/settings", wrap(async (req, res) => res.json({ success: true, data: await getSchedulingSettings(userIdOf(req)) })));
  router.put("/settings", wrap(async (req, res) => res.json({ success: true, data: await saveSchedulingSettings(userIdOf(req), req.body) })));
  router.get("/calendars", wrap(async (req, res) => res.json({ success: true, data: await bookableCalendars(userIdOf(req)) })));
  router.get("/availability", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const duration = Math.min(Math.max(Number(req.query.duration) || 30, 5), 480);
    const phone = typeof req.query.phone === "string" ? req.query.phone : null;
    const date = typeof req.query.date === "string" ? req.query.date : null;
    res.json({ success: true, data: date ? [await availability(userId, date, duration, { phone })] : await nextAvailable(userId, null, duration, { phone }) });
  }));
  return router;
}

// ── Public: the guest's link ─────────────────────────────────────────────────────────

const TOKEN = /^[a-f0-9]{64}$/;
const time5 = (t: unknown) => String(t ?? "").slice(0, 5);
const date10 = (d: unknown) => String(d ?? "").slice(0, 10);

async function byToken(token: string) {
  if (!TOKEN.test(token)) return null;
  const { rows } = await utcQuery(pool,
    `SELECT a.*, coalesce(w.legal_name, u.name) AS business FROM appointments a JOIN users u ON u.id = a.user_id LEFT JOIN workspaces w ON w.user_id = a.user_id
     WHERE a.manage_token = $1`, [token]);
  return rows[0] ?? null;
}

const view = (a: any, zone: string) => ({
  business: a.business, service: a.service_name || "Appointment", name: a.contact_name, date: date10(a.appointment_date), time: time5(a.appointment_time),
  duration: Number(a.duration), status: a.status, timezone: zone, canChange: a.status === "scheduled",
});

export function createPublicAppointmentRoutes(): Router {
  const router = Router();

  router.get("/:token", async (req: Request, res: Response) => {
    try {
      const a = await byToken(req.params.token);
      if (!a) return res.status(404).json({ success: false, error: "This link is not valid" });
      const zone = await zoneOf(a.user_id);
      const who = { globalContactId: a.global_contact_id, phone: a.contact_phone };
      const date = typeof req.query.date === "string" ? req.query.date : null;
      const free = a.status === "scheduled"
        ? (date ? [await availability(a.user_id, date, Number(a.duration), who, a.id)] : await nextAvailable(a.user_id, null, Number(a.duration), who, 5, a.id))
        : [];
      res.json({ success: true, data: { appointment: view(a, zone), free: free.map((d) => ({ date: d.date, times: d.slots, note: d.note })) } });
    } catch (e) {
      console.error("[Scheduling public]", e);
      res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    }
  });

  router.post("/:token/cancel", async (req: Request, res: Response) => {
    try {
      const a = await byToken(req.params.token);
      if (!a) return res.status(404).json({ success: false, error: "This link is not valid" });
      if (a.status !== "scheduled") return res.status(409).json({ success: false, error: "This appointment can't be changed any more" });
      // updated_at moves: the scheduling job removes the calendar event and stops the reminders.
      await utcQuery(pool, `UPDATE appointments SET status = 'cancelled', notes = concat_ws(E'\\n', notes, 'Cancelled by the guest'), updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [a.id]);
      await NotificationService.create({
        userId: a.user_id, type: "appointment", priority: 1, title: `Cancelled: ${a.contact_name}`.slice(0, 200),
        message: `${a.service_name || "Appointment"} on ${date10(a.appointment_date)} at ${time5(a.appointment_time)} was cancelled by the guest.`, link: "/app/flows/appointments",
      }).catch(() => {});
      res.json({ success: true, data: { status: "cancelled" } });
    } catch (e) {
      console.error("[Scheduling public]", e);
      res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    }
  });

  router.post("/:token/reschedule", async (req: Request, res: Response) => {
    try {
      const a = await byToken(req.params.token);
      if (!a) return res.status(404).json({ success: false, error: "This link is not valid" });
      if (a.status !== "scheduled") return res.status(409).json({ success: false, error: "This appointment can't be changed any more" });
      const date = String(req.body?.date ?? ""), time = String(req.body?.time ?? "");
      const slot = await checkSlot(a.user_id, { date, time, durationMin: Number(a.duration), globalContactId: a.global_contact_id, phone: a.contact_phone }, a.id);
      if (!slot.ok) return res.status(409).json({ success: false, error: slot.message, alternatives: slot.alternatives });
      await utcQuery(pool, `UPDATE appointments SET appointment_date = $2, appointment_time = $3, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1 AND status = 'scheduled'`, [a.id, date, time]);
      await NotificationService.create({
        userId: a.user_id, type: "appointment", title: `Rescheduled: ${a.contact_name}`.slice(0, 200),
        message: `${a.service_name || "Appointment"} moved from ${date10(a.appointment_date)} ${time5(a.appointment_time)} to ${date} ${time} by the guest.`, link: "/app/flows/appointments",
      }).catch(() => {});
      const zone = await zoneOf(a.user_id);
      res.json({ success: true, data: { appointment: view({ ...a, appointment_date: date, appointment_time: time }, zone) } });
    } catch (e) {
      console.error("[Scheduling public]", e);
      res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    }
  });
  return router;
}
