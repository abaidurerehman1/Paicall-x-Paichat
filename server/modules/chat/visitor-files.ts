/**
 * CHT-08: photos and PDFs a website visitor sends in the chat widget.
 *
 *   POST /api/chat/uploads?chatbot_id&session_id   (public; the chatbot must be public with uploads on)
 *        → the file is stored privately for the chatbot's account (data/chat-uploads, outside the web root) after its
 *          first bytes prove it is a JPEG, PNG, WebP or PDF; the visitor gets a signed token for it.
 *   The visitor's next message carries the token(s): the files become that message's attachments and reach the
 *   conversation in the inbox (and the AI is told a file was sent). A token only works for the same chatbot and
 *   session, within a day.
 *   GET /api/conversations/chat-files/:fileId    (signed in) the file, for the account whose conversation holds it.
 */
import crypto from "crypto";
import fs from "fs";
import type { NextFunction, Request, Response } from "express";
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { privateFiles, FileError, type StoredFile } from "../../files/private-files";
import { derivedSecret, safeEqual } from "../../integrations/crypto";
import { sniffMime, widgetOf } from "@shared/chat-widget";

export const visitorFiles = privateFiles("chat-uploads", "CHAT_VISITOR_FILES_DIR");

const ID = /^[0-9a-f-]{36}$/i;
const SESSION = /^[A-Za-z0-9_:-]{4,120}$/;
const TOKEN_TTL_MS = 24 * 3600_000;
export const MAX_FILES_PER_MESSAGE = 4;

export interface ChatAttachment { type: "image" | "file"; url: string; name: string; mimeType: string; size: number }

const sign = (payload: string) => derivedSecret("chat-visitor-file", payload);

function tokenFor(chatbotId: string, sessionId: string, f: StoredFile) {
  const payload = Buffer.from(JSON.stringify({ c: chatbotId, s: sessionId, f: { id: f.id, n: f.name, m: f.mime, z: f.size }, t: Date.now() })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/** The files behind a message's tokens (only this chatbot's and session's, not expired; others are ignored). */
export function filesFromTokens(chatbotId: string, sessionId: string | null, tokens: unknown): ChatAttachment[] {
  if (!sessionId || !Array.isArray(tokens)) return [];
  const out: ChatAttachment[] = [];
  for (const t of tokens.slice(0, MAX_FILES_PER_MESSAGE)) {
    const [payload, sig] = String(t ?? "").split(".");
    if (!payload || !sig || !safeEqual(sig, sign(payload))) continue;
    let v: any;
    try { v = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { continue; }
    if (v?.c !== chatbotId || v?.s !== sessionId || !ID.test(v?.f?.id ?? "") || Date.now() - Number(v.t) > TOKEN_TTL_MS) continue;
    out.push({ type: String(v.f.m).startsWith("image/") ? "image" : "file", url: `/api/conversations/chat-files/${v.f.id}`, name: String(v.f.n).slice(0, 120), mimeType: String(v.f.m), size: Number(v.f.z) || 0 });
  }
  return out;
}

/** Before the upload: the chatbot takes files from this session (sets req.userId to its account for the store). */
async function allowUpload(req: Request & { userId?: string }) {
  const chatbotId = String(req.query.chatbot_id ?? "");
  const sessionId = String(req.query.session_id ?? "");
  if (!ID.test(chatbotId) || !SESSION.test(sessionId)) throw new FileError(400, "chatbot_id and session_id are required");
  const { rows } = await utcQuery(pool,
    `SELECT c.user_id, c.status, s.is_public, s.widget FROM chat_chatbots c LEFT JOIN chat_chatbot_settings s ON s.chatbot_id = c.id WHERE c.id = $1`, [chatbotId]);
  const bot = rows[0];
  if (!bot || bot.status === false) throw new FileError(404, "Chatbot not found");
  if (bot.is_public === false) throw new FileError(403, "This chatbot is not public");
  if (!widgetOf(bot.widget).uploads.enabled) throw new FileError(403, "This chat doesn't accept files");
  req.userId = bot.user_id;
}

/** POST /api/chat/uploads: checks, stores, verifies the content, answers with the token. */
export function uploadRoute() {
  const pre = async (req: Request & { userId?: string }, res: Response, next: NextFunction) => {
    try { await allowUpload(req); next(); } catch (e: any) { res.status(e?.status ?? 500).json({ success: false, error: e?.message ?? "Upload refused" }); }
  };
  const done = async (req: Request & { userId?: string; file?: Express.Multer.File }, res: Response) => {
    const file = req.file;
    try {
      const stored = visitorFiles.describe(file);
      // The claimed type must be what the file really is (a renamed script is refused).
      const fd = await fs.promises.open(file!.path, "r");
      const head = Buffer.alloc(16);
      try { await fd.read(head, 0, 16, 0); } finally { await fd.close(); }
      if (sniffMime(head) !== stored.mime) {
        visitorFiles.discardUpload(file);
        return res.status(400).json({ success: false, error: "That file isn't a real photo or PDF" });
      }
      const chatbotId = String(req.query.chatbot_id), sessionId = String(req.query.session_id);
      res.status(201).json({ success: true, file: { name: stored.name, mime: stored.mime, size: stored.size, token: tokenFor(chatbotId, sessionId, stored) } });
    } catch (e: any) {
      visitorFiles.discardUpload(file);
      res.status(e?.status ?? 500).json({ success: false, error: e?.message ?? "The file could not be uploaded" });
    }
  };
  return [pre, visitorFiles.receive(async () => {}), done] as const;
}

/** GET /api/conversations/chat-files/:fileId — only for the account whose conversation has it. */
export async function sendChatFile(req: Request & { userId?: string }, res: Response) {
  const id = String(req.params.fileId ?? "");
  if (!req.userId) return res.status(401).json({ error: "Authentication required" });
  if (!ID.test(id)) return res.status(404).json({ error: "File not found" });
  const url = `/api/conversations/chat-files/${id}`;
  const { rows } = await utcQuery(pool,
    `SELECT a FROM conversation_messages m, jsonb_array_elements(m.attachments) a
     WHERE m.user_id = $1 AND m.attachments @> $2::jsonb AND a ->> 'url' = $3 LIMIT 1`,
    [req.userId, JSON.stringify([{ url }]), url]);
  const a = rows[0]?.a;
  if (!a) return res.status(404).json({ error: "File not found" });
  try {
    visitorFiles.send(req.userId, { id, name: a.name, mime: a.mimeType, size: a.size, uploadedAt: "" }, res);
  } catch (e: any) {
    res.status(e?.status ?? 404).json({ error: e?.message ?? "File not found" });
  }
}
