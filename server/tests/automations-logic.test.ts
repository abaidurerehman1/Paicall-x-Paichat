import { describe, expect, it } from "vitest";
import { DefinitionError, nextNodeId, validateGraph } from "../automations/definition";
import { evaluateCondition, evaluateRule, isAllowedTime, nextAllowedTime, nextScheduleTime, renderTemplate, zonedTime } from "../automations/logic";

const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, type, position: { x: 0, y: 0 }, data: { config } });
const edge = (source: string, target: string, sourceHandle?: string) => ({ id: `${source}-${sourceHandle ?? "out"}-${target}`, source, target, sourceHandle });

describe("PLT-09 graph validation", () => {
  const ok = {
    nodes: [node("t", "trigger"), node("w", "wait", { amount: 1, unit: "days" }), node("c", "condition", { rules: [{ field: "contact.email", op: "exists" }] }), node("e", "send_email", { subject: "Hi", body: "Hello {{contact.firstName}}" })],
    edges: [edge("t", "w"), edge("w", "c"), edge("c", "e", "yes")],
  };

  it("accepts a valid graph and applies config defaults", () => {
    const g = validateGraph(structuredClone(ok));
    expect(g.nodes.find((n) => n.id === "c")!.data!.config).toMatchObject({ match: "all" });
  });

  it("follows edges and branches", () => {
    const g = validateGraph(structuredClone(ok));
    expect(nextNodeId(g, "t")).toBe("w");
    expect(nextNodeId(g, "c", "yes")).toBe("e");
    expect(nextNodeId(g, "c", "no")).toBeNull();
    expect(nextNodeId(g, "e")).toBeNull();
  });

  it("rejects bad graphs", () => {
    const bad = (mut: (g: any) => void) => { const g = structuredClone(ok) as any; mut(g); return () => validateGraph(g); };
    expect(bad((g) => g.nodes.shift())).toThrow(DefinitionError); // no trigger
    expect(bad((g) => g.nodes.push(node("t2", "trigger")))).toThrow(/exactly one trigger/);
    expect(bad((g) => (g.nodes[1].data.config = { amount: 0, unit: "days" }))).toThrow(DefinitionError);
    expect(bad((g) => (g.nodes[1].data.config = { amount: 400, unit: "days" }))).toThrow(/365 days/);
    expect(bad((g) => g.edges.push(edge("e", "missing")))).toThrow(/missing step/);
    expect(bad((g) => g.edges.push(edge("e", "t")))).toThrow(/into the trigger/);
    expect(bad((g) => (g.edges[2].sourceHandle = "maybe"))).toThrow(/yes, no/);
    expect(bad((g) => g.edges.push(edge("w", "e")))).toThrow(/two connections/);
    expect(bad((g) => (g.nodes[3].type = "launch_rocket"))).toThrow(/Unknown step/);
    expect(bad((g) => (g.edges = []))).toThrow(/Connect the trigger/);
  });
});

describe("PLT-09 conditions", () => {
  const ctx = { contact: { tags: ["VIP", "lead"], email: "a@b.com", firstName: "Sam", customFields: { budget: "5000" } }, trigger: { outcome: "Interested" } };

  it("compares case-insensitively, including list membership", () => {
    expect(evaluateRule(ctx, { field: "trigger.outcome", op: "eq", value: "interested" })).toBe(true);
    expect(evaluateRule(ctx, { field: "contact.tags", op: "contains", value: "vip" })).toBe(true);
    expect(evaluateRule(ctx, { field: "contact.tags", op: "not_contains", value: "customer" })).toBe(true);
    expect(evaluateRule(ctx, { field: "contact.email", op: "contains", value: "@B.COM" })).toBe(true);
  });

  it("exists / numbers / missing fields", () => {
    expect(evaluateRule(ctx, { field: "contact.phone", op: "not_exists" })).toBe(true);
    expect(evaluateRule(ctx, { field: "contact.customFields.budget", op: "gt", value: 1000 })).toBe(true);
    expect(evaluateRule(ctx, { field: "contact.customFields.missing", op: "lt", value: 10 })).toBe(false);
    expect(evaluateRule(ctx, { field: "contact.firstName", op: "gt", value: 1 })).toBe(false);
  });

  it("all vs any", () => {
    const rules = [{ field: "contact.email", op: "exists" as const }, { field: "contact.phone", op: "exists" as const }];
    expect(evaluateCondition(ctx, "all", rules)).toBe(false);
    expect(evaluateCondition(ctx, "any", rules)).toBe(true);
  });
});

describe("PLT-09 allowed hours", () => {
  const w = { enabled: true, start: "09:00", end: "20:00", days: [1, 2, 3, 4, 5] }; // Mon–Fri 09–20
  const dubai = "Asia/Dubai"; // UTC+4, no DST

  it("inside / outside the window in the contact's time zone", () => {
    expect(isAllowedTime(new Date("2026-11-02T06:00:00Z"), dubai, w)).toBe(true); // Mon 10:00
    expect(isAllowedTime(new Date("2026-11-02T04:59:00Z"), dubai, w)).toBe(false); // Mon 08:59
    expect(isAllowedTime(new Date("2026-11-02T16:00:00Z"), dubai, w)).toBe(false); // Mon 20:00 (end is exclusive)
    expect(isAllowedTime(new Date("2026-11-01T06:00:00Z"), dubai, w)).toBe(false); // Sunday
  });

  it("defers to the next opening, skipping closed days", () => {
    expect(nextAllowedTime(new Date("2026-11-02T17:00:00Z"), dubai, w).toISOString()).toBe("2026-11-03T05:00:00.000Z"); // Mon 21:00 → Tue 09:00
    expect(nextAllowedTime(new Date("2026-11-06T17:00:00Z"), dubai, w).toISOString()).toBe("2026-11-09T05:00:00.000Z"); // Fri 21:00 → Mon 09:00
    const inside = new Date("2026-11-02T06:00:00Z");
    expect(nextAllowedTime(inside, dubai, w)).toBe(inside);
  });

  it("windows past midnight", () => {
    const night = { enabled: true, start: "22:00", end: "02:00", days: [5] }; // Friday night
    expect(isAllowedTime(new Date("2026-11-06T19:00:00Z"), dubai, night)).toBe(true); // Fri 23:00
    expect(isAllowedTime(new Date("2026-11-06T21:00:00Z"), dubai, night)).toBe(true); // Sat 01:00 belongs to Fri
    expect(isAllowedTime(new Date("2026-11-07T19:00:00Z"), dubai, night)).toBe(false); // Sat 23:00
  });

  it("disabled = always allowed", () => {
    expect(isAllowedTime(new Date("2026-11-01T01:00:00Z"), dubai, { ...w, enabled: false })).toBe(true);
  });

  it("handles daylight saving time", () => {
    // New York switches to EST on 2026-11-01: 09:00 local is 14:00Z after, 13:00Z before.
    expect(zonedTime("America/New_York", 2026, 11, 2, 9, 0).toISOString()).toBe("2026-11-02T14:00:00.000Z");
    expect(zonedTime("America/New_York", 2026, 10, 30, 9, 0).toISOString()).toBe("2026-10-30T13:00:00.000Z");
  });
});

describe("PLT-09 schedules and templates", () => {
  it("daily and weekly schedules", () => {
    const after = new Date("2026-11-02T06:00:00Z"); // Mon 10:00 Dubai
    expect(nextScheduleTime(after, "Asia/Dubai", { frequency: "daily", time: "09:00" }).toISOString()).toBe("2026-11-03T05:00:00.000Z");
    expect(nextScheduleTime(after, "Asia/Dubai", { frequency: "daily", time: "11:00" }).toISOString()).toBe("2026-11-02T07:00:00.000Z");
    expect(nextScheduleTime(after, "Asia/Dubai", { frequency: "weekly", time: "09:00", weekday: 5 }).toISOString()).toBe("2026-11-06T05:00:00.000Z");
  });

  it("fills placeholders, escaping for email", () => {
    const ctx = { contact: { firstName: "<Sam>", tags: ["a", "b"] } };
    expect(renderTemplate("Hi {{contact.firstName}}, {{ contact.tags }} {{contact.nope}}!", ctx)).toBe("Hi <Sam>, a, b !");
    expect(renderTemplate("Hi {{contact.firstName}}", ctx, { html: true })).toBe("Hi &lt;Sam&gt;");
  });
});
