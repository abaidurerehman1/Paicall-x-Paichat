'use strict';
/**
 * REST API Plugin - implements the `registerRestApiRoutes(app, ctx)` entry point that
 * server/routes.ts already dynamically imports from `plugins/rest-api/index.ts` (see the
 * try/catch around `importRestPlugin('plugins/rest-api/index.ts')`) and was previously
 * absent, so the plugin always logged "Not installed - skipping direct registration" and the
 * dashboard's Settings > Developer tab (client/src/components/api-keys/ApiKeysTab.tsx) never
 * had a working backend behind it.
 *
 * Scope of this implementation: API key issuance/management (create/list/regenerate/revoke)
 * at /api/user/api-keys, matching ApiKeysTab's existing contract exactly, plus marking the
 * 'rest-api' plugin as enabled so that tab becomes visible. This is what backs MCP server
 * authentication (server/mcp/*) - an MCP client authenticates with a key minted here.
 *
 * Not implemented here: a full external v1 REST API surface for calls/campaigns/contacts
 * (the `callServices` this function receives - OutboundCallService, PlivoCallService, etc. -
 * are accepted for interface compatibility but unused). That's a materially larger, separate
 * feature from what was asked for (an MCP server) and is a reasonable follow-up if the goal
 * becomes exposing a general-purpose external REST API rather than an MCP-focused one.
 */
import type { Express, Request, Response, RequestHandler } from "express";
import { db } from "../../server/db";
import { apiKeys, API_SCOPES } from "@shared/schema";
import { eq, and, desc } from "drizzle-orm";
import { generateApiKey } from "../../server/middleware/apiKeyAuth";

interface RestApiPluginContext {
  sessionAuthMiddleware: RequestHandler;
  adminAuthMiddleware: RequestHandler;
  callServices?: Record<string, any>;
}

interface AuthedRequest extends Request {
  userId?: string;
}

const VALID_SCOPES = new Set(Object.keys(API_SCOPES));

function serializeKey(key: typeof apiKeys.$inferSelect) {
  const { hashedSecret: _hashedSecret, ...safe } = key;
  return safe;
}

export function registerRestApiRoutes(app: Express, ctx: RestApiPluginContext): void {
  const auth = ctx.sessionAuthMiddleware;

  app.get("/api/user/api-keys", auth, async (req: AuthedRequest, res: Response) => {
    try {
      if (!req.userId) return res.status(401).json({ success: false, error: "Unauthorized" });

      const keys = await db.select().from(apiKeys).where(eq(apiKeys.userId, req.userId)).orderBy(desc(apiKeys.createdAt));
      res.json({ success: true, data: keys.map(serializeKey) });
    } catch (error: any) {
      console.error("[REST API Plugin] Error listing API keys:", error);
      res.status(500).json({ success: false, error: "Failed to list API keys" });
    }
  });

  app.post("/api/user/api-keys", auth, async (req: AuthedRequest, res: Response) => {
    try {
      if (!req.userId) return res.status(401).json({ success: false, error: "Unauthorized" });

      const { name, scopes, ipWhitelist } = req.body || {};

      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({ success: false, error: "name is required" });
      }
      if (!Array.isArray(scopes) || scopes.length === 0) {
        return res.status(400).json({ success: false, error: "scopes must be a non-empty array" });
      }
      const invalidScopes = scopes.filter((s: unknown) => typeof s !== "string" || !VALID_SCOPES.has(s));
      if (invalidScopes.length > 0) {
        return res.status(400).json({ success: false, error: `Invalid scope(s): ${invalidScopes.join(", ")}` });
      }
      let normalizedIpWhitelist: string[] | undefined;
      if (ipWhitelist !== undefined) {
        if (!Array.isArray(ipWhitelist) || ipWhitelist.some((ip: unknown) => typeof ip !== "string")) {
          return res.status(400).json({ success: false, error: "ipWhitelist must be an array of strings" });
        }
        normalizedIpWhitelist = ipWhitelist;
      }

      const activeCount = await db
        .select({ id: apiKeys.id })
        .from(apiKeys)
        .where(and(eq(apiKeys.userId, req.userId), eq(apiKeys.isActive, true)));
      if (activeCount.length >= 20) {
        return res.status(403).json({ success: false, error: "Maximum of 20 active API keys reached. Revoke an existing key first." });
      }

      const { fullKey, keyPrefix, hashedSecret } = await generateApiKey();

      const [created] = await db
        .insert(apiKeys)
        .values({
          userId: req.userId,
          name: name.trim(),
          keyPrefix,
          hashedSecret,
          scopes,
          ipWhitelist: normalizedIpWhitelist || [],
        })
        .returning();

      // The full key is only ever returned here, at creation time - only its bcrypt hash is
      // stored, so there is no way to recover it later if the caller doesn't save it now.
      res.status(201).json({ success: true, data: { ...serializeKey(created), key: fullKey } });
    } catch (error: any) {
      console.error("[REST API Plugin] Error creating API key:", error);
      res.status(500).json({ success: false, error: "Failed to create API key" });
    }
  });

  app.post("/api/user/api-keys/:id/regenerate", auth, async (req: AuthedRequest, res: Response) => {
    try {
      if (!req.userId) return res.status(401).json({ success: false, error: "Unauthorized" });

      const [existing] = await db
        .select()
        .from(apiKeys)
        .where(and(eq(apiKeys.id, req.params.id), eq(apiKeys.userId, req.userId)))
        .limit(1);
      if (!existing) {
        return res.status(404).json({ success: false, error: "API key not found" });
      }

      const { fullKey, keyPrefix, hashedSecret } = await generateApiKey();
      const [updated] = await db
        .update(apiKeys)
        .set({ keyPrefix, hashedSecret, isActive: true, updatedAt: new Date() })
        .where(eq(apiKeys.id, req.params.id))
        .returning();

      res.json({ success: true, data: { ...serializeKey(updated), key: fullKey } });
    } catch (error: any) {
      console.error("[REST API Plugin] Error regenerating API key:", error);
      res.status(500).json({ success: false, error: "Failed to regenerate API key" });
    }
  });

  app.delete("/api/user/api-keys/:id", auth, async (req: AuthedRequest, res: Response) => {
    try {
      if (!req.userId) return res.status(401).json({ success: false, error: "Unauthorized" });

      const [existing] = await db
        .select({ id: apiKeys.id })
        .from(apiKeys)
        .where(and(eq(apiKeys.id, req.params.id), eq(apiKeys.userId, req.userId)))
        .limit(1);
      if (!existing) {
        return res.status(404).json({ success: false, error: "API key not found" });
      }

      await db.delete(apiKeys).where(eq(apiKeys.id, req.params.id));
      res.json({ success: true });
    } catch (error: any) {
      console.error("[REST API Plugin] Error deleting API key:", error);
      res.status(500).json({ success: false, error: "Failed to delete API key" });
    }
  });
}
