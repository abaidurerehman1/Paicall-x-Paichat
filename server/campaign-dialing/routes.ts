/**
 * CAL-04 / CAL-05 / CAL-06 API on a campaign (/api/campaigns/:id/…):
 *   GET PUT /dial-rules        { retry: { maxAttempts, minGapMinutes, retryOn, rotateTimeOfDay }, pacing: { maxConcurrent, perHour, perDay, perCallerIdPerDay } }
 *   GET     /attempts          attempts per contact, the history and the next retry
 *   GET PUT /audience          { include: [listId], exclude: [listId] } (applied at once, and again at launch)
 *   POST    /audience/sync     apply the lists again (segments as they are now)
 */
import { Router, type Request, type Response } from "express";
import { contactAttempts, DialRulesError, getDialRules, saveDialRules } from "./service";
import { getAudience, ListError, saveAudience, syncAudience } from "../contact-lists/service";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;
const ID = /^[0-9a-f-]{36}$/i;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  if (!ID.test(req.params.id)) return res.status(404).json({ success: false, error: "Campaign not found" });
  fn(req, res).catch((e: any) => {
    if (e instanceof DialRulesError || e instanceof ListError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Campaign dialing]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createCampaignDialingRoutes(): Router {
  const router = Router();
  router.get("/:id/dial-rules", wrap(async (req, res) => res.json({ success: true, data: await getDialRules(userIdOf(req), req.params.id) })));
  router.put("/:id/dial-rules", wrap(async (req, res) => res.json({ success: true, data: await saveDialRules(userIdOf(req), req.params.id, req.body ?? {}) })));
  router.get("/:id/attempts", wrap(async (req, res) => res.json({ success: true, data: await contactAttempts(userIdOf(req), req.params.id) })));
  router.get("/:id/audience", wrap(async (req, res) => res.json({ success: true, data: await getAudience(userIdOf(req), req.params.id) })));
  router.put("/:id/audience", wrap(async (req, res) => res.json({ success: true, data: await saveAudience(userIdOf(req), req.params.id, req.body ?? {}) })));
  router.post("/:id/audience/sync", wrap(async (req, res) => res.json({ success: true, data: await syncAudience(userIdOf(req), req.params.id) })));
  return router;
}
