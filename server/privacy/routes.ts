/**
 * PLT-14 API (/api/privacy):
 *   GET    /contacts/:id/export?format=json|csv   everything held about the person (download)
 *   DELETE /contacts/:id { confirm: "DELETE" }     erase the person everywhere (account owner only)
 *   GET    /rules                                  what an erasure deletes, anonymises and keeps
 *   GET PUT /retention                             { recordingsDays, transcriptsDays, messagesDays } (null = keep)
 */
import { Router, type Request, type Response } from "express";
import { ERASURE_RULES, exportToCsv } from "@shared/privacy";
import { eraseContact, exportContact, getRetention, PrivacyError, saveRetention } from "./service";

type Req = Request & { userId?: string; isTeamMember?: boolean; teamMember?: { memberId?: string; name?: string } };
const userIdOf = (req: Request) => (req as Req).userId!;
const ID = /^[0-9a-f-]{36}$/i;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof PrivacyError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Privacy]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

const contactId = (req: Request) => {
  if (!ID.test(req.params.id)) throw new PrivacyError(404, "Contact not found");
  return req.params.id;
};

export function createPrivacyRoutes(): Router {
  const router = Router();
  router.get("/contacts/:id/export", wrap(async (req, res) => {
    const data = await exportContact(userIdOf(req), contactId(req));
    const name = `contact-${data.contactId}-${data.exportedAt.slice(0, 10)}`;
    res.setHeader("Cache-Control", "no-store");
    if (req.query.format === "csv") {
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${name}.csv"`);
      return res.send("﻿" + exportToCsv(data.sections));
    }
    res.setHeader("Content-Disposition", `attachment; filename="${name}.json"`);
    res.json(data);
  }));
  router.delete("/contacts/:id", wrap(async (req, res) => {
    const r = req as Req;
    if (r.isTeamMember) throw new PrivacyError(403, "Only the account owner can erase a person's data");
    if (req.body?.confirm !== "DELETE") throw new PrivacyError(400, 'Type DELETE to confirm');
    res.json({ success: true, data: await eraseContact(userIdOf(req), contactId(req), { type: "user", id: userIdOf(req), label: "Account owner" }) });
  }));
  router.get("/rules", (_req, res) => res.json({ success: true, data: ERASURE_RULES }));
  router.get("/retention", wrap(async (req, res) => res.json({ success: true, data: await getRetention(userIdOf(req)) })));
  router.put("/retention", wrap(async (req, res) => {
    if ((req as Req).isTeamMember) throw new PrivacyError(403, "Only the account owner can change data retention");
    res.json({ success: true, data: await saveRetention(userIdOf(req), req.body) });
  }));
  return router;
}
