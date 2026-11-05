/**
 * INB-03 API.
 *
 * Signed in (/api/meta-leads, team permission: CRM):
 *   GET   /                       connections (with reconnect state), pages and their lead forms
 *   POST  /refresh                read pages and forms again now
 *   PUT   /forms/:id              { enabled }            switch a form on (lead source + leadgen webhook) or off
 *   PUT   /forms/:id/mapping      { leadField: questionKey }
 *   POST  /forms/:id/import       { days }               import recent leads (1–90 days)
 *
 * Webhook: POST /api/webhooks/messaging/meta with object "page" (leadgen) is handled here, before the messaging
 * plugin, which handles WhatsApp on the same callback URL (Meta allows one callback per app).
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getAccessToken } from "../integrations/service";
import { InboundError } from "../inbound/sources";
import { backfillForm, handleLeadgen, metaOverview, MetaTokenError, refreshPages, setFormEnabled, setFormMapping } from "./service";
import { validMetaSignature } from "@shared/meta-leads";

type AuthedRequest = Request & { userId?: string };
const userIdOf = (req: Request) => (req as AuthedRequest).userId!;
const ID = /^[0-9a-f-]{36}$/i;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof InboundError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Meta lead ads]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

const formId = (req: Request) => {
  if (!ID.test(req.params.id)) throw new InboundError(404, "Form not found");
  return req.params.id;
};

export function createMetaLeadRoutes(): Router {
  const router = Router();
  router.get("/", wrap(async (req, res) => res.json({ success: true, data: await metaOverview(userIdOf(req)) })));
  router.post("/refresh", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const { rows } = await utcQuery(pool, `SELECT id FROM integration_connections WHERE user_id = $1 AND provider = 'meta_lead_ads' AND status = 'connected'`, [userId]);
    if (!rows.length) throw new InboundError(409, "Connect Facebook first (Integrations), or reconnect it");
    for (const c of rows) {
      try {
        await refreshPages({ connectionId: c.id, userId }, await getAccessToken(c.id));
      } catch (e) {
        if (e instanceof MetaTokenError) {
          const { markConnectionBroken } = await import("../integrations/service");
          await markConnectionBroken(c.id, `Facebook access expired or was revoked (${e.message}). Reconnect to keep receiving lead ads.`);
          throw new InboundError(409, "Facebook access expired or was revoked. Reconnect Facebook in Integrations.");
        }
        throw e;
      }
    }
    res.json({ success: true, data: await metaOverview(userId) });
  }));
  router.put("/forms/:id", wrap(async (req, res) => {
    if (typeof req.body?.enabled !== "boolean") throw new InboundError(400, "enabled: true or false");
    res.json({ success: true, data: await setFormEnabled(userIdOf(req), formId(req), req.body.enabled) });
  }));
  router.put("/forms/:id/mapping", wrap(async (req, res) => res.json({ success: true, data: await setFormMapping(userIdOf(req), formId(req), req.body) })));
  router.post("/forms/:id/import", wrap(async (req, res) => res.json({ success: true, data: await backfillForm(userIdOf(req), formId(req), Number(req.body?.days ?? 7)) })));
  return router;
}

/**
 * Page events on the app's Meta webhook: lead ads (INB-03, entry.changes "leadgen") and Messenger / Instagram DMs
 * (CHT-03, entry.messaging, objects "page" and "instagram"). WhatsApp (object whatsapp_business_account) goes on to
 * the messaging plugin.
 */
export function metaPageWebhook() {
  return (req: Request, res: Response, next: NextFunction) => {
    const object = req.body?.object;
    if (object !== "page" && object !== "instagram") return next();
    if (!validMetaSignature((req as any).rawBody, req.headers["x-hub-signature-256"], process.env.META_APP_SECRET)) {
      return res.sendStatus(403);
    }
    // Meta wants a quick 200; the work happens after answering (the lead-ads sync catches up if this process stops).
    res.sendStatus(200);
    const entries: any[] = Array.isArray(req.body.entry) ? req.body.entry : [];
    (async () => {
      for (const entry of entries) {
        for (const c of Array.isArray(entry?.changes) ? entry.changes : []) {
          if (object === "page" && c?.field === "leadgen" && c.value) {
            await handleLeadgen(c.value).catch((e) => console.error("[Meta lead ads] webhook lead failed:", e?.message ?? e));
          }
        }
        if (Array.isArray(entry?.messaging)) {
          const { handleMessagingEntry } = await import("../social/service");
          await handleMessagingEntry(object, entry).catch((e) => console.error(`[${object}] webhook message failed:`, e?.message ?? e));
        }
      }
    })();
  };
}
