/**
 * HHO-10 / HHO-13: the supplier's private job page (/q/<token>), no login and no app — for
 * suppliers on email as much as on WhatsApp. The token in the message is the only key (only its
 * hash is stored); it works for LINK_DAYS. Before booking it shows the job without the address and
 * takes a quote or a decline; once booked it shows where and when, and takes the job's progress,
 * photos and the final cost. Everything they do is kept on the ticket.
 *
 *   GET    /api/public/supplier-jobs/:token               the job, their quote, what they can do
 *   GET    /api/public/supplier-jobs/:token/photos/:i     the guest's photo i of the problem
 *   POST   /api/public/supplier-jobs/:token/quote         { decline } | { amount, earliestLocal "YYYY-MM-DDTHH:mm", inclusions, warranty, validDays, notes }
 *   POST   /api/public/supplier-jobs/:token/job           { action: confirm|cant_make_it|on_way|started|done, text?, amount? }
 *   POST   /api/public/supplier-jobs/:token/files         multipart "file" (photo or PDF)
 */
import fs from "fs";
import path from "path";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { createRateLimiter } from "../../middleware/rateLimiter";
import { FileError } from "../../files/private-files";
import { MEDIA_ROOT } from "../../whatsapp/inbound";
import { getProperty, HolidayHomesError } from "../properties";
import { addEvent, getTicket } from "./tickets";
import { getSupplier } from "./suppliers";
import { LINK_DAYS, addUploadedTicketFile, assertTicketFileRoom, businessName, hashToken, recordFromSupplier, supplierActor, ticketFiles } from "./supplier-messages";
import { applyJobReply, type SupplierRequestRow } from "./job";
import { applyQuote, redactForSupplier } from "./quotes";
import { formatWhen, zonedInstant } from "@shared/maintenance-quotes";
import { SUPPLIER_CATEGORY_LABEL, type SupplierCategory } from "@shared/suppliers";

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e: any) => {
    if (e instanceof HolidayHomesError || e instanceof FileError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => x.message).join("; ") });
    console.error("[Supplier link]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

async function resolve(token: string) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) throw new HolidayHomesError(404, "This link is not valid");
  const { rows } = await utcQuery(pool,
    `SELECT r.*, q.status AS round_status, q.deadline_at, q.time_window FROM maintenance_supplier_requests r
       LEFT JOIN maintenance_quote_rounds q ON q.id = r.round_id WHERE r.token_hash = $1`, [hashToken(token)]);
  const r = rows[0] as (SupplierRequestRow & { round_status: string | null; deadline_at: Date | null; time_window: string | null; earliest_text: string | null; inclusions: string | null; warranty: string | null; quote_notes: string | null }) | undefined;
  if (!r) throw new HolidayHomesError(404, "This link is not valid");
  const since = new Date(r.booked_at ?? r.created_at).getTime();
  if (Date.now() - since > LINK_DAYS * 86_400_000) throw new HolidayHomesError(410, "This link has expired. Ask your client to send the job again.");
  return r;
}

async function view(token: string) {
  const r = await resolve(token);
  const [t, s] = await Promise.all([getTicket(r.user_id, r.ticket_id), getSupplier(r.user_id, r.supplier_id)]);
  const p = await getProperty(r.user_id, t.propertyId);
  const zone = p.timezone || "UTC";
  const now = new Date();
  const booked = r.status === "booked";
  const phase = booked ? (r.completed_at ? "done" : "job")
    : r.round_status === "open" && ["sent", "quoted", "no_response", "failed"].includes(r.status) ? "quote" : "closed";
  const appliance = t.appliance && (t.appliance as any).name ? [(t.appliance as any).name, (t.appliance as any).brand, (t.appliance as any).model].filter(Boolean).join(" ") : null;
  return {
    business: await businessName(r.user_id), supplierName: s.name, phase, timeZone: zone,
    job: {
      number: t.number, title: t.title, category: SUPPLIER_CATEGORY_LABEL[t.category as SupplierCategory] ?? t.category, urgency: t.urgency,
      details: t.description ? redactForSupplier(t.description, t.guestName).slice(0, 1000) : null, appliance,
      area: p.city, address: booked ? [p.name, p.addressLine, p.city].filter(Boolean).join(", ") : null,
      photos: t.photos.length, timeWindow: r.time_window,
      deadline: phase === "quote" && r.deadline_at ? formatWhen(new Date(r.deadline_at), now, zone) : null,
      visit: booked ? (t.scheduledFor ? formatWhen(new Date(t.scheduledFor), now, zone) : t.etaNote) : null,
      status: t.status,
    },
    quote: r.amount == null ? null : {
      amount: Number(r.amount), currency: r.currency, earliest: r.earliest_text, inclusions: r.inclusions, warranty: r.warranty, notes: r.quote_notes,
      declined: r.status === "declined",
    },
    declined: r.status === "declined",
    confirmedAt: r.confirmed_at, completedAt: r.completed_at, finalAmount: r.final_amount == null ? null : Number(r.final_amount), currency: r.currency,
  };
}

const quoteBody = z.object({
  decline: z.boolean().optional(),
  amount: z.number().positive().max(1e9).optional(),
  earliestLocal: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Choose a date and time").nullable().optional(),
  inclusions: z.string().trim().max(300).nullable().optional(),
  warranty: z.string().trim().max(120).nullable().optional(),
  validDays: z.number().int().min(1).max(365).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export function createSupplierLinkRoutes(): Router {
  const router = Router();
  // Per IP and link: plenty for a person on a phone, too tight for guessing tokens.
  router.use(createRateLimiter({ windowMs: 60_000, maxRequests: 60, message: "Too many requests, please wait a minute",
    keyGenerator: (req) => `supplierlink:${req.ip}:${String(req.path).split("/")[1] ?? ""}` }));

  router.get("/:token", wrap(async (req, res) => res.json({ success: true, data: await view(req.params.token) })));

  // The guest's photos of the problem: WhatsApp media kept by the platform, or an image URL from the PMS.
  router.get("/:token/photos/:i", wrap(async (req, res) => {
    const r = await resolve(req.params.token);
    const t = await getTicket(r.user_id, r.ticket_id);
    const photo = t.photos[Number(req.params.i)];
    if (!photo) throw new HolidayHomesError(404, "Photo not found");
    const own = /^\/api\/whatsapp\/media\/([0-9a-f-]{36})$/i.exec(photo.url);
    if (own) {
      const { rows } = await pool.query(`SELECT metadata FROM messaging_messages WHERE id = $1 AND user_id = $2`, [own[1], r.user_id]);
      const media = rows[0]?.metadata?.media;
      const file = media?.file && /^[0-9a-f-]{36}\.(jpg|png|webp)$/i.test(media.file) ? path.join(MEDIA_ROOT, r.user_id, media.file) : null;
      if (!file || !fs.existsSync(file) || !/^image\//.test(media.mimeType ?? "")) throw new HolidayHomesError(404, "Photo not found");
      res.setHeader("Content-Type", media.mimeType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "private, max-age=600");
      return fs.createReadStream(file).pipe(res);
    }
    if (/^https:\/\//i.test(photo.url)) return res.redirect(photo.url);
    throw new HolidayHomesError(404, "Photo not found");
  }));

  router.post("/:token/quote", wrap(async (req, res) => {
    const r = await resolve(req.params.token);
    const b = quoteBody.parse(req.body ?? {});
    const t = await getTicket(r.user_id, r.ticket_id);
    const zone = (await getProperty(r.user_id, t.propertyId)).timezone || "UTC";
    const m = b.earliestLocal ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(b.earliestLocal) : null;
    const at = m ? zonedInstant(+m[1], +m[2], +m[3], +m[4], +m[5], zone) : null;
    const s = await getSupplier(r.user_id, r.supplier_id);
    await recordFromSupplier(r.user_id, t.id, s, b.decline ? "Can't take it (job page)" : `Quote on the job page: ${b.amount}${at ? `, ${formatWhen(at, new Date(), zone)}` : ""}`, { requestId: r.id, via: "link" });
    await applyQuote(r.id, {
      decline: b.decline, amount: b.amount, earliestAt: at?.toISOString() ?? null, earliestText: at ? formatWhen(at, new Date(), zone) : null,
      inclusions: b.inclusions, warranty: b.warranty, validDays: b.validDays, notes: b.notes,
    }, "link");
    res.json({ success: true, data: await view(req.params.token) });
  }));

  router.post("/:token/job", wrap(async (req, res) => {
    const r = await resolve(req.params.token);
    const b = z.object({
      action: z.enum(["confirm", "cant_make_it", "on_way", "started", "done"]),
      text: z.string().trim().max(1000).optional().default(""),
      amount: z.number().positive().max(1e9).nullable().optional(),
    }).parse(req.body ?? {});
    const s = await getSupplier(r.user_id, r.supplier_id);
    const label = { confirm: "Confirmed", cant_make_it: "Can't make it", on_way: "On the way", started: "Arrived", done: "Done" }[b.action];
    await recordFromSupplier(r.user_id, r.ticket_id, s, `${label} (job page)${b.text ? `: ${b.text}` : ""}${b.amount ? ` — final ${b.amount}` : ""}`, { requestId: r.id, via: "link" });
    const message = await applyJobReply(r, { action: b.action, text: b.text, amount: b.amount ?? null });
    res.json({ success: true, data: { message, view: await view(req.params.token) } });
  }));

  // Files: the token gives the account and the ticket, then the shared private-file upload runs.
  router.post("/:token/files",
    (req, res, next) => {
      resolve(req.params.token)
        .then(async (r) => {
          if (r.status !== "booked" && r.round_status !== "open") throw new HolidayHomesError(409, "This job is closed");
          await assertTicketFileRoom(r.user_id, r.ticket_id);
          Object.assign(req, { userId: r.user_id, linkRequest: r });
          next();
        })
        .catch((e) => res.status(e?.status ?? 500).json({ success: false, error: e?.message ?? "Something went wrong" }));
    },
    ticketFiles.receive(async () => {}),
    wrap(async (req, res) => {
      const r = (req as any).linkRequest as SupplierRequestRow;
      const file = await addUploadedTicketFile(r.user_id, r.ticket_id, (req as any).file, { source: "supplier", kind: "photo" });
      const s = await getSupplier(r.user_id, r.supplier_id);
      await addEvent(r.user_id, r.ticket_id, "supplier_message", `From ${s.name}: ${file.mime === "application/pdf" ? "document" : "photo"} added on the job page (${file.name})`,
        { direction: "in", supplierId: s.id, requestId: r.id, via: "link", fileId: file.id }, supplierActor(s));
      res.status(201).json({ success: true, data: await view(req.params.token) });
    }),
  );
  return router;
}
