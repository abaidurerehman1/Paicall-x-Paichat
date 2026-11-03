/**
 * OPS-05: the staff app — one personal link (/s/<token>) per field staff member that works as a
 * phone app (add to home screen), with no login: today's tasks, map / directions, checklist,
 * photos, clock in / out, notes, push notifications.
 *
 * Built for poor connectivity: the app queues what staff do and sends it when it can, each action
 * with a client id (applied once however often it is retried, staff_client_actions) and, for
 * clock in / out, the time it was tapped (kept if it is plausible: not in the future, at most a
 * day old).
 *
 *   GET    /api/public/staff-app/:token                     who, their tasks (today / upcoming / later)
 *   GET    /api/public/staff-app/:token/manifest.webmanifest the installable app
 *   GET    /api/public/staff-app/:token/tasks/:id           one of their tasks
 *   POST   …/tasks/:id/action      { action, text?, clientId }
 *   POST   …/tasks/:id/checklist/:itemId  { done, clientId }
 *   POST   …/tasks/:id/clock       { type: in|out, at?, latitude?, longitude?, clientId }
 *   POST   …/tasks/:id/comment     { text, clientId }
 *   POST   …/tasks/:id/photos      multipart "file" (+ clientId field)
 *   GET    …/push/key;  POST …/push { subscription };  DELETE …/push { endpoint }
 */
import crypto from "crypto";
import fs from "fs";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getDomain } from "../utils/domain";
import { createRateLimiter } from "../middleware/rateLimiter";
import { FileError } from "../files/private-files";
import { TASK_STATUS_LABEL, isOpen } from "@shared/tasks";
import { TaskError, addComment, addEvent, getTask, setChecklistItem, type TaskActor, type TaskView } from "../tasks/service";
import { addTaskFile, receiveTaskFile } from "../tasks/files";
import { applyAction, hashToken, messageStaff, type StaffAction } from "./dispatch";
import { getStaff, type StaffView } from "./service";
import { removeSubscription, saveSubscription, vapidPublicKey } from "./push";
import { photosStillNeeded } from "../holiday-homes/cleaning-rules";
import { reportDamage } from "../holiday-homes/cleaning";

export class AppError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// ── The personal link ────────────────────────────────────────────────────────────────

export const appLinkFor = (token: string) => `${getDomain().replace(/\/$/, "")}/s/${token}`;

/** A new personal link (the old one stops working); optionally sent to them on WhatsApp / SMS. */
export async function issueAppLink(userId: string, staffId: string, opts: { send?: boolean } = {}) {
  const staff = await getStaff(userId, staffId);
  if (staff.archivedAt) throw new AppError(409, "This person is archived");
  const token = crypto.randomBytes(24).toString("base64url");
  await utcQuery(pool, `UPDATE field_staff SET app_token_hash = $3, app_token_created_at = now(), updated_at = now() WHERE id = $1 AND user_id = $2`,
    [staffId, userId, hashToken(token)]);
  const link = appLinkFor(token);
  let sent = false;
  if (opts.send && staff.phone) {
    await messageStaff(userId, staff.channel, staff.phone,
      `Hi ${staff.name.split(" ")[0]}, here is your task app: ${link}\nOpen it on your phone and choose "Add to Home screen". Your tasks, checklists and photos are there, even with a weak signal.`);
    sent = true;
  }
  return { link, sent };
}

async function staffForToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) throw new AppError(404, "This link is not valid");
  const { rows } = await utcQuery(pool, `SELECT id, user_id FROM field_staff WHERE app_token_hash = $1 AND archived_at IS NULL`, [hashToken(token)]);
  if (!rows[0]) throw new AppError(404, "This link is not valid any more. Ask your coordinator for a new one.");
  const staff = await getStaff(rows[0].user_id, rows[0].id);
  return { userId: rows[0].user_id as string, staff, actor: { type: "staff", id: staff.id, label: staff.name } as TaskActor };
}

// ── Reading ──────────────────────────────────────────────────────────────────────────

const OPEN_LIST = `('pending', 'accepted', 'in_progress', 'delayed', 'blocked')`;

function summary(t: any) {
  const checklist = (t.checklist ?? []) as Array<{ done: boolean }>;
  return {
    id: t.id as string, number: t.number as number, title: t.title as string, type: t.type as string, status: t.status as string,
    statusLabel: TASK_STATUS_LABEL[t.status as keyof typeof TASK_STATUS_LABEL], priority: t.priority as string, dueAt: t.due_at as Date | null,
    deadlineAt: t.deadline_at as Date | null, deadlineLabel: t.deadline_label as string | null, location: t.location as string | null,
    propertyName: (t.property_name ?? null) as string | null, done: checklist.filter((i) => i.done).length, items: checklist.length,
  };
}

/** Their open tasks plus what they finished today, grouped by the account's day. */
async function myTasks(userId: string, staffId: string) {
  const { rows: z } = await utcQuery(pool, `SELECT coalesce(u.timezone, 'UTC') AS zone FROM users u WHERE u.id = $1`, [userId]);
  const zone = z[0]?.zone ?? "UTC";
  const { rows } = await utcQuery(pool,
    `SELECT t.*, p.name AS property_name,
            (t.due_at AT TIME ZONE 'UTC' AT TIME ZONE $3)::date AS due_day, (now() AT TIME ZONE $3)::date AS today
     FROM tasks t LEFT JOIN properties p ON p.id = t.property_id
     WHERE t.user_id = $1 AND t.assignee_type = 'staff' AND t.assignee_id = $2
       AND (t.status IN ${OPEN_LIST} OR (t.status = 'completed' AND (t.completed_at AT TIME ZONE 'UTC' AT TIME ZONE $3)::date = (now() AT TIME ZONE $3)::date))
     ORDER BY t.due_at ASC NULLS LAST, t.number`, [userId, staffId, zone]);
  const today = [], upcoming = [], later = [], done = [];
  for (const r of rows) {
    const s = summary(r);
    if (r.status === "completed") done.push(s);
    else if (r.status === "in_progress" || (r.due_day && r.due_day <= r.today)) today.push(s);
    else if (r.due_day && Date.parse(r.due_day) - Date.parse(r.today) <= 7 * 86_400_000) upcoming.push(s);
    else later.push(s);
  }
  return { timeZone: zone, today, upcoming, later, done };
}

export async function timeEntries(userId: string, taskId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT e.*, s.name AS staff_name FROM task_time_entries e JOIN field_staff s ON s.id = e.staff_id
     WHERE e.task_id = $1 AND e.user_id = $2 ORDER BY e.clock_in_at`, [taskId, userId]);
  return rows.map((r) => ({
    id: r.id as string, staffId: r.staff_id as string, staffName: r.staff_name as string, clockInAt: r.clock_in_at as Date, clockOutAt: r.clock_out_at as Date | null,
    minutes: r.clock_out_at ? Math.round((new Date(r.clock_out_at).getTime() - new Date(r.clock_in_at).getTime()) / 60_000) : null,
    inLocation: r.in_latitude != null ? { latitude: r.in_latitude as number, longitude: r.in_longitude as number } : null,
  }));
}

/** One of their tasks (only while it is theirs). */
async function myTask(userId: string, staff: StaffView, taskId: string) {
  const task = await getTask(userId, taskId).catch(() => null);
  if (!task || task.assignee?.type !== "staff" || task.assignee.id !== staff.id) throw new AppError(404, "This task is not yours any more");
  return task;
}

function mapsUrl(t: TaskView) {
  if (t.latitude != null && t.longitude != null) return `https://www.google.com/maps/dir/?api=1&destination=${t.latitude},${t.longitude}`;
  return t.location ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(t.location)}` : null;
}

async function taskView(userId: string, staff: StaffView, taskId: string) {
  const t = await myTask(userId, staff, taskId);
  const entries = (await timeEntries(userId, t.id)).filter((e) => e.staffId === staff.id);
  const open = isOpen(t.status);
  return {
    id: t.id, number: t.number, title: t.title, description: t.description, type: t.type, status: t.status, statusLabel: TASK_STATUS_LABEL[t.status],
    statusReason: t.statusReason, priority: t.priority, dueAt: t.dueAt, deadlineAt: t.deadlineAt, deadlineLabel: t.deadlineLabel,
    location: t.location, propertyName: t.propertyName, mapsUrl: mapsUrl(t),
    checklist: t.checklist.map((i) => ({ id: i.id, text: i.text, done: i.done })),
    photos: t.attachments.map((a) => ({ id: a.id, name: a.name, uploadedAt: a.uploadedAt })),
    timeEntries: entries, clockedIn: entries.some((e) => !e.clockOutAt),
    // HHO-15: photos still needed before Done counts; damage / missing items can be reported
    photosNeeded: open ? await photosStillNeeded(userId, t) : 0,
    canReport: open && Boolean(t.propertyId) && (t.type === "turnover" || t.type === "inspection"),
    actions: !open ? [] : t.status === "pending" ? ["accept", "decline", "blocked"] : t.status === "in_progress" ? ["done", "delayed", "blocked"] : ["start", "delayed", "blocked"],
  };
}

// ── Writing ──────────────────────────────────────────────────────────────────────────

/**
 * Runs what the app sent once per client id: a retry after a dropped connection is skipped. If it
 * fails, the id is released so the app's next try runs it again.
 */
async function once(clientId: string | undefined, staffId: string, fn: () => Promise<unknown>): Promise<boolean> {
  if (clientId) {
    const { rowCount } = await utcQuery(pool, `INSERT INTO staff_client_actions (client_id, staff_id) VALUES ($1, $2) ON CONFLICT (client_id) DO NOTHING`, [clientId, staffId]);
    if (!rowCount) return false;
  }
  try {
    await fn();
    return true;
  } catch (e) {
    if (clientId) await utcQuery(pool, `DELETE FROM staff_client_actions WHERE client_id = $1 AND staff_id = $2`, [clientId, staffId]).catch(() => {});
    throw e;
  }
}

/** When the tap happened: the app's time if plausible (queued offline), else now. */
function tappedAt(at: string | undefined | null) {
  const t = at ? Date.parse(at) : NaN;
  const now = Date.now();
  return Number.isFinite(t) && t <= now + 2 * 60_000 && t >= now - 24 * 3600_000 ? new Date(Math.min(t, now)) : new Date(now);
}

const fmt = (d: Date, zone: string) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(d);

async function clock(userId: string, staff: StaffView, actor: TaskActor, taskId: string, b: { type: "in" | "out"; at?: string | null; latitude?: number | null; longitude?: number | null }) {
  const task = await myTask(userId, staff, taskId);
  const at = tappedAt(b.at);
  const { rows: z } = await utcQuery(pool, `SELECT coalesce(p.timezone, u.timezone, 'UTC') AS zone FROM users u LEFT JOIN properties p ON p.id = $2 WHERE u.id = $1`, [userId, task.propertyId]);
  const zone = z[0]?.zone ?? "UTC";
  if (b.type === "in") {
    try {
      await utcQuery(pool,
        `INSERT INTO task_time_entries (user_id, task_id, staff_id, clock_in_at, in_latitude, in_longitude) VALUES ($1, $2, $3, $4, $5, $6)`,
        [userId, task.id, staff.id, at, b.latitude ?? null, b.longitude ?? null]);
    } catch (e: any) {
      if (e?.code === "23505") throw new AppError(409, "You are already clocked in on this task");
      throw e;
    }
    await addEvent(userId, task.id, { kind: "time", message: `Clocked in at ${fmt(at, zone)}${b.latitude != null ? " (location recorded)" : ""}`, data: { at: at.toISOString() } }, actor);
    if (task.status !== "in_progress" && isOpen(task.status)) await applyAction({ user_id: userId, task_id: task.id, staff_id: staff.id }, "start");
    return;
  }
  const { rows } = await utcQuery(pool,
    `UPDATE task_time_entries SET clock_out_at = greatest($4::timestamp, clock_in_at), out_latitude = $5, out_longitude = $6
     WHERE task_id = $1 AND staff_id = $2 AND user_id = $3 AND clock_out_at IS NULL RETURNING clock_in_at, clock_out_at`,
    [task.id, staff.id, userId, at, b.latitude ?? null, b.longitude ?? null]);
  if (!rows[0]) throw new AppError(409, "You are not clocked in on this task");
  const minutes = Math.round((new Date(rows[0].clock_out_at).getTime() - new Date(rows[0].clock_in_at).getTime()) / 60_000);
  await addEvent(userId, task.id, { kind: "time", message: `Clocked out at ${fmt(new Date(rows[0].clock_out_at), zone)} (${minutes >= 60 ? `${Math.floor(minutes / 60)} h ` : ""}${minutes % 60} min on site)`, data: { minutes } }, actor);
}

// ── Routes ───────────────────────────────────────────────────────────────────────────

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof AppError || e instanceof TaskError || e instanceof FileError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => x.message).join("; ") });
    if (e?.status === 400) return res.status(400).json({ success: false, error: e.message });
    console.error("[Staff app]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};
const clientId = z.string().regex(/^[A-Za-z0-9-]{8,64}$/).optional();

export function createStaffAppRoutes(): Router {
  const router = Router();
  router.use(createRateLimiter({ windowMs: 60_000, maxRequests: 120, message: "Too many requests, please wait a minute",
    keyGenerator: (req) => `staffapp:${req.ip}:${String(req.path).split("/")[1] ?? ""}` }));

  router.get("/:token/manifest.webmanifest", wrap(async (req, res) => {
    const { staff } = await staffForToken(req.params.token);
    res.type("application/manifest+json").json({
      name: `Tasks · ${staff.name}`, short_name: "Tasks", start_url: `/s/${req.params.token}`, scope: `/s/${req.params.token}`,
      display: "standalone", background_color: "#0b1020", theme_color: "#4f46e5",
      icons: [{ src: "/favicon.png", sizes: "192x192", type: "image/png" }, { src: "/favicon.png", sizes: "512x512", type: "image/png" }],
    });
  }));

  router.get("/:token", wrap(async (req, res) => {
    const { userId, staff } = await staffForToken(req.params.token);
    const { rows } = await utcQuery(pool, `SELECT coalesce(nullif(w.legal_name, ''), nullif(u.company, ''), u.name) AS business FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]);
    res.json({ success: true, data: { staffName: staff.name, business: rows[0]?.business ?? "Your team", ...(await myTasks(userId, staff.id)) } });
  }));

  router.get("/:token/tasks/:id", wrap(async (req, res) => {
    const { userId, staff } = await staffForToken(req.params.token);
    res.json({ success: true, data: await taskView(userId, staff, req.params.id) });
  }));

  router.post("/:token/tasks/:id/action", wrap(async (req, res) => {
    const b = z.object({ action: z.enum(["accept", "start", "done", "delayed", "blocked", "decline"]), text: z.string().trim().max(1000).nullable().optional(), clientId }).parse(req.body);
    const { userId, staff } = await staffForToken(req.params.token);
    const task = await myTask(userId, staff, req.params.id);
    let message: string | null = null;
    if ((b.action === "delayed" || b.action === "blocked") && !b.text) throw new AppError(400, "Please say what happened");
    await once(b.clientId, staff.id, async () => {
      message = (await applyAction({ user_id: userId, task_id: task.id, staff_id: staff.id }, b.action as StaffAction, { text: b.text ?? null })).reply;
    });
    // After a decline (or a reassignment) the task is not theirs any more: answer with the message only.
    const view = await taskView(userId, staff, task.id).catch(() => null);
    res.json({ success: true, data: { message, view } });
  }));

  router.post("/:token/tasks/:id/checklist/:itemId", wrap(async (req, res) => {
    const b = z.object({ done: z.boolean(), clientId }).parse(req.body);
    const { userId, staff, actor } = await staffForToken(req.params.token);
    const task = await myTask(userId, staff, req.params.id);
    await once(b.clientId, staff.id, () => setChecklistItem(userId, task.id, req.params.itemId, { done: b.done }, actor));
    res.json({ success: true, data: { view: await taskView(userId, staff, task.id) } });
  }));

  router.post("/:token/tasks/:id/clock", wrap(async (req, res) => {
    const b = z.object({
      type: z.enum(["in", "out"]), at: z.string().max(40).nullable().optional(), clientId,
      latitude: z.number().min(-90).max(90).nullable().optional(), longitude: z.number().min(-180).max(180).nullable().optional(),
    }).parse(req.body);
    const { userId, staff, actor } = await staffForToken(req.params.token);
    await once(b.clientId, staff.id, () => clock(userId, staff, actor, req.params.id, b));
    res.json({ success: true, data: { view: await taskView(userId, staff, req.params.id) } });
  }));

  router.post("/:token/tasks/:id/report", wrap(async (req, res) => {
    const b = z.object({ text: z.string().trim().min(3).max(1000), clientId }).parse(req.body);
    const { userId, staff } = await staffForToken(req.params.token);
    const task = await myTask(userId, staff, req.params.id);
    let message: string | null = null;
    await once(b.clientId, staff.id, async () => {
      const ticket = await reportDamage(userId, task, b.text, staff);
      message = `Reported to your host (ticket #${ticket.number}).`;
    });
    res.json({ success: true, data: { message, view: await taskView(userId, staff, task.id) } });
  }));

  router.post("/:token/tasks/:id/comment", wrap(async (req, res) => {
    const b = z.object({ text: z.string().trim().min(1).max(4000), clientId }).parse(req.body);
    const { userId, staff, actor } = await staffForToken(req.params.token);
    const task = await myTask(userId, staff, req.params.id);
    await once(b.clientId, staff.id, () => addComment(userId, task.id, { text: b.text }, actor));
    res.json({ success: true, data: { view: await taskView(userId, staff, task.id) } });
  }));

  // Photos: the token gives the account and the task; a retried upload (same clientId) is not kept twice.
  router.post("/:token/tasks/:id/photos",
    (req, res, next) => {
      staffForToken(req.params.token)
        .then(async ({ userId, staff, actor }) => {
          await myTask(userId, staff, req.params.id);
          Object.assign(req, { userId, appStaff: staff, appActor: actor });
          next();
        })
        .catch((e) => res.status(e?.status ?? 500).json({ success: false, error: e?.message ?? "Something went wrong" }));
    },
    receiveTaskFile(),
    wrap(async (req, res) => {
      const r = req as any;
      const id = typeof r.body?.clientId === "string" && /^[A-Za-z0-9-]{8,64}$/.test(r.body.clientId) ? r.body.clientId : undefined;
      const kept = await once(id, r.appStaff.id, () => addTaskFile(r.userId, req.params.id, r.file, r.appActor));
      if (!kept && r.file?.path) fs.rm(r.file.path, { force: true }, () => {}); // already kept from the first try
      res.status(201).json({ success: true, data: { view: await taskView(r.userId, r.appStaff, req.params.id) } });
    }),
  );

  router.get("/:token/push/key", wrap(async (_req, res) => res.json({ success: true, data: { publicKey: await vapidPublicKey() } })));
  router.post("/:token/push", wrap(async (req, res) => {
    const { userId, staff } = await staffForToken(req.params.token);
    await saveSubscription(userId, staff.id, req.body?.subscription);
    res.status(201).json({ success: true });
  }));
  router.delete("/:token/push", wrap(async (req, res) => {
    const { staff } = await staffForToken(req.params.token);
    await removeSubscription(staff.id, String(req.body?.endpoint ?? ""));
    res.json({ success: true });
  }));
  return router;
}
