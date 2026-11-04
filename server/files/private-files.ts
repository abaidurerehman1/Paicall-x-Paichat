/**
 * Private files kept with a record (FIN-01 ledger records, OPS-01 tasks): quotes, invoices,
 * receipts, photos of finished work.
 *
 * Stored outside the web root under <root>/<userId>/<random id><ext>, named entirely
 * server-side, served only to the record's account with a pinned Content-Type and nosniff.
 * PDF, JPEG, PNG and WebP only (never HTML / SVG), up to MAX_FILE_MB each.
 */
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import multer from "multer";
import type { NextFunction, Request, Response } from "express";
import type { FinanceAttachment as StoredFile } from "@shared/schema";
import { FILE_TYPES, MAX_FILE_MB } from "@shared/files";

export type { StoredFile };

const ID = /^[0-9a-f-]{36}$/i;
const allowed = (mime: string) => Object.prototype.hasOwnProperty.call(FILE_TYPES, mime);

export class FileError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** One store per feature, e.g. privateFiles("finance", "FINANCE_FILES_DIR") → data/finance/. */
export function privateFiles(area: string, envVar: string) {
  const root = path.resolve(process.env[envVar] || path.join(process.cwd(), "data", area));

  function userDir(userId: string) {
    const dir = path.join(root, userId.replace(/[^0-9a-zA-Z-]/g, ""));
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  function pathOf(userId: string, f: StoredFile) {
    const file = path.join(userDir(userId), `${f.id}${FILE_TYPES[f.mime] ?? ""}`);
    if (!ID.test(f.id) || !file.startsWith(root + path.sep)) throw new FileError(400, "Invalid file");
    return file;
  }

  const upload = multer({
    storage: multer.diskStorage({
      destination: (req: any, _file, cb) => cb(null, userDir(req.userId)),
      filename: (_req, file, cb) => (allowed(file.mimetype) ? cb(null, `${randomUUID()}${FILE_TYPES[file.mimetype]}`) : cb(new Error("bad type"), "")),
    }),
    limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => (allowed(file.mimetype) ? cb(null, true) : cb(new FileError(400, "Attach a PDF, JPEG, PNG or WebP file"))),
  }).single("file");

  return {
    /**
     * Upload middleware for one file named "file". `check` runs first (the record exists, is the
     * caller's and has room); it throws an error with a status to refuse before anything is written.
     */
    receive(check: (req: Request & { userId?: string }) => Promise<void>) {
      return async (req: Request & { userId?: string }, res: Response, next: NextFunction) => {
        try {
          if (!req.userId) throw new FileError(401, "Authentication required");
          await check(req);
        } catch (e: any) {
          return res.status(e?.status ?? 500).json({ success: false, error: e?.message ?? "Something went wrong" });
        }
        upload(req, res, (err: any) => {
          if (!err) return next();
          const message = err instanceof FileError ? err.message
            : err?.code === "LIMIT_FILE_SIZE" ? `Files can be up to ${MAX_FILE_MB} MB`
            : "The file could not be uploaded";
          res.status(400).json({ success: false, error: message });
        });
      };
    },

    /** The record entry for a file multer has just written. */
    describe(file: Express.Multer.File | undefined): StoredFile {
      if (!file) throw new FileError(400, "Choose a file to attach");
      return {
        id: path.basename(file.filename, path.extname(file.filename)),
        name: path.basename(file.originalname || "file").replace(/[\u0000-\u001f"\\/]/g, "_").slice(0, 120) || "file",
        mime: file.mimetype,
        size: file.size,
        uploadedAt: new Date().toISOString(),
      };
    },

    send(userId: string, f: StoredFile | undefined, res: Response) {
      if (!f || !allowed(f.mime)) throw new FileError(404, "File not found");
      const file = pathOf(userId, f);
      if (!fs.existsSync(file)) throw new FileError(404, "File not found");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", f.mime);
      res.setHeader("Content-Disposition", `inline; filename="${f.name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'")}"`);
      res.setHeader("Cache-Control", "private, max-age=0");
      res.sendFile(file);
    },

    /** Stores a file that did not come through an upload (e.g. a photo sent on WhatsApp, OPS-03). */
    async adopt(userId: string, data: Buffer, mime: string, originalName: string): Promise<StoredFile> {
      if (!allowed(mime)) throw new FileError(400, "Only PDF, JPEG, PNG or WebP files are kept");
      if (data.length > MAX_FILE_MB * 1024 * 1024) throw new FileError(400, `Files can be up to ${MAX_FILE_MB} MB`);
      const id = randomUUID();
      await fs.promises.writeFile(path.join(userDir(userId), `${id}${FILE_TYPES[mime]}`), data);
      const name = path.basename(originalName || "file").replace(/[\u0000-\u001f"\\/]/g, "_").slice(0, 120) || "file";
      return { id, name, mime, size: data.length, uploadedAt: new Date().toISOString() };
    },

    /** The file's bytes (e.g. to read an invoice with the AI, FIN-02). */
    read(userId: string, f: StoredFile): Promise<Buffer> {
      if (!allowed(f.mime)) throw new FileError(404, "File not found");
      return fs.promises.readFile(pathOf(userId, f));
    },

    /** Deletes the file from disk (the caller removes it from its record). */
    discard(userId: string, f: StoredFile) {
      fs.rm(pathOf(userId, f), { force: true }, () => {});
    },

    /** Deletes a just-uploaded file that could not be recorded. */
    discardUpload(file: Express.Multer.File | undefined) {
      if (file?.path) fs.rm(file.path, { force: true }, () => {});
    },
  };
}
