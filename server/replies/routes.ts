/**
 * CMP-05 API (/api/replies):
 *   GET  /?intent=&automationId=&limit=   replies to campaigns, newest first, with counts by intent (30 days)
 *   GET  PUT /settings                    what happens to replies (shared/replies.ts)
 *   POST /:id/intent { intent }           correct the AI: the reply is processed again with that intent
 */
import { Router, type Request, type Response } from "express";
import { correctIntent, getReplySettings, listReplies, ReplyError, saveReplySettings } from "./service";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;
const ID = /^[0-9a-f-]{36}$/i;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof ReplyError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Campaign replies]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createReplyRoutes(): Router {
  const router = Router();
  router.get("/", wrap(async (req, res) => res.json({ success: true, data: await listReplies(userIdOf(req), req.query) })));
  router.get("/settings", wrap(async (req, res) => res.json({ success: true, data: await getReplySettings(userIdOf(req)) })));
  router.put("/settings", wrap(async (req, res) => res.json({ success: true, data: await saveReplySettings(userIdOf(req), req.body) })));
  router.post("/:id/intent", wrap(async (req, res) => {
    if (!ID.test(req.params.id)) throw new ReplyError(404, "Reply not found");
    res.json({ success: true, data: await correctIntent(userIdOf(req), req.params.id, req.body?.intent) });
  }));
  return router;
}
