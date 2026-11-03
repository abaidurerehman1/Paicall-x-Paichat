/**
 * FIN-01: files kept with a ledger record (supplier quote, invoice PDF, receipt photo).
 *
 * Private: stored outside the web root under FINANCE_FILES_DIR/<userId>/<random id><ext>, named
 * entirely server-side, served only to the record's account with a pinned Content-Type and
 * nosniff. PDF, JPEG, PNG and WebP, up to MAX_ATTACHMENT_MB each, MAX_ATTACHMENTS per record.
 */
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import multer from "multer";
import type { Request, Response, NextFunction } from "express";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { audit } from "../approvals/service";
import { ATTACHMENT_TYPES, MAX_ATTACHMENTS, MAX_ATTACHMENT_MB } from "@shared/finance";
import type { FinanceAttachment } from "@shared/schema";
import { FinanceError, getRecord, type FinanceActor } from "./records";

const ROOT = path.resolve(process.env.FINANCE_FILES_DIR || path.join(process.cwd(), "data", "finance"));
const has = (mime: string) => Object.prototype.hasOwnProperty.call(ATTACHMENT_TYPES, mime);
const ID = /^[0-9a-f-]{36}$/i;

function userDir(userId: string) {
  const dir = path.join(ROOT, userId.replace(/[^0-9a-zA-Z-]/g, ""));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function fileOf(userId: string, a: FinanceAttachment) {
  const file = path.join(userDir(userId), `${a.id}${ATTACHMENT_TYPES[a.mime] ?? ""}`);
  if (!file.startsWith(ROOT + path.sep) || !ID.test(a.id)) throw new FinanceError(400, "Invalid file");
  return file;
}

/** The upload middleware: checks the record first, then accepts one file named "file". */
export function receiveAttachment() {
  const upload = multer({
    storage: multer.diskStorage({
      destination: (req: any, _file, cb) => cb(null, userDir(req.userId)),
      filename: (_req, file, cb) => (has(file.mimetype) ? cb(null, `${randomUUID()}${ATTACHMENT_TYPES[file.mimetype]}`) : cb(new Error("bad type"), "")),
    }),
    limits: { fileSize: MAX_ATTACHMENT_MB * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => (has(file.mimetype) ? cb(null, true) : cb(new FinanceError(400, "Attach a PDF, JPEG, PNG or WebP file"))),
  }).single("file");

  return async (req: Request & { userId?: string }, res: Response, next: NextFunction) => {
    try {
      if (!req.userId) throw new FinanceError(401, "Authentication required");
      const rec = await getRecord(req.userId, req.params.id);
      if (rec.attachments.length >= MAX_ATTACHMENTS) throw new FinanceError(400, `A record can keep up to ${MAX_ATTACHMENTS} files`);
    } catch (e: any) {
      return res.status(e?.status ?? 500).json({ success: false, error: e?.message ?? "Something went wrong" });
    }
    upload(req, res, (err: any) => {
      if (!err) return next();
      const message = err instanceof FinanceError ? err.message
        : err?.code === "LIMIT_FILE_SIZE" ? `Files can be up to ${MAX_ATTACHMENT_MB} MB`
        : "The file could not be uploaded";
      res.status(400).json({ success: false, error: message });
    });
  };
}

/** Records the uploaded file on the record (the file is already on disk). */
export async function addAttachment(userId: string, recordId: string, file: Express.Multer.File | undefined, actor: FinanceActor) {
  if (!file) throw new FinanceError(400, "Choose a file to attach");
  const id = path.basename(file.filename, path.extname(file.filename));
  const name = path.basename(file.originalname || "file").replace(/[\u0000-\u001f"\\/]/g, "_").slice(0, 120) || "file";
  const att: FinanceAttachment = { id, name, mime: file.mimetype, size: file.size, uploadedAt: new Date().toISOString() };
  const { rowCount } = await utcQuery(pool,
    `UPDATE finance_records SET attachments = attachments || $3::jsonb, updated_at = now()
     WHERE id = $1 AND user_id = $2 AND jsonb_array_length(attachments) < $4`,
    [recordId, userId, JSON.stringify([att]), MAX_ATTACHMENTS]);
  if (!rowCount) {
    fs.rm(file.path, { force: true }, () => {});
    throw new FinanceError(400, `A record can keep up to ${MAX_ATTACHMENTS} files`);
  }
  await audit({ userId, actor: { type: actor.type === "ai" ? "ai_agent" : actor.type, id: actor.id ?? null }, action: "finance.attachment.added", outcome: "executed",
    entityType: "finance_record", entityId: recordId, data: { file: name, size: file.size } });
  return att;
}

export async function sendAttachment(userId: string, recordId: string, fileId: string, res: Response) {
  const rec = await getRecord(userId, recordId);
  const att = rec.attachments.find((a) => a.id === fileId);
  if (!att || !has(att.mime)) throw new FinanceError(404, "File not found");
  const file = fileOf(userId, att);
  if (!fs.existsSync(file)) throw new FinanceError(404, "File not found");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Type", att.mime);
  res.setHeader("Content-Disposition", `inline; filename="${att.name.replace(/[^\x20-\x7e]/g, "_")}"`);
  res.setHeader("Cache-Control", "private, max-age=0");
  res.sendFile(file);
}

export async function removeAttachment(userId: string, recordId: string, fileId: string, actor: FinanceActor) {
  const rec = await getRecord(userId, recordId);
  const att = rec.attachments.find((a) => a.id === fileId);
  if (!att) throw new FinanceError(404, "File not found");
  await utcQuery(pool,
    `UPDATE finance_records SET attachments = (SELECT coalesce(jsonb_agg(a), '[]'::jsonb) FROM jsonb_array_elements(attachments) a WHERE a->>'id' <> $3),
            updated_at = now() WHERE id = $1 AND user_id = $2`, [recordId, userId, fileId]);
  fs.rm(fileOf(userId, att), { force: true }, () => {});
  await audit({ userId, actor: { type: actor.type === "ai" ? "ai_agent" : actor.type, id: actor.id ?? null }, action: "finance.attachment.removed", outcome: "executed",
    entityType: "finance_record", entityId: recordId, data: { file: att.name } });
}
