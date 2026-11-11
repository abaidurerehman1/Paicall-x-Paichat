/**
 * CAL-13 account API, /api/caller-ids:
 *   GET  /health          every caller ID used recently: answer rate vs the account's average, flag, guidance
 *   POST /health/check    recompute now (the job runs hourly)
 * The per-campaign pool is under /api/campaigns/:id/number-pool (campaign-dialing routes).
 */
import { Router, type Request, type Response } from "express";
import { checkNumbers, healthReport } from "./service";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;

export function createCallerIdRoutes(): Router {
  const r = Router();
  r.get("/health", (req: Request, res: Response) => {
    healthReport(userIdOf(req)).then((data) => res.json({ success: true, data })).catch((e) => {
      console.error("[Number health]", e);
      res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    });
  });
  r.post("/health/check", (req: Request, res: Response) => {
    const userId = userIdOf(req);
    checkNumbers(userId).then(async (flagged) => res.json({ success: true, data: { newlyFlagged: flagged, ...(await healthReport(userId)) } })).catch((e) => {
      console.error("[Number health]", e);
      res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
    });
  });
  return r;
}
