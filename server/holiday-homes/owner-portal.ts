/**
 * HHO-17: the owner portal — a property owner's own read-only view, at a private link /o/<token>
 * (no account to create: the host sends the link; only its hash is stored; it lasts LINK_DAYS and
 * the host can revoke or replace it). The owner sees ONLY their properties: every query filters by
 * properties.owner_id = this owner.
 *
 *   their properties, bookings, maintenance tickets (with costs), expenses with invoices,
 *   monthly statements (JSON / PDF), and their approval settings: the spend rules that ask them,
 *   with the requests waiting for them — which they can approve or reject here (PLT-07 decide()).
 *
 *   GET  /api/public/owner-portal/:token                         overview
 *   GET  /api/public/owner-portal/:token/statements/:month       statement (JSON); /pdf for the PDF
 *   GET  /api/public/owner-portal/:token/files/:recordId/:fileId an invoice / receipt on their expense
 *   POST /api/public/owner-portal/:token/approvals/:id           { decision: approve | reject, optionId?, note? }
 */
import crypto from "crypto";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getDomain } from "../utils/domain";
import { importPlugin } from "../utils/plugin-import";
import { createRateLimiter } from "../middleware/rateLimiter";
import { emailService } from "../services/email-service";
import { ApprovalError, decide, requestRow } from "../approvals/service";
import { FinanceError } from "../finance/records";
import { sendAttachment } from "../finance/attachments";
import { HolidayHomesError } from "./properties";
import { MONTH, getOwner, ownerStatement, statementPdf } from "./owner-statements";

export const LINK_DAYS = 180;
const hash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
export const portalLink = (token: string) => `${getDomain().replace(/\/$/, "")}/o/${token}`;

async function businessName(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT coalesce(nullif(w.legal_name, ''), nullif(u.company, ''), u.name) AS name FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]);
  return (rows[0]?.name as string) ?? "Your property manager";
}

// ── Host side ────────────────────────────────────────────────────────────────────────

/** A new portal link for the owner (the old one stops working); sent by email / WhatsApp when asked. */
export async function issuePortalLink(userId: string, ownerId: string, opts: { send?: boolean } = {}) {
  const owner = await getOwner(userId, ownerId);
  const token = crypto.randomBytes(24).toString("base64url");
  await utcQuery(pool, `UPDATE property_owners SET portal_token_hash = $3, portal_link_created_at = now(), updated_at = now() WHERE id = $1 AND user_id = $2`,
    [ownerId, userId, hash(token)]);
  const link = portalLink(token);
  const sent: string[] = [];
  if (opts.send) {
    const biz = await businessName(userId);
    const text = `Hi ${String(owner.name).split(" ")[0]}, here is your owner portal from ${biz}: your properties, bookings, repairs, expenses and monthly statements.\n${link}`;
    if (owner.email) {
      const r = await emailService.sendEmail(owner.email, `Your owner portal — ${biz}`,
        `<p>${text.split("\n")[0].replace(/[&<>]/g, (c: string) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</p><p><a href="${link}">Open your owner portal</a></p>`, undefined, { text });
      if (r.success) sent.push("email");
    }
    if (owner.phone) {
      try {
        const { metaWhatsAppService } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts");
        await metaWhatsAppService.sendText(userId, owner.phone, text);
        sent.push("whatsapp");
      } catch (e: any) {
        console.warn("[Owner portal] link not sent on WhatsApp:", e?.message ?? e);
      }
    }
  }
  return { link, sent };
}

export async function revokePortalLink(userId: string, ownerId: string) {
  await getOwner(userId, ownerId);
  await utcQuery(pool, `UPDATE property_owners SET portal_token_hash = NULL, updated_at = now() WHERE id = $1 AND user_id = $2`, [ownerId, userId]);
}

// ── The owner's view ─────────────────────────────────────────────────────────────────

class PortalError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function ownerForToken(token: string) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) throw new PortalError(404, "This link is not valid");
  const { rows } = await utcQuery(pool, `SELECT * FROM property_owners WHERE portal_token_hash = $1`, [hash(token)]);
  const o = rows[0];
  if (!o) throw new PortalError(404, "This link is not valid");
  if (Date.now() - new Date(o.portal_link_created_at).getTime() > LINK_DAYS * 86_400_000) throw new PortalError(410, "This link has expired. Ask your property manager for a new one.");
  return o as { id: string; user_id: string; name: string; email: string | null };
}

/** Pending approval requests whose current approver is this owner. */
async function waitingForOwner(userId: string, ownerId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT r.* FROM approval_requests r WHERE r.user_id = $1 AND r.status = 'pending'
       AND (r.approvers -> r.approver_index ->> 'type') = 'property_owner' AND (r.approvers -> r.approver_index ->> 'id') = $2
     ORDER BY r.created_at`, [userId, ownerId]);
  return rows.map(requestRow).map((r) => ({ id: r.id, title: r.title, reason: r.reason, amount: r.amount, currency: r.currency, options: r.options, expiresAt: r.expiresAt, createdAt: r.createdAt }));
}

async function overview(token: string) {
  const o = await ownerForToken(token);
  await utcQuery(pool, `UPDATE property_owners SET portal_last_seen_at = now() WHERE id = $1`, [o.id]);
  const userId = o.user_id;
  const { rows: props } = await utcQuery(pool,
    `SELECT id, name, city, status, timezone FROM properties WHERE user_id = $1 AND owner_id = $2 AND archived_at IS NULL ORDER BY name`, [userId, o.id]);
  const ids = props.map((p) => p.id);
  const [bookings, tickets, rules, approvals] = await Promise.all([
    utcQuery(pool,
      `SELECT r.id, r.property_id, split_part(coalesce(r.guest_name, 'Guest'), ' ', 1) AS guest, r.channel, r.status, r.check_in::text AS check_in, r.check_out::text AS check_out,
              r.guests_count, coalesce(r.payout_amount, r.total_amount) AS amount, r.currency
       FROM reservations r WHERE r.user_id = $1 AND r.property_id = ANY($2::varchar[]) AND r.kind = 'booking'
         AND r.check_out >= (now() - interval '60 days')::date AND r.check_in <= (now() + interval '120 days')::date
       ORDER BY r.check_in DESC LIMIT 200`, [userId, ids]),
    utcQuery(pool,
      `SELECT t.id, t.number, t.property_id, t.title, t.category, t.urgency, t.status, t.created_at, t.resolved_at, s.name AS supplier_name,
              (SELECT sum(coalesce((SELECT sum(i.total) FROM finance_records i WHERE i.parent_id = e.id AND i.type = 'invoice' AND i.status <> 'void'), e.total))
                 FROM finance_records e WHERE e.ticket_id = t.id AND e.type = 'expense' AND e.status <> 'cancelled') AS cost,
              (SELECT e.currency FROM finance_records e WHERE e.ticket_id = t.id AND e.type = 'expense' AND e.status <> 'cancelled' LIMIT 1) AS currency
       FROM maintenance_tickets t LEFT JOIN suppliers s ON s.id = t.supplier_id
       WHERE t.user_id = $1 AND t.property_id = ANY($2::varchar[]) AND (t.status NOT IN ('closed', 'cancelled') OR t.created_at > now() - interval '90 days')
       ORDER BY t.created_at DESC LIMIT 100`, [userId, ids]),
    utcQuery(pool,
      `SELECT s.property_id, p.name AS property_name, s.category, s.auto_approve_below FROM spend_rules s LEFT JOIN properties p ON p.id = s.property_id
       WHERE s.user_id = $1 AND (s.owner_id = $2 OR s.property_id = ANY($3::varchar[]) OR (s.property_id IS NULL AND s.owner_id IS NULL))
         AND s.approvers @> '[{"type":"property_owner"}]'::jsonb`, [userId, o.id, ids]),
    waitingForOwner(userId, o.id),
  ]);
  return {
    business: await businessName(userId), owner: { name: o.name },
    properties: props.map((p) => ({ id: p.id, name: p.name, city: p.city, status: p.status })),
    bookings: bookings.rows.map((b) => ({ ...b, amount: b.amount == null ? null : Number(b.amount) })),
    tickets: tickets.rows.map((t) => ({ ...t, cost: t.cost == null ? null : Number(t.cost) })),
    approvalRules: rules.rows.map((r) => ({
      property: r.property_name ?? "All your properties", category: r.category, autoApproveBelow: r.auto_approve_below == null ? null : Number(r.auto_approve_below),
    })),
    approvals,
  };
}

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof PortalError || e instanceof HolidayHomesError || e instanceof ApprovalError || e instanceof FinanceError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => x.message).join("; ") });
    console.error("[Owner portal]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createOwnerPortalRoutes(): Router {
  const router = Router();
  router.use(createRateLimiter({ windowMs: 60_000, maxRequests: 60, message: "Too many requests, please wait a minute",
    keyGenerator: (req) => `ownerportal:${req.ip}:${String(req.path).split("/")[1] ?? ""}` }));

  router.get("/:token", wrap(async (req, res) => res.json({ success: true, data: await overview(req.params.token) })));

  router.get("/:token/statements/:month", wrap(async (req, res) => {
    const o = await ownerForToken(req.params.token);
    res.json({ success: true, data: await ownerStatement(o.user_id, o.id, req.params.month) });
  }));
  router.get("/:token/statements/:month/pdf", wrap(async (req, res) => {
    const o = await ownerForToken(req.params.token);
    if (!MONTH.test(req.params.month)) throw new PortalError(400, "Month is YYYY-MM");
    const pdf = await statementPdf(await ownerStatement(o.user_id, o.id, req.params.month));
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `inline; filename="statement-${req.params.month}.pdf"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(pdf);
  }));

  // An invoice / receipt: only on a record of one of their properties.
  router.get("/:token/files/:recordId/:fileId", wrap(async (req, res) => {
    const o = await ownerForToken(req.params.token);
    const { rows } = await utcQuery(pool,
      `SELECT 1 FROM finance_records f JOIN properties p ON p.id = f.property_id WHERE f.id = $1 AND f.user_id = $2 AND p.owner_id = $3 AND f.direction = 'cost'`,
      [req.params.recordId, o.user_id, o.id]);
    if (!rows[0]) throw new PortalError(404, "File not found");
    await sendAttachment(o.user_id, req.params.recordId, req.params.fileId, res);
  }));

  router.post("/:token/approvals/:id", wrap(async (req, res) => {
    const o = await ownerForToken(req.params.token);
    const b = z.object({ decision: z.enum(["approve", "reject"]), optionId: z.string().max(40).nullable().optional(), note: z.string().trim().max(500).nullable().optional() }).parse(req.body ?? {});
    if (!(await waitingForOwner(o.user_id, o.id)).some((r) => r.id === req.params.id)) throw new PortalError(404, "This request is not waiting for you");
    await decide({ userId: o.user_id, requestId: req.params.id, decision: b.decision, optionId: b.optionId ?? null, note: b.note ?? null,
      actor: { type: "property_owner", id: o.id, label: `Owner: ${o.name}` }, via: "dashboard" });
    res.json({ success: true, data: await overview(req.params.token) });
  }));
  return router;
}
