/**
 * IND-06 API.
 *   GET /api/usage                               this month's use per kind against the plan, overage, recent records
 *   GET PUT /api/admin/usage-limits/:planId      a plan's monthly allowances and rules per kind (admins)
 */
import { Router, type Request, type Response } from "express";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { checkAdminOrTeamMember, requireAdminPermission } from "../middleware/admin-auth";
import { normalizeUsageLimits, UsageInputError } from "@shared/usage";
import { forgetPlanLimits, summary } from "./service";

const fail = (res: Response, e: any) => {
  if (e instanceof UsageInputError) return res.status(400).json({ success: false, error: e.message });
  console.error("[Usage]", e);
  return res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
};

export function createUsageRoutes(): Router {
  const r = Router();
  r.get("/", (req: Request, res: Response) => {
    summary((req as any).userId).then((data) => res.json({ success: true, data })).catch((e) => fail(res, e));
  });
  return r;
}

export function createAdminUsageRoutes(): Router {
  const r = Router();
  r.use(checkAdminOrTeamMember as any);
  r.get("/:planId", requireAdminPermission("billing", "plans", "read") as any, async (req: Request, res: Response) => {
    try {
      const { rows } = await utcQuery(pool, `SELECT id, name, display_name, usage_limits FROM plans WHERE id = $1`, [req.params.planId]);
      if (!rows[0]) return res.status(404).json({ success: false, error: "Plan not found" });
      res.json({ success: true, data: { planId: rows[0].id, name: rows[0].display_name ?? rows[0].name, limits: normalizeUsageLimits(rows[0].usage_limits ?? {}) } });
    } catch (e) { fail(res, e); }
  });
  r.put("/:planId", requireAdminPermission("billing", "plans", "update") as any, async (req: Request, res: Response) => {
    try {
      const limits = normalizeUsageLimits(req.body?.limits ?? {});
      const { rowCount } = await utcQuery(pool, `UPDATE plans SET usage_limits = $2::jsonb WHERE id = $1`, [req.params.planId, JSON.stringify(limits)]);
      if (!rowCount) return res.status(404).json({ success: false, error: "Plan not found" });
      forgetPlanLimits();
      res.json({ success: true, data: { planId: req.params.planId, limits } });
    } catch (e) { fail(res, e); }
  });
  return r;
}
