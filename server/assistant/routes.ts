/**
 * DSH-02 API, under /api/assistant (signed in: the owner or a team member — each has their own chats).
 *
 *   GET            /conversations                  the person's chats
 *   GET DELETE     /conversations/:id              messages and proposed actions / delete the chat
 *   POST           /messages                       { conversationId?, text } → the conversation after the answer
 *   POST           /messages/stream                the same, streamed (server-sent events: start, status, delta …, done | error)
 *   POST           /actions/:id/confirm            run a proposed change (role, approval rules, audit log)
 *   POST           /actions/:id/cancel
 */
import { Router, type Request, type Response } from "express";
import { registerOutcomeListener } from "../approvals/service";
import { AssistantError, ask, cancelAction, closeAssistantAction, confirmAction, deleteConversation, getConversation, listConversations, personName } from "./service";
import type { Person } from "./tools";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean; teamMember?: { memberId: string; permissions?: unknown } };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof AssistantError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Assistant]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

async function personOf(req: AuthedRequest): Promise<Person> {
  if (!req.userId) throw new AssistantError(401, "Authentication required");
  const member = req.isTeamMember && req.teamMember?.memberId ? req.teamMember : null;
  return {
    userId: req.userId,
    memberId: member ? String(member.memberId) : null,
    permissions: member ? member.permissions ?? {} : null,
    name: await personName(req.userId, member ? String(member.memberId) : null),
  };
}

let listening = false;

export function createAssistantRoutes(): Router {
  if (!listening) {
    listening = true;
    // A team member's action that needed approval and was rejected / expired: tell them in their chat.
    registerOutcomeListener(
      (key) => key.startsWith("mcp."),
      async (request, outcome) => {
        if ((request.payload as { assistant?: unknown }).assistant) await closeAssistantAction(request, outcome);
      },
    );
  }

  const router = Router();
  router.get("/conversations", wrap(async (req, res) => res.json({ success: true, data: await listConversations(await personOf(req)) })));
  router.get("/conversations/:id", wrap(async (req, res) => res.json({ success: true, data: await getConversation(await personOf(req), req.params.id) })));
  router.delete("/conversations/:id", wrap(async (req, res) => {
    await deleteConversation(await personOf(req), req.params.id);
    res.json({ success: true });
  }));
  router.post("/messages", wrap(async (req, res) => {
    const conversationId = typeof req.body?.conversationId === "string" && req.body.conversationId ? req.body.conversationId : null;
    res.json({ success: true, data: await ask(await personOf(req), conversationId, req.body?.text) });
  }));
  // The same, streamed (server-sent events): start → status / delta … → done (the conversation) or error.
  router.post("/messages/stream", async (req: Request, res: Response) => {
    let p: Person;
    try {
      p = await personOf(req as AuthedRequest);
    } catch (e: any) {
      return res.status(e?.status ?? 401).json({ success: false, error: e?.message ?? "Authentication required" });
    }
    res.status(200).set({ "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    const send = (event: Record<string, unknown>) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`); };
    try {
      const conversationId = typeof req.body?.conversationId === "string" && req.body.conversationId ? req.body.conversationId : null;
      const data = await ask(p, conversationId, req.body?.text, {
        onStart: (id) => send({ type: "start", conversationId: id }),
        onStatus: (text) => send({ type: "status", text }),
        onDelta: (text) => send({ type: "delta", text }),
      });
      send({ type: "done", data });
    } catch (e: any) {
      if (!(e instanceof AssistantError)) console.error("[Assistant]", e);
      send({ type: "error", status: e instanceof AssistantError ? e.status : 500, error: e instanceof AssistantError ? e.message : "Something went wrong. Please try again." });
    }
    res.end();
  });
  router.post("/actions/:id/confirm", wrap(async (req, res) => res.json({ success: true, data: await confirmAction(await personOf(req), req.params.id) })));
  router.post("/actions/:id/cancel", wrap(async (req, res) => res.json({ success: true, data: await cancelAction(await personOf(req), req.params.id) })));
  return router;
}
