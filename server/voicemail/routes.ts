/**
 * CAL-09 routes.
 *   Public (provider webhooks, signed URLs):
 *     POST /api/voicemail/twilio/:campaignId          Twilio async AMD result (AnsweredBy)
 *     POST /api/voicemail/plivo/:callId               Plivo machine detection
 *     POST /api/voicemail/plivo/:callId/wait          XML: wait for the beep
 *     POST /api/voicemail/plivo/:callId/message       XML: the message, then hang up
 */
import { Router, type Request, type Response } from "express";
import { handlePlivoAmd, handleTwilioAmd, plivoMessageXml, plivoWaitXml, VoicemailError } from "./service";

const fail = (res: Response, e: any) => {
  if (e instanceof VoicemailError) return res.status(e.status).json({ error: e.message });
  console.error("[Voicemail]", e?.message ?? e);
  return res.status(500).json({ error: "Something went wrong" });
};

/** The provider is answered at once; acting on the voicemail (writing, speaking, redirecting) can take seconds. */
function inBackground(what: string, run: () => Promise<unknown>) {
  run().catch((e) => console.error(`[Voicemail] ${what}:`, e?.message ?? e));
}

export function createVoicemailWebhooks() {
  const r = Router();
  r.post("/twilio/:campaignId", (req: Request, res: Response) => {
    res.status(204).end();
    inBackground("twilio", () => handleTwilioAmd(req.params.campaignId, req.query.s, req.body ?? {}));
  });
  r.post("/plivo/:callId/wait", (req: Request, res: Response) => {
    try {
      res.type("application/xml").send(plivoWaitXml(req.params.callId, req.query.s));
    } catch (e) {
      fail(res, e);
    }
  });
  r.post("/plivo/:callId/message", async (req: Request, res: Response) => {
    try {
      res.type("application/xml").send(await plivoMessageXml(req.params.callId, req.query.s));
    } catch (e) {
      fail(res, e);
    }
  });
  r.post("/plivo/:callId", (req: Request, res: Response) => {
    res.status(204).end();
    inBackground("plivo", () => handlePlivoAmd(req.params.callId, req.query.s, req.body ?? {}));
  });
  return r;
}
