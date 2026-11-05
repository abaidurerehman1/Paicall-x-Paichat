/**
 * CHT-02 API.
 *
 * Signed in (/api/sms, team permission: Conversations):
 *   GET PUT  /settings               AI replies (chatbot), default number, longest reply
 *   GET      /numbers                the account's Twilio / Plivo numbers, webhook URLs, sender registration notes
 *   POST     /numbers/:id/connect    point the number's incoming SMS at this platform
 *   GET      /usage?month=YYYY-MM    messages, segments and cost (metered per workspace)
 *
 * Webhooks (signed by the provider):
 *   POST /api/webhooks/twilio/sms    (X-Twilio-Signature, validated before this handler)
 *   POST /api/webhooks/plivo/sms     (X-Plivo-Signature-V3 / V2 with the number's credential; fails closed)
 */
import { Router, type Request, type Response } from "express";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOrCreateWorkspace } from "../services/workspace";
import { normalizeSmsSettings, SENDER_GUIDANCE, SmsInputError } from "@shared/sms";
import { getSmsSettings, handleInboundSms } from "./inbound";
import { connectSmsNumber, listSmsNumbers, SmsError, smsWebhookUrls } from "./numbers";
import { numberById, numberByPhone } from "./send";
import { smsUsageSummary } from "./usage";

type AuthedRequest = Request & { userId?: string };
const userIdOf = (req: Request) => (req as AuthedRequest).userId!;

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof SmsError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof SmsInputError) return res.status(400).json({ success: false, error: e.message });
    console.error("[SMS]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

async function saveSmsSettings(userId: string, raw: unknown) {
  const next = normalizeSmsSettings(raw, await getSmsSettings(userId));
  if (next.chatbotId) {
    const { rows } = await utcQuery(pool, `SELECT 1 FROM chat_chatbots WHERE id = $1 AND user_id = $2`, [next.chatbotId, userId]);
    if (!rows[0]) throw new SmsError(400, "That chatbot is not in this account");
  }
  if (next.defaultNumberId && !(await numberById(userId, next.defaultNumberId))) throw new SmsError(400, "That number is not in this account");
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET sms_settings = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(next)]);
  return next;
}

export function createSmsRoutes(): Router {
  const router = Router();
  router.get("/settings", wrap(async (req, res) => res.json({ success: true, data: await getSmsSettings(userIdOf(req)) })));
  router.put("/settings", wrap(async (req, res) => res.json({ success: true, data: await saveSmsSettings(userIdOf(req), req.body) })));
  router.get("/numbers", wrap(async (req, res) => res.json({
    success: true, data: { numbers: await listSmsNumbers(userIdOf(req)), webhookUrls: smsWebhookUrls(), guidance: SENDER_GUIDANCE },
  })));
  router.post("/numbers/:id/connect", wrap(async (req, res) => res.json({ success: true, data: await connectSmsNumber(userIdOf(req), req.params.id) })));
  router.get("/usage", wrap(async (req, res) => res.json({ success: true, data: await smsUsageSummary(userIdOf(req), String(req.query.month ?? "")) })));
  return router;
}

const EMPTY_TWIML = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><Response/>";

/** Twilio: the signature is checked by validateTwilioWebhook before this runs. Always answers with empty TwiML. */
export function twilioSmsWebhook() {
  return async (req: Request, res: Response) => {
    const b = req.body ?? {};
    try {
      if (b.From && b.To && b.MessageSid) {
        await handleInboundSms({ provider: "twilio", from: String(b.From), to: String(b.To), body: String(b.Body ?? ""), messageId: String(b.MessageSid) });
      }
    } catch (e: any) {
      console.error("[SMS] Twilio inbound failed:", e?.message ?? e);
    }
    res.type("text/xml").send(EMPTY_TWIML);
  };
}

/** Plivo: verified with the receiving number's credential (no credential / bad signature → 403). */
export function plivoSmsWebhook() {
  return async (req: Request, res: Response) => {
    const b = req.body ?? {};
    const to = b.To ? `+${String(b.To).replace(/^\+/, "")}` : "";
    const number = to ? await numberByPhone(to).catch(() => null) : null;
    if (!number || number.provider !== "plivo") return res.status(404).type("text/xml").send(EMPTY_TWIML);
    const { isPlivoWebhookAuthentic } = await import("../engines/plivo/routes/plivo-webhooks");
    const credentialId = number.credentialId
      ?? (await utcQuery(pool, `SELECT id FROM plivo_credentials WHERE is_active ORDER BY is_primary DESC LIMIT 1`)).rows[0]?.id ?? null;
    if (!(await isPlivoWebhookAuthentic(req, credentialId, smsWebhookUrls().plivo, `SMS to ${to}`))) return res.status(403).type("text/xml").send(EMPTY_TWIML);
    try {
      if (b.From && b.MessageUUID && (b.Type ?? "sms") === "sms") {
        await handleInboundSms({ provider: "plivo", from: String(b.From), to, body: String(b.Text ?? ""), messageId: String(b.MessageUUID) });
      }
    } catch (e: any) {
      console.error("[SMS] Plivo inbound failed:", e?.message ?? e);
    }
    res.type("text/xml").send(EMPTY_TWIML);
  };
}
