/**
 * DSH-07 API, under /api/search (signed in; results follow the team member's role).
 *
 *   GET            /           ?q=…&kinds=contact,lead&perKind=5 → { query, groups: [{ kind, label, items }] }
 *   GET            /recent     what this person opened from search lately
 *   POST           /recent     { kind, id, title, subtitle?, link }   (opened a result)
 *   DELETE         /recent     clear
 */
import { Router, type Request, type Response } from "express";
import { SEARCH_KINDS, type SearchKind } from "@shared/search";
import { clearRecent, recentItems, rememberItem, search, type Searcher } from "./service";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean; teamMember?: { memberId: string; permissions?: unknown } };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e?.status && e.status < 500) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Search]", e);
    res.status(500).json({ success: false, error: "Search failed. Please try again." });
  });
};

function person(req: AuthedRequest): { userId: string; memberKey: string; who: Searcher } {
  if (!req.userId) throw Object.assign(new Error("Authentication required"), { status: 401 });
  const member = req.isTeamMember && req.teamMember?.memberId ? req.teamMember : null;
  return { userId: req.userId, memberKey: member ? String(member.memberId) : "", who: { permissions: member ? member.permissions ?? {} : null } };
}

export function createSearchRoutes(): Router {
  const router = Router();

  router.get("/", wrap(async (req, res) => {
    const { userId, who } = person(req);
    const kinds = typeof req.query.kinds === "string" && req.query.kinds
      ? req.query.kinds.split(",").filter((k): k is SearchKind => (SEARCH_KINDS as readonly string[]).includes(k))
      : undefined;
    res.json({ success: true, data: await search(userId, String(req.query.q ?? ""), who, { kinds, perKind: Number(req.query.perKind) || undefined }) });
  }));

  router.get("/recent", wrap(async (req, res) => {
    const { userId, memberKey, who } = person(req);
    res.json({ success: true, data: await recentItems(userId, memberKey, who) });
  }));
  router.post("/recent", wrap(async (req, res) => {
    const { userId, memberKey } = person(req);
    await rememberItem(userId, memberKey, req.body);
    res.status(201).json({ success: true });
  }));
  router.delete("/recent", wrap(async (req, res) => {
    const { userId, memberKey } = person(req);
    await clearRecent(userId, memberKey);
    res.json({ success: true });
  }));
  return router;
}
