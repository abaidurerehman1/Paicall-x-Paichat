/**
 * CAL-07 / CAL-08 API.
 *   /api/call-outcomes   GET PUT /settings (the outcome list) · GET /?outcome=&campaignId=&limit= (calls with outcomes)
 *                        · PATCH /:callTable/:callId { outcome } (staff correction) · GET /accuracy
 *   /api/callbacks       GET /?status=&from=&to= · POST / { leadId, agentId, when, reason } · PATCH /:id { when } | { cancel: true }
 */
import { Router, type Request, type Response } from "express";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import {
  changeCallback, correctOutcome, getOutcomeList, listCallbacks, OutcomeError, outcomeAccuracy, saveOutcomeList, scheduleCallback,
} from "./service";

type Req = Request & { userId?: string; isTeamMember?: boolean };
const userIdOf = (req: Request) => (req as Req).userId!;
const ID = /^[0-9a-f-]{36}$/i;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof OutcomeError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Call outcomes]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createCallOutcomeRoutes(): Router {
  const router = Router();
  router.get("/settings", wrap(async (req, res) => res.json({ success: true, data: await getOutcomeList(userIdOf(req)) })));
  router.put("/settings", wrap(async (req, res) => {
    if ((req as Req).isTeamMember) throw new OutcomeError(403, "Only the account owner can change the outcome list");
    res.json({ success: true, data: await saveOutcomeList(userIdOf(req), req.body?.outcomes ?? req.body) });
  }));
  router.get("/accuracy", wrap(async (req, res) => res.json({ success: true, data: await outcomeAccuracy(userIdOf(req)) })));
  router.get("/", wrap(async (req, res) => {
    const outcome = typeof req.query.outcome === "string" && req.query.outcome ? req.query.outcome : null;
    const campaignId = typeof req.query.campaignId === "string" && ID.test(req.query.campaignId) ? req.query.campaignId : null;
    const { rows } = await utcQuery(pool,
      `SELECT o.call_table, o.call_id, o.outcome, o.source, o.confidence, o.summary, o.actions, o.campaign_id, o.lead_id, o.created_at,
              coalesce(g.display_name, nullif(concat_ws(' ', g.first_name, g.last_name), ''), g.primary_phone) AS contact_name
       FROM call_outcomes o LEFT JOIN global_contacts g ON g.id = o.global_contact_id
       WHERE o.user_id = $1 AND o.outcome IS NOT NULL AND ($2::text IS NULL OR o.outcome = $2) AND ($3::text IS NULL OR o.campaign_id = $3)
       ORDER BY o.created_at DESC LIMIT $4`, [userIdOf(req), outcome, campaignId, Math.min(Number(req.query.limit) || 200, 1000)]);
    res.json({ success: true, data: rows.map((r) => ({
      callTable: r.call_table, callId: r.call_id, outcome: r.outcome, source: r.source, confidence: r.confidence, summary: r.summary, actions: r.actions,
      campaignId: r.campaign_id, leadId: r.lead_id, contactName: r.contact_name, createdAt: r.created_at,
    })) });
  }));
  router.patch("/:callTable/:callId", wrap(async (req, res) => {
    res.json({ success: true, data: await correctOutcome(userIdOf(req), req.params.callTable, req.params.callId, req.body?.outcome) });
  }));
  return router;
}

export function createCallbackRoutes(): Router {
  const router = Router();
  router.get("/", wrap(async (req, res) => res.json({ success: true, data: await listCallbacks(userIdOf(req), req.query) })));
  router.post("/", wrap(async (req, res) => res.status(201).json({ success: true, data: await scheduleCallback(userIdOf(req), req.body ?? {}) })));
  router.patch("/:id", wrap(async (req, res) => {
    if (!ID.test(req.params.id)) throw new OutcomeError(404, "Callback not found");
    res.json({ success: true, data: await changeCallback(userIdOf(req), req.params.id, req.body ?? {}) });
  }));
  return router;
}
