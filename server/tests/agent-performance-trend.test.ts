import { beforeEach, describe, expect, it, vi } from "vitest";

// AGT-05 per-day trend: an employee's work on every channel counts (voice agent, incoming agent, chatbot, and the
// WhatsApp / email its phone agent sends), each conversation once; a quiet employee gets zero days (the page's empty state).
const s = vi.hoisted(() => ({
  chatRows: [] as Array<Record<string, unknown>>,
  calls: [] as Array<Record<string, unknown>>,
  chatQuery: null as null | { sql: string; params: unknown[] },
  callAgentIds: null as string[] | null,
}));

vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock("../utils/utc-query", () => ({
  utcQuery: vi.fn(async (_db: unknown, sql: string, params: unknown[]) => {
    if (sql.includes("FROM conversations c")) {
      s.chatQuery = { sql, params };
      const ids = params[1] as string[];
      return { rows: s.chatRows.filter((r) => ids.includes(r.bot as string)) };
    }
    return { rows: [] };
  }),
}));
vi.mock("../services/workspace", () => ({ getWorkspaceSettings: vi.fn(async () => ({ timezone: "UTC" })) }));
vi.mock("../ai-employees/service", () => ({
  listEmployees: vi.fn(async () => [
    { id: "bob", name: "Bob", status: "active", links: { agentId: "agent-bob", incomingAgentId: null, chatbotId: "bot-bob" } },
    { id: "ok", name: "ok", status: "active", links: { agentId: "agent-ok", incomingAgentId: null, chatbotId: null } },
    { id: "desk", name: "Desk", status: "active", links: { agentId: null, incomingAgentId: "incoming-desk", chatbotId: null } },
    { id: "quiet", name: "Quiet", status: "active", links: { agentId: null, incomingAgentId: null, chatbotId: "bot-quiet" } },
  ]),
}));
vi.mock("../campaign-analytics/service", () => ({
  callFacts: vi.fn(async (_u: string, _c: unknown, _r: unknown, _z: string, agentIds: string[]) => {
    s.callAgentIds = agentIds;
    return s.calls.filter((c) => agentIds.includes(c.agentId as string));
  }),
}));

import { employeeTrend, performance } from "../agent-performance/service";

const chat = (id: string, bot: string, at: string, channel = "web_chat") => ({
  id, channel, bot, first_ai: new Date(at), contact_name: null, qualified: false, booked: false, escalated: false,
});
const call = (agentId: string, localDay: string) => ({ agentId, localDay, result: "answered", booked: false, outcome: null, credits: 0 });
const Q = { from: "2026-12-01", to: "2026-12-03" };
const series = (points: Array<{ day: string; conversations: number }>) => points.map((p) => `${p.day}:${p.conversations}`);

beforeEach(() => {
  s.chatRows = [
    chat("c1", "bot-bob", "2026-12-02T10:00:00Z"),
    chat("c1", "agent-bob", "2026-12-02T11:00:00Z", "whatsapp"), // his phone agent wrote in the same thread: still one conversation
    chat("c2", "agent-bob", "2026-12-03T09:00:00Z", "email"), // an email his phone agent sent
  ];
  s.calls = [call("agent-ok", "2026-12-01"), call("agent-ok", "2026-12-01"), call("incoming-desk", "2026-12-02")];
  s.chatQuery = null;
  s.callAgentIds = null;
});

describe("agent performance trend: every channel the employee works on", () => {
  it("counts Bob's chats by his chatbot and by his phone agent, once per conversation, though he has no calls", async () => {
    const t = await employeeTrend("user-1", "bob", Q);
    expect(series(t.points)).toEqual(["2026-12-01:0", "2026-12-02:1", "2026-12-03:1"]);
  });

  it("asks for the chats of every chatbot and agent, the replier from chatbotId, agentId or the sender", async () => {
    await employeeTrend("user-1", "bob", Q);
    expect(s.chatQuery!.params[1]).toEqual(expect.arrayContaining(["agent-bob", "bot-bob", "agent-ok", "incoming-desk", "bot-quiet"]));
    expect(s.chatQuery!.sql).toMatch(/coalesce\(m\.metadata->>'chatbotId', m\.metadata->>'agentId', m\.sender_id,/);
  });

  it("calls of a flow agent and of an incoming agent count on their day", async () => {
    expect(series((await employeeTrend("user-1", "ok", Q)).points)).toEqual(["2026-12-01:2", "2026-12-02:0", "2026-12-03:0"]);
    expect(series((await employeeTrend("user-1", "desk", Q)).points)).toEqual(["2026-12-01:0", "2026-12-02:1", "2026-12-03:0"]);
    expect(s.callAgentIds).toEqual(expect.arrayContaining(["agent-bob", "agent-ok", "incoming-desk"]));
  });

  it("an employee with no activity gets every day at zero (the page shows its empty state)", async () => {
    const t = await employeeTrend("user-1", "quiet", Q);
    expect(t.points).toHaveLength(3);
    expect(t.points.every((p) => p.conversations === 0 && p.connected === 0 && p.appointments === 0)).toBe(true);
  });

  it("the table row agrees with the trend, and the account total counts a shared thread once", async () => {
    const p = await performance("user-1", Q);
    const bob = p.employees.find((e) => e.id === "bob")!;
    expect(bob.kpis).toMatchObject({ conversations: 2, calls: 0, chats: 2 });
    expect(p.employees.find((e) => e.id === "desk")!.kpis.calls).toBe(1);
    expect(p.totals).toMatchObject({ calls: 3, chats: 2 });
  });

  it("the chat filter keeps chats only, the voice filter calls only", async () => {
    expect(series((await employeeTrend("user-1", "bob", { ...Q, channel: "voice" })).points)).toEqual(["2026-12-01:0", "2026-12-02:0", "2026-12-03:0"]);
    expect(series((await employeeTrend("user-1", "bob", { ...Q, channel: "chat" })).points)).toEqual(["2026-12-01:0", "2026-12-02:1", "2026-12-03:1"]);
  });
});
