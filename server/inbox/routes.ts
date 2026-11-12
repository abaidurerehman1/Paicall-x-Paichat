/**
 * CHT-05: unified inbox API, next to the conversations API (same permission: Messaging → Conversations).
 *
 *   GET    /api/conversations/me                      who is acting (owner or team member)
 *   GET    /api/conversations/people                  people who can be assigned or @mentioned
 *   GET    /api/conversations/canned-replies          POST · PATCH /:id · DELETE /:id
 *   POST   /api/conversations/:id/reply               { text, subject? (email), template?: { name, language } (WhatsApp) }
 *   POST   /api/conversations/:id/notes               { text, mentions?: [{ type, id }] }
 *   POST   /api/conversations/:id/snooze              { until: ISO time | null }
 *   GET    /api/conversations/:id/panel               contact, lead, bookings, open tasks, other conversations
 *   POST   /api/conversations/:id/suggest             AI-drafted reply
 *   POST   /api/conversations/:id/take-over · /return-to-ai     CHT-04 human handover
 *   GET    /api/conversations/handover-settings       PUT (owner) — when the AI hands over
 * Realtime: ws /ws/inbox (server/inbox/realtime.ts).
 */
import { Router, type Request, type Response } from "express";
import {
  addNote, createCanned, deleteCanned, InboxError, listCanned, listPeople, panel, reply, resolveActor, senderInfo, snooze, suggest, updateCanned,
} from "./service";
import { HandoverError, getHandoverSettings, returnToAi, saveHandoverSettings, takeOver } from "../handover/service";
import { deleteMemories, getMemorySettings, memoryOf, memoryStats, saveMemorySettings } from "../memory/service";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean; teamMember?: { memberId: string } };

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new InboxError(401, "Authentication required");
  return req.userId;
}
const actorOf = (req: AuthedRequest) => resolveActor(userIdOf(req), req.isTeamMember ? req.teamMember?.memberId : null);

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: unknown) => {
    if (e instanceof InboxError) return res.status(e.status).json({ success: false, error: e.message, code: e.code });
    if (e instanceof HandoverError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Inbox]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createInboxRoutes(): Router {
  const router = Router();
  router.get("/me", wrap(async (req, res) => res.json({ success: true, data: await actorOf(req) })));
  router.get("/people", wrap(async (req, res) => {
    res.json({ success: true, data: (await listPeople(userIdOf(req))).map(({ email: _e, ...p }) => p) });
  }));

  router.get("/canned-replies", wrap(async (req, res) => res.json({ success: true, data: await listCanned(userIdOf(req)) })));
  router.post("/canned-replies", wrap(async (req, res) => res.status(201).json({ success: true, data: await createCanned(userIdOf(req), req.body) })));
  router.patch("/canned-replies/:cid", wrap(async (req, res) => res.json({ success: true, data: await updateCanned(userIdOf(req), req.params.cid, req.body) })));
  router.delete("/canned-replies/:cid", wrap(async (req, res) => {
    await deleteCanned(userIdOf(req), req.params.cid);
    res.json({ success: true });
  }));

  // CHT-04: human handover
  router.get("/handover-settings", wrap(async (req, res) => res.json({ success: true, data: await getHandoverSettings(userIdOf(req)) })));
  // CHT-07: conversation memory (privacy: on / off, delete all, delete one contact's)
  router.get("/memory-settings", wrap(async (req, res) => {
    const userId = userIdOf(req);
    res.json({ success: true, data: { ...(await getMemorySettings(userId)), ...(await memoryStats(userId)) } });
  }));
  router.put("/memory-settings", wrap(async (req, res) => res.json({ success: true, data: await saveMemorySettings(userIdOf(req), req.body) })));
  router.delete("/memories", wrap(async (req, res) => res.json({ success: true, data: { deleted: await deleteMemories(userIdOf(req)) } })));
  // A contact of another workspace is "not found" (PLT-14: the same answer as for one that doesn't exist).
  const ownContact = async (req: Request) => {
    const { pool } = await import("../db");
    const { rows } = await pool.query(`SELECT 1 FROM global_contacts WHERE id = $1 AND user_id = $2`, [req.params.contactId, userIdOf(req)]);
    if (!rows[0]) throw new InboxError(404, "Contact not found");
    return req.params.contactId;
  };
  router.get("/memories/:contactId", wrap(async (req, res) => res.json({ success: true, data: await memoryOf(userIdOf(req), await ownContact(req)) })));
  router.delete("/memories/:contactId", wrap(async (req, res) => res.json({ success: true, data: { deleted: await deleteMemories(userIdOf(req), await ownContact(req)) } })));
  router.put("/handover-settings", wrap(async (req, res) => {
    if (req.isTeamMember) throw new InboxError(403, "Only the account owner can change this");
    res.json({ success: true, data: await saveHandoverSettings(userIdOf(req), req.body ?? {}) });
  }));
  router.post("/:id/take-over", wrap(async (req, res) => {
    const actor = await actorOf(req);
    await takeOver(userIdOf(req), req.params.id, actor);
    res.json({ success: true });
  }));
  router.post("/:id/return-to-ai", wrap(async (req, res) => {
    await returnToAi(userIdOf(req), req.params.id);
    res.json({ success: true });
  }));

  // CHT-08: a photo / PDF a website visitor sent in the chat
  router.get("/chat-files/:fileId", wrap(async (req, res) => {
    const { sendChatFile } = await import("../modules/chat/visitor-files");
    await sendChatFile(req as any, res);
  }));
  // INB-12: email attachments (downloads only) and the AI's drafts (one-click send / discard)
  router.get("/files/:fileId", wrap(async (req, res) => {
    const { fileFor, MailError } = await import("../mail/service");
    try {
      const f = await fileFor(userIdOf(req), req.params.fileId);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.download(f.path, f.name);
    } catch (e) {
      if (e instanceof MailError) throw new InboxError(e.status, e.message);
      throw e;
    }
  }));
  router.post("/:id/drafts/:draftId/send", wrap(async (req, res) => {
    const { sendDraft, MailError } = await import("../mail/service");
    const actor = await actorOf(req);
    try {
      res.json({ success: true, data: await sendDraft(userIdOf(req), req.params.id, req.params.draftId, typeof req.body?.text === "string" ? req.body.text : null, senderInfo(actor, userIdOf(req))) });
    } catch (e) {
      if (e instanceof MailError) throw new InboxError(e.status, e.message);
      throw e;
    }
  }));
  router.delete("/:id/drafts/:draftId", wrap(async (req, res) => {
    const { discardDraft, MailError } = await import("../mail/service");
    try {
      res.json({ success: true, data: await discardDraft(userIdOf(req), req.params.id, req.params.draftId) });
    } catch (e) {
      if (e instanceof MailError) throw new InboxError(e.status, e.message);
      throw e;
    }
  }));

  router.post("/:id/reply", wrap(async (req, res) => {
    const b = req.body ?? {};
    const template = b.template && typeof b.template.name === "string" ? { name: String(b.template.name).slice(0, 512), language: b.template.language ? String(b.template.language).slice(0, 20) : undefined } : undefined;
    res.json({ success: true, data: await reply(userIdOf(req), req.params.id, await actorOf(req), { text: b.text, subject: typeof b.subject === "string" ? b.subject : undefined, template }) });
  }));
  router.post("/:id/notes", wrap(async (req, res) => res.json({ success: true, data: await addNote(userIdOf(req), req.params.id, await actorOf(req), req.body ?? {}) })));
  router.post("/:id/snooze", wrap(async (req, res) => res.json({ success: true, data: await snooze(userIdOf(req), req.params.id, req.body?.until ?? null) })));
  router.get("/:id/panel", wrap(async (req, res) => res.json({ success: true, data: await panel(userIdOf(req), req.params.id) })));
  router.post("/:id/suggest", wrap(async (req, res) => res.json({ success: true, data: await suggest(userIdOf(req), req.params.id) })));
  return router;
}
