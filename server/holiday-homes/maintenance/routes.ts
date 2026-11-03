/**
 * HHO-07 / HHO-12 API, under /api/holiday-homes (signed in, module "holiday_homes").
 *
 *   GET POST            /tickets                      ?status=open|<status>&propertyId&urgency / staff-reported ticket
 *   GET                 /tickets/:id                  ticket + timeline + its finance records (FIN-01: quotes, expenses, invoices, payments)
 *                                                     + HHO-08: history (everything, with who), cost (final cost) and sla (response times)
 *   POST                /tickets/:id/status           { status, etaNote?, scheduledFor?, note?, notifyGuest? }
 *   POST                /tickets/:id/notes            { note }
 *   POST                /tickets/:id/message-guest    { text }
 *   POST                /tickets/:id/book             { options: [{ supplierId, amount, note? }], etaNote? } → auto-approved or approval request
 *   POST                /tickets/:id/rate             { rating: 1–5, note? } (HHO-09, once resolved)
 *   GET POST PUT        /suppliers(/:id)              ?category=;  POST /suppliers/:id/archive { archived }
 *                                                     GET /suppliers/:id: + stats, document warnings, recent jobs (HHO-09)
 *   GET                 /suppliers/match              ?ticketId | ?category&propertyId → matches (best first, reasons) + others (why not)
 *   POST                /suppliers/import             { rows: [{ header: value }], dryRun }
 *   GET POST            /suppliers/:id/documents      multipart "file" + kind, expiresOn;  GET DELETE /suppliers/:id/documents/:docId
 *   GET POST PUT DELETE /spend-rules(/:id)
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { HolidayHomesError } from "../properties";
import { FileError } from "../../files/private-files";
import { addNote, createStaffTicket, getTicket, listTickets, messageGuest, rateSupplier, setTicketStatus, ticketTimeline, type Actor } from "./tickets";
import { archiveSupplier, importSuppliers, listSuppliers, saveSupplier, supplierDetail } from "./suppliers";
import { matchSuppliers } from "./supplier-match";
import { addDocument, listDocuments, receiveDocument, removeDocument, sendDocument } from "./supplier-documents";
import { requestBooking } from "./booking";
import { ticketRecords } from "../../finance/records";
import { ticketHistory } from "./history";
import { ticketSla } from "./sla";
import { getHolidayHomesSettings } from "../settings";
import { slaFor } from "@shared/maintenance-sla";
import { deleteSpendRule, listSpendRules, saveSpendRule } from "./spend-rules";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean; teamMember?: { memberId: string } };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof HolidayHomesError || e instanceof FileError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => (x.path.length ? `${x.path.join(".")}: ${x.message}` : x.message)).join("; ") });
    console.error("[Maintenance]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new HolidayHomesError(401, "Authentication required");
  return req.userId;
}
const actorOf = (req: AuthedRequest): Actor => (req.isTeamMember && req.teamMember?.memberId ? { type: "team_member", id: req.teamMember.memberId } : { type: "user", id: req.userId ?? null });
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

export function createMaintenanceRoutes(): Router {
  const router = Router();

  router.get("/tickets", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const rows = await listTickets(userId, { status: str(req.query.status), propertyId: str(req.query.propertyId), urgency: str(req.query.urgency), limit: Number(req.query.limit) || undefined });
    const sla = (await getHolidayHomesSettings(userId)).maintenanceSla;
    res.json({ success: true, data: rows.map((t) => { const s = slaFor(t, sla); return { ...t, sla: { state: s.state, overdue: s.overdue.map((o) => o.stage) } }; }) });
  }));
  router.post("/tickets", wrap(async (req, res) => res.status(201).json({ success: true, data: await createStaffTicket(userIdOf(req), req.body, actorOf(req)) })));
  router.get("/tickets/:id", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const ticket = await getTicket(userId, req.params.id);
    const [timeline, finance, history, sla] = await Promise.all([ticketTimeline(userId, ticket.id), ticketRecords(userId, ticket.id), ticketHistory(userId, ticket), ticketSla(userId, ticket)]);
    res.json({ success: true, data: { ...ticket, timeline, finance, history: history.items, cost: history.cost, sla } });
  }));
  router.post("/tickets/:id/status", wrap(async (req, res) => res.json({ success: true, data: await setTicketStatus(userIdOf(req), req.params.id, req.body, actorOf(req)) })));
  router.post("/tickets/:id/notes", wrap(async (req, res) => { await addNote(userIdOf(req), req.params.id, req.body?.note, actorOf(req)); res.status(201).json({ success: true }); }));
  router.post("/tickets/:id/message-guest", wrap(async (req, res) => { await messageGuest(userIdOf(req), req.params.id, req.body?.text, actorOf(req)); res.json({ success: true }); }));
  router.post("/tickets/:id/book", wrap(async (req, res) => res.json({ success: true, data: await requestBooking(userIdOf(req), req.params.id, req.body, actorOf(req)) })));
  router.post("/tickets/:id/rate", wrap(async (req, res) => res.json({ success: true, data: await rateSupplier(userIdOf(req), req.params.id, req.body, actorOf(req)) })));

  router.get("/suppliers", wrap(async (req, res) => res.json({ success: true, data: await listSuppliers(userIdOf(req), { category: str(req.query.category), includeArchived: req.query.archived === "1" }) })));
  router.get("/suppliers/match", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const ticketId = str(req.query.ticketId);
    const t = ticketId ? await getTicket(userId, ticketId) : null;
    res.json({ success: true, data: await matchSuppliers(userId, { category: t?.category ?? str(req.query.category) ?? "", propertyId: t?.propertyId ?? str(req.query.propertyId) ?? "" }) });
  }));
  router.post("/suppliers/import", wrap(async (req, res) => res.json({ success: true, data: await importSuppliers(userIdOf(req), req.body) })));
  router.get("/suppliers/:id", wrap(async (req, res) => res.json({ success: true, data: await supplierDetail(userIdOf(req), req.params.id) })));
  router.get("/suppliers/:id/documents", wrap(async (req, res) => res.json({ success: true, data: await listDocuments(userIdOf(req), req.params.id) })));
  router.post("/suppliers/:id/documents", receiveDocument(), wrap(async (req, res) => {
    res.status(201).json({ success: true, data: await addDocument(userIdOf(req), req.params.id, (req as any).file, req.body) });
  }));
  router.get("/suppliers/:id/documents/:docId", wrap(async (req, res) => sendDocument(userIdOf(req), req.params.id, req.params.docId, res)));
  router.delete("/suppliers/:id/documents/:docId", wrap(async (req, res) => { await removeDocument(userIdOf(req), req.params.id, req.params.docId); res.json({ success: true }); }));
  router.post("/suppliers", wrap(async (req, res) => res.status(201).json({ success: true, data: await saveSupplier(userIdOf(req), null, req.body) })));
  router.put("/suppliers/:id", wrap(async (req, res) => res.json({ success: true, data: await saveSupplier(userIdOf(req), req.params.id, req.body) })));
  router.post("/suppliers/:id/archive", wrap(async (req, res) => res.json({ success: true, data: await archiveSupplier(userIdOf(req), req.params.id, req.body?.archived !== false) })));

  router.get("/spend-rules", wrap(async (req, res) => res.json({ success: true, data: await listSpendRules(userIdOf(req)) })));
  router.post("/spend-rules", wrap(async (req, res) => res.status(201).json({ success: true, data: await saveSpendRule(userIdOf(req), null, req.body) })));
  router.put("/spend-rules/:id", wrap(async (req, res) => res.json({ success: true, data: await saveSpendRule(userIdOf(req), req.params.id, req.body) })));
  router.delete("/spend-rules/:id", wrap(async (req, res) => { await deleteSpendRule(userIdOf(req), req.params.id); res.json({ success: true }); }));

  return router;
}
