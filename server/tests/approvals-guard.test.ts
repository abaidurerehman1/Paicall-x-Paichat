import { beforeEach, describe, expect, it, vi } from "vitest";

const checkAction = vi.fn();
const audit = vi.fn(async () => {});
const createRequest = vi.fn(async () => ({ id: "req-1" }));
vi.mock("../approvals/service", () => ({ checkAction, audit, createRequest }));
// The MCP tool modules import the database; CI has none, and this test never touches it.
vi.mock("../db", () => ({ db: {}, pool: {} }));
vi.mock("../approvals/catalog", () => ({ getAction: (key: string) => ({ key, risk: key.includes("list_") ? "low" : "high" }) }));

const { guardMcpTools } = await import("../approvals/mcp");

const ctx = { userId: "u1", role: "user", apiKeyId: "k1", scopes: ["admin"] };

function setup(name = "delete_campaign") {
  const handler = vi.fn(async () => ({ content: [{ type: "text", text: "done" }] }));
  let wrapped: ((...a: any[]) => Promise<any>) | null = null;
  const server = { registerTool: (_n: string, _c: unknown, h: (...a: any[]) => Promise<any>) => { wrapped = h; } };
  guardMcpTools(server as any, ctx);
  (server as any).registerTool(name, { title: "Delete Campaign" }, handler);
  return { handler, call: (args: Record<string, unknown>) => wrapped!(args, {}) };
}

describe("PLT-07 MCP guard", () => {
  beforeEach(() => { checkAction.mockReset(); audit.mockClear(); createRequest.mockClear(); });

  it("allowed actions run and are logged", async () => {
    checkAction.mockResolvedValue({ decision: "allow", reason: "ok" });
    const { handler, call } = setup();
    const r = await call({ campaignId: "c1" });
    expect(handler).toHaveBeenCalledOnce();
    expect(r.content[0].text).toBe("done");
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ action: "mcp.delete_campaign", outcome: "executed" }));
  });

  it("read-only actions run without an audit entry", async () => {
    checkAction.mockResolvedValue({ decision: "allow", reason: "ok" });
    const { handler, call } = setup("list_campaigns");
    await call({});
    expect(handler).toHaveBeenCalledOnce();
    expect(audit).not.toHaveBeenCalled();
  });

  it("forbidden actions never run", async () => {
    checkAction.mockResolvedValue({ decision: "deny", reason: "no" });
    const { handler, call } = setup();
    const r = await call({ campaignId: "c1" });
    expect(handler).not.toHaveBeenCalled();
    expect(r.isError).toBe(true);
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({ outcome: "denied" }));
  });

  it("actions that need approval never run: a request stores the call instead", async () => {
    checkAction.mockResolvedValue({ decision: "require_approval", reason: "needs", policyId: "p1" });
    const { handler, call } = setup();
    const r = await call({ campaignId: "c1" });
    expect(handler).not.toHaveBeenCalled();
    expect(createRequest).toHaveBeenCalledWith(expect.objectContaining({
      actionKey: "mcp.delete_campaign", policyId: "p1",
      payload: expect.objectContaining({ tool: "delete_campaign", args: { campaignId: "c1" } }),
    }));
    expect(JSON.parse(r.content[0].text)).toMatchObject({ status: "pending_approval", approvalId: "req-1" });
  });

  it("fails closed: if the rules cannot be read, nothing runs", async () => {
    checkAction.mockRejectedValue(new Error("db down"));
    const { handler, call } = setup();
    const r = await call({ campaignId: "c1" });
    expect(handler).not.toHaveBeenCalled();
    expect(r.isError).toBe(true);
  });
});
