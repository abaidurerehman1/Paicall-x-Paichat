/**
 * PLT-13 API.
 *
 * Public (rate limited):
 *   POST /api/monitoring/client-errors        a browser error (the signed-in user is attached when known)
 *
 * Admin (/api/admin/monitoring, Settings → system settings permission):
 *   GET  /overview                            latest value of every metric + 24 h series, firing alerts
 *   GET  /errors?source=&days=                errors grouped by fingerprint
 *   GET  /errors/:fingerprint                 the latest events of one group
 *   GET  /alerts                              rules with their settings, and the alert history
 *   PUT  /alerts/rules                        change rule settings { [ruleId]: { enabled?, threshold?, minVolume? } }
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { pool } from "../db";
import { checkAdminOrTeamMember, requireAdminPermission } from "../middleware/admin-auth";
import { verifyAccessToken } from "../middleware/auth";
import { createRateLimiter } from "../middleware/rateLimiter";
import { utcQuery } from "../utils/utc-query";
import { alertHistory, getRuleSettings, RULES, saveRuleSettings } from "./alerts";
import { APP_RELEASE, recordError } from "./errors";
import { metricSeries } from "./metrics";

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

const clientErrorSchema = z.object({
  message: z.string().trim().min(1).max(1000),
  stack: z.string().max(8000).optional().nullable(),
  url: z.string().max(500).optional().nullable(),
  release: z.string().max(100).optional().nullable(),
  kind: z.enum(["error", "unhandledrejection", "react"]).optional(),
  componentStack: z.string().max(4000).optional().nullable(),
});

function signedInUserId(req: Request): string | null {
  const header = req.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  return token ? verifyAccessToken(token)?.userId ?? null : null;
}

export function createMonitoringRoutes(): Router {
  const router = Router();
  // 30 reports a minute per IP: enough for a real page error, not for a flood.
  const clientLimit = createRateLimiter({
    windowMs: 60_000, maxRequests: 30, message: "Too many error reports",
    keyGenerator: (req: Request) => `client-errors:${req.ip || req.socket.remoteAddress || "unknown"}`,
  });

  router.post("/api/monitoring/client-errors", clientLimit, wrap(async (req, res) => {
    const parsed = clientErrorSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: "Invalid error report" });
    const r = parsed.data;
    await recordError({
      source: "client",
      message: r.message,
      stack: r.stack,
      route: r.url,
      release: r.release || APP_RELEASE,
      userId: signedInUserId(req),
      correlationId: (req as Request & { correlationId?: string }).correlationId ?? null,
      userAgent: req.get("user-agent") ?? null,
      context: { kind: r.kind ?? "error", ...(r.componentStack ? { componentStack: r.componentStack } : {}) },
    });
    res.status(202).json({ success: true });
  }));

  return router;
}

export function createAdminMonitoringRoutes(): Router {
  const router = Router();
  router.use(checkAdminOrTeamMember as any);
  const read = requireAdminPermission("settings", "system_settings", "read") as any;
  const write = requireAdminPermission("settings", "system_settings", "update") as any;

  router.get("/overview", read, wrap(async (_req, res) => {
    const series = await metricSeries(24);
    const latest = Object.fromEntries(Object.entries(series).map(([name, points]) => [name, points[points.length - 1]]));
    const { rows: firing } = await utcQuery(pool,
      `SELECT rule, message, value, threshold, started_at FROM monitoring_alerts WHERE status = 'firing' ORDER BY started_at DESC`);
    res.json({ success: true, data: { release: APP_RELEASE, latest, series, firing } });
  }));

  router.get("/errors", read, wrap(async (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 7, 1), 30);
    const source = req.query.source === "server" || req.query.source === "client" ? req.query.source : null;
    const { rows } = await utcQuery(pool,
      `SELECT fingerprint, source,
              (array_agg(message ORDER BY created_at DESC))[1] AS message,
              (array_agg(route ORDER BY created_at DESC))[1] AS route,
              (array_agg(release ORDER BY created_at DESC))[1] AS release,
              count(*)::int AS count,
              count(DISTINCT user_id)::int AS users,
              min(created_at) AS first_seen, max(created_at) AS last_seen
       FROM monitoring_error_events
       WHERE created_at >= now() - make_interval(days => $1) AND ($2::text IS NULL OR source = $2)
       GROUP BY fingerprint, source
       ORDER BY max(created_at) DESC
       LIMIT 200`,
      [days, source]);
    res.json({ success: true, data: rows });
  }));

  router.get("/errors/:fingerprint", read, wrap(async (req, res) => {
    const { rows } = await utcQuery(pool,
      `SELECT id, source, message, stack, route, method, status, user_id, correlation_id, release, user_agent, context, created_at
       FROM monitoring_error_events WHERE fingerprint = $1 ORDER BY created_at DESC LIMIT 20`,
      [req.params.fingerprint]);
    res.json({ success: true, data: rows });
  }));

  router.get("/alerts", read, wrap(async (_req, res) => {
    const settings = await getRuleSettings();
    const rules = RULES.map((r) => ({
      id: r.id, title: r.title, thresholdLabel: r.thresholdLabel, minVolumeLabel: r.minVolumeLabel ?? null,
      defaults: r.defaults, settings: settings[r.id],
    }));
    res.json({ success: true, data: { rules, history: await alertHistory(100) } });
  }));

  const ruleChange = z.object({
    enabled: z.boolean().optional(),
    threshold: z.number().finite().min(0).optional(),
    minVolume: z.number().finite().min(0).optional(),
  }).strict();
  router.put("/alerts/rules", write, wrap(async (req, res) => {
    const parsed = z.record(z.string(), ruleChange).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ success: false, error: "Invalid rule settings" });
    const unknown = Object.keys(parsed.data).filter((id) => !RULES.some((r) => r.id === id));
    if (unknown.length) return res.status(400).json({ success: false, error: `Unknown rule: ${unknown.join(", ")}` });
    res.json({ success: true, data: await saveRuleSettings(parsed.data) });
  }));

  return router;
}
