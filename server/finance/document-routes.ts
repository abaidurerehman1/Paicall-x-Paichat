/**
 * FIN-02 API.
 *
 *   /api/finance/documents (signed in, module "finance")
 *     GET                 ?status=needs_review|recorded|not_invoice|discarded|failed|all  (default: needs a look)
 *     POST                multipart "file" — upload an invoice; read and (when sure) recorded at once
 *     GET                 /inbox            the forwarding address and webhook; POST /inbox/rotate for a new one
 *     GET                 /:id   /:id/file
 *     POST                /:id/record       { expenseId, total, subtotal?, tax?, invoiceNumber?, invoiceDate? }
 *     POST                /:id/discard      POST /:id/retry
 *
 *   /api/webhooks/finance-inbox/:token (public: the mail provider's inbound route)
 *     JSON { from, attachments: [{ filename, contentType, content (base64) }] } or multipart (field "from", files)
 */
import express, { Router, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { createRateLimiter } from "../middleware/rateLimiter";
import { FileError } from "../files/private-files";
import { MAX_FILE_MB } from "@shared/files";
import { FinanceError, type FinanceActor } from "./records";
import { financeFiles } from "./attachments";
import {
  discardDocument, documentView, getDocument, inboxInfo, insertDocument, listDocuments, processDocument, receiveEmail, recordReviewed,
} from "./documents";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean; teamMember?: { memberId: string } };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof FinanceError || e instanceof FileError) return res.status(e.status).json({ success: false, error: e.message });
    if (e instanceof z.ZodError) return res.status(400).json({ success: false, error: e.errors.map((x) => (x.path.length ? `${x.path.join(".")}: ${x.message}` : x.message)).join("; ") });
    console.error("[Finance documents]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};
const userIdOf = (req: AuthedRequest) => { if (!req.userId) throw new FinanceError(401, "Authentication required"); return req.userId; };
const actorOf = (req: AuthedRequest): FinanceActor => (req.isTeamMember && req.teamMember?.memberId ? { type: "team_member", id: req.teamMember.memberId } : { type: "user", id: req.userId ?? null });

export function createDocumentRoutes(): Router {
  const router = Router();
  router.get("/", wrap(async (req, res) => res.json({ success: true, data: await listDocuments(userIdOf(req), typeof req.query.status === "string" ? req.query.status : undefined) })));
  router.get("/inbox", wrap(async (req, res) => res.json({ success: true, data: await inboxInfo(userIdOf(req)) })));
  router.post("/inbox/rotate", wrap(async (req, res) => {
    if (req.isTeamMember) throw new FinanceError(403, "Only the account owner can change the invoice address");
    res.json({ success: true, data: await inboxInfo(userIdOf(req), true) });
  }));
  router.post("/", financeFiles.receive(async () => {}), wrap(async (req, res) => {
    const userId = userIdOf(req);
    const file = financeFiles.describe((req as any).file);
    const id = await insertDocument(userId, { source: "upload", sender: null, file });
    res.status(201).json({ success: true, data: await documentView(userId, await processDocument(userId, id)) });
  }));
  router.get("/:id", wrap(async (req, res) => res.json({ success: true, data: await documentView(userIdOf(req), await getDocument(userIdOf(req), req.params.id)) })));
  router.get("/:id/file", wrap(async (req, res) => financeFiles.send(userIdOf(req), (await getDocument(userIdOf(req), req.params.id)).file, res)));
  router.post("/:id/record", wrap(async (req, res) => res.json({ success: true, data: await recordReviewed(userIdOf(req), req.params.id, req.body, actorOf(req)) })));
  router.post("/:id/discard", wrap(async (req, res) => res.json({ success: true, data: await discardDocument(userIdOf(req), req.params.id, actorOf(req)) })));
  router.post("/:id/retry", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const d = await getDocument(userId, req.params.id);
    if (d.status === "recorded") throw new FinanceError(409, "This invoice is already recorded");
    res.json({ success: true, data: await documentView(userId, await processDocument(userId, d.id)) });
  }));
  return router;
}

const mailFiles = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 10 } }).any();

export function createFinanceInboxWebhook(): Router {
  const router = Router();
  router.use(createRateLimiter({ windowMs: 60_000, maxRequests: 30, message: "Too many requests", keyGenerator: (req) => `financeinbox:${req.ip}` }));
  const handle = wrap(async (req, res) => {
    const secret = process.env.FINANCE_INBOX_SECRET;
    if (secret && req.get("x-inbox-secret") !== secret && req.query.secret !== secret) throw new FinanceError(401, "Wrong secret");
    const b = (req.body ?? {}) as Record<string, any>;
    const files = Array.isArray((req as any).files) && (req as any).files.length
      ? ((req as any).files as Express.Multer.File[]).map((f) => ({ name: f.originalname, mime: f.mimetype, data: f.buffer }))
      : (Array.isArray(b.attachments) ? b.attachments : []).slice(0, 10).map((a: any) => ({
        name: String(a?.filename ?? a?.name ?? "invoice"), mime: String(a?.contentType ?? a?.content_type ?? a?.type ?? ""),
        data: Buffer.from(String(a?.content ?? ""), "base64"),
      }));
    const received = await receiveEmail(req.params.token, { from: typeof b.from === "string" ? b.from : typeof b.sender === "string" ? b.sender : null, files });
    res.json({ success: true, data: { received } });
  });
  router.post("/:token", express.json({ limit: "25mb" }), (req, res, next) => (req.is("multipart/form-data") ? mailFiles(req, res, next) : next()), handle);
  return router;
}
