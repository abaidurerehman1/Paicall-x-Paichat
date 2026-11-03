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

type AuthedRequest = Request & { userId?: string };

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
    res.json({ success: true, data: { text: await propertyKnowledge(userIdOf(req), req.params.id, { includeAccess: req.query.access === "1" }) } });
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
