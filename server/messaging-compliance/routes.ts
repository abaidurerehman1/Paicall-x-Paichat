/**
 * CMP-02 API.
 *
 * Workspace (/api/messaging-compliance, signed in):
 *   GET  PUT  /settings                         opt-in required per channel, email double opt-in
 *   GET  POST /suppressions  DELETE /suppressions/:id   POST /suppressions/import   GET /suppressions/export
 *   POST      /consent                          record consent (email + double opt-in → confirmation email)
 *   GET       /contacts/:id/consent             a person's consent history and suppressions (?format=csv to download)
 *   POST      /precheck                         { channel, addresses[], category } → who may be messaged
 *
 * Public:
 *   POST /u/:token                              RFC 8058 one-click unsubscribe (List-Unsubscribe-Post)
 *   GET  POST /api/public/messaging/preferences/:token   preference centre
 *   POST /api/public/messaging/confirm/:token   double opt-in confirmation
 *   POST /api/webhooks/twilio/sms               inbound SMS: STOP / START
 */
import { Router, type Request, type Response } from "express";
import multer from "multer";
import Papa from "papaparse";
import { z } from "zod";
import { pool } from "../db";
import { emailService } from "../services/email-service";
import { getDomain as appBaseUrl } from "../utils/domain";
import { utcQuery } from "../utils/utc-query";
import { HELP_WORDS, isChannel, normalizeAddress, signLinkToken, START_WORDS, STOP_WORDS, verifyLinkToken, type Channel } from "./addresses";
import { consentProof, getConsentSettings, recordConsent, saveConsentSettings } from "./consent";
import { precheckRecipients } from "./precheck";
import { exportSuppressions, importSuppressions, listSuppressions, removeSuppression, resubscribe, suppress, SuppressionError } from "./suppressions";
import { handleStaffMessage } from "../staff/replies";

type AuthedRequest = Request & { userId?: string; user?: { name?: string; email?: string } };
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof HttpError || e instanceof SuppressionError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ") });
    console.error("[Messaging compliance]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new HttpError(401, "Authentication required");
  return req.userId;
}
const actorName = (req: AuthedRequest) => req.user?.name || req.user?.email || "staff";
const clientInfo = (req: Request) => ({ ip: (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() || req.ip || null, userAgent: String(req.headers["user-agent"] ?? "") || null });

const CONFIRM_TTL_SECONDS = 7 * 24 * 3600;

/** Sends the double opt-in confirmation email (system stream: the person asked for it). */
async function sendConfirmation(userId: string, address: string): Promise<void> {
  const { rows } = await utcQuery(pool,
    `SELECT coalesce(nullif(w.legal_name, ''), nullif(u.company, ''), u.name) AS name FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]);
  const business = rows[0]?.name ?? "us";
  const token = signLinkToken({ k: "confirm", u: userId, c: "email", a: address, x: Math.floor(Date.now() / 1000) + CONFIRM_TTL_SECONDS });
  const link = `${appBaseUrl().replace(/\/+$/, "")}/confirm/${token}`;
  const res = await emailService.sendEmail(address, `Please confirm your subscription to ${business}`,
    `<div style="font-family:Arial,sans-serif;line-height:1.5"><p>Please confirm that you want to receive emails from ${business.replace(/[<>&]/g, "")}.</p>
     <p><a href="${link}" style="display:inline-block;padding:10px 16px;background:#4f46e5;color:#fff;border-radius:6px;text-decoration:none">Confirm subscription</a></p>
     <p style="color:#6b7280;font-size:12px">If you didn't ask for this, ignore this email; you won't be subscribed. The link works for 7 days.</p></div>`,
    undefined, { text: `Confirm that you want to receive emails from ${business}: ${link}\n\nIf you didn't ask for this, ignore this email.` });
  if (!res.success) throw new HttpError(502, `Confirmation email not sent: ${res.error}`);
}

// ── Workspace ────────────────────────────────────────────────────────────────────────

const consentInput = z.object({
  contactId: z.string().uuid().optional(),
  channel: z.enum(["email", "sms", "whatsapp"]),
  address: z.string().trim().max(320).optional(),
  status: z.enum(["granted", "denied"]),
  source: z.string().trim().max(300).optional(),
  proof: z.string().trim().max(1000).optional(),
  method: z.enum(["single_opt_in", "manual", "form", "import"]).default("manual"),
});

export function createMessagingComplianceRoutes(): Router {
  const router = Router();

  router.get("/settings", wrap(async (req, res) => res.json({ success: true, data: await getConsentSettings(userIdOf(req)) })));
  router.put("/settings", wrap(async (req, res) => res.json({ success: true, data: await saveConsentSettings(userIdOf(req), req.body) })));

  router.get("/suppressions", wrap(async (req, res) => {
    res.json({ success: true, ...(await listSuppressions(userIdOf(req), {
      channel: typeof req.query.channel === "string" ? req.query.channel : undefined,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      page: Number(req.query.page) || 1,
    })) });
  }));
  router.post("/suppressions", wrap(async (req, res) => {
    const channel = String(req.body?.channel ?? "");
    if (!isChannel(channel) && channel !== "all") throw new HttpError(400, "Channel must be email, sms, whatsapp or all");
    const added = await suppress(userIdOf(req), { channel, address: String(req.body?.address ?? ""), reason: "manual", source: `Added by ${actorName(req)}`, detail: req.body?.detail ?? null });
    if (!added) throw new HttpError(409, "Already on the suppression list");
    res.status(201).json({ success: true });
  }));
  router.delete("/suppressions/:id", wrap(async (req, res) => {
    await removeSuppression(userIdOf(req), req.params.id, actorName(req));
    res.json({ success: true });
  }));
  router.post("/suppressions/import", upload.single("file"), wrap(async (req, res) => {
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) throw new HttpError(400, "Choose a CSV file");
    const channel = String(req.query.channel ?? "all");
    if (!isChannel(channel) && channel !== "all") throw new HttpError(400, "Channel must be email, sms, whatsapp or all");
    res.json({ success: true, data: await importSuppressions(userIdOf(req), file.buffer.toString("utf-8"), channel, actorName(req)) });
  }));
  router.get("/suppressions/export", wrap(async (req, res) => {
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="suppressions-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(await exportSuppressions(userIdOf(req)));
  }));

  router.post("/consent", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const b = consentInput.parse(req.body);
    let raw = b.address;
    if (!raw && b.contactId) {
      const type = b.channel === "email" ? "email" : "phone";
      const { rows } = await utcQuery(pool,
        `SELECT i.value FROM global_contact_identities i JOIN global_contacts g ON g.id = i.contact_id
         WHERE i.contact_id = $1 AND g.user_id = $2 AND i.type = $3 ORDER BY i.is_primary DESC LIMIT 1`, [b.contactId, userId, type]);
      raw = rows[0]?.value;
    }
    const address = raw ? normalizeAddress(b.channel, raw) : null;
    if (!address) throw new HttpError(400, `No valid ${b.channel === "email" ? "email address" : "phone number"} for this contact`);
    if (b.status === "granted" && b.channel === "email" && (await getConsentSettings(userId)).doubleOptInEmail) {
      await recordConsent(pool, userId, { channel: "email", address, status: "pending", method: "double_opt_in", source: b.source ?? `Requested by ${actorName(req)}`, proof: b.proof, globalContactId: b.contactId });
      await sendConfirmation(userId, address);
      return res.json({ success: true, data: { status: "pending", message: "A confirmation email was sent; consent counts once they click it." } });
    }
    await recordConsent(pool, userId, { channel: b.channel, address, status: b.status, method: b.method, source: b.source ?? `Recorded by ${actorName(req)}`, proof: b.proof, globalContactId: b.contactId });
    res.json({ success: true, data: { status: b.status } });
  }));

  router.get("/contacts/:id/consent", wrap(async (req, res) => {
    const proof = await consentProof(userIdOf(req), req.params.id);
    if (!proof) throw new HttpError(404, "Contact not found");
    if (req.query.format === "csv") {
      const rows = [
        ...proof.events.map((e) => ["consent", e.channel, e.address, e.status, e.method, e.source ?? "", e.proof ?? "", e.ip ?? "", e.userAgent ?? "", new Date(e.at).toISOString()]),
        ...proof.suppressions.map((s) => ["suppression", s.channel, s.address, s.scope, s.reason, s.source ?? "", s.detail ?? "", "", "", new Date(s.at).toISOString()]),
      ].sort((a, b) => String(a[9]).localeCompare(String(b[9])));
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="consent-${req.params.id}.csv"`);
      return res.send(Papa.unparse({ fields: ["record", "channel", "address", "status_or_scope", "method_or_reason", "source", "proof_or_detail", "ip", "user_agent", "at"], data: rows }));
    }
    res.json({ success: true, data: proof });
  }));

  router.post("/precheck", wrap(async (req, res) => {
    const channel = String(req.body?.channel ?? "");
    if (!isChannel(channel)) throw new HttpError(400, "Channel must be email, sms or whatsapp");
    const addresses = Array.isArray(req.body?.addresses) ? req.body.addresses.map(String).slice(0, 10000) : [];
    const category = req.body?.category === "transactional" ? "transactional" : "marketing";
    res.json({ success: true, data: await precheckRecipients(userIdOf(req), channel, addresses, category) });
  }));

  return router;
}

// ── Public ───────────────────────────────────────────────────────────────────────────

function tokenOf(req: Request, kind: "unsub" | "confirm") {
  const t = verifyLinkToken(req.params.token);
  if (!t || t.k !== kind) throw new HttpError(404, "This link is not valid or has expired");
  return t;
}

const mask = (address: string) => address.includes("@")
  ? address.replace(/^(.)[^@]*(@.*)$/, "$1***$2")
  : `${"*".repeat(Math.max(address.length - 4, 2))}${address.slice(-4)}`;

async function subscribedState(userId: string, channel: Channel, address: string) {
  const { rows } = await utcQuery(pool,
    `SELECT reason FROM messaging_suppressions WHERE user_id = $1 AND match_key = $2 AND channel IN ($3, 'all')`,
    [userId, address.includes("@") ? address.toLowerCase() : address.replace(/\D/g, "").slice(-10), channel]);
  const { rows: ws } = await utcQuery(pool,
    `SELECT coalesce(nullif(w.legal_name, ''), nullif(u.company, ''), u.name) AS name FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]);
  const blocking = rows.map((r: any) => r.reason as string);
  return {
    business: ws[0]?.name ?? null,
    channel,
    address: mask(address),
    subscribed: blocking.length === 0,
    // A bounce or complaint can't be undone from here.
    canResubscribe: blocking.every((r) => ["unsubscribe", "preference_centre", "stop"].includes(r)),
  };
}

/** One-click unsubscribe (RFC 8058): POST to the List-Unsubscribe URL, no page, no login. */
export function oneClickUnsubscribe() {
  return wrap(async (req, res) => {
    const t = tokenOf(req, "unsub");
    await suppress(t.u, { channel: t.c, address: t.a, reason: "unsubscribe", source: "One-click unsubscribe", detail: "List-Unsubscribe-Post" }, clientInfo(req));
    res.status(200).type("text/plain").send("Unsubscribed");
  });
}

export function createPublicMessagingRoutes(): Router {
  const router = Router();
  router.get("/preferences/:token", wrap(async (req, res) => {
    const t = tokenOf(req, "unsub");
    res.json({ success: true, data: await subscribedState(t.u, t.c, t.a) });
  }));
  router.post("/preferences/:token", wrap(async (req, res) => {
    const t = tokenOf(req, "unsub");
    if (req.body?.subscribed === false) {
      await suppress(t.u, { channel: t.c, address: t.a, reason: "preference_centre", source: "Preference centre" }, clientInfo(req));
    } else if (req.body?.subscribed === true) {
      const state = await subscribedState(t.u, t.c, t.a);
      if (!state.canResubscribe) throw new HttpError(409, "This address can't be resubscribed here");
      await resubscribe(t.u, t.c, t.a, { method: "resubscribe", source: "Preference centre", ...clientInfo(req) });
    } else throw new HttpError(400, "subscribed must be true or false");
    res.json({ success: true, data: await subscribedState(t.u, t.c, t.a) });
  }));
  router.post("/confirm/:token", wrap(async (req, res) => {
    const t = tokenOf(req, "confirm");
    const state = await subscribedState(t.u, t.c, t.a);
    if (!state.canResubscribe) throw new HttpError(409, "This address can't be subscribed");
    await resubscribe(t.u, t.c, t.a, { method: "confirmed", source: "Double opt-in confirmation link", proof: "Confirmation link clicked", ...clientInfo(req) });
    res.json({ success: true, data: { business: state.business, address: state.address, confirmed: true } });
  }));
  return router;
}

/** Inbound SMS (Twilio): STOP suppresses SMS for that workspace, START lifts it; field staff replies go to their task (OPS-03). */
export function inboundSmsHandler() {
  return wrap(async (req, res) => {
    const from = String(req.body?.From ?? "");
    const to = String(req.body?.To ?? "");
    const body = String(req.body?.Body ?? "");
    const twiml = () => res.type("text/xml").send("<?xml version=\"1.0\" encoding=\"UTF-8\"?><Response/>");
    const { rows } = await utcQuery(pool, `SELECT user_id FROM phone_numbers WHERE phone_number = $1 LIMIT 1`, [to]);
    const userId = rows[0]?.user_id;
    if (!userId || !from) return twiml();
    if (STOP_WORDS.test(body)) {
      await suppress(userId, { channel: "sms", address: from, reason: "stop", source: "SMS reply", detail: body.trim().slice(0, 40) });
      console.log(`[Messaging compliance] SMS STOP from ${from} for workspace ${userId}`);
    } else if (START_WORDS.test(body)) {
      await resubscribe(userId, "sms", from, { method: "start", source: "SMS reply", proof: body.trim().slice(0, 40) });
    } else if (HELP_WORDS.test(body)) {
      // Carriers / Twilio Advanced Opt-Out answer HELP; nothing to record.
    } else {
      // OPS-03: field staff answering about their task by SMS.
      await handleStaffMessage({ userId, channel: "sms", from, text: body }).catch((e) => console.error("[SMS] staff reply failed:", e?.message ?? e));
    }
    // Twilio sends its own STOP / START confirmations on long codes; an empty response avoids duplicates.
    twiml();
  });
}
