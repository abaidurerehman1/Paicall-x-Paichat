/**
 * Protocol + authorization tests: a real MCP Client talks to a real McpServer instance
 * (server/mcp/server.ts, unmodified) over an in-memory transport - genuine JSON-RPC
 * initialize/tools-list/tool-call/resources-list/prompts-list round trips, not mocked
 * protocol behavior. Only the data layer (storage, CRMStorage, db, the internal REST-API
 * loopback client) is stubbed, since no live Postgres is available in this environment -
 * every assertion here is about real MCP protocol correctness and real authorization logic
 * (scope checks, cross-user ownership checks), not about what a mock was told to return.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const fixtures = vi.hoisted(() => ({
  agents: [
    { id: "agent-1", userId: "user-1", name: "User 1's Agent", type: "incoming", telephonyProvider: "twilio", createdAt: new Date("2026-01-01") },
    { id: "agent-2", userId: "user-2", name: "User 2's Agent", type: "incoming", telephonyProvider: "twilio", createdAt: new Date("2026-01-02") },
  ],
  campaigns: [{ id: "campaign-1", userId: "user-1", name: "Campaign One", status: "pending", agentId: "agent-1", totalContacts: 0, createdAt: new Date("2026-01-01") }],
  user1: { id: "user-1", credits: 500, planType: "pro", planExpiresAt: null, role: "user" },
  leads: Array.from({ length: 5 }, (_, i) => ({
    id: `lead-${i + 1}`,
    userId: "user-1",
    firstName: `Lead${i + 1}`,
    lastName: "Test",
    phone: `+1555000${i + 1}`,
    email: null,
    stage: i < 2 ? "new" : "qualified",
    leadScore: null,
    aiCategory: null,
    createdAt: new Date("2026-01-01"),
  })),
}));

function filterFixtureLeads(userId: string, filters?: { stage?: string; search?: string }) {
  return fixtures.leads.filter((l) => l.userId === userId && (!filters?.stage || l.stage === filters.stage));
}

vi.mock("../../storage", () => ({
  storage: {
    getUserAgents: vi.fn(async (userId: string) => fixtures.agents.filter((a) => a.userId === userId)),
    getAgent: vi.fn(async (id: string) => fixtures.agents.find((a) => a.id === id)),
    getUserCampaigns: vi.fn(async (userId: string) => fixtures.campaigns.filter((c) => c.userId === userId)),
    getCampaign: vi.fn(async (id: string) => fixtures.campaigns.find((c) => c.id === id)),
    getUserCalls: vi.fn(async () => []),
    getUserCallsPage: vi.fn(async () => ({ calls: [], total: 0 })),
    isCallOwnedByUser: vi.fn(async () => false),
    getCall: vi.fn(async () => undefined),
    getUser: vi.fn(async (id: string) => (id === fixtures.user1.id ? fixtures.user1 : undefined)),
    getUserPhoneNumbers: vi.fn(async () => []),
    getUserKnowledgeBase: vi.fn(async () => []),
  },
}));

vi.mock("../../storage/crm-storage", () => ({
  CRMStorage: {
    getAllLeads: vi.fn(async (userId: string, filters?: { stage?: string; search?: string }) => filterFixtureLeads(userId, filters)),
    getLeadsCount: vi.fn(async (userId: string, filters?: { stage?: string; search?: string }) => filterFixtureLeads(userId, filters).length),
    getLeadById: vi.fn(async (id: string, userId: string) => fixtures.leads.find((l) => l.id === id && l.userId === userId) || null),
    getNotesByLead: vi.fn(async () => []),
  },
}));

vi.mock("../../db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => Promise.resolve([]),
        orderBy: () => Promise.resolve([]),
      }),
    }),
  },
}));

vi.mock("../internal-api-client", () => ({
  callInternalApi: vi.fn(async () => ({ ok: true, status: 200, data: { id: "created-1" } })),
}));

// PLT-07: these tests cover tool behaviour; approval rules are tested in approvals-guard.test.ts.
vi.mock("../../approvals/service", () => ({
  checkAction: vi.fn(async () => ({ decision: "allow", mode: "autonomous", reason: "test", policyId: null, scope: "default" })),
  audit: vi.fn(async () => {}),
  createRequest: vi.fn(),
  guard: vi.fn(),
  getRequest: vi.fn(),
  ApprovalError: class extends Error {},
}));

// Imported after the mocks above so every tool/resource module under it resolves the
// mocked storage/db/internal-api-client - not a real DB connection.
const { createSessionMcpServer } = await import("../server");
const { callInternalApi } = await import("../internal-api-client");

async function connectedClient(ctx: { userId: string; role: string; apiKeyId: string; scopes: string[] }) {
  const server = createSessionMcpServer(ctx as any);
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  return client;
}

const FULL_SCOPES = [
  "agents:read", "agents:write", "campaigns:read", "campaigns:write",
  "calls:read", "contacts:read", "contacts:write",
  "phone-numbers:read", "knowledge:read", "knowledge:write", "credits:read",
];

describe("MCP protocol: initialization and discovery", () => {
  it("initializes and lists every registered tool", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);

    for (const expected of [
      "list_agents", "get_agent", "create_agent", "update_agent", "delete_agent",
      "list_campaigns", "get_campaign", "create_campaign", "update_campaign", "delete_campaign", "execute_campaign", "pause_campaign", "resume_campaign",
      "list_flows", "get_flow", "generate_flow", "create_flow", "update_flow", "delete_flow",
      "list_phone_numbers", "list_knowledge_base", "create_knowledge_base_item",
      "list_calls", "get_call",
      "list_leads", "get_lead", "add_lead_note",
      "get_credit_balance",
      "list_appointments",
      "search_available_phone_numbers", "buy_phone_number",
      "list_webhooks", "create_webhook", "delete_webhook",
      "list_forms", "get_form", "create_form", "delete_form",
      "test_call_campaign",
    ]) {
      expect(names).toContain(expected);
    }
    // Every tool must declare a description - an undocumented tool is not AI-friendly.
    for (const tool of tools) {
      expect(tool.description, `${tool.name} is missing a description`).toBeTruthy();
    }
  });

  it("lists the registered resources with the agentlabs:// URI scheme", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const { resources } = await client.listResources();
    const uris = resources.map((r) => r.uri);
    expect(uris).toContain("agentlabs://agents");
    expect(uris).toContain("agentlabs://campaigns");
    expect(uris).toContain("agentlabs://flows");
    expect(uris).toContain("agentlabs://credits");
  });

  it("lists the registered resource templates via resource-template listing", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const { resourceTemplates } = await client.listResourceTemplates();
    const templates = resourceTemplates.map((r) => r.uriTemplate);
    expect(templates).toContain("agentlabs://agents/{agentId}");
    expect(templates).toContain("agentlabs://campaigns/{campaignId}");
  });

  it("lists the registered prompts", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const { prompts } = await client.listPrompts();
    const names = prompts.map((p) => p.name);
    expect(names).toEqual(expect.arrayContaining(["analyze_campaign_performance", "summarize_lead", "design_voice_agent_workflow"]));
  });
});

describe("MCP protocol: tool execution", () => {
  it("list_agents returns only the calling user's agents, never another user's", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const result = await client.callTool({ name: "list_agents", arguments: {} });
    const text = (result.content as any)[0].text as string;
    expect(text).toContain("agent-1");
    expect(text).not.toContain("agent-2");
  });

  it("get_agent on another user's agent id returns NotFoundError, not that user's data (cross-tenant IDOR check)", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const result = await client.callTool({ name: "get_agent", arguments: { agentId: "agent-2" } });
    expect(result.isError).toBe(true);
    const text = (result.content as any)[0].text as string;
    expect(text).toContain("[NotFoundError]");
    expect(text).not.toContain("User 2's Agent");
  });

  it("get_agent on the caller's own agent succeeds", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const result = await client.callTool({ name: "get_agent", arguments: { agentId: "agent-1" } });
    expect(result.isError).toBeFalsy();
    expect((result.content as any)[0].text).toContain("User 1's Agent");
  });

  it("create_agent is refused for a key missing the agents:write scope, and never reaches the internal API", async () => {
    vi.mocked(callInternalApi).mockClear();
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: ["agents:read"] });
    const result = await client.callTool({ name: "create_agent", arguments: { type: "incoming", name: "Should Not Be Created", systemPrompt: "x", elevenLabsVoiceId: "v1" } });
    expect(result.isError).toBe(true);
    expect((result.content as any)[0].text).toContain("[AuthorizationError]");
    expect((result.content as any)[0].text).toContain("agents:write");
    expect(callInternalApi).not.toHaveBeenCalled();
  });

  it("create_agent succeeds with the right scope and reaches the internal API loopback with the calling user's id", async () => {
    vi.mocked(callInternalApi).mockClear();
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const result = await client.callTool({ name: "create_agent", arguments: { type: "incoming", name: "New Agent", systemPrompt: "Be helpful", elevenLabsVoiceId: "voice-1" } });
    expect(result.isError).toBeFalsy();
    expect(callInternalApi).toHaveBeenCalledWith("user-1", "user", "POST", "/api/agents", expect.objectContaining({ name: "New Agent" }));
  });

  it("rejects a tool call with a missing required argument before the handler runs (Zod input validation)", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    // The SDK surfaces a schema-invalid call as an MCP protocol-level error (JSON-RPC code
    // -32602, "invalid params") delivered as a resolved isError result rather than a
    // rejected promise - confirming get_agent's handler is never reached with bad input,
    // rather than asserting a specific delivery mechanism.
    const result = await client.callTool({ name: "get_agent", arguments: {} });
    expect(result.isError).toBe(true);
    expect((result.content as any)[0].text).toContain("-32602");
    expect((result.content as any)[0].text.toLowerCase()).toContain("agentid");
  });

  it("rejects a call to an unknown tool name", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const result = await client.callTool({ name: "delete_everything", arguments: {} });
    expect(result.isError).toBe(true);
    expect((result.content as any)[0].text).toContain("not found");
  });

  it("get_credit_balance is refused without credits:read even though the tool exists and is listed", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: ["agents:read"] });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain("get_credit_balance");

    const result = await client.callTool({ name: "get_credit_balance", arguments: {} });
    expect(result.isError).toBe(true);
    expect((result.content as any)[0].text).toContain("[AuthorizationError]");
  });

  it("buy_phone_number and test_call_campaign are annotated destructive - MCP clients that respect tool annotations will prompt for confirmation", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const { tools } = await client.listTools();
    const buy = tools.find((t) => t.name === "buy_phone_number");
    const testCall = tools.find((t) => t.name === "test_call_campaign");
    expect(buy?.annotations?.destructiveHint).toBe(true);
    expect(testCall?.annotations?.destructiveHint).toBe(true);
  });

  it("buy_phone_number rejects a phone number not in E.164 format without reaching the internal API", async () => {
    vi.mocked(callInternalApi).mockClear();
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const result = await client.callTool({ name: "buy_phone_number", arguments: { phoneNumber: "415-555-1234" } });
    expect(result.isError).toBe(true);
    expect(callInternalApi).not.toHaveBeenCalled();
  });

  it("flows tools accept the legacy agents:write scope for backward compatibility, in addition to the dedicated flows:write scope", async () => {
    vi.mocked(callInternalApi).mockClear();
    const legacyKeyClient = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: ["agents:write"] });
    const legacyResult = await legacyKeyClient.callTool({ name: "create_flow", arguments: { name: "Test Flow", nodes: [], edges: [] } });
    expect(legacyResult.isError).toBeFalsy();

    vi.mocked(callInternalApi).mockClear();
    const dedicatedKeyClient = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-2", scopes: ["flows:write"] });
    const dedicatedResult = await dedicatedKeyClient.callTool({ name: "create_flow", arguments: { name: "Test Flow", nodes: [], edges: [] } });
    expect(dedicatedResult.isError).toBeFalsy();

    vi.mocked(callInternalApi).mockClear();
    const neitherKeyClient = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-3", scopes: ["campaigns:write"] });
    const deniedResult = await neitherKeyClient.callTool({ name: "create_flow", arguments: { name: "Test Flow", nodes: [], edges: [] } });
    expect(deniedResult.isError).toBe(true);
    expect(callInternalApi).not.toHaveBeenCalled();
  });
});

describe("MCP protocol: DSH-04 tools for the new modules", () => {
  const NEW_TOOLS: Record<string, { scope: string; risky: boolean }> = {
    list_properties: { scope: "properties:read", risky: false }, get_property: { scope: "properties:read", risky: false },
    list_reservations: { scope: "properties:read", risky: false }, get_reservation: { scope: "properties:read", risky: false },
    create_reservation: { scope: "properties:write", risky: false }, cancel_reservation: { scope: "properties:write", risky: true },
    list_supplies: { scope: "properties:read", risky: false }, report_supply_usage: { scope: "properties:write", risky: false },
    record_restock: { scope: "properties:write", risky: true },
    list_tickets: { scope: "maintenance:read", risky: false }, get_ticket: { scope: "maintenance:read", risky: false },
    create_ticket: { scope: "maintenance:write", risky: false }, update_ticket_status: { scope: "maintenance:write", risky: false },
    list_suppliers: { scope: "maintenance:read", risky: false }, book_supplier: { scope: "maintenance:write", risky: true }, choose_quote: { scope: "maintenance:write", risky: true },
    list_finance_records: { scope: "finance:read", risky: false }, get_finance_record: { scope: "finance:read", risky: false }, finance_report: { scope: "finance:read", risky: false },
    list_finance_flags: { scope: "finance:read", risky: false }, resolve_finance_flag: { scope: "finance:write", risky: false }, create_finance_record: { scope: "finance:write", risky: true },
    list_conversations: { scope: "conversations:read", risky: false }, get_conversation: { scope: "conversations:read", risky: false }, send_message: { scope: "conversations:write", risky: true },
    update_contact: { scope: "contacts:write", risky: false },
  };

  it("every new module exposes read and write tools; reads are read-only, money / messages / cancelling are marked destructive", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const { tools } = await client.listTools();
    const byName = new Map(tools.map((t) => [t.name, t]));
    for (const [name, t] of Object.entries(NEW_TOOLS)) {
      const tool = byName.get(name);
      expect(tool, `${name} is registered`).toBeTruthy();
      expect(Boolean(tool!.annotations?.destructiveHint), `${name} destructive`).toBe(t.risky);
      if (t.scope.endsWith(":read")) expect(tool!.annotations?.readOnlyHint, `${name} read-only`).toBe(true);
    }
    expect(byName.get("list_pending_approvals")?.annotations?.readOnlyHint).toBe(true);
  });

  it("each new tool is refused without its scope, before touching any data", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: ["agents:read"] });
    const args: Record<string, Record<string, unknown>> = {
      get_property: { propertyId: "p" }, get_reservation: { reservationId: "r" }, create_reservation: { propertyId: "p", checkIn: "2026-11-01", checkOut: "2026-11-02" },
      cancel_reservation: { reservationId: "r" }, list_supplies: { propertyId: "p" }, report_supply_usage: { propertyId: "p", items: [{ supplyId: "s", quantity: 1 }] },
      record_restock: { propertyId: "p", items: [{ supplyId: "s", quantity: 1 }] }, get_ticket: { ticketId: "t" },
      create_ticket: { propertyId: "p", category: "plumbing", urgency: "can_wait", title: "Leak" }, update_ticket_status: { ticketId: "t", status: "resolved" },
      book_supplier: { ticketId: "t", options: [{ supplierId: "s", amount: 1 }] }, choose_quote: { ticketId: "t", quoteRequestId: "q" },
      get_finance_record: { recordId: "r" }, finance_report: { from: "2026-01-01", to: "2026-01-31" }, resolve_finance_flag: { flagId: "f", outcome: "resolved" },
      create_finance_record: { type: "quote" }, get_conversation: { conversationId: "c" }, send_message: { conversationId: "c", text: "hi" }, update_contact: { contactId: "c" },
    };
    for (const [name, t] of Object.entries(NEW_TOOLS)) {
      const result = await client.callTool({ name, arguments: args[name] ?? {} });
      expect(result.isError, `${name} refused`).toBe(true);
      expect((result.content as any)[0].text, name).toContain(t.scope);
    }
  });
});

describe("MCP protocol: DSH-02/03/05/07 dashboard tools", () => {
  const DASHBOARD_TOOLS: Record<string, Record<string, unknown>> = {
    get_briefing: {}, get_campaign_performance: { period: "yesterday" }, list_needs_attention: {}, search_records: { query: "+971501112222" },
  };

  it("are registered read-only, and refused without dashboard:read before touching any data", async () => {
    const full = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const { tools } = await full.listTools();
    const byName = new Map(tools.map((t) => [t.name, t]));
    const limited = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: ["contacts:read"] });
    for (const [name, args] of Object.entries(DASHBOARD_TOOLS)) {
      expect(byName.get(name)?.annotations?.readOnlyHint, `${name} read-only`).toBe(true);
      const result = await limited.callTool({ name, arguments: args });
      expect(result.isError, `${name} refused`).toBe(true);
      expect((result.content as any)[0].text, name).toContain("dashboard:read");
    }
  });

  it("list_leads takes a named period and says which dates it counted", async () => {
    const tools = (await (await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES })).listTools()).tools;
    const schema = tools.find((t) => t.name === "list_leads")!.inputSchema as { properties: Record<string, { enum?: string[] }> };
    expect(schema.properties.period.enum).toContain("this_week");
    expect(Object.keys(schema.properties)).toEqual(expect.arrayContaining(["createdFrom", "createdTo"]));
  });
});

describe("MCP protocol: resource reads", () => {
  it("reading agentlabs://credits without credits:read returns a scoped error, not the balance", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: [] });
    const result = await client.readResource({ uri: "agentlabs://credits" });
    const text = (result.contents[0] as any).text as string;
    expect(text).toContain("credits:read");
    expect(text).not.toContain('"credits": 500');
  });

  it("reading agentlabs://credits with credits:read returns the account balance", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: ["credits:read"] });
    const result = await client.readResource({ uri: "agentlabs://credits" });
    const text = (result.contents[0] as any).text as string;
    expect(text).toContain('"credits": 500');
  });

  it("reading a templated agent resource for another user's agent does not return that agent's data", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const result = await client.readResource({ uri: "agentlabs://agents/agent-2" });
    const text = (result.contents[0] as any).text as string;
    expect(text).not.toContain("User 2's Agent");
  });
});

describe("MCP protocol: prompts", () => {
  it("design_voice_agent_workflow returns a usable message even with no account data (pure planning prompt)", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: [] });
    const result = await client.getPrompt({ name: "design_voice_agent_workflow", arguments: { requirement: "Book dentist appointments" } });
    expect(result.messages.length).toBeGreaterThan(0);
    const text = (result.messages[0].content as any).text as string;
    expect(text).toContain("Book dentist appointments");
    expect(text).toContain("generate_flow");
  });

  it("summarize_lead without contacts:read returns a scope-denied message rather than lead data", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: [] });
    const result = await client.getPrompt({ name: "summarize_lead", arguments: { leadId: "lead-1" } });
    const text = (result.messages[0].content as any).text as string;
    expect(text).toContain("contacts:read");
  });
});

describe("MCP protocol: list_leads pagination", () => {
  it("returns the first page and an accurate total, independent of page size", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const result = await client.callTool({ name: "list_leads", arguments: { limit: 2 } });
    const data = JSON.parse((result.content as any)[0].text);
    expect(data.total).toBe(5);
    expect(data.returned).toBe(2);
    expect(data.leads.map((l: any) => l.id)).toEqual(["lead-1", "lead-2"]);
  });

  it("offset advances to the next page without re-returning earlier leads", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const result = await client.callTool({ name: "list_leads", arguments: { limit: 2, offset: 2 } });
    const data = JSON.parse((result.content as any)[0].text);
    expect(data.leads.map((l: any) => l.id)).toEqual(["lead-3", "lead-4"]);
  });

  it("the stage filter narrows both the returned page and the total count consistently", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    const result = await client.callTool({ name: "list_leads", arguments: { stage: "new" } });
    const data = JSON.parse((result.content as any)[0].text);
    expect(data.total).toBe(2);
    expect(data.leads.every((l: any) => l.id === "lead-1" || l.id === "lead-2")).toBe(true);
  });

  it("never returns another user's leads", async () => {
    const client = await connectedClient({ userId: "user-2", role: "user", apiKeyId: "key-2", scopes: FULL_SCOPES });
    const result = await client.callTool({ name: "list_leads", arguments: {} });
    const data = JSON.parse((result.content as any)[0].text);
    expect(data.total).toBe(0);
    expect(data.leads).toEqual([]);
  });
});

describe("MCP protocol: update/delete tools", () => {
  const cases: Array<{ tool: string; args: Record<string, unknown>; scope: string; method: string; path: string; destructive: boolean }> = [
    { tool: "update_agent", args: { agentId: "agent-1", name: "New Name" }, scope: "agents:write", method: "PATCH", path: "/api/agents/agent-1", destructive: false },
    { tool: "delete_agent", args: { agentId: "agent-1" }, scope: "agents:write", method: "DELETE", path: "/api/agents/agent-1", destructive: true },
    { tool: "update_campaign", args: { campaignId: "campaign-1", name: "New Name" }, scope: "campaigns:write", method: "PATCH", path: "/api/campaigns/campaign-1", destructive: false },
    { tool: "delete_campaign", args: { campaignId: "campaign-1" }, scope: "campaigns:write", method: "DELETE", path: "/api/campaigns/campaign-1", destructive: true },
    { tool: "update_flow", args: { flowId: "flow-1", name: "New Name" }, scope: "flows:write", method: "PATCH", path: "/api/flow-automation/flows/flow-1", destructive: false },
    { tool: "delete_flow", args: { flowId: "flow-1" }, scope: "flows:write", method: "DELETE", path: "/api/flow-automation/flows/flow-1", destructive: true },
    { tool: "delete_webhook", args: { webhookId: "hook-1" }, scope: "webhooks:write", method: "DELETE", path: "/api/flow-automation/webhooks/hook-1", destructive: true },
    { tool: "delete_form", args: { formId: "form-1" }, scope: "forms:write", method: "DELETE", path: "/api/flow-automation/forms/form-1", destructive: true },
  ];

  for (const { tool, args, scope, method, path, destructive } of cases) {
    it(`${tool}: refused without ${scope}, and never reaches the internal API`, async () => {
      vi.mocked(callInternalApi).mockClear();
      const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: [] });
      const result = await client.callTool({ name: tool, arguments: args });
      expect(result.isError).toBe(true);
      expect((result.content as any)[0].text).toContain("[AuthorizationError]");
      expect(callInternalApi).not.toHaveBeenCalled();
    });

    it(`${tool}: succeeds with ${scope} and calls the internal API with ${method} ${path}`, async () => {
      vi.mocked(callInternalApi).mockClear();
      const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: [scope] });
      const result = await client.callTool({ name: tool, arguments: args });
      expect(result.isError).toBeFalsy();
      if (method === "DELETE") {
        expect(callInternalApi).toHaveBeenCalledWith("user-1", "user", method, path);
      } else {
        expect(callInternalApi).toHaveBeenCalledWith("user-1", "user", method, path, expect.anything());
      }
    });

    it(`${tool}: annotated destructiveHint=${destructive}`, async () => {
      const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
      const { tools } = await client.listTools();
      const found = tools.find((t) => t.name === tool);
      expect(found?.annotations?.destructiveHint).toBe(destructive);
    });
  }

  it("update_agent/update_campaign/update_flow reject a call with no fields to update", async () => {
    const client = await connectedClient({ userId: "user-1", role: "user", apiKeyId: "key-1", scopes: FULL_SCOPES });
    for (const { tool, idField, idValue } of [
      { tool: "update_agent", idField: "agentId", idValue: "agent-1" },
      { tool: "update_campaign", idField: "campaignId", idValue: "campaign-1" },
      { tool: "update_flow", idField: "flowId", idValue: "flow-1" },
    ]) {
      const result = await client.callTool({ name: tool, arguments: { [idField]: idValue } });
      expect(result.isError, `${tool} should reject an empty update`).toBe(true);
      expect((result.content as any)[0].text).toContain("[ValidationError]");
    }
  });
});
