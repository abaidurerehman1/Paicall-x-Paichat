/**
 * CHT-03 API (/api/social, team permission: Conversations):
 *   GET PUT  /settings               AI replies on Messenger / Instagram (chatbot)
 *   PUT      /pages/:id/messaging    { enabled } — a page's Messenger + Instagram DMs on / off
 *   GET      /instagram-accounts     accounts connected with Instagram Login
 *   PUT      /instagram-accounts/:id/messaging  { enabled } — that account's DMs on / off
 * Pages come from GET /api/meta-leads (the Facebook & Instagram connection). Webhook: /api/webhooks/messaging/meta.
 */
import { Router, type Request, type Response } from "express";
import { getSocialSettings, saveSocialSettings, setPageMessaging, SocialError } from "./service";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;
const ID = /^[0-9a-f-]{36}$/i;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof SocialError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Social]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createSocialRoutes(): Router {
  const router = Router();
  router.get("/settings", wrap(async (req, res) => res.json({ success: true, data: await getSocialSettings(userIdOf(req)) })));
  router.put("/settings", wrap(async (req, res) => res.json({ success: true, data: await saveSocialSettings(userIdOf(req), req.body) })));
  router.put("/pages/:id/messaging", wrap(async (req, res) => {
    if (!ID.test(req.params.id)) throw new SocialError(404, "Page not found");
    if (typeof req.body?.enabled !== "boolean") throw new SocialError(400, "enabled: true or false");
    res.json({ success: true, data: await setPageMessaging(userIdOf(req), req.params.id, req.body.enabled) });
  }));
  // Instagram accounts connected with Instagram Login (no Facebook Page).
  router.get("/instagram-accounts", wrap(async (req, res) => {
    const { listAccounts } = await import("../instagram/service");
    res.json({ success: true, data: await listAccounts(userIdOf(req)) });
  }));
  router.put("/instagram-accounts/:id/messaging", wrap(async (req, res) => {
    if (!ID.test(req.params.id)) throw new SocialError(404, "Instagram account not found");
    if (typeof req.body?.enabled !== "boolean") throw new SocialError(400, "enabled: true or false");
    const { InstagramError, setAccountMessaging } = await import("../instagram/service");
    try {
      res.json({ success: true, data: await setAccountMessaging(userIdOf(req), req.params.id, req.body.enabled) });
    } catch (e) {
      if (e instanceof InstagramError) throw new SocialError(e.status, e.message);
      throw e;
    }
  }));
  return router;
}
