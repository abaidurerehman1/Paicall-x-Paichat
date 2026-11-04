/**
 * OPS-03: the staff member's private task page (/t/<token>), no login and no app. The token in
 * the WhatsApp / SMS message is the only key (only its hash is stored); it works for the person
 * the task was sent to until the task is reassigned or LINK_DAYS pass.
 *
 *   GET    /api/public/tasks/:token                       the task, checklist, photos, next steps
 *   POST   /api/public/tasks/:token/action                { action: accept|start|done|delayed|blocked|decline, text? }
 *   POST   /api/public/tasks/:token/checklist/:itemId     { done }
 *   POST   /api/public/tasks/:token/photos                multipart "file"
 *   POST   /api/public/tasks/:token/comment               { text }
 *   POST   /api/public/tasks/:token/supplies              HHO-16: { items: [{ supplyId, quantity }] } what was used at the property
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { createRateLimiter } from "../middleware/rateLimiter";
import { FileError } from "../files/private-files";
import { isOpen, needsReason, TASK_STATUS_LABEL } from "@shared/tasks";
import { TaskError, addComment, addEvent, getTask, setChecklistItem, type TaskActor } from "../tasks/service";
import { addTaskFile, receiveTaskFile } from "../tasks/files";
import { applyAction, hashToken, type DispatchRow } from "./dispatch";
import { getStaff } from "./service";
import { listSupplies, recordUsage } from "../holiday-homes/supplies";
import { HolidayHomesError } from "../holiday-homes/properties";

/** HHO-16: cleaning work reports the property's supplies used. */
const SUPPLY_TASKS = new Set(["turnover", "cleaning", "inspection"]);

class LinkError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof LinkError || e instanceof TaskError || e instanceof FileError || e instanceof HolidayHomesError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => x.message).join("; ") });
    console.error("[Task link]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

/** The dispatch behind a token; `act` = it may still change the task (not reassigned, not expired). */
async function resolve(token: string, act: boolean) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) throw new LinkError(404, "This link is not valid");
  const { rows } = await utcQuery(pool, `SELECT * FROM task_dispatches WHERE token_hash = $1`, [hashToken(token)]);
  const d = rows[0] as (DispatchRow & { link_opened_at: Date | null }) | undefined;
  if (!d) throw new LinkError(404, "This link is not valid");
  if (new Date(d.expires_at).getTime() < Date.now()) throw new LinkError(410, "This link has expired. Ask your coordinator to send the task again.");
  if (act && d.status !== "sent") throw new LinkError(409, "This task is no longer open for you");
  const staff = await getStaff(d.user_id, d.staff_id);
  const actor: TaskActor = { type: "staff", id: staff.id, label: staff.name };
  return { d, staff, actor };
}

async function view(token: string) {
  const { d, staff } = await resolve(token, false);
  const task = await getTask(d.user_id, d.task_id);
  const { rows } = await utcQuery(pool,
    `SELECT coalesce(nullif(w.legal_name, ''), nullif(u.company, ''), u.name) AS business, coalesce(p.timezone, u.timezone, 'UTC') AS zone
     FROM users u LEFT JOIN workspaces w ON w.user_id = u.id LEFT JOIN properties p ON p.id = $2 WHERE u.id = $1`, [d.user_id, task.propertyId]);
  const yours = d.status === "sent" && isOpen(task.status);
  const supplies = task.propertyId && SUPPLY_TASKS.has(task.type)
    ? (await listSupplies(d.user_id, task.propertyId).catch(() => [])).map((s) => ({ id: s.id, name: s.name, unit: s.unit, onHand: s.onHand, low: s.low }))
    : [];
  const actions = !yours ? [] : task.status === "pending" ? ["accept", "decline", "blocked"]
    : task.status === "in_progress" ? ["done", "delayed", "blocked"] : ["start", "delayed", "blocked"];
  return {
    business: rows[0]?.business ?? "Your team", staffName: staff.name, yours,
    task: {
      number: task.number, title: task.title, description: task.description, status: task.status, statusLabel: TASK_STATUS_LABEL[task.status],
      statusReason: task.statusReason, location: task.location, dueAt: task.dueAt, timeZone: rows[0]?.zone ?? "UTC",
      checklist: task.checklist.map((i) => ({ id: i.id, text: i.text, done: i.done })),
      photos: task.attachments.map((a) => ({ name: a.name, uploadedAt: a.uploadedAt })),
    },
    actions, supplies,
  };
}

export function createTaskLinkRoutes(): Router {
  const router = Router();
  // Per IP and link: generous for a person on a phone, too tight for guessing tokens.
  router.use(createRateLimiter({ windowMs: 60_000, maxRequests: 60, message: "Too many requests, please wait a minute",
    keyGenerator: (req) => `tasklink:${req.ip}:${String(req.path).split("/")[1] ?? ""}` }));

  router.get("/:token", wrap(async (req, res) => {
    const { d } = await resolve(req.params.token, false);
    if (!d.link_opened_at) {
      await utcQuery(pool, `UPDATE task_dispatches SET link_opened_at = now(), updated_at = now() WHERE id = $1 AND link_opened_at IS NULL`, [d.id]);
      const staff = await getStaff(d.user_id, d.staff_id);
      await addEvent(d.user_id, d.task_id, { kind: "dispatch", message: `${staff.name} opened the task link` }, { type: "staff", id: staff.id, label: staff.name });
    }
    res.json({ success: true, data: await view(req.params.token) });
  }));

  router.post("/:token/action", wrap(async (req, res) => {
    const { action, text } = z.object({
      action: z.enum(["accept", "start", "done", "delayed", "blocked", "decline"]),
      text: z.string().trim().max(1000).nullable().optional(),
    }).parse(req.body);
    const { d } = await resolve(req.params.token, true);
    const task = await getTask(d.user_id, d.task_id);
    if ((action === "delayed" || action === "blocked") && needsReason(task.status, action) && !text) throw new LinkError(400, "Please say what happened");
    const result = await applyAction(d, action, { text: text ?? null });
    res.json({ success: true, data: { message: result.reply, view: await view(req.params.token) } });
  }));

  router.post("/:token/checklist/:itemId", wrap(async (req, res) => {
    const { d, actor } = await resolve(req.params.token, true);
    await setChecklistItem(d.user_id, d.task_id, req.params.itemId, req.body, actor);
    res.json({ success: true, data: await view(req.params.token) });
  }));

  router.post("/:token/supplies", wrap(async (req, res) => {
    const { d, actor } = await resolve(req.params.token, true);
    const task = await getTask(d.user_id, d.task_id);
    if (!task.propertyId || !SUPPLY_TASKS.has(task.type)) throw new LinkError(400, "This task has no supplies to report");
    await recordUsage(d.user_id, task.propertyId, req.body, { ...actor, type: "staff" }, task.id);
    await addEvent(d.user_id, task.id, { kind: "supplies", message: `Supplies used reported: ${(req.body?.items ?? []).length} item(s)` }, actor);
    res.json({ success: true, data: await view(req.params.token) });
  }));

  router.post("/:token/comment", wrap(async (req, res) => {
    const { d, actor } = await resolve(req.params.token, true);
    await addComment(d.user_id, d.task_id, req.body, actor);
    res.json({ success: true, data: await view(req.params.token) });
  }));

  // Photos: the token gives the account and the task, then the shared private-file upload runs.
  router.post("/:token/photos",
    (req, res, next) => {
      resolve(req.params.token, true)
        .then(({ d, actor }) => { Object.assign(req, { userId: d.user_id, linkTaskId: d.task_id, linkActor: actor }); next(); })
        .catch((e) => res.status(e?.status ?? 500).json({ success: false, error: e?.message ?? "Something went wrong" }));
    },
    receiveTaskFile((req) => req.linkTaskId),
    wrap(async (req, res) => {
      const r = req as any;
      await addTaskFile(r.userId, r.linkTaskId, r.file, r.linkActor);
      res.status(201).json({ success: true, data: await view(req.params.token) });
    }),
  );
  return router;
}
