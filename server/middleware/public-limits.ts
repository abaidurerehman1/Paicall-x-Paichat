/**
 * PLT-14: per-IP rate limits for public (no sign-in) endpoints that had none. Each endpoint family has its own bucket,
 * so a busy one can't use up another's. Webhooks from providers are not limited here (they are verified by
 * signature, and providers send from shared addresses); API-key endpoints have their per-key limit (apiKeyAuth).
 * The full list of public endpoints and their protection is in docs/PLT-14_AGT-01_CMP-05_INB-11_*.md.
 */
import type { NextFunction, Request, Response } from "express";
import { createRateLimiter } from "./rateLimiter";

const ipOf = (req: Request) => req.ip || req.socket.remoteAddress || "unknown";
/** Multiplies every limit below (e.g. 10 for load tests); default 1. */
const SCALE = Math.max(Number(process.env.PUBLIC_RATE_LIMIT_SCALE) || 1, 0.01);

function limiter(bucket: string, perWindow: number, windowMs = 60_000) {
  const maxRequests = Math.max(1, Math.round(perWindow * SCALE));
  return createRateLimiter({ windowMs, maxRequests, message: "Too many requests, please wait a minute", keyGenerator: (req) => `${bucket}:${ipOf(req)}` });
}

/** Only POSTs to the mount point itself (e.g. /api/chat), not every path below it. */
const postHere = (fn: ReturnType<typeof limiter>) => (req: Request, res: Response, next: NextFunction) =>
  req.method === "POST" && (req.path === "/" || req.path === "") ? fn(req, res, next) : next();

export const publicLimits = {
  /** The guest's appointment link: view, free times, cancel, reschedule. */
  appointments: limiter("appt", 60),
  /** Unsubscribe / preference centre / double opt-in confirmation. */
  messaging: limiter("prefs", 30),
  /** Lead webhook URLs (per source there is also a volume cap). */
  leadWebhooks: limiter("leadhook", 300),
  /** Anonymous chat: every message costs an AI answer. */
  chat: postHere(limiter("chat", 40)),
  chatLeads: postHere(limiter("chatlead", 10)),
  chatFeedback: postHere(limiter("chatfb", 30)),
  /** CHT-08: a visitor's photos / PDFs in the chat widget. */
  chatUploads: postHere(limiter("chatupload", 10)),
};
