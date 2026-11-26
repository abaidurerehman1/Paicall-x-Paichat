/**
 * HHO-02 / HHO-04 API (/api/holiday-homes, signed in, module "holiday_homes").
 *
 *   GET POST            /properties                 list (?archived=1) / create
 *   GET PATCH           /properties/:id             full details (with codes) / update
 *   POST                /properties/:id/status      { status }
 *   POST                /properties/:id/archive     { archived }
 *   GET                 /properties/:id/knowledge   what the guest-messaging AI is told
 *   GET                 /property-options           { type, id, label, status } for other modules (?ids=a,b)
 *   GET POST            /properties/:id/ical        iCal links; DELETE /ical/:feedId, POST /ical/:feedId/refresh
 *   GET POST PUT DELETE /owners(/:id)
 *   GET POST            /properties/:id/supplies    HHO-16: supplies (+ history) / add { name, category, unit, parLevel, reorderLevel, onHand?, unitCost? }
 *   PUT DELETE          /supplies/:id               POST /supplies/:id/count { onHand, note? }
 *   POST                /properties/:id/supplies/usage    { items: [{ supplyId, quantity }] }
 *   POST                /properties/:id/supplies/restock  { items, totalCost?, supplierId?, note? } → stock up + expense
 *   GET                 /concierge/outbox           HHO-05: ?status=pending_approval|failed|sent|rejected|all (default: waiting)
 *   POST                /concierge/outbox/:id/send  { body? } send (approve, possibly edited);  POST /concierge/outbox/:id/reject
 *   GET                 /concierge/preview          ?reservationId&kind → the message as the guest would get it
 *   POST DELETE         /owners/:id/portal-link     HHO-17: a new private portal link ({ send } by email / WhatsApp) / revoke it
 *   GET                 /owners/:id/statements/:month(/pdf)   HHO-17: the monthly statement
 *   GET POST            /properties/:id/locks       HHO-14: the property's smart lock (with codes, events) / add { provider, name, externalId? }
 *   GET DELETE          /locks/:id                  POST /locks/:id/codes { label, startsAt, endsAt } (a one-off code)
 *   GET                 /lock-codes/:id             the code itself;  POST /lock-codes/:id/revoke
 *   POST                /locks/:id/try              test lock: { code, at? } → opens?;  POST /locks/:id/simulate { event: battery|failed_attempts|offline|online, … }
 *   GET POST            /reservations               ?propertyId&from&to&includeCancelled=1 / manual create
 *   GET PATCH           /reservations/:id           manual ones only are editable; POST /reservations/:id/cancel
 *   GET PUT             /settings                   AI guest replies, when access codes are shared
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import {
  archiveProperty, createProperty, deleteOwner, getProperty, HolidayHomesError, listOwners, listProperties, propertyKnowledge,
  propertyOptions, saveOwner, setPropertyStatus, updateProperty,
} from "./properties";
import { createReservation, getReservation, listReservations, updateReservation } from "./reservations";
import { addFeed, listFeeds, refreshFeedNow, removeFeed } from "./ical";
import { operationsCalendar } from "./operations";
import { getHolidayHomesSettings, saveHolidayHomesSettings } from "./settings";
import { issuePortalLink, revokePortalLink } from "./owner-portal";
import { decideInput, previewMessage, listOutbox, rejectOutbox, sendOutbox } from "./concierge";
import { CONCIERGE_MESSAGES, type ConciergeMessage } from "@shared/concierge";
import { archiveSupply, countSupply, listSupplies, recordRestock, recordUsage, saveSupply, supplyHistory, type SupplyActor } from "./supplies";
import { addLock, addManualCode, lockDetail, propertyLocks, removeLock, revealCode, revokeCodeById, simulate, tryCode } from "./locks/service";
import { ownerStatement, statementPdf } from "./owner-statements";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean; teamMember?: { memberId: string } };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof HolidayHomesError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => (x.path.length ? `${x.path.join(".")}: ${x.message}` : x.message)).join("; ") });
    console.error("[Holiday homes]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new HolidayHomesError(401, "Authentication required");
  return req.userId;
}
const supplyActorOf = (req: AuthedRequest): SupplyActor =>
  req.isTeamMember && req.teamMember?.memberId ? { type: "team_member", id: req.teamMember.memberId } : { type: "user", id: req.userId ?? null, label: "Owner" };

const dateParam = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);

export function createHolidayHomesRoutes(): Router {
  const router = Router();

  // Properties
  router.get("/properties", wrap(async (req, res) => res.json({ success: true, data: await listProperties(userIdOf(req), { includeArchived: req.query.archived === "1" }) })));
  router.post("/properties", wrap(async (req, res) => res.status(201).json({ success: true, data: await createProperty(userIdOf(req), req.body) })));
  router.get("/properties/:id", wrap(async (req, res) => res.json({ success: true, data: await getProperty(userIdOf(req), req.params.id, { secrets: true }) })));
  router.patch("/properties/:id", wrap(async (req, res) => res.json({ success: true, data: await updateProperty(userIdOf(req), req.params.id, req.body) })));
  router.post("/properties/:id/status", wrap(async (req, res) => res.json({ success: true, data: await setPropertyStatus(userIdOf(req), req.params.id, String(req.body?.status ?? "")) })));
  router.post("/properties/:id/archive", wrap(async (req, res) => res.json({ success: true, data: await archiveProperty(userIdOf(req), req.params.id, req.body?.archived !== false) })));
  router.get("/properties/:id/knowledge", wrap(async (req, res) => {
    res.json({ success: true, data: { text: await propertyKnowledge(userIdOf(req), req.params.id, req.query.access === "1" ? "stay" : "public") } });
  }));
  router.get("/property-options", wrap(async (req, res) => {
    const ids = typeof req.query.ids === "string" && req.query.ids ? req.query.ids.split(",").slice(0, 200) : undefined;
    res.json({ success: true, data: await propertyOptions(userIdOf(req), ids) });
  }));

  // iCal links (HHO-04)
  router.get("/properties/:id/ical", wrap(async (req, res) => {
    await getProperty(userIdOf(req), req.params.id);
    res.json({ success: true, data: await listFeeds(userIdOf(req), req.params.id) });
  }));
  router.post("/properties/:id/ical", wrap(async (req, res) => res.status(201).json({ success: true, data: await addFeed(userIdOf(req), req.params.id, req.body) })));
  router.delete("/ical/:feedId", wrap(async (req, res) => { await removeFeed(userIdOf(req), req.params.feedId); res.json({ success: true }); }));
  router.post("/ical/:feedId/refresh", wrap(async (req, res) => res.json({ success: true, data: await refreshFeedNow(userIdOf(req), req.params.feedId) })));

  // Owners
  router.get("/owners", wrap(async (req, res) => res.json({ success: true, data: await listOwners(userIdOf(req)) })));
  router.post("/owners", wrap(async (req, res) => res.status(201).json({ success: true, data: await saveOwner(userIdOf(req), null, req.body) })));
  router.put("/owners/:id", wrap(async (req, res) => res.json({ success: true, data: await saveOwner(userIdOf(req), req.params.id, req.body) })));
  router.delete("/owners/:id", wrap(async (req, res) => { await deleteOwner(userIdOf(req), req.params.id); res.json({ success: true }); }));
  // HHO-05: the concierge's outbox and message preview
  router.get("/concierge/outbox", wrap(async (req, res) => res.json({ success: true, data: await listOutbox(userIdOf(req), typeof req.query.status === "string" ? req.query.status : undefined) })));
  router.post("/concierge/outbox/:id/send", wrap(async (req, res) => {
    const { body } = decideInput.parse(req.body ?? {});
    const actor = supplyActorOf(req);
    await sendOutbox(userIdOf(req), req.params.id, body ?? null, { type: actor.type, id: actor.id ?? null });
    res.json({ success: true });
  }));
  router.post("/concierge/outbox/:id/reject", wrap(async (req, res) => {
    const actor = supplyActorOf(req);
    await rejectOutbox(userIdOf(req), req.params.id, { type: actor.type, id: actor.id ?? null });
    res.json({ success: true });
  }));
  router.get("/concierge/preview", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const kind = String(req.query.kind ?? "") as ConciergeMessage;
    if (!(CONCIERGE_MESSAGES as readonly string[]).includes(kind)) throw new HolidayHomesError(400, "Unknown message");
    res.json({ success: true, data: await previewMessage(userId, String(req.query.reservationId ?? ""), kind) });
  }));
  // HHO-16: supplies
  router.get("/properties/:id/supplies", wrap(async (req, res) => {
    const userId = userIdOf(req);
    res.json({ success: true, data: { supplies: await listSupplies(userId, req.params.id), history: await supplyHistory(userId, req.params.id) } });
  }));
  router.post("/properties/:id/supplies", wrap(async (req, res) => res.status(201).json({ success: true, data: await saveSupply(userIdOf(req), req.params.id, null, req.body, supplyActorOf(req)) })));
  router.put("/supplies/:id", wrap(async (req, res) => {
    const propertyId = String(req.body?.propertyId ?? "");
    res.json({ success: true, data: await saveSupply(userIdOf(req), propertyId, req.params.id, req.body, supplyActorOf(req)) });
  }));
  router.delete("/supplies/:id", wrap(async (req, res) => { await archiveSupply(userIdOf(req), req.params.id); res.json({ success: true }); }));
  router.post("/supplies/:id/count", wrap(async (req, res) => res.json({ success: true, data: await countSupply(userIdOf(req), req.params.id, req.body, supplyActorOf(req)) })));
  router.post("/properties/:id/supplies/usage", wrap(async (req, res) => res.json({ success: true, data: await recordUsage(userIdOf(req), req.params.id, req.body, supplyActorOf(req)) })));
  router.post("/properties/:id/supplies/restock", wrap(async (req, res) => res.json({ success: true, data: await recordRestock(userIdOf(req), req.params.id, req.body, supplyActorOf(req)) })));
  // HHO-14: smart locks and door codes
  router.get("/properties/:id/locks", wrap(async (req, res) => res.json({ success: true, data: await propertyLocks(userIdOf(req), req.params.id) })));
  router.post("/properties/:id/locks", wrap(async (req, res) => res.status(201).json({ success: true, data: await addLock(userIdOf(req), req.params.id, req.body) })));
  router.get("/locks/:id", wrap(async (req, res) => res.json({ success: true, data: await lockDetail(userIdOf(req), req.params.id) })));
  router.delete("/locks/:id", wrap(async (req, res) => { await removeLock(userIdOf(req), req.params.id); res.json({ success: true }); }));
  router.post("/locks/:id/codes", wrap(async (req, res) => res.status(201).json({ success: true, data: await addManualCode(userIdOf(req), req.params.id, req.body) })));
  router.get("/lock-codes/:id", wrap(async (req, res) => res.json({ success: true, data: await revealCode(userIdOf(req), req.params.id) })));
  router.post("/lock-codes/:id/revoke", wrap(async (req, res) => { await revokeCodeById(userIdOf(req), req.params.id); res.json({ success: true }); }));
  router.post("/locks/:id/try", wrap(async (req, res) => {
    const { code, at } = z.object({ code: z.string().regex(/^\d{4,8}$/, "Enter the digits"), at: z.string().datetime({ offset: true }).nullable().optional() }).parse(req.body ?? {});
    res.json({ success: true, data: await tryCode(userIdOf(req), req.params.id, code, at ?? null) });
  }));
  router.post("/locks/:id/simulate", wrap(async (req, res) => res.json({ success: true, data: await simulate(userIdOf(req), req.params.id, req.body) })));
  // HHO-17: the owner's portal link and monthly statements
  router.post("/owners/:id/portal-link", wrap(async (req, res) => res.json({ success: true, data: await issuePortalLink(userIdOf(req), req.params.id, { send: req.body?.send === true }) })));
  router.delete("/owners/:id/portal-link", wrap(async (req, res) => { await revokePortalLink(userIdOf(req), req.params.id); res.json({ success: true }); }));
  router.get("/owners/:id/statements/:month", wrap(async (req, res) => res.json({ success: true, data: await ownerStatement(userIdOf(req), req.params.id, req.params.month) })));
  router.get("/owners/:id/statements/:month/pdf", wrap(async (req, res) => {
    const pdf = await statementPdf(await ownerStatement(userIdOf(req), req.params.id, req.params.month));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="statement-${req.params.month}.pdf"`);
    res.end(pdf);
  }));

  // Reservations
  router.get("/reservations", wrap(async (req, res) => {
    res.json({ success: true, data: await listReservations(userIdOf(req), {
      propertyId: typeof req.query.propertyId === "string" && req.query.propertyId ? req.query.propertyId : undefined,
      from: dateParam(req.query.from), to: dateParam(req.query.to),
      includeCancelled: req.query.includeCancelled === "1",
      limit: Number(req.query.limit) || undefined,
    }) });
  }));
  router.post("/reservations", wrap(async (req, res) => res.status(201).json({ success: true, data: await createReservation(userIdOf(req), req.body) })));
  router.get("/reservations/:id", wrap(async (req, res) => res.json({ success: true, data: await getReservation(userIdOf(req), req.params.id) })));
  router.patch("/reservations/:id", wrap(async (req, res) => res.json({ success: true, data: await updateReservation(userIdOf(req), req.params.id, req.body) })));
  router.post("/reservations/:id/cancel", wrap(async (req, res) => res.json({ success: true, data: await updateReservation(userIdOf(req), req.params.id, { status: "cancelled" }) })));

  // Settings
  // HHO-06: operations calendar (today / week / status board)
  router.get("/operations", wrap(async (req, res) => res.json({ success: true, data: await operationsCalendar(userIdOf(req), req.query) })));

  router.get("/settings", wrap(async (req, res) => res.json({ success: true, data: await getHolidayHomesSettings(userIdOf(req)) })));
  router.put("/settings", wrap(async (req, res) => res.json({ success: true, data: await saveHolidayHomesSettings(userIdOf(req), req.body) })));

  return router;
}
