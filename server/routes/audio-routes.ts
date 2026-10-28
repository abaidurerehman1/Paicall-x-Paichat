"use strict";
import { Router, type Request } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import { randomUUID } from "crypto";
import { authenticateHybrid } from "../middleware/hybrid-auth";
import { createRateLimiter } from "../middleware/rateLimiter";
import { db } from "../db";
import { flows } from "@shared/schema";
import { eq, and, sql } from "drizzle-orm";

const router = Router();

// Ensure audio directory exists
const AUDIO_DIR = path.join(process.cwd(), "public", "audio");
if (!fs.existsSync(AUDIO_DIR)) {
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
}

// AUDIO_DIR is served as plain static files at /audio (server/index.ts), so the stored
// extension decides the Content-Type the browser gets back. The declared multipart mimetype
// is attacker-controlled and so is `originalname`, so deriving the extension from the
// filename would let anyone upload `payload.html` (declared as audio/mpeg) and get it served
// back as text/html from the app origin - stored XSS against every tenant, with the JWT in
// localStorage. Map the *validated* mimetype to a fixed extension instead; nothing the client
// sends ever reaches the path.
const MIME_TO_EXT: Record<string, string> = {
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/wav": ".wav",
  "audio/wave": ".wav",
  "audio/x-wav": ".wav",
};

// hasOwnProperty, not a bare lookup (same idiom as kyc-routes.ts): a mimetype of
// "constructor"/"toString" would otherwise resolve to an inherited Object.prototype member and
// pass the truthiness checks below, producing a garbage extension. busboy currently always
// hands us a "type/subtype" string so no prototype key is reachable today, but this must not
// depend on that.
function extForMime(mimetype: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(MIME_TO_EXT, mimetype) ? MIME_TO_EXT[mimetype] : undefined;
}

// rateLimiter.ts's shared store keys on `user:<id>` with no per-limiter namespace, so every
// limiter built on its default key generator increments the *same* counter - reusing
// strictRateLimiter directly here would let a burst of audio uploads eat into the same user's
// 5/min paymentRateLimiter budget on the checkout routes. Same 10/min allowance as
// strictRateLimiter, own bucket. Mounted after authenticateHybrid so it keys on the user.
const audioUploadRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 10,
  keyGenerator: (req: Request) =>
    `audio-upload:${(req as any).userId || req.ip || req.socket.remoteAddress || "unknown"}`,
  message: "Too many audio uploads, please wait before trying again",
});

// Configure multer for audio uploads
const audioStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, AUDIO_DIR);
  },
  filename: (req, file, cb) => {
    const ext = extForMime(file.mimetype);
    if (!ext) {
      return cb(new Error("Only MP3 and WAV files are allowed"), "");
    }
    const uuid = randomUUID();
    cb(null, `${uuid}${ext}`);
  },
});

const fileFilter = (req: any, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  if (extForMime(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error("Only MP3 and WAV files are allowed"));
  }
};

// The declared mimetype says nothing about the bytes, so also check the container signature
// before leaving the file in a publicly served directory: an HTML/SVG payload smuggled in
// under an audio mimetype is rejected instead of sitting on the app origin waiting for a
// browser that sniffs past Content-Type. Leading NULs/whitespace are tolerated so that
// unusual-but-valid encoder output still passes.
function looksLikeAudio(filePath: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(64);
    const read = fs.readSync(fd, buf, 0, 64, 0);
    let i = 0;
    while (i < read && (buf[i] === 0x00 || buf[i] === 0x20 || buf[i] === 0x0a || buf[i] === 0x0d || buf[i] === 0x09)) {
      i++;
    }
    const head = buf.subarray(i, read);
    if (head.length < 4) return false;
    // ID3v2-tagged MP3
    if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) return true;
    // Bare MPEG audio frame sync (11 set bits)
    if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return true;
    // RIFF/RIFX/RF64 container with a WAVE form type at offset 8
    const riff = head.subarray(0, 4).toString("latin1");
    if ((riff === "RIFF" || riff === "RIFX" || riff === "RF64") && head.length >= 12) {
      return head.subarray(8, 12).toString("latin1") === "WAVE";
    }
    return false;
  } catch {
    return false;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

const upload = multer({
  storage: audioStorage,
  fileFilter,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
});

// POST /api/audio/upload - Upload audio file
// Uploads are never garbage collected and are not tied to a DB row, so any account could
// otherwise spray 5MB files at the disk; a human configuring a play_audio node stays well
// under the strict limiter's 10/min.
router.post("/upload", authenticateHybrid as any, audioUploadRateLimiter, upload.single("audio"), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No audio file provided" });
    }

    if (!looksLikeAudio(req.file.path)) {
      try {
        fs.unlinkSync(req.file.path);
      } catch (unlinkError) {
        console.error("[AudioUpload] Failed to remove rejected file:", unlinkError);
      }
      console.warn(`[AudioUpload] User ${(req as any).userId} uploaded non-audio content as ${req.file.mimetype} - rejected`);
      return res.status(400).json({ error: "Only MP3 and WAV files are allowed" });
    }

    const url = `/audio/${req.file.filename}`;
    console.log(`[AudioUpload] User ${(req as any).userId} uploaded: ${req.file.originalname} -> ${url}`);

    res.json({
      url,
      filename: req.file.filename,
      originalName: req.file.originalname,
      size: req.file.size,
    });
  } catch (error) {
    console.error("[AudioUpload] Error:", error);
    res.status(500).json({ error: "Failed to upload audio file" });
  }
});

// DELETE /api/audio/:filename - Delete audio file
//
// NOTE: uploaded audio files (server: public/audio/<uuid>.<ext>) are not tracked in any
// DB table with an owning userId - POST /upload never persists a row, it just writes the
// file to disk and returns the URL. The only place an audio file is referenced afterwards
// is inside a flow's `nodes` jsonb blob (play_audio node config's `audioUrl`), where the
// parent flow row does have a userId. As a best-effort ownership check (filenames are
// unguessable UUIDs, which is the practical mitigation), we require that the requesting
// user has at least one flow referencing this filename before allowing the delete. This
// isn't a fully authoritative ownership record, but it closes the gap for the common case
// where a file is actually in use, and every delete is logged for auditability.
router.delete("/:filename", authenticateHybrid as any, async (req, res) => {
  try {
    const { filename } = req.params;
    const userId = (req as any).userId;
    const filePath = path.join(AUDIO_DIR, filename);

    // Security: ensure filename doesn't contain path traversal
    if (filename.includes("..") || filename.includes("/")) {
      return res.status(400).json({ error: "Invalid filename" });
    }

    const [ownedFlow] = await db
      .select({ id: flows.id })
      .from(flows)
      .where(and(
        eq(flows.userId, userId),
        sql`${flows.nodes}::text LIKE ${`%${  filename  }%`}`
      ))
      .limit(1);

    if (!ownedFlow) {
      console.warn(`[AudioUpload] User ${userId} attempted to delete ${filename} with no owning flow reference - denied`);
      return res.status(403).json({ error: "You do not have permission to delete this audio file" });
    }

    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      console.log(`[AudioUpload] User ${userId} deleted: ${filename}`);
    }

    res.json({ success: true });
  } catch (error) {
    console.error("[AudioUpload] Delete error:", error);
    res.status(500).json({ error: "Failed to delete audio file" });
  }
});

export default router;
