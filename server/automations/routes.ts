/**
 * PLT-09: automations API (owner or team member with the "Automations" permission).
 *
 *   GET    /api/automations                       list with run counts
 *   POST   /api/automations                       { name, description?, trigger?, graph?, settings? } → draft
 *   GET    /api/automations/:id
 *   PATCH  /api/automations/:id                   save the draft (any of the fields above)
 *   POST   /api/automations/:id/activate          validate + publish a version (400 with nodeId on problems)
 *   POST   /api/automations/:id/pause
 *   DELETE /api/automations/:id
 *   POST   /api/automations/:id/enroll            { contactIds?: [], tag?, all?: true }
 *   GET    /api/automations/:id/runs?status=live|completed|exited|failed|all&limit=&before=
 *   GET    /api/automations/runs/:runId           one contact's run with the step log
 *   POST   /api/automations/runs/:runId/cancel
 */
import { Router, type Request, type Response } from "express";
import {
  AutomationError, activateAutomation, cancelRun, createAutomation, deleteAutomation, enrollContacts, getAutomation, getRun,
  listAutomations, listRuns, pauseAutomation, updateAutomation,
} from "./service";

type AuthedRequest = Request & { userId?: string };
const q = (v: unknown) => (typeof v === "string" && v !== "" ? v : undefined);

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new AutomationError(401, "Authentication required");
  return req.userId;
}

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: unknown) => {
    if (e instanceof AutomationError) return res.status(e.status).json({ success: false, error: e.message, nodeId: e.nodeId });
    console.error("[Automations]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createAutomationRoutes(): Router {
  const router = Router();
  router.get("/", wrap(async (req, res) => res.json({ success: true, data: await listAutomations(userIdOf(req)) })));
  router.post("/", wrap(async (req, res) => res.status(201).json({ success: true, data: await createAutomation(userIdOf(req), req.body ?? {}) })));

  router.get("/runs/:runId", wrap(async (req, res) => res.json({ success: true, data: await getRun(userIdOf(req), req.params.runId) })));
  router.post("/runs/:runId/cancel", wrap(async (req, res) => {
    await cancelRun(userIdOf(req), req.params.runId);
    res.json({ success: true });
  }));

  router.get("/:id", wrap(async (req, res) => res.json({ success: true, data: await getAutomation(userIdOf(req), req.params.id) })));
  router.patch("/:id", wrap(async (req, res) => res.json({ success: true, data: await updateAutomation(userIdOf(req), req.params.id, req.body ?? {}) })));
  router.post("/:id/activate", wrap(async (req, res) => res.json({ success: true, data: await activateAutomation(userIdOf(req), req.params.id) })));
  router.post("/:id/pause", wrap(async (req, res) => res.json({ success: true, data: await pauseAutomation(userIdOf(req), req.params.id) })));
  router.delete("/:id", wrap(async (req, res) => {
    await deleteAutomation(userIdOf(req), req.params.id);
    res.json({ success: true });
  }));
  router.post("/:id/enroll", wrap(async (req, res) => res.json({ success: true, data: await enrollContacts(userIdOf(req), req.params.id, req.body ?? {}) })));
  router.get("/:id/runs", wrap(async (req, res) => {
    res.json({ success: true, ...(await listRuns(userIdOf(req), req.params.id, { status: q(req.query.status), limit: Number(req.query.limit) || undefined, before: q(req.query.before) })) });
  }));
  return router;
}
