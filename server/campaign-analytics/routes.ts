/**
 * CAL-11 / CAL-12 API.
 *   /api/campaigns/:id
 *     GET  /analytics?from&to            funnel, costs, breakdowns, heatmap, best hours
 *     GET  /analytics/calls.csv?from&to  the call records behind every number (0/1 per funnel stage)
 *     GET PUT /variants                  A/B variants [{ id?, name, agentId, firstMessage, instructions, weight }]
 *     GET  /variants/results             results per variant and the significance hint
 *     POST /variants/winner { variantId } the winner takes the rest of the campaign
 *     POST /variants/stop                end the test (results are kept)
 *   /api/campaign-analytics
 *     GET  /compare?ids=a,b&from&to      campaigns side by side
 *     GET PUT /schedule                  { enabled, recipients[], frequency: daily | weekly }
 *     POST /schedule/send-now            send the last period's report now (to check it)
 *     GET PUT /cost-settings             FIN-07 { creditPrice, usdRate, emailCost } and the rates in use
 *   /api/campaigns/:id/costs?from&to     FIN-07 the campaign's cost in money and per lead / appointment / deal
 */
import { Router, type Request, type Response } from "express";
import { ZodError } from "zod";
import { AnalyticsError, campaignAnalytics, campaignCallsCsv, compareCampaigns, parseRange } from "./service";
import { getCampaignReportSchedule, saveCampaignReportSchedule, sendReport } from "./report-job";
import { duePeriod } from "./period";
import { applyWinner, getVariants, saveVariants, stopTest, VariantError, variantResults } from "../campaign-variants/service";
import { getWorkspaceSettings } from "../services/workspace";
import { CostError, costOfCampaign, costSettingsView, saveCostSettings } from "../campaign-costs/service";
import { todayIn, zonedToUtc } from "../utils/zoned-time";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;
const ID = /^[0-9a-f-]{36}$/i;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>, needsId = true) => (req: Request, res: Response) => {
  if (needsId && !ID.test(req.params.id)) return res.status(404).json({ success: false, error: "Campaign not found" });
  fn(req, res).catch((e: any) => {
    if (e instanceof AnalyticsError || e instanceof VariantError || e instanceof CostError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof ZodError) return res.status(400).json({ success: false, error: e.errors[0]?.message ?? "Invalid input" });
    console.error("[Campaign analytics]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

const ok = (res: Response, data: unknown) => res.json({ success: true, data });

export function createCampaignInsightRoutes(): Router {
  const r = Router();
  r.get("/:id/analytics", wrap(async (req, res) => ok(res, await campaignAnalytics(userIdOf(req), req.params.id, parseRange(req.query)))));
  r.get("/:id/analytics/calls.csv", wrap(async (req, res) => {
    const { name, csv } = await campaignCallsCsv(userIdOf(req), req.params.id, parseRange(req.query));
    const file = `${name.replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "") || "campaign"}-calls.csv`;
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${file}"`);
    res.send(`﻿${csv}`);
  }));
  r.get("/:id/costs", wrap(async (req, res) => ok(res, await costOfCampaign(userIdOf(req), req.params.id, parseRange(req.query)))));
  r.get("/:id/variants", wrap(async (req, res) => ok(res, await getVariants(userIdOf(req), req.params.id))));
  r.put("/:id/variants", wrap(async (req, res) => ok(res, await saveVariants(userIdOf(req), req.params.id, req.body?.variants ?? []))));
  r.get("/:id/variants/results", wrap(async (req, res) => ok(res, await variantResults(userIdOf(req), req.params.id))));
  r.post("/:id/variants/winner", wrap(async (req, res) => ok(res, await applyWinner(userIdOf(req), req.params.id, req.body?.variantId))));
  r.post("/:id/variants/stop", wrap(async (req, res) => ok(res, await stopTest(userIdOf(req), req.params.id))));
  return r;
}

export function createCampaignAnalyticsRoutes(): Router {
  const r = Router();
  r.get("/compare", wrap(async (req, res) => {
    const ids = String(req.query.ids ?? "").split(",").map((s) => s.trim()).filter((s) => ID.test(s));
    ok(res, await compareCampaigns(userIdOf(req), ids, parseRange(req.query)));
  }, false));
  r.get("/cost-settings", wrap(async (req, res) => ok(res, await costSettingsView(userIdOf(req))), false));
  r.put("/cost-settings", wrap(async (req, res) => ok(res, await saveCostSettings(userIdOf(req), req.body ?? {})), false));
  r.get("/schedule", wrap(async (req, res) => ok(res, await getCampaignReportSchedule(userIdOf(req))), false));
  r.put("/schedule", wrap(async (req, res) => ok(res, await saveCampaignReportSchedule(userIdOf(req), req.body ?? {})), false));
  r.post("/schedule/send-now", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const s = await getCampaignReportSchedule(userId);
    if (!s.recipients.length) throw new AnalyticsError(400, "Add an email address first");
    const zone = (await getWorkspaceSettings(userId)).timezone || "UTC";
    // The period today's report covers (yesterday, or last week), even before the 08:00 send time.
    const p = duePeriod(s.frequency, zone, zonedToUtc(todayIn(zone), "09:00", zone))!;
    ok(res, { result: await sendReport(userId, s, p, zone), period: p.label });
  }, false));
  return r;
}
