/**
 * INB-11 API (/api/crm-sync). The connection itself is made in Integrations (HubSpot, PLT-08).
 *   GET  /:connectionId          settings (field mapping, conflict rule, logging) and status (last sync, error, linked counts)
 *   PUT  /:connectionId          save settings
 *   POST /:connectionId/sync     sync now
 */
import { Router, type Request, type Response } from "express";
import { CrmSyncError, getSyncSettings, saveSyncSettings, syncNow } from "./service";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;
const ID = /^[0-9a-f-]{36}$/i;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof CrmSyncError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[CRM sync]", e);
    res.status(502).json({ success: false, error: `The CRM sync failed: ${String(e?.message ?? "unknown error").slice(0, 300)}` });
  });
};

const connectionId = (req: Request) => {
  if (!ID.test(req.params.connectionId)) throw new CrmSyncError(404, "CRM connection not found");
  return req.params.connectionId;
};

export function createCrmSyncRoutes(): Router {
  const router = Router();
  router.get("/:connectionId", wrap(async (req, res) => res.json({ success: true, data: await getSyncSettings(userIdOf(req), connectionId(req)) })));
  router.put("/:connectionId", wrap(async (req, res) => res.json({ success: true, data: await saveSyncSettings(userIdOf(req), connectionId(req), req.body) })));
  router.post("/:connectionId/sync", wrap(async (req, res) => res.json({ success: true, data: await syncNow(userIdOf(req), connectionId(req)) })));
  return router;
}
