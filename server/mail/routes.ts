/**
 * INB-12 API (/api/mailboxes, team permission: Conversations):
 *   GET          /       connected mailboxes (Gmail, Microsoft 365, IMAP) and how each is answered
 *   PATCH        /:id    { replyMode: off | draft | auto, chatbotId, signature, createLeads }
 * Connecting is done in Integrations (OAuth or the IMAP form); drafts and attachments are under /api/conversations.
 */
import { Router, type Request, type Response } from "express";
import { listMailboxes, MailError, saveMailbox } from "./service";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof MailError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Mailboxes]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createMailboxRoutes(): Router {
  const router = Router();
  router.get("/", wrap(async (req, res) => res.json({ success: true, data: await listMailboxes(userIdOf(req)) })));
  router.patch("/:id", wrap(async (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw new MailError(404, "Mailbox not found");
    res.json({ success: true, data: await saveMailbox(userIdOf(req), req.params.id, req.body) });
  }));
  return router;
}
