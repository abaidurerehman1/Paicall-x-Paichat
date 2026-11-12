/**
 * FIN-06 API (/api/finance-sync). The connection itself is made in Integrations (Xero, QuickBooks, Google Sheets).
 *   GET  /:connectionId           settings, the tool's expense accounts (for the category mapping), the latest bills / the sheet
 *   PUT  /:connectionId           { enabled, fromDate, billStatus, accounts, defaultAccount, sendAttachments } (Sheets: { enabled })
 *   POST /:connectionId/sync      sync now
 *   GET  /records/:recordId       where a finance record went (bill links and errors), for the record's page
 */
import { Router, type Request, type Response } from "express";
import { FinanceSyncInputError } from "@shared/finance-sync";
import { FinanceSyncError, getFinanceSync, recordLinks, saveFinanceSync, syncFinanceNow } from "./service";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;
const ID = /^[0-9a-f-]{36}$/i;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof FinanceSyncError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof FinanceSyncInputError) return res.status(400).json({ success: false, error: e.message });
    console.error("[Finance sync]", e);
    res.status(502).json({ success: false, error: `The finance sync failed: ${String(e?.message ?? "unknown error").slice(0, 300)}` });
  });
};

const idParam = (req: Request, name: string) => {
  if (!ID.test(req.params[name])) throw new FinanceSyncError(404, "Not found");
  return req.params[name];
};

export function createFinanceSyncRoutes(): Router {
  const router = Router();
  router.get("/records/:recordId", wrap(async (req, res) => res.json({ success: true, data: await recordLinks(userIdOf(req), idParam(req, "recordId")) })));
  router.get("/:connectionId", wrap(async (req, res) => res.json({ success: true, data: await getFinanceSync(userIdOf(req), idParam(req, "connectionId")) })));
  router.put("/:connectionId", wrap(async (req, res) => res.json({ success: true, data: await saveFinanceSync(userIdOf(req), idParam(req, "connectionId"), req.body) })));
  router.post("/:connectionId/sync", wrap(async (req, res) => res.json({ success: true, data: await syncFinanceNow(userIdOf(req), idParam(req, "connectionId")) })));
  return router;
}
