/**
 * OPS-06 API, under /api/tasks/templates (signed in, module "tasks"; team members need the Tasks permission).
 *
 *   GET POST            /                       templates with their schedules / new template
 *   PUT                 /:id                    edit;   POST /:id/archive { archived }
 *   POST                /:id/create             "create now" { scope, propertyIds?, contactIds?, date }
 *   POST                /:id/schedules          repeat it { rrule, startsOn, scope, propertyIds?, contactIds?, leadDays, active }
 *   PUT DELETE          /schedules/:id          edit / remove a schedule (tasks already made stay)
 *   POST                /preview                { rrule, startsOn } → description + next dates
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { TaskError, type TaskActor } from "./service";
import {
  archiveTemplate, createFromTemplate, deleteSchedule, getSchedule, listTemplates, previewRule, saveSchedule, saveTemplate,
} from "./templates";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean; teamMember?: { memberId: string } };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof TaskError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => (x.path.length ? `${x.path.join(".")}: ${x.message}` : x.message)).join("; ") });
    console.error("[Task templates]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new TaskError(401, "Authentication required");
  return req.userId;
}
const actorOf = (req: AuthedRequest): TaskActor =>
  (req.isTeamMember && req.teamMember?.memberId ? { type: "team_member", id: req.teamMember.memberId } : { type: "user", id: req.userId ?? null });

export function createTaskTemplateRoutes(): Router {
  const router = Router();
  router.get("/", wrap(async (req, res) => res.json({ success: true, data: await listTemplates(userIdOf(req), { includeArchived: req.query.archived === "1" }) })));
  router.post("/", wrap(async (req, res) => res.status(201).json({ success: true, data: await saveTemplate(userIdOf(req), null, req.body) })));
  router.post("/preview", wrap(async (req, res) => res.json({ success: true, data: previewRule(req.body) })));
  router.put("/schedules/:id", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const current = await getSchedule(userId, req.params.id);
    res.json({ success: true, data: await saveSchedule(userId, current.templateId, current.id, req.body) });
  }));
  router.delete("/schedules/:id", wrap(async (req, res) => { await deleteSchedule(userIdOf(req), req.params.id); res.json({ success: true }); }));
  router.put("/:id", wrap(async (req, res) => res.json({ success: true, data: await saveTemplate(userIdOf(req), req.params.id, req.body) })));
  router.post("/:id/archive", wrap(async (req, res) => res.json({ success: true, data: await archiveTemplate(userIdOf(req), req.params.id, req.body?.archived !== false) })));
  router.post("/:id/create", wrap(async (req, res) => res.status(201).json({ success: true, data: await createFromTemplate(userIdOf(req), req.params.id, req.body, actorOf(req)) })));
  router.post("/:id/schedules", wrap(async (req, res) => res.status(201).json({ success: true, data: await saveSchedule(userIdOf(req), req.params.id, null, req.body) })));
  return router;
}
