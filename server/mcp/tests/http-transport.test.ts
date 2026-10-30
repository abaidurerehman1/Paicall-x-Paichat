/**
 * Real HTTP transport tests: an actual Express app with server/mcp/routes.ts mounted,
 * listening on a real ephemeral port, driven by the real MCP SDK Client over
 * StreamableHTTPClientTransport (genuine HTTP requests, not InMemoryTransport). This is the
 * layer server/mcp/tests/protocol.test.ts does NOT exercise (it connects the SDK's McpServer
 * directly to an in-memory client, bypassing routes.ts's Express handlers, the sessions Map,
 * and the transport lifecycle entirely) - and it's exactly where a Critical bug was found and
 * fixed: routes.ts used to call transport.close() from res.on('close'), which Node fires as
 * soon as the initialize response finishes sending, permanently closing the transport before
 * the client could ever send a second request. Every test below sends at least two requests
 * over the same session specifically to catch a regression of that bug.
 *
 * apiKeyAuth is mocked (not storage/db) so these tests don't need a live Postgres - they still
 * exercise the real Express routing, the real sessions Map, and the real SDK transport/session
 * lifecycle, which is the part that broke.
 */
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import express from "express";
import type { Server } from "http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const testAuth = vi.hoisted(() => ({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: ["agents:read"] }));

vi.mock("../../middleware/apiKeyAuth", () => ({
  requireApiKeyScope: () => (req: any, res: any, next: any) => {
    if (req.headers["x-test-no-auth"]) {
      return res.status(401).json({ error: "Missing API key" });
    }
    req.userId = req.headers["x-test-user-id"] || testAuth.userId;
    req.userRole = testAuth.role;
    req.apiKeyId = req.headers["x-test-api-key-id"] || testAuth.apiKeyId;
    req.apiKeyScopes = testAuth.scopes;
    next();
  },
}));

vi.mock("../../storage", () => ({ storage: { getUserAgents: vi.fn(async () => []) } }));
vi.mock("../../storage/crm-storage", () => ({ CRMStorage: {} }));
vi.mock("../../db", () => ({ db: { select: () => ({ from: () => ({ where: () => Promise.resolve([]) }) }) } }));
vi.mock("../internal-api-client", () => ({ callInternalApi: vi.fn(async () => ({ ok: true, status: 200, data: {} })) }));

// PLT-07: these tests cover tool behaviour; approval rules are tested in approvals-guard.test.ts.
vi.mock("../../approvals/service", () => ({
  checkAction: vi.fn(async () => ({ decision: "allow", mode: "autonomous", reason: "test", policyId: null, scope: "default" })),
  audit: vi.fn(async () => {}),
  createRequest: vi.fn(),
  guard: vi.fn(),
  getRequest: vi.fn(),
  ApprovalError: class extends Error {},
}));

const { registerMcpRoutes, sweepIdleSessions, __testOnly } = await import("../routes");

let server: Server;
let baseUrl: URL;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  registerMcpRoutes(app);
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = new URL(`http://127.0.0.1:${port}/mcp`);
});

afterAll(async () => {
  // The StreamableHTTP client keeps a standalone GET/SSE stream open for server-initiated
  // messages; closeAllConnections forcibly ends any left open by a test instead of letting
  // server.close() hang waiting for keep-alive sockets to drain on their own.
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const openTransports: StreamableHTTPClientTransport[] = [];

afterEach(async () => {
  await Promise.all(openTransports.splice(0).map((t) => t.close().catch(() => {})));
});

async function connect(headers: Record<string, string> = {}): Promise<{ client: Client; transport: StreamableHTTPClientTransport }> {
  const transport = new StreamableHTTPClientTransport(baseUrl, { requestInit: { headers } });
  openTransports.push(transport);
  const client = new Client({ name: "http-test-client", version: "1.0.0" });
  await client.connect(transport);
  return { client, transport };
}

describe("MCP over real HTTP: session survives past the initialize response", () => {
  it("a session can handle a second request after initialize (regression test for the premature-close bug)", async () => {
    const { client } = await connect();
    // If routes.ts regresses to closing the transport in res.on('close'), this second call
    // fails with a 404 "Session not found" because the transport is already marked closed.
    const { tools } = await client.listTools();
    expect(Array.isArray(tools)).toBe(true);
  });

  it("a session survives three consecutive requests, not just two", async () => {
    const { client } = await connect();
    await client.listTools();
    await client.listResources();
    const { prompts } = await client.listPrompts();
    expect(Array.isArray(prompts)).toBe(true);
  });

  it("a real tool call works over the same session after listing tools first", async () => {
    const { client } = await connect();
    await client.listTools();
    const result = await client.callTool({ name: "list_agents", arguments: {} });
    expect(result.isError).toBeFalsy();
  });
});

describe("MCP over real HTTP: session ownership and lifecycle", () => {
  it("rejects a session request from a different apiKeyId on the same user (not just a different userId)", async () => {
    const { client: ownerClient, transport } = await connect({ "x-test-api-key-id": "key-owner" });
    await ownerClient.listTools();
    const sessionId = transport.sessionId!;

    // A second request presenting a *different* apiKeyId for the same userId, reusing the
    // first session's id, must be rejected - a session's tool scopes are bound to whichever
    // key created it. Raw fetch, not the Client SDK: the SDK transparently retries/reconnects
    // on some failures, which would mask the literal server response this test is checking.
    const response = await fetch(baseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "mcp-session-id": sessionId,
        "x-test-api-key-id": "key-different",
      },
      body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 42 }),
    });
    expect(response.status).toBe(403);
  });

  it("DELETE terminates the session, and the session id is rejected with 404 afterward", async () => {
    // Uses raw fetch rather than the Client SDK for the reuse attempt: StreamableHTTPClientTransport
    // transparently retries/reconnects on some failures, which would mask what the server
    // actually returned - the point of this test is the server-side session lifecycle, so
    // assert on the literal HTTP response.
    const { client, transport } = await connect();
    await client.listTools();
    const sessionId = transport.sessionId!;
    expect(sessionId).toBeTruthy();

    const deleteResponse = await fetch(baseUrl, { method: "DELETE", headers: { "mcp-session-id": sessionId } });
    expect(deleteResponse.status).toBe(200);

    const reuseResponse = await fetch(baseUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 99 }),
    });
    expect(reuseResponse.status).toBe(404);
  });

  it("an unauthenticated request is rejected before any session is created", async () => {
    const response = await fetch(baseUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-no-auth": "1" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "initialize", id: 1 }),
    });
    expect(response.status).toBe(401);
  });
});

describe("MCP over real HTTP: idle session cleanup", () => {
  it("does not evict a freshly-created, active session", async () => {
    const { transport } = await connect();
    const sessionId = transport.sessionId!;
    expect(__testOnly.hasSession(sessionId)).toBe(true);

    const evicted = await sweepIdleSessions();
    expect(evicted).not.toContain(sessionId);
    expect(__testOnly.hasSession(sessionId)).toBe(true);
  });

  it("evicts a session idle longer than the 30-minute TTL, and it becomes unusable afterward", async () => {
    const { transport } = await connect();
    const sessionId = transport.sessionId!;
    expect(__testOnly.hasSession(sessionId)).toBe(true);

    __testOnly.backdateSessionActivity(sessionId, 31 * 60 * 1000);
    const evicted = await sweepIdleSessions();
    expect(evicted).toContain(sessionId);
    expect(__testOnly.hasSession(sessionId)).toBe(false);

    const reuseResponse = await fetch(baseUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "mcp-session-id": sessionId },
      body: JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: 1 }),
    });
    expect(reuseResponse.status).toBe(404);
  });

  it("does not evict a session idle for less than the 30-minute TTL", async () => {
    const { transport } = await connect();
    const sessionId = transport.sessionId!;
    __testOnly.backdateSessionActivity(sessionId, 29 * 60 * 1000);

    const evicted = await sweepIdleSessions();
    expect(evicted).not.toContain(sessionId);
    expect(__testOnly.hasSession(sessionId)).toBe(true);
  });

  it("a request on a session resets its idle clock, so an active session survives past what would otherwise be the TTL", async () => {
    const { client, transport } = await connect();
    const sessionId = transport.sessionId!;
    __testOnly.backdateSessionActivity(sessionId, 29 * 60 * 1000);
    await client.listTools();

    const evicted = await sweepIdleSessions(Date.now() + 2 * 60 * 1000);
    expect(evicted).not.toContain(sessionId);
    expect(__testOnly.hasSession(sessionId)).toBe(true);
  });
});
