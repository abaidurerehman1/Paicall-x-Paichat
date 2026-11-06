/**
 * PLT-05: unified contacts API (one record per person across campaigns and channels).
 *
 *   GET    /api/global-contacts?search=&tag=&limit=&offset=
 *   GET    /api/global-contacts/duplicates
 *   GET    /api/global-contacts/merges
 *   GET    /api/global-contacts/:id                 (a merged id returns the contact it was merged into)
 *   GET    /api/global-contacts/:id/timeline?limit=
 *   PATCH  /api/global-contacts/:id                 names, company, tags, customFields, consent, ownerMemberId
 *   POST   /api/global-contacts/:id/identities      { type, value }  (409 + contactId when it belongs to another contact)
 *   DELETE /api/global-contacts/:id/identities/:identityId
 *   POST   /api/global-contacts/:id/merge           { mergeContactId, reason }  keeps :id
 *   GET    /api/global-contacts/:id/merges
 *
 * Team members reach these under the "contacts" permission (team-management plugin).
 */
import { Router, type Request, type Response } from "express";
import {
  addIdentity,
  findDuplicates,
  getContact,
  getTimeline,
  GlobalContactError,
  listContacts,
  listMerges,
  mergeContacts,
  removeIdentity,
  updateContact,
} from "../services/global-contacts";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean; teamMember?: { memberId: string } };

function userIdOf(req: AuthedRequest): string {
  if (!req.userId) throw new GlobalContactError(401, "Authentication required");
  return req.userId;
}

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: unknown) => {
    if (e instanceof GlobalContactError) {
      return res.status(e.status).json({ success: false, error: e.message, ...(e.details ?? {}) });
    }
    console.error("[GlobalContacts]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createGlobalContactsRoutes(): Router {
  const router = Router();

  router.get("/", wrap(async (req, res) => {
    // CAL-04: ?listId= shows the people of a list or segment.
    const listId = typeof req.query.listId === "string" && /^[0-9a-f-]{36}$/i.test(req.query.listId) ? req.query.listId : null;
    const ids = listId ? await (await import("../contact-lists/service")).memberIds(userIdOf(req), listId) : null;
    const result = await listContacts(userIdOf(req), {
      ids,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      tag: typeof req.query.tag === "string" ? req.query.tag : undefined,
      limit: Number(req.query.limit) || undefined,
      offset: Number(req.query.offset) || undefined,
    });
    res.json({ success: true, ...result });
  }));

  router.get("/duplicates", wrap(async (req, res) => {
    res.json({ success: true, data: await findDuplicates(userIdOf(req), Number(req.query.limit) || 50) });
  }));

  router.get("/merges", wrap(async (req, res) => {
    res.json({ success: true, data: await listMerges(userIdOf(req)) });
  }));

  router.get("/:id", wrap(async (req, res) => {
    res.json({ success: true, data: await getContact(userIdOf(req), req.params.id) });
  }));

  router.get("/:id/timeline", wrap(async (req, res) => {
    res.json({ success: true, data: await getTimeline(userIdOf(req), req.params.id, { limit: Number(req.query.limit) || undefined }) });
  }));

  router.patch("/:id", wrap(async (req, res) => {
    res.json({ success: true, data: await updateContact(userIdOf(req), req.params.id, req.body || {}) });
  }));

  router.post("/:id/identities", wrap(async (req, res) => {
    res.status(201).json({ success: true, data: await addIdentity(userIdOf(req), req.params.id, req.body || {}) });
  }));

  router.delete("/:id/identities/:identityId", wrap(async (req, res) => {
    res.json({ success: true, data: await removeIdentity(userIdOf(req), req.params.id, req.params.identityId) });
  }));

  router.post("/:id/merge", wrap(async (req, res) => {
    const mergeId = typeof req.body?.mergeContactId === "string" ? req.body.mergeContactId : "";
    if (!mergeId) throw new GlobalContactError(400, "mergeContactId is required");
    const actor = req.isTeamMember && req.teamMember ? { userId: null, memberId: req.teamMember.memberId } : { userId: req.userId ?? null, memberId: null };
    const result = await mergeContacts(userIdOf(req), req.params.id, mergeId, actor, req.body?.reason);
    res.json({ success: true, data: result });
  }));

  router.get("/:id/merges", wrap(async (req, res) => {
    res.json({ success: true, data: await listMerges(userIdOf(req), req.params.id) });
  }));

  return router;
}
