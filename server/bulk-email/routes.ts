/**
 * CMP-01 API.
 *
 * Workspace (/api/email-sending, signed in, module "email_campaigns"):
 *   GET                       provider set up?, the workspace's domains (with today's sends and warm-up)
 *   POST   /domains           { domain, fromName?, fromLocalPart?, trackingSubdomain? }
 *   GET    /domains/:id   PATCH /domains/:id { fromName, fromLocalPart, maxPerMinute }   DELETE /domains/:id
 *   POST   /domains/:id/check   provider verification + DNS lookups of every record
 *   POST   /domains/:id/test    { to } a test email from the domain
 *   GET    /messages            recent sends and their status
 *
 * Public: POST /api/webhooks/bulk-email/resend   provider events (Svix-signed)
 */
import { Router, type Request, type Response } from "express";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { addDomain, checkDomain, deleteDomain, DomainError, getDomain, listDomains, sentToday, updateDomain } from "./domains";
import { bulkProvider, ProviderError } from "./provider";
import { sendBulkEmail } from "./send";
import { handleProviderEvent } from "./webhooks";

type AuthedRequest = Request & { userId?: string; rawBody?: unknown };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof DomainError || e instanceof ProviderError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Bulk email]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new DomainError(401, "Authentication required");
  return req.userId;
}

export function createEmailSendingRoutes(): Router {
  const router = Router();

  router.get("/", wrap(async (req, res) => {
    const domains = await listDomains(userIdOf(req));
    res.json({
      success: true,
      data: {
        providerConfigured: bulkProvider().configured(),
        domains: await Promise.all(domains.map(async (d) => ({ ...d, sentToday: await sentToday(d.id) }))),
      },
    });
  }));

  router.post("/domains", wrap(async (req, res) => {
    res.status(201).json({ success: true, data: await addDomain(userIdOf(req), {
      domain: String(req.body?.domain ?? ""), fromName: req.body?.fromName ?? null, fromLocalPart: req.body?.fromLocalPart ?? null,
      trackingSubdomain: req.body?.trackingSubdomain === undefined ? undefined : req.body.trackingSubdomain,
    }) });
  }));
  router.get("/domains/:id", wrap(async (req, res) => res.json({ success: true, data: await getDomain(userIdOf(req), req.params.id) })));
  router.patch("/domains/:id", wrap(async (req, res) => {
    res.json({ success: true, data: await updateDomain(userIdOf(req), req.params.id, {
      fromName: req.body?.fromName, fromLocalPart: req.body?.fromLocalPart, maxPerMinute: req.body?.maxPerMinute,
    }) });
  }));
  router.delete("/domains/:id", wrap(async (req, res) => {
    await deleteDomain(userIdOf(req), req.params.id);
    res.json({ success: true });
  }));
  router.post("/domains/:id/check", wrap(async (req, res) => res.json({ success: true, data: await checkDomain(userIdOf(req), req.params.id) })));

  router.post("/domains/:id/test", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const d = await getDomain(userId, req.params.id);
    if (d.status !== "verified") throw new DomainError(409, "Verify the domain before sending from it");
    const to = String(req.body?.to ?? "").trim();
    if (!to) throw new DomainError(400, "Enter an email address to send the test to");
    const r = await sendBulkEmail(userId, {
      to, domainId: d.id, category: "marketing", reference: "test",
      subject: `Test email from ${d.domain}`,
      html: `<div style="font-family:Arial,sans-serif;line-height:1.5"><p>This test was sent from <b>${d.fromAddress}</b> on your bulk email stream.</p><p>It carries the unsubscribe link and one-click unsubscribe headers every marketing email gets.</p></div>`,
      text: `This test was sent from ${d.fromAddress} on your bulk email stream.`,
    });
    if (r.status !== "sent") {
      const error = r.status === "blocked" ? r.detail : r.status === "throttled" ? `Sending limit reached; try again in ${r.retryAfterSeconds}s` : r.error;
      return res.status(r.status === "blocked" ? 409 : r.status === "throttled" ? 429 : 502).json({ success: false, error });
    }
    res.json({ success: true, data: r });
  }));

  router.get("/messages", wrap(async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 50, 200);
    const { rows } = await utcQuery(pool,
      `SELECT id, from_address, to_address, subject, category, status, error, reference, created_at, updated_at
       FROM bulk_email_messages WHERE user_id = $1 ORDER BY created_at DESC LIMIT ${limit}`, [userIdOf(req)]);
    res.json({ success: true, data: rows.map((r: any) => ({
      id: r.id, from: r.from_address, to: r.to_address, subject: r.subject, category: r.category, status: r.status,
      error: r.error, reference: r.reference, createdAt: r.created_at, updatedAt: r.updated_at,
    })) });
  }));

  return router;
}

export function createBulkEmailWebhookRoutes(): Router {
  const router = Router();
  router.post("/resend", wrap(async (req, res) => {
    const raw = Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.from(JSON.stringify(req.body ?? {}));
    const evt = bulkProvider().parseWebhook(raw, req.headers);
    const result = await handleProviderEvent(evt);
    res.json({ success: true, ...result });
  }));
  return router;
}
