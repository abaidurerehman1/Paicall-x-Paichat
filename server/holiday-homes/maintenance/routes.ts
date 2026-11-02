/**
 * HHO-07 / HHO-12 API, under /api/holiday-homes (signed in, module "holiday_homes").
 *
 *   GET POST            /tickets                      ?status=open|<status>&propertyId&urgency / staff-reported ticket
 *   GET                 /tickets/:id                  ticket + timeline + expenses
 *   POST                /tickets/:id/status           { status, etaNote?, scheduledFor?, note?, notifyGuest? }
 *   POST                /tickets/:id/notes            { note }
 *   POST                /tickets/:id/message-guest    { text }
 *   POST                /tickets/:id/book             { options: [{ supplierId, amount, note? }], etaNote? } → auto-approved or approval request
 *   GET POST PUT        /suppliers(/:id)              ?category=;  POST /suppliers/:id/archive { archived }
 *   GET                 /expenses                     ?ticketId&propertyId
 *   GET POST PUT DELETE /spend-rules(/:id)
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { HolidayHomesError } from "../properties";
import { addNote, createStaffTicket, getTicket, listTickets, messageGuest, setTicketStatus, ticketTimeline, type Actor } from "./tickets";
import { archiveSupplier, listSuppliers, saveSupplier } from "./suppliers";
import { listExpenses, requestBooking } from "./booking";
import { deleteSpendRule, listSpendRules, saveSpendRule } from "./spend-rules";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean; teamMember?: { memberId: string } };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof HolidayHomesError) return res.status(e.status).json({ success: false, error: e.message });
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
    res.json({ success: true, data: await listTickets(userIdOf(req), { status: str(req.query.status), propertyId: str(req.query.propertyId), urgency: str(req.query.urgency), limit: Number(req.query.limit) || undefined }) });
  }));
  router.post("/tickets", wrap(async (req, res) => res.status(201).json({ success: true, data: await createStaffTicket(userIdOf(req), req.body, actorOf(req)) })));
  router.get("/tickets/:id", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const ticket = await getTicket(userId, req.params.id);
    res.json({ success: true, data: { ...ticket, timeline: await ticketTimeline(userId, ticket.id), expenses: await listExpenses(userId, { ticketId: ticket.id }) } });
  }));
  router.post("/tickets/:id/status", wrap(async (req, res) => res.json({ success: true, data: await setTicketStatus(userIdOf(req), req.params.id, req.body, actorOf(req)) })));
  router.post("/tickets/:id/notes", wrap(async (req, res) => { await addNote(userIdOf(req), req.params.id, req.body?.note, actorOf(req)); res.status(201).json({ success: true }); }));
  router.post("/tickets/:id/message-guest", wrap(async (req, res) => { await messageGuest(userIdOf(req), req.params.id, req.body?.text, actorOf(req)); res.json({ success: true }); }));
  router.post("/tickets/:id/book", wrap(async (req, res) => res.json({ success: true, data: await requestBooking(userIdOf(req), req.params.id, req.body, actorOf(req)) })));

  router.get("/suppliers", wrap(async (req, res) => res.json({ success: true, data: await listSuppliers(userIdOf(req), { category: str(req.query.category), includeArchived: req.query.archived === "1" }) })));
  router.post("/suppliers", wrap(async (req, res) => res.status(201).json({ success: true, data: await saveSupplier(userIdOf(req), null, req.body) })));
  router.put("/suppliers/:id", wrap(async (req, res) => res.json({ success: true, data: await saveSupplier(userIdOf(req), req.params.id, req.body) })));
  router.post("/suppliers/:id/archive", wrap(async (req, res) => res.json({ success: true, data: await archiveSupplier(userIdOf(req), req.params.id, req.body?.archived !== false) })));

  router.get("/expenses", wrap(async (req, res) => res.json({ success: true, data: await listExpenses(userIdOf(req), { ticketId: str(req.query.ticketId), propertyId: str(req.query.propertyId) }) })));

  router.get("/spend-rules", wrap(async (req, res) => res.json({ success: true, data: await listSpendRules(userIdOf(req)) })));
  router.post("/spend-rules", wrap(async (req, res) => res.status(201).json({ success: true, data: await saveSpendRule(userIdOf(req), null, req.body) })));
  router.put("/spend-rules/:id", wrap(async (req, res) => res.json({ success: true, data: await saveSpendRule(userIdOf(req), req.params.id, req.body) })));
  router.delete("/spend-rules/:id", wrap(async (req, res) => { await deleteSpendRule(userIdOf(req), req.params.id); res.json({ success: true }); }));

  return router;
}
