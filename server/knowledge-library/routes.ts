/**
 * AGT-04 API (/api/knowledge-library). File uploads keep using /api/chat-platform/knowledge/upload (PDF, Word, text,
 * images); everything lands in the same library.
 *   GET    /                  the library, with where each item is used
 *   POST   /                  { kind: website|text|faq|catalog|hours|policy, name, structured } (indexed at once)
 *   PATCH  /:id               { name?, structured? } (re-indexed at once)
 *   POST   /:id/reindex       index again (documents from their file, web pages fetched again)
 *   DELETE /:id               removed from every employee, chatbot and voice agent
 */
import { Router, type Request, type Response } from "express";
import { createItem, deleteItem, KnowledgeError, listLibrary, reindexItem, updateItem } from "./service";

type Req = Request & { userId?: string; isTeamMember?: boolean };
const userIdOf = (req: Request) => (req as Req).userId!;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof KnowledgeError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Knowledge library]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};
const ownerOnly = (req: Request) => {
  if ((req as Req).isTeamMember) throw new KnowledgeError(403, "The knowledge library is managed by the account owner");
};

export function createKnowledgeLibraryRoutes(): Router {
  const router = Router();
  router.get("/", wrap(async (req, res) => res.json({ success: true, data: await listLibrary(userIdOf(req)) })));
  router.post("/", wrap(async (req, res) => { ownerOnly(req); res.status(201).json({ success: true, data: await createItem(userIdOf(req), req.body) }); }));
  router.patch("/:id", wrap(async (req, res) => { ownerOnly(req); res.json({ success: true, data: await updateItem(userIdOf(req), req.params.id, req.body ?? {}) }); }));
  router.post("/:id/reindex", wrap(async (req, res) => { ownerOnly(req); res.json({ success: true, data: await reindexItem(userIdOf(req), req.params.id) }); }));
  router.delete("/:id", wrap(async (req, res) => { ownerOnly(req); res.json({ success: true, data: await deleteItem(userIdOf(req), req.params.id) }); }));
  return router;
}
