/**
 * OPS-02 / OPS-03 API, under /api/staff (signed in, module "tasks"; team members need the Tasks permission).
 *
 *   GET POST PUT          / (/:id)                 field staff; ?archived=1;  POST /:id/archive { archived }
 *   POST DELETE           /:id/leave, /leave/:id     days off { startsOn, endsOn, reason? }
 *   GET                   /availability            ?from=YYYY-MM-DD&days=7   working / off / leave + tasks per day
 *   GET                   /suggestions             ?taskId | ?type&propertyId&ticketId&dueAt   ranked people with reasons
 *   GET PUT               /settings                how tasks are sent (WhatsApp / SMS, template, reminders, coordinator)
 *   GET                   /sms-numbers             numbers SMS can be sent from
 *   POST                  /:id/app-link            OPS-05: a new personal staff-app link { send? } (the old one stops)
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { StaffError, addLeave, archiveStaff, availability, listStaff, removeLeave, saveStaff, suggestAssignees } from "./service";
import { getDispatchSettings, saveDispatchSettings } from "./settings";
import { AppError, issueAppLink } from "./app";

type AuthedRequest = Request & { userId?: string };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof StaffError || e instanceof AppError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => (x.path.length ? `${x.path.join(".")}: ${x.message}` : x.message)).join("; ") });
    console.error("[Staff]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new StaffError(401, "Authentication required");
  return req.userId;
}
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

export function createStaffRoutes(): Router {
  const router = Router();

  router.get("/availability", wrap(async (req, res) => {
    res.json({ success: true, data: await availability(userIdOf(req), str(req.query.from) ?? new Date().toISOString().slice(0, 10), Number(req.query.days) || 7) });
  }));
  router.get("/suggestions", wrap(async (req, res) => {
    const q = req.query;
    res.json({ success: true, data: await suggestAssignees(userIdOf(req), { taskId: str(q.taskId), type: str(q.type), propertyId: str(q.propertyId), ticketId: str(q.ticketId), dueAt: str(q.dueAt) }) });
  }));
  router.get("/settings", wrap(async (req, res) => res.json({ success: true, data: await getDispatchSettings(userIdOf(req)) })));
  router.put("/settings", wrap(async (req, res) => res.json({ success: true, data: await saveDispatchSettings(userIdOf(req), req.body) })));
  router.get("/sms-numbers", wrap(async (req, res) => {
    const { rows } = await utcQuery(pool, `SELECT id, phone_number, friendly_name FROM phone_numbers WHERE user_id = $1 ORDER BY phone_number`, [userIdOf(req)]);
    res.json({ success: true, data: rows.map((r) => ({ id: r.id, phoneNumber: r.phone_number, name: r.friendly_name ?? null })) });
  }));
  router.delete("/leave/:id", wrap(async (req, res) => { await removeLeave(userIdOf(req), req.params.id); res.json({ success: true }); }));

  router.get("/", wrap(async (req, res) => res.json({ success: true, data: await listStaff(userIdOf(req), { includeArchived: req.query.archived === "1" }) })));
  router.post("/", wrap(async (req, res) => res.status(201).json({ success: true, data: await saveStaff(userIdOf(req), null, req.body) })));
  router.put("/:id", wrap(async (req, res) => res.json({ success: true, data: await saveStaff(userIdOf(req), req.params.id, req.body) })));
  router.post("/:id/archive", wrap(async (req, res) => res.json({ success: true, data: await archiveStaff(userIdOf(req), req.params.id, req.body?.archived !== false) })));
  router.post("/:id/app-link", wrap(async (req, res) => res.json({ success: true, data: await issueAppLink(userIdOf(req), req.params.id, { send: req.body?.send === true }) })));
  router.post("/:id/leave", wrap(async (req, res) => res.status(201).json({ success: true, data: await addLeave(userIdOf(req), req.params.id, req.body) })));

  return router;
}
