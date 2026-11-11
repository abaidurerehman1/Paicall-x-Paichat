/**
 * CMP-06 public endpoints (no login: the person's email client and the carriers call them).
 *   GET  /t/o/:token.gif                       email open pixel
 *   GET  /t/c/:token                           tracked link: records the click, then redirects to the signed URL
 *   POST /api/webhooks/sms-status/:provider    Twilio / Plivo delivery reports (signed per account)
 */
import { Router, type Request, type Response } from "express";
import { pool } from "../db";
import { PIXEL, recordEvent, recordProviderEvent, verifyRef } from "./tracking";
import { sign, verify } from "../telephony/rest";

const noStore = (res: Response) => res.set({ "Cache-Control": "no-store, no-cache, must-revalidate, private", Pragma: "no-cache", Expires: "0" });

export function createTrackingRoutes(): Router {
  const r = Router();
  r.get("/t/o/:token", (req: Request, res: Response) => {
    noStore(res).type("image/gif").send(PIXEL);
    const ref = verifyRef(req.params.token);
    if (ref) recordEvent(ref, "opened").catch((e) => console.error("[Tracking] open:", e?.message ?? e));
  });
  r.get("/t/c/:token", (req: Request, res: Response) => {
    const ref = verifyRef(req.params.token);
    // Only signed links redirect, and only to http(s): never an open redirect.
    if (!ref?.url || !/^https?:\/\//i.test(ref.url)) return res.status(404).type("text/plain").send("This link is not valid.");
    recordEvent(ref, "clicked", ref.url).catch((e) => console.error("[Tracking] click:", e?.message ?? e));
    noStore(res).redirect(302, ref.url);
  });
  return r;
}

/** The status callback for an account's SMS (Twilio StatusCallback / Plivo url). */
export const smsStatusUrl = (base: string, provider: "twilio" | "plivo", userId: string) =>
  `${base}/api/webhooks/sms-status/${provider}?u=${encodeURIComponent(userId)}&s=${sign("sms-status", userId)}`;

const RANK: Record<string, number> = { queued: 0, accepted: 0, sending: 1, sent: 2, delivered: 3, read: 4, undelivered: 4, failed: 4 };

/** A carrier delivery report: the message's status, and a delivered / failed event for its campaign step. */
export async function handleSmsStatus(provider: string, userId: unknown, sig: unknown, body: Record<string, any>) {
  if (typeof userId !== "string" || !verify("sms-status", userId, sig)) return { handled: false };
  const id = String(provider === "twilio" ? body.MessageSid ?? body.SmsSid ?? "" : body.MessageUUID ?? "");
  const status = String(provider === "twilio" ? body.MessageStatus ?? body.SmsStatus ?? "" : body.Status ?? "").toLowerCase();
  if (!id || !status) return { handled: false };
  const { rows } = await pool.query(
    `SELECT id, lower(coalesce(delivery_status, '')) AS status FROM conversation_messages WHERE user_id = $1 AND provider_message_id = $2 LIMIT 1`, [userId, id]);
  if (!rows[0]) return { handled: false };
  if ((RANK[status] ?? 0) >= (RANK[rows[0].status] ?? 0) && status !== rows[0].status) {
    const error = status === "failed" || status === "undelivered" ? String(body.ErrorCode ?? body.ErrorMessage ?? "") || null : null;
    await pool.query(`UPDATE conversation_messages SET delivery_status = $2, error = coalesce($3, error), updated_at = now() WHERE id = $1`, [rows[0].id, status, error]);
  }
  if (status === "delivered") await recordProviderEvent(userId, id, "delivered", "sms");
  if (status === "failed" || status === "undelivered") await recordProviderEvent(userId, id, "failed", "sms");
  return { handled: true };
}

export function createSmsStatusWebhooks(): Router {
  const r = Router();
  r.post("/:provider", (req: Request, res: Response) => {
    res.status(200).type("text/plain").send("OK");
    handleSmsStatus(req.params.provider, req.query.u, req.query.s, req.body ?? {}).catch((e) => console.error("[SMS status]", e?.message ?? e));
  });
  return r;
}
