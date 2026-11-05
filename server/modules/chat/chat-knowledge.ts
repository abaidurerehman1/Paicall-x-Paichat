/**
 * Chat platform (merged from PaiChat): turn text, URLs, PDFs, DOCX and images into
 * embedded knowledge chunks.
 *
 * Changes from PaiChat: URL import goes through validateWebhookUrl (no internal or
 * private addresses) and is pinned to the validated IP on every redirect hop.
 */
import fs from "fs/promises";
import path from "path";
import http from "http";
import https from "https";
import JSZip from "jszip";
import { PDFParse } from "pdf-parse";
import { pool } from "../../db";
import { validateWebhookUrl } from "../../utils/url-validator";
import { embedTexts } from "./chat-text";
import { needsOcr, ocrPdfOrImage } from "./chat-ocr";

export const CHAT_UPLOADS_DIR = process.env.CHAT_UPLOADS_DIR || path.join(process.cwd(), "uploads", "chat");

const MAX_URL_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const URL_TIMEOUT_MS = 20000;

export function chunkText(text: string, maxChunkSize = 800, overlap = 100): string[] {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const chunks: string[] = [];
  let currentChunk = "";

  for (const sentence of sentences) {
    if ((currentChunk + " " + sentence).trim().length > maxChunkSize && currentChunk.length > 0) {
      chunks.push(currentChunk.trim());
      const words = currentChunk.split(/\s+/);
      const overlapWords = words.slice(-Math.ceil(overlap / 5));
      currentChunk = overlapWords.join(" ") + " " + sentence;
    } else {
      currentChunk = currentChunk ? currentChunk + " " + sentence : sentence;
    }
  }
  if (currentChunk.trim()) chunks.push(currentChunk.trim());
  if (chunks.length === 0 && text.trim().length > 0) {
    for (let i = 0; i < text.length; i += maxChunkSize - overlap) {
      chunks.push(text.slice(i, i + maxChunkSize).trim());
    }
  }
  return chunks.filter((c) => c.length > 10);
}

/** Legacy scrape — kept only as a tiny fallback if pdf-parse fails. */
function extractPdfTextLegacy(buffer: Buffer): string {
  const content = buffer.toString("latin1");
  const textParts: string[] = [];
  const btEtRegex = /BT\s([\s\S]*?)ET/g;
  let match;
  while ((match = btEtRegex.exec(content)) !== null) {
    const textBlock = match[1];
    const tjRegex = /\(([^)]*)\)\s*Tj/g;
    let tjMatch;
    while ((tjMatch = tjRegex.exec(textBlock)) !== null) {
      textParts.push(
        tjMatch[1]
          .replace(/\\n/g, "\n")
          .replace(/\\r/g, "\r")
          .replace(/\\t/g, "\t")
          .replace(/\\\(/g, "(")
          .replace(/\\\)/g, ")")
          .replace(/\\\\/g, "\\"),
      );
    }
    const tjArrayRegex = /\[([\s\S]*?)\]\s*TJ/g;
    let tjArrMatch;
    while ((tjArrMatch = tjArrayRegex.exec(textBlock)) !== null) {
      const strRegex = /\(([^)]*)\)/g;
      let strMatch;
      while ((strMatch = strRegex.exec(tjArrMatch[1])) !== null) {
        textParts.push(strMatch[1]);
      }
    }
  }
  return textParts.join(" ").replace(/\s+/g, " ").trim();
}

async function extractTextFromPdf(buffer: Buffer): Promise<string> {
  let text = "";

  try {
    const parser = new PDFParse({ data: buffer });
    try {
      const result: any = await parser.getText();
      text = String(result?.text || "").replace(/\s+/g, " ").trim();
      if (!text && Array.isArray(result?.pages)) {
        text = result.pages
          .map((p: any) => p?.text || "")
          .join("\n")
          .replace(/\s+/g, " ")
          .trim();
      }
    } finally {
      if (typeof (parser as any).destroy === "function") {
        await (parser as any).destroy().catch(() => {});
      }
    }
  } catch (e: any) {
    console.error("[Chat] pdf-parse failed, trying legacy extractor:", e.message);
    text = extractPdfTextLegacy(buffer);
  }

  // Only OCR true image/scan PDFs when native text is missing.
  if (needsOcr(text)) {
    try {
      text = await ocrPdfOrImage(buffer, "PDF");
    } catch (ocrErr: any) {
      if (!text) throw ocrErr;
      console.error("[Chat] OCR fallback failed; keeping partial native text:", ocrErr.message);
    }
  }

  return text;
}

async function extractTextFromDocx(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const documentXml = await zip.file("word/document.xml")?.async("string");
  if (!documentXml) throw new Error("Invalid DOCX file");
  return documentXml
    .replace(/<\/w:p>/g, "\n")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n/g, "\n")
    .trim();
}

type PinnedGetResult = { status: number; location?: string; body: string };

/** GET against an already-validated IP so DNS cannot be re-pointed at an internal host. */
function pinnedGet(url: URL, resolvedIp: string): Promise<PinnedGetResult> {
  return new Promise((resolve, reject) => {
    const isHttps = url.protocol === "https:";
    const transport = isHttps ? https : http;
    const hostname = url.hostname.replace(/^\[|\]$/g, "");
    const req = transport.request(
      {
        host: resolvedIp,
        port: url.port || (isHttps ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers: {
          Host: url.host,
          "User-Agent": "Mozilla/5.0 (compatible; ChettiBot/1.0)",
          Accept: "text/html,application/xhtml+xml",
        },
        servername: isHttps ? hostname : undefined,
        timeout: URL_TIMEOUT_MS,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400) {
          res.resume();
          return resolve({ status, location: res.headers.location, body: "" });
        }
        let size = 0;
        const parts: Buffer[] = [];
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_URL_BYTES) {
            req.destroy(new Error("Page is too large to import (max 5MB)"));
            return;
          }
          parts.push(chunk);
        });
        res.on("end", () => resolve({ status, body: Buffer.concat(parts).toString("utf8") }));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("Timed out fetching URL")));
    req.on("error", reject);
    req.end();
  });
}

async function fetchPublicPage(rawUrl: string): Promise<string> {
  let current = new URL(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const check = await validateWebhookUrl(current.toString());
    if (!check.valid || !check.resolvedIp) {
      const reason = (check.error || "not allowed").replace(/^Webhook URL/, "The URL").replace(/webhook URL/g, "URL");
      throw Object.assign(new Error(`Cannot import this URL: ${reason}`), { status: 400 });
    }
    const res = await pinnedGet(current, check.resolvedIp);
    if (res.status >= 300 && res.status < 400 && res.location) {
      current = new URL(res.location, current);
      continue;
    }
    if (res.status < 200 || res.status >= 300) throw new Error(`Failed to fetch URL (${res.status})`);
    return res.body;
  }
  throw new Error("Too many redirects fetching URL");
}

export async function extractTextFromUrl(rawUrl: string): Promise<string> {
  let formatted = rawUrl.trim();
  if (!formatted.startsWith("http://") && !formatted.startsWith("https://")) {
    formatted = `https://${formatted}`;
  }
  const html = await fetchPublicPage(formatted);
  return html
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export type ProcessKnowledgeInput = {
  knowledgeId: string;
  userId: string;
  type: "text" | "file" | "url" | "document";
  content?: string;
  url?: string;
};

export async function processKnowledge({ knowledgeId, userId, type, content, url }: ProcessKnowledgeInput) {
  await pool.query(`UPDATE chat_knowledge_base SET status = 'processing' WHERE id = $1 AND user_id = $2`, [
    knowledgeId,
    userId,
  ]);

  try {
    let textContent = "";
    const { rows } = await pool.query(
      `SELECT file_url, file_type FROM chat_knowledge_base WHERE id = $1 AND user_id = $2`,
      [knowledgeId, userId],
    );
    const entry = rows[0];
    if (!entry) throw new Error("Knowledge entry not found");

    if (type === "text" || type === "file") {
      textContent = content || "";
    } else if (type === "url") {
      textContent = await extractTextFromUrl(url || entry.file_url);
    } else if (type === "document") {
      if (!entry.file_url) throw new Error("No file path for document");
      const fullPath = path.join(CHAT_UPLOADS_DIR, path.basename(entry.file_url));
      const buffer = await fs.readFile(fullPath);
      const fileType = (entry.file_type || "").toUpperCase();
      if (fileType === "PDF") textContent = await extractTextFromPdf(buffer);
      else if (fileType === "DOCX" || fileType === "DOC") textContent = await extractTextFromDocx(buffer);
      else if (["PNG", "JPG", "JPEG", "WEBP", "GIF", "IMAGE"].includes(fileType)) {
        textContent = await ocrPdfOrImage(buffer, fileType);
      } else textContent = buffer.toString("utf8");
    } else {
      throw new Error(`Unknown process type: ${type}`);
    }

    if (!textContent.trim()) throw new Error("No content could be extracted");

    const chunks = chunkText(textContent);
    if (!chunks.length) throw new Error("No usable chunks");

    const embeddings = await embedTexts(chunks);
    if (embeddings.length !== chunks.length) throw new Error("Embedding count mismatch");

    // Swap old chunks for new ones atomically so a failed re-train never leaves the
    // document with no chunks at all.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`DELETE FROM chat_knowledge_chunks WHERE knowledge_id = $1`, [knowledgeId]);
      for (let i = 0; i < chunks.length; i++) {
        await client.query(
          `INSERT INTO chat_knowledge_chunks (knowledge_id, user_id, content, chunk_index, token_count, embedding)
           VALUES ($1, $2, $3, $4, $5, $6::vector)`,
          [
            knowledgeId,
            userId,
            chunks[i],
            i,
            Math.ceil(chunks[i].split(/\s+/).length * 1.3),
            `[${embeddings[i].join(",")}]`,
          ],
        );
      }
      await client.query(
        `UPDATE chat_knowledge_base SET status = 'ready', source_content = $1, updated_at = now() WHERE id = $2`,
        [textContent.slice(0, 50000), knowledgeId],
      );
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }

    return { success: true, chunks_created: chunks.length, total_characters: textContent.length };
  } catch (e) {
    await pool.query(`UPDATE chat_knowledge_base SET status = 'failed' WHERE id = $1`, [knowledgeId]);
    throw e;
  }
}
