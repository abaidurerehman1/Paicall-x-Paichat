"use strict";
/**
 * Mounts the MCP (Model Context Protocol) HTTP endpoint at /mcp, implementing the
 * Streamable HTTP transport (stateful mode: one McpServer + transport pair per session,
 * looked up by the 'mcp-session-id' header on every request after the first).
 *
 * Every request - including the initial one that creates a session - must carry a valid API
 * key (see server/middleware/apiKeyAuth.ts); tool-level scope checks happen inside each tool
 * handler in server/mcp/tools/*.ts against the scopes that key was issued with.
 */
import { Express, Response } from "express";
import { randomUUID } from "crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { requireApiKeyScope, ApiKeyAuthRequest } from "../middleware/apiKeyAuth";
import { createSessionMcpServer } from "./server";
import { McpAuthContext } from "./context";
import { logger } from "../utils/logger";

interface McpSession {
  transport: StreamableHTTPServerTransport;
  userId: string;
  apiKeyId: string;
  lastActivityAt: number;
}

const sessions = new Map<string, McpSession>();

const MCP_SESSION_HEADER = "mcp-session-id";

// Sessions are only removed via onsessionclosed, which fires on an explicit DELETE. A
// client that disconnects abnormally (crash, network drop) without sending DELETE would
// otherwise leave its session entry - and the McpServer/transport it holds - in memory
// forever. Periodically sweep for sessions that have been idle too long and evict them.
const SESSION_IDLE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const SESSION_CLEANUP_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

let cleanupIntervalStarted = false;

/**
 * Evicts every session idle longer than SESSION_IDLE_TTL_MS. Exported (not just used by the
 * setInterval below) so tests can trigger a sweep deterministically instead of needing to
 * fake/advance real timers across a live HTTP connection.
 */
export async function sweepIdleSessions(now: number = Date.now()): Promise<string[]> {
  const evicted: string[] = [];
  for (const [sessionId, session] of sessions) {
    if (now - session.lastActivityAt > SESSION_IDLE_TTL_MS) {
      logger.info(`MCP session idle timeout, evicting`, { sessionId, userId: session.userId }, "MCP");
      // transport.close() triggers the SDK's onclose handling, which invokes
      // onsessionclosed and removes the Map entry - mirroring the explicit-DELETE path.
      try {
        await session.transport.close();
      } catch (error: any) {
        logger.error("Error closing idle MCP session", error, "MCP");
      }
      sessions.delete(sessionId);
      evicted.push(sessionId);
    }
  }
  return evicted;
}

function startSessionCleanupInterval(): void {
  // Guard against starting a second interval if registerMcpRoutes is ever called more than
  // once against the same module instance (e.g. multiple Express apps in one process) -
  // sessions is shared module state, so a duplicate interval would double-run every sweep.
  if (cleanupIntervalStarted) return;
  cleanupIntervalStarted = true;
  const interval = setInterval(() => {
    sweepIdleSessions().catch((error) => logger.error("Error during MCP session cleanup sweep", error, "MCP"));
  }, SESSION_CLEANUP_INTERVAL_MS);
  interval.unref();
}

/** Test-only hooks. Not used by production code paths. */
export const __testOnly = {
  sessionCount: () => sessions.size,
  hasSession: (sessionId: string) => sessions.has(sessionId),
  backdateSessionActivity: (sessionId: string, ageMs: number) => {
    const session = sessions.get(sessionId);
    if (session) session.lastActivityAt = Date.now() - ageMs;
  },
  clearAllSessions: () => sessions.clear(),
};

function sendJsonRpcError(res: Response, status: number, message: string): void {
  res.status(status).json({
    jsonrpc: "2.0",
    error: { code: -32000, message },
    id: null,
  });
}

/**
 * Looks up the session for this request's mcp-session-id header and verifies it belongs to
 * the authenticated API key - both the user AND the specific key, since two keys on the same
 * account can carry different scopes and a session's tools are bound to whichever key's
 * scopes were in effect when the session was created.
 */
function resolveSession(req: ApiKeyAuthRequest, res: Response): McpSession | null {
  const rawHeader = req.headers[MCP_SESSION_HEADER];
  if (Array.isArray(rawHeader)) {
    sendJsonRpcError(res, 400, "mcp-session-id header must not be repeated.");
    return null;
  }
  const sessionId = rawHeader;
  const session = sessionId ? sessions.get(sessionId) : undefined;
  if (!session) {
    sendJsonRpcError(res, 404, "Session not found or expired. Reconnect to start a new session.");
    return null;
  }
  if (session.userId !== req.userId || session.apiKeyId !== req.apiKeyId) {
    sendJsonRpcError(res, 403, "This session belongs to a different API key.");
    return null;
  }
  session.lastActivityAt = Date.now();
  return session;
}

export function registerMcpRoutes(app: Express): void {
  // No specific scope required at the transport layer - each tool checks its own scope
  // against the key, so a key with only e.g. campaigns:read can still open a session and
  // see (but not successfully call) agent-write tools, matching how MCP clients expect
  // tool listing to work regardless of whether every tool is ultimately callable.
  const mcpAuth = requireApiKeyScope();

  startSessionCleanupInterval();

  app.post("/mcp", mcpAuth, async (req: ApiKeyAuthRequest, res: Response) => {
    try {
      const rawHeader = req.headers[MCP_SESSION_HEADER];
      if (Array.isArray(rawHeader)) {
        return sendJsonRpcError(res, 400, "mcp-session-id header must not be repeated.");
      }

      if (rawHeader) {
        const session = resolveSession(req, res);
        if (!session) return; // resolveSession already sent the error response
        await session.transport.handleRequest(req, res, req.body);
        return;
      }

      // No session id: this must be an 'initialize' request starting a new session.
      const ctx: McpAuthContext = {
        userId: req.userId!,
        role: req.userRole || "user",
        apiKeyId: req.apiKeyId!,
        scopes: req.apiKeyScopes || [],
      };

      const server = createSessionMcpServer(ctx);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (newSessionId) => {
          sessions.set(newSessionId, { transport, userId: ctx.userId, apiKeyId: ctx.apiKeyId, lastActivityAt: Date.now() });
          logger.info(`MCP session started`, { sessionId: newSessionId, userId: ctx.userId }, "MCP");
        },
        onsessionclosed: (closedSessionId) => {
          sessions.delete(closedSessionId);
          logger.info(`MCP session closed`, { sessionId: closedSessionId }, "MCP");
        },
      });

      // IMPORTANT: do not call transport.close() from res.on('close') here - Node fires
      // 'close' as soon as this response finishes sending (not only on abrupt disconnect),
      // which happens in the same tick as the initialize response itself. Closing the
      // transport that early marks it permanently _closed, so every subsequent request on
      // this session (including the client's own cleanup DELETE) would 404 forever - the
      // session becomes unusable right after the handshake and its Map entry unreachable to
      // clean up. transport.onclose (set by the SDK, invoked from its own DELETE handling)
      // is the correct hook for "this session ended" - it already calls onsessionclosed
      // above, which removes the Map entry. No separate wiring needed here.

      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error: any) {
      logger.error("MCP request handling error", error, "MCP");
      if (!res.headersSent) {
        sendJsonRpcError(res, 500, "Internal server error handling MCP request");
      }
    }
  });

  app.get("/mcp", mcpAuth, async (req: ApiKeyAuthRequest, res: Response) => {
    try {
      const session = resolveSession(req, res);
      if (!session) return;
      await session.transport.handleRequest(req, res);
    } catch (error: any) {
      logger.error("MCP GET request handling error", error, "MCP");
      if (!res.headersSent) {
        sendJsonRpcError(res, 500, "Internal server error handling MCP request");
      }
    }
  });

  app.delete("/mcp", mcpAuth, async (req: ApiKeyAuthRequest, res: Response) => {
    try {
      const session = resolveSession(req, res);
      if (!session) return;
      await session.transport.handleRequest(req, res);
    } catch (error: any) {
      logger.error("MCP DELETE request handling error", error, "MCP");
      if (!res.headersSent) {
        sendJsonRpcError(res, 500, "Internal server error handling MCP request");
      }
    }
  });
}
