/**
 * PLT-06: unified conversations API (every channel in one model).
 *
 *   GET    /api/conversations?status=active|all|open|waiting_customer|waiting_staff|closed
 *                            &channel=&handledBy=ai|human&contactId=&assigneeId=&agentId=&employeeId=&limit=&before=
 *   GET    /api/conversations/counts               open threads per status (+ unread)
 *   GET    /api/conversations/settings             { retentionDays, choices }
 *   PUT    /api/conversations/settings             { retentionDays: null | 30 | 90 | 180 | 365 | 730 }
 *   GET    /api/conversations/:id?limit=           conversation + messages in time order + participants
 *   PATCH  /api/conversations/:id                  { status?, handledBy?, assignee?: null | { type, id } }
 *   POST   /api/conversations/:id/read
 *
 * Team members reach these under the "messaging → conversations" permission (team-management plugin).
 */
import { Router, type Request, type Response } from "express";
import {
  ConversationError,
  countsByStatus,
  getConversation,
  getRetention,
  listConversations,
  markRead,
  setRetention,
  updateConversation,
} from "../services/conversations";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean };

function userIdOf(req: AuthedRequest): string {
  if (!req.userId) throw new ConversationError(401, "Authentication required");
  return req.userId;
}

const q = (v: unknown) => (typeof v === "string" && v !== "" ? v : undefined);

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: unknown) => {
    if (e instanceof ConversationError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Conversations]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createConversationsRoutes(): Router {
  const router = Router();

  router.get("/", wrap(async (req, res) => {
    const result = await listConversations(userIdOf(req), {
      status: q(req.query.status),
      channel: q(req.query.channel),
      handledBy: q(req.query.handledBy),
      contactId: q(req.query.contactId),
      assigneeId: q(req.query.assigneeId),
      agentId: q(req.query.agentId),
      employeeId: q(req.query.employeeId),
      unread: req.query.unread === "true",
      search: q(req.query.search),
      limit: Number(req.query.limit) || undefined,
      before: q(req.query.before),
    });
    res.json({ success: true, ...result });
  }));

  router.get("/counts", wrap(async (req, res) => {
    res.json({ success: true, data: await countsByStatus(userIdOf(req)) });
  }));

  router.get("/settings", wrap(async (req, res) => {
    res.json({ success: true, data: await getRetention(userIdOf(req)) });
  }));

  router.put("/settings", wrap(async (req, res) => {
    if (req.isTeamMember) throw new ConversationError(403, "Only the account owner can change this");
    res.json({ success: true, data: await setRetention(userIdOf(req), req.body?.retentionDays ?? null) });
  }));

  router.get("/:id", wrap(async (req, res) => {
    res.json({ success: true, data: await getConversation(userIdOf(req), req.params.id, { limit: Number(req.query.limit) || undefined }) });
  }));

  router.patch("/:id", wrap(async (req, res) => {
    const body = req.body ?? {};
    res.json({
      success: true,
      data: await updateConversation(userIdOf(req), req.params.id, { status: body.status, handledBy: body.handledBy, assignee: body.assignee }),
    });
  }));

  router.post("/:id/read", wrap(async (req, res) => {
    await markRead(userIdOf(req), req.params.id);
    res.json({ success: true });
  }));

  return router;
}
