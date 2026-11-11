/**
 * AGT-05 API, /api/agent-performance:
 *   GET /?from&to&channel                        every AI employee with its KPIs (channel: all | voice | chat)
 *   GET /:employeeId/trend?from&to&channel        per day: conversations, connected calls, appointments
 *   GET /:employeeId/items?kpi&from&to&channel    the conversations behind a number (kpi: conversations |
 *                                                 connected | qualified | appointments | escalations | negative)
 */
import { Router, type Request, type Response } from "express";
import { employeeItems, employeeTrend, performance, PerformanceError } from "./service";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;

const wrap = (fn: (req: Request) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req).then((data) => res.json({ success: true, data })).catch((e: any) => {
    if (e instanceof PerformanceError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Agent performance]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createAgentPerformanceRoutes(): Router {
  const r = Router();
  r.get("/", wrap((req) => performance(userIdOf(req), req.query)));
  r.get("/:employeeId/trend", wrap((req) => employeeTrend(userIdOf(req), req.params.employeeId, req.query)));
  r.get("/:employeeId/items", wrap((req) => employeeItems(userIdOf(req), req.params.employeeId, req.query)));
  return r;
}
