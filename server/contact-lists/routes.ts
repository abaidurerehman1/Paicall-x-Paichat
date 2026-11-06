/**
 * CAL-04 API (/api/contact-lists).
 *   GET POST /                    lists (with counts) · create { name, kind: static|segment, filter?, contactIds? }
 *   POST /preview                 { filter } → how many people match now, with a few names
 *   POST /bulk-tag                { contactIds, tag, remove? } (Contacts page)
 *   GET PATCH DELETE /:id         one list · { name, description, filter }
 *   POST DELETE /:id/members      { contactIds } (static lists)
 *   GET  /:id/export.csv          the list's people
 * Contacts page filter: GET /api/global-contacts?listId=. A campaign's audience: /api/campaigns/:id/audience.
 */
import { Router, type Request, type Response } from "express";
import { addMembers, bulkTag, createList, deleteList, exportList, getList, ListError, listLists, previewFilter, removeMembers, updateList } from "./service";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof ListError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Contact lists]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createContactListRoutes(): Router {
  const router = Router();
  router.get("/", wrap(async (req, res) => res.json({ success: true, data: await listLists(userIdOf(req)) })));
  router.post("/", wrap(async (req, res) => res.status(201).json({ success: true, data: await createList(userIdOf(req), req.body ?? {}) })));
  router.post("/preview", wrap(async (req, res) => res.json({ success: true, data: await previewFilter(userIdOf(req), req.body?.filter ?? {}) })));
  router.post("/bulk-tag", wrap(async (req, res) => res.json({ success: true, data: await bulkTag(userIdOf(req), req.body?.contactIds, req.body?.tag, req.body?.remove === true) })));
  router.get("/:id", wrap(async (req, res) => res.json({ success: true, data: await getList(userIdOf(req), req.params.id) })));
  router.patch("/:id", wrap(async (req, res) => res.json({ success: true, data: await updateList(userIdOf(req), req.params.id, req.body ?? {}) })));
  router.delete("/:id", wrap(async (req, res) => res.json({ success: true, data: await deleteList(userIdOf(req), req.params.id) })));
  router.post("/:id/members", wrap(async (req, res) => res.json({ success: true, data: await addMembers(userIdOf(req), req.params.id, req.body?.contactIds) })));
  router.delete("/:id/members", wrap(async (req, res) => res.json({ success: true, data: await removeMembers(userIdOf(req), req.params.id, req.body?.contactIds) })));
  router.get("/:id/export.csv", wrap(async (req, res) => {
    const list = await getList(userIdOf(req), req.params.id);
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${list.name.replace(/[^\w.-]+/g, "_")}.csv"`);
    res.send("﻿" + (await exportList(userIdOf(req), req.params.id)));
  }));
  return router;
}
