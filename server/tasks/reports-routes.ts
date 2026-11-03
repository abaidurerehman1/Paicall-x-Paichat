/**
 * OPS-07 API, under /api/tasks/reports (signed in, module "tasks"; team members need the Tasks permission).
 *
 *   GET  /team        ?from=YYYY-MM-DD&to=YYYY-MM-DD[&assignee=<type>:<id>&propertyId&type]
 *                     people, teams and total with completion, on-time %, response times, rework…
 *   GET  /team.csv    the same as a spreadsheet
 *   GET  /team/tasks  same filters + assignee: the tasks behind one person's numbers
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { TaskError } from "./service";
import { performanceCsv, performanceTasks, teamPerformance } from "./reports";

type AuthedRequest = Request & { userId?: string };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof TaskError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => x.message).join("; ") });
    console.error("[Task reports]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new TaskError(401, "Authentication required");
  return req.userId;
}

export function createTaskReportRoutes(): Router {
  const router = Router();
  router.get("/team", wrap(async (req, res) => res.json({ success: true, data: await teamPerformance(userIdOf(req), req.query) })));
  router.get("/team/tasks", wrap(async (req, res) => res.json({ success: true, data: await performanceTasks(userIdOf(req), req.query) })));
  router.get("/team.csv", wrap(async (req, res) => {
    const report = await teamPerformance(userIdOf(req), req.query);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="team-performance-${report.period.from}-to-${report.period.to}.csv"`);
    res.setHeader("Cache-Control", "no-store");
    res.send("﻿" + performanceCsv(report)); // BOM: Excel reads it as UTF-8
  }));
  return router;
}
