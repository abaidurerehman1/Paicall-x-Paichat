/**
 * CMP-03 / CMP-06 API, /api/messaging-campaigns:
 *   GET POST /                       list / create a draft
 *   GET PUT  /brand-voice            the workspace's brand voice for AI copy
 *   GET PUT DELETE /:id              a campaign (edits: drafts only)
 *   GET  /:id/audience               people, reachable per channel (consent / suppressions), sample for the preview
 *   POST /:id/copy                   { stepKey?, instruction? } → AI suggestions (not saved)
 *   GET  /:id/preview?contactId      each message exactly as that person gets it
 *   POST /:id/test                   { stepKey, to, contactId? } a test send
 *   GET  /:id/checks                 the pre-launch checks (blocking and advisory)
 *   POST /:id/launch                 { scheduleAt? } → approval (PLT-07) → scheduled
 *   POST /:id/withdraw | pause | resume | cancel
 *   GET  /:id/report                 CMP-06 per step and channel, people, attribution
 * Admin (CMP-07), /api/admin/messaging-reviews: GET / · POST /:automationId { decision: clear | block, note? }
 */
import { Router, type Request, type Response } from "express";
import {
  audienceSummary, cancel, CampaignError, checks, createCampaign, deleteCampaign, getBrandVoice, getCampaign, launch, listCampaigns, pause, preview,
  resume, saveBrandVoice, testSend, updateCampaign, withdraw, writeCopy,
} from "./service";
import { campaignReport } from "./report";
import { decideReview, LimitsError, reviewQueue } from "../messaging-limits/service";
import { pool } from "../db";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;

const wrap = (fn: (req: Request) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req).then((data) => res.json({ success: true, data })).catch((e: any) => {
    if (e instanceof CampaignError || e instanceof LimitsError) return res.status(e.status).json({ success: false, error: e.message, details: (e as CampaignError).details });
    console.error("[Messaging campaigns]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createMessagingCampaignRoutes(): Router {
  const r = Router();
  r.get("/", wrap((req) => listCampaigns(userIdOf(req))));
  r.post("/", wrap((req) => createCampaign(userIdOf(req), req.body ?? {})));
  r.get("/brand-voice", wrap((req) => getBrandVoice(userIdOf(req))));
  r.put("/brand-voice", wrap((req) => saveBrandVoice(userIdOf(req), req.body ?? {})));
  r.get("/:id", wrap((req) => getCampaign(userIdOf(req), req.params.id)));
  r.put("/:id", wrap((req) => updateCampaign(userIdOf(req), req.params.id, req.body ?? {})));
  r.delete("/:id", wrap((req) => deleteCampaign(userIdOf(req), req.params.id)));
  r.get("/:id/audience", wrap((req) => audienceSummary(userIdOf(req), req.params.id)));
  r.post("/:id/copy", wrap((req) => writeCopy(userIdOf(req), req.params.id, req.body ?? {})));
  r.get("/:id/preview", wrap((req) => preview(userIdOf(req), req.params.id, req.query.contactId)));
  r.post("/:id/test", wrap((req) => testSend(userIdOf(req), req.params.id, req.body ?? {})));
  r.get("/:id/checks", wrap((req) => checks(userIdOf(req), req.params.id)));
  r.post("/:id/launch", wrap((req) => launch(userIdOf(req), req.params.id, req.body ?? {})));
  r.post("/:id/withdraw", wrap((req) => withdraw(userIdOf(req), req.params.id)));
  r.post("/:id/pause", wrap((req) => pause(userIdOf(req), req.params.id)));
  r.post("/:id/resume", wrap((req) => resume(userIdOf(req), req.params.id)));
  r.post("/:id/cancel", wrap((req) => cancel(userIdOf(req), req.params.id)));
  r.get("/:id/report", wrap(async (req) => {
    const c = await getCampaign(userIdOf(req), req.params.id);
    const { rows } = await pool.query(`SELECT automation_id, steps, enrolled FROM messaging_campaigns WHERE id = $1`, [c.id]);
    return campaignReport(userIdOf(req), rows[0]);
  }));
  return r;
}

export function createMessagingReviewRoutes(): Router {
  const r = Router();
  r.get("/", wrap(() => reviewQueue()));
  r.post("/:automationId", wrap((req) => decideReview(req.params.automationId, req.body?.decision, req.body?.note)));
  return r;
}
