/**
 * CAL-10 API.
 *   Signed in, /api/live-calls:
 *     GET  /                                 calls on the line now, and the latest transfers
 *     GET  /targets                          team members to transfer to
 *     GET PUT /settings                      { warmTransfer: { enabled, ringSeconds, maxReps, callbackAfterMinutes } }
 *     GET  /:table/:id/transcript            live transcript (or the saved one)
 *     POST /:table/:id/whisper { text }      guidance for the AI only
 *     POST /:table/:id/transfer { repId? }   warm transfer (to this person, or whoever is available)
 *     POST /:table/:id/hangup
 *   Public (the team member's phone; URLs carry the transfer's token), /api/live-transfer/:id:
 *     POST /rep/:i  · POST /accept/:i  · POST /rep/:i/status  · POST /conference
 *   Listening and taking over go over the WebSocket /ws/live-calls (realtime.ts).
 */
import { Router, type Request, type Response } from "express";
import { LiveSettingsError } from "@shared/live-calls";
import { callTranscript, hangupCall, listLiveCalls, recentTransfers, transferCall, transferTargets, whisper } from "./service";
import { getLiveSettings, saveLiveSettings } from "./settings";
import { prospectConference, repAnswered, repLegStatus, repPressed, TransferError } from "./warm-transfer";
import { TelephonyError } from "../telephony/rest";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof TransferError || e instanceof TelephonyError) return res.status(e.status >= 400 && e.status < 600 ? e.status : 502).json({ success: false, error: e.message });
    if (e instanceof LiveSettingsError) return res.status(400).json({ success: false, error: e.message });
    console.error("[Live calls]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};
const ok = (res: Response, data: unknown) => res.json({ success: true, data });

export function createLiveCallRoutes(): Router {
  const r = Router();
  r.get("/", wrap(async (req, res) => {
    const userId = userIdOf(req);
    ok(res, { calls: await listLiveCalls(userId), transfers: await recentTransfers(userId) });
  }));
  r.get("/targets", wrap(async (req, res) => ok(res, await transferTargets(userIdOf(req)))));
  r.get("/settings", wrap(async (req, res) => ok(res, await getLiveSettings(userIdOf(req)))));
  r.put("/settings", wrap(async (req, res) => ok(res, await saveLiveSettings(userIdOf(req), req.body ?? {}))));
  r.get("/:table/:id/transcript", wrap(async (req, res) => ok(res, await callTranscript(userIdOf(req), req.params.table, req.params.id))));
  r.post("/:table/:id/whisper", wrap(async (req, res) => ok(res, await whisper(userIdOf(req), req.params.table, req.params.id, req.body?.text))));
  r.post("/:table/:id/transfer", wrap(async (req, res) => ok(res, await transferCall(userIdOf(req), req.params.table, req.params.id, req.body?.repId))));
  r.post("/:table/:id/hangup", wrap(async (req, res) => ok(res, await hangupCall(userIdOf(req), req.params.table, req.params.id))));
  return r;
}

const xml = (fn: (req: Request) => Promise<string>) => (req: Request, res: Response) => {
  fn(req).then((body) => res.type("application/xml").send(body)).catch((e: any) => {
    if (e instanceof TransferError) return res.status(e.status).type("text/plain").send(e.message);
    console.error("[Warm transfer]", e?.message ?? e);
    res.status(500).type("text/plain").send("Error");
  });
};

export function createLiveTransferWebhooks(): Router {
  const r = Router();
  r.post("/:id/rep/:i/status", (req: Request, res: Response) => {
    res.status(204).end();
    repLegStatus(req.params.id, Number(req.params.i), req.query.t, req.body ?? {}).catch((e) => console.error("[Warm transfer] status:", e?.message ?? e));
  });
  r.post("/:id/rep/:i", xml((req) => repAnswered(req.params.id, Number(req.params.i), req.query.t)));
  r.post("/:id/accept/:i", xml((req) => repPressed(req.params.id, Number(req.params.i), req.query.t, req.body?.Digits)));
  r.post("/:id/conference", xml((req) => prospectConference(req.params.id, req.query.t)));
  return r;
}
