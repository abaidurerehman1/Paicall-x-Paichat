import { beforeEach, describe, expect, it, vi } from "vitest";

// CHT-06: a phone or email a person gives in a Messenger / Instagram chat goes on the contact that conversation already
// belongs to, so the saved lead is that person's instead of a new, separate contact.
const h = vi.hoisted(() => ({
  conversationContact: "gc-messenger" as string | null,
  added: [] as Array<{ contactId: string; type: string; value: string; source: string }>,
  ingested: [] as any[],
  addError: null as null | "taken" | "boom",
}));

vi.mock("../db", () => ({
  db: {},
  pool: {
    query: vi.fn(async (cfg: any) => {
      const text = typeof cfg === "string" ? cfg : cfg.text;
      if (text.includes("SELECT global_contact_id FROM conversations")) return { rows: h.conversationContact ? [{ global_contact_id: h.conversationContact }] : [] };
      return { rows: [], rowCount: 0 };
    }),
  },
}));
vi.mock("../agent-permissions/service", () => ({ gateAgentAction: vi.fn(async () => ({ allowed: true })) }));
vi.mock("../approvals/service", () => ({ checkAction: vi.fn(), registerExecutor: vi.fn() }));
vi.mock("../services/notification-service", () => ({ NotificationService: { create: vi.fn() } }));
vi.mock("../inbound/sources", () => ({ builtInSource: vi.fn(async (_u: string, kind: string) => ({ id: `src-${kind}`, kind })) }));
vi.mock("../inbound/intake", () => ({
  ingestLead: vi.fn(async (_u: string, source: any, raw: any) => { h.ingested.push({ source: source.kind, raw }); return { leadId: "lead-1", created: true, contactId: "gc-messenger" }; }),
}));
vi.mock("../services/global-contacts", () => {
  class GlobalContactError extends Error {}
  return {
    GlobalContactError,
    addIdentity: vi.fn(async (_u: string, contactId: string, input: any, source: string) => {
      if (h.addError === "taken") throw new GlobalContactError("This phone already belongs to another contact.");
      if (h.addError === "boom") throw new Error("database down");
      h.added.push({ contactId, type: input.type, value: input.value, source });
    }),
  };
});

import { runTool } from "../chat-tools/registry";

const messenger = { userId: "u1", agentId: "bot-1", channel: "messenger" as const, conversationId: "conv-1" };
const save = async (ctx: any, args: Record<string, unknown>) => JSON.parse(await runTool(ctx, "create_or_update_lead", JSON.stringify(args)));

describe("saving a lead from a chat", () => {
  beforeEach(() => { h.conversationContact = "gc-messenger"; h.added = []; h.ingested = []; h.addError = null; });

  it("Messenger: the number goes on the person's Messenger contact, then the lead is saved", async () => {
    const out = await save(messenger, { phone: "0302 1732153", email: "mitho@example.com", name: "Mitho" });
    expect(out.ok).toBe(true);
    expect(h.added).toEqual([
      { contactId: "gc-messenger", type: "phone", value: "0302 1732153", source: "messenger" },
      { contactId: "gc-messenger", type: "email", value: "mitho@example.com", source: "messenger" },
    ]);
    expect(h.ingested).toHaveLength(1);
    expect(h.ingested[0]).toMatchObject({ source: "messenger", raw: { phone: "0302 1732153", email: "mitho@example.com" } });
  });

  it("a number that already belongs to someone else doesn't stop the lead", async () => {
    h.addError = "taken";
    expect((await save(messenger, { phone: "0302 1732153" })).ok).toBe(true);
    expect(h.ingested).toHaveLength(1);
  });

  it("WhatsApp / SMS: the verified number is already the contact's, nothing is added", async () => {
    await save({ ...messenger, channel: "whatsapp", contactPhone: "+923021732153" }, { phone: "+923021732153" });
    expect(h.added).toEqual([]);
    expect(h.ingested[0].raw.phone).toBe("+923021732153");
  });

  it("a website visitor not yet linked to anyone: the lead creates the contact as before", async () => {
    h.conversationContact = null;
    await save({ ...messenger, channel: "web_chat" }, { phone: "0302 1732153" });
    expect(h.added).toEqual([]);
    expect(h.ingested).toHaveLength(1);
  });

  it("an unexpected failure is reported, not hidden", async () => {
    h.addError = "boom";
    const out = await save(messenger, { phone: "0302 1732153" });
    expect(out.ok).toBe(false);
    expect(h.ingested).toHaveLength(0);
  });
});
