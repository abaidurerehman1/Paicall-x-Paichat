"use strict";
/**
 * API key authentication - the missing implementation for the apiKeys/apiAuditLogs/
 * apiRateLimits schema in shared/schema.ts (the "REST API Plugin" tables were defined but
 * never wired up to any middleware or route before this).
 *
 * Key format: `agl_<8-char prefix>_<40-char secret>`. The prefix is stored in plaintext for
 * fast lookup; the secret is only ever stored as a bcrypt hash (never persisted or logged in
 * full after creation) and compared with bcrypt.compare on every request.
 */
import { Response, NextFunction } from "express";
import bcrypt from "bcrypt";
import crypto from "crypto";
import { AuthRequest } from "./auth";
import { db } from "../db";
import { apiKeys, apiAuditLogs, apiRateLimits, users, type ApiScope } from "@shared/schema";
import { eq, and, sql } from "drizzle-orm";
import { logger } from "../utils/logger";

export const API_KEY_PREFIX_TAG = "agl";

export interface ApiKeyAuthRequest extends AuthRequest {
  apiKeyId?: string;
  apiKeyScopes?: string[];
}

interface GeneratedKey {
  fullKey: string;
  keyPrefix: string;
  hashedSecret: string;
}

/** Generates a new API key. The full key is returned once and never recoverable afterward - only its bcrypt hash is stored. */
export async function generateApiKey(): Promise<GeneratedKey> {
  const prefix = crypto.randomBytes(6).toString("hex").slice(0, 8);
  const secret = crypto.randomBytes(30).toString("hex");
  const fullKey = `${API_KEY_PREFIX_TAG}_${prefix}_${secret}`;
  const hashedSecret = await bcrypt.hash(secret, 10);
  return { fullKey, keyPrefix: prefix, hashedSecret };
}

function parseApiKey(fullKey: string): { keyPrefix: string; secret: string } | null {
  const parts = fullKey.split("_");
  if (parts.length !== 3 || parts[0] !== API_KEY_PREFIX_TAG) {
    return null;
  }
  const [, keyPrefix, secret] = parts;
  if (!keyPrefix || !secret) return null;
  return { keyPrefix, secret };
}

/**
 * Fixed-window rate limit backed by the apiRateLimits table (not the in-memory limiter used
 * elsewhere) so it's correct across multiple server instances and persists each key's own
 * configured rateLimit/rateLimitWindow rather than a single global config. Note this is a
 * tumbling/fixed window, not a sliding one: a client can burst up to `rateLimit` requests
 * just before a window boundary and another full `rateLimit` burst just after, i.e. up to
 * ~2x the configured rate across a short span straddling the boundary. Acceptable for a
 * coarse abuse guardrail; a true sliding window would need a different data structure
 * (e.g. a rolling log or token bucket) if that gap ever needs closing.
 */
async function checkAndIncrementRateLimit(apiKeyId: string, rateLimit: number, rateLimitWindowSeconds: number): Promise<boolean> {
  const windowMs = rateLimitWindowSeconds * 1000;
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);

  // apiRateLimits has no unique constraint on (apiKeyId, windowStart) to upsert against, so
  // the select-then-insert-or-update sequence below is wrapped in a transaction serialized by
  // pg_advisory_xact_lock keyed on (apiKeyId, windowStart) - two concurrent requests for the
  // same key in the same window queue on the lock instead of both reading "no row yet" and
  // each inserting their own row (which would under-count the window). Same pattern already
  // used for the widget concurrent-call-limit check elsewhere in this codebase.
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${apiKeyId} || ${windowStart.toISOString()}))`);

    const [existing] = await tx
      .select()
      .from(apiRateLimits)
      .where(and(eq(apiRateLimits.apiKeyId, apiKeyId), eq(apiRateLimits.windowStart, windowStart)))
      .limit(1);

    if (!existing) {
      await tx.insert(apiRateLimits).values({ apiKeyId, windowStart, requestCount: 1 });
      return true;
    }

    if (existing.requestCount >= rateLimit) {
      return false;
    }

    await tx
      .update(apiRateLimits)
      .set({ requestCount: existing.requestCount + 1 })
      .where(eq(apiRateLimits.id, existing.id));
    return true;
  });
}

function logAuditEntry(params: {
  userId: string;
  apiKeyId: string;
  req: AuthRequest;
  statusCode: number;
  responseTimeMs: number;
  errorMessage?: string;
}): void {
  const { userId, apiKeyId, req, statusCode, responseTimeMs, errorMessage } = params;
  db.insert(apiAuditLogs)
    .values({
      userId,
      apiKeyId,
      method: req.method,
      endpoint: req.baseUrl + req.path,
      path: req.originalUrl,
      requestBody: null, // MCP tool-call bodies may contain arbitrary user data; omitted from the audit trail rather than attempting to sanitize per-tool
      queryParams: Object.keys(req.query || {}).length > 0 ? req.query : null,
      statusCode,
      responseTime: responseTimeMs,
      errorMessage: errorMessage || null,
      ipAddress: req.ip || null,
      userAgent: req.headers["user-agent"] || null,
      requestId: crypto.randomUUID(),
    })
    .catch((err) => logger.error("Failed to write API audit log", err, "ApiKeyAuth"));
}

/**
 * Validates an API key from the Authorization header and requires it to carry at least one
 * of the given scopes (or the 'admin' scope, which implies all). Sets req.userId/req.userRole
 * (same shape authenticateToken sets) plus req.apiKeyId/req.apiKeyScopes for downstream use.
 */
export function requireApiKeyScope(...requiredScopes: ApiScope[]) {
  return async (req: ApiKeyAuthRequest, res: Response, next: NextFunction) => {
    try {
      await handleApiKeyAuth(req, res, next, requiredScopes);
    } catch (err: any) {
      // Express 4 does not forward a rejected async middleware to the error-handling
      // middleware chain on its own - an uncaught throw here (e.g. the DB being
      // unreachable) would otherwise drop the connection with no HTTP response at all
      // instead of a clean error, exactly as every route handler in this codebase already
      // guards against with its own try/catch. Internal detail stays server-side.
      logger.error("Unexpected error in API key auth", err, "ApiKeyAuth");
      if (!res.headersSent) {
        res.status(500).json({ error: "Internal server error during authentication" });
      }
    }
  };
}

async function handleApiKeyAuth(req: ApiKeyAuthRequest, res: Response, next: NextFunction, requiredScopes: ApiScope[]): Promise<Response | void> {
    const startedAt = Date.now();
    const authHeader = req.headers["authorization"];
    const fullKey = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : (req.headers["x-api-key"] as string | undefined);

    if (!fullKey) {
      return res.status(401).json({ error: "Missing API key. Pass it as 'Authorization: Bearer <key>' or an 'x-api-key' header." });
    }

    const parsed = parseApiKey(fullKey);
    if (!parsed) {
      return res.status(401).json({ error: "Malformed API key" });
    }

    const [key] = await db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.keyPrefix, parsed.keyPrefix))
      .limit(1);

    if (!key) {
      return res.status(401).json({ error: "Invalid API key" });
    }

    const secretMatches = await bcrypt.compare(parsed.secret, key.hashedSecret);
    if (!secretMatches) {
      return res.status(401).json({ error: "Invalid API key" });
    }

    if (!key.isActive) {
      return res.status(401).json({ error: "This API key has been revoked" });
    }

    if (key.expiresAt && new Date(key.expiresAt) < new Date()) {
      return res.status(401).json({ error: "This API key has expired" });
    }

    if (key.ipWhitelist && key.ipWhitelist.length > 0 && req.ip && !key.ipWhitelist.includes(req.ip)) {
      return res.status(403).json({ error: "This IP address is not allowed to use this API key" });
    }

    const hasRequiredScope =
      requiredScopes.length === 0 ||
      key.scopes.includes("admin") ||
      requiredScopes.some((scope) => key.scopes.includes(scope));

    if (!hasRequiredScope) {
      return res.status(403).json({ error: `This API key is missing a required scope: ${requiredScopes.join(" or ")}` });
    }

    const withinRateLimit = await checkAndIncrementRateLimit(key.id, key.rateLimit, key.rateLimitWindow);
    if (!withinRateLimit) {
      return res.status(429).json({ error: `Rate limit exceeded (${key.rateLimit} requests per ${key.rateLimitWindow}s)` });
    }

    const [user] = await db.select({ id: users.id, role: users.role }).from(users).where(eq(users.id, key.userId)).limit(1);
    if (!user) {
      return res.status(401).json({ error: "The user that owns this API key no longer exists" });
    }

    req.userId = user.id;
    req.userRole = user.role;
    req.apiKeyId = key.id;
    req.apiKeyScopes = key.scopes;

    // Fire-and-forget: usage stats and audit trail must never block or fail the request itself.
    // totalRequests is incremented atomically in SQL (not `key.totalRequests + 1` computed
    // from the value read earlier in this request) so concurrent requests on the same key
    // can't race and undercount it.
    db.update(apiKeys)
      .set({ lastUsedAt: new Date(), lastUsedIp: req.ip || null, totalRequests: sql`${apiKeys.totalRequests} + 1` })
      .where(eq(apiKeys.id, key.id))
      .catch((err) => logger.error("Failed to update API key usage stats", err, "ApiKeyAuth"));

    res.on("finish", () => {
      logAuditEntry({
        userId: user.id,
        apiKeyId: key.id,
        req,
        statusCode: res.statusCode,
        responseTimeMs: Date.now() - startedAt,
      });
    });

    next();
}
