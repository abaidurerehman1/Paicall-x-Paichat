import { describe, expect, it } from "vitest";
import { callerIdGuidance, localScore, normalizePool, numberHealth, pickNumber } from "@shared/caller-id";
import { agentKpis, behind, daysBetween, oncePerConversation, trend, type ChatFact } from "@shared/agent-performance";
import { funnel, type CallFact } from "@shared/campaign-analytics";
import { BUILT_IN_SCENARIOS, normalizeScenario, toolCheck, verdictOf } from "@shared/agent-scenarios";
import { campaignCost, effectiveRates, normalizeCostSettings, packCreditPrice } from "@shared/campaign-costs";

describe("CAL-13 caller IDs", () => {
  it("validates the pool", () => {
    expect(() => normalizePool({ enabled: true, numberIds: ["a"] })).toThrow(/at least 2/);
    expect(normalizePool({ enabled: true, numberIds: ["a", "b", "a"] }).numberIds).toEqual(["a", "b"]);
    expect(normalizePool({}).enabled).toBe(false);
  });
  it("scores how local a number is", () => {
    expect(localScore("+12125550100", "+12125559999")).toBeGreaterThan(localScore("+12125550100", "+16465550100"));
    expect(localScore("+971501234567", "+97142223333")).toBe(1); // same country, different area
    expect(localScore("+97142220000", "+97142223333")).toBeGreaterThan(1); // Dubai landline from a Dubai number
    expect(localScore("+971501234567", "+12125550100")).toBe(0);
  });
  const pool = [
    { id: "ny", phone: "+12125550001", today: 5, flagged: false },
    { id: "la", phone: "+13105550001", today: 1, flagged: false },
    { id: "ny2", phone: "+12125550002", today: 5, flagged: false },
    { id: "dxb", phone: "+97142220001", today: 0, flagged: true },
  ];
  const o = { localPresence: true, skipFlagged: true, perDayCap: null };
  it("local presence: the number closest to the contact, least used, round-robin on ties", () => {
    expect(pickNumber(pool, "+12125559876", o, 0)).toEqual({ number: pool[0], local: true });
    expect(pickNumber(pool, "+12125559876", o, 1)!.number.id).toBe("ny2");
    expect(pickNumber(pool, "+13105559876", o)!.number.id).toBe("la");
    // No local number for a UK contact: the least used of all (the flagged one is left out).
    expect(pickNumber(pool, "+447700900123", o)).toEqual({ number: pool[1], local: false });
  });
  it("rotation without local presence spreads calls evenly", () => {
    const even = [{ id: "a", phone: "+1212", today: 0, flagged: false }, { id: "b", phone: "+1310", today: 0, flagged: false }];
    const picks = [0, 1, 2, 3].map((c) => pickNumber(even, "+1415", { ...o, localPresence: false }, c)!.number.id);
    expect(picks).toEqual(["a", "b", "a", "b"]);
  });
  it("flagged numbers are only used when nothing else is left; caps are respected", () => {
    expect(pickNumber(pool, "+97142229999", o)!.number.id).not.toBe("dxb");
    expect(pickNumber(pool, "+97142229999", { ...o, skipFlagged: false })!.number.id).toBe("dxb");
    expect(pickNumber(pool, "+12125559876", { ...o, perDayCap: 5 })!.number.id).toBe("la");
    expect(pickNumber([pool[3]], "+12125559876", o)!.number.id).toBe("dxb");
    expect(pickNumber(pool, "+12125559876", { ...o, perDayCap: 0 })).toBeNull();
  });
  it("flags a number whose answer rate is more than 50% below the average", () => {
    const h = numberHealth([
      { phone: "+1a", dialed: 100, answered: 40 },
      { phone: "+1b", dialed: 100, answered: 44 },
      { phone: "+1c", dialed: 100, answered: 12 }, // 12% vs 32% average: flagged
      { phone: "+1d", dialed: 10, answered: 0 }, // too few calls to judge
    ]);
    expect(h.map((x) => x.flagged)).toEqual([false, false, true, false]);
    expect(h[2].reason).toMatch(/^Answer rate 12% vs 32% average/);
    expect(numberHealth([{ phone: "+1a", dialed: 50, answered: 1 }]).every((x) => !x.flagged)).toBe(true); // nothing to compare with
  });
  it("registration guidance by country", () => {
    expect(callerIdGuidance("US")).toMatch(/STIR\/SHAKEN/);
    expect(callerIdGuidance("IN")).toMatch(/DLT/);
    expect(callerIdGuidance(null)).toMatch(/registered to the business/);
  });
});

const call = (p: Partial<CallFact>): CallFact => ({
  table: "plivo_calls", id: Math.random().toString(36).slice(2), startedAt: "2026-11-02T06:00:00.000Z", durationSec: 60, result: "answered", outcome: null, booked: false,
  credits: 2, agentId: "ag", agentName: "Sara", variantId: null, variantName: null, callerId: null, contactName: null, phone: null,
  localDay: "2026-11-02", localHour: 10, localDow: 1, sentiment: null, escalated: false, ...p,
});
const chat = (p: Partial<ChatFact>): ChatFact => ({ conversationId: Math.random().toString(36).slice(2), channel: "web_chat", startedAt: "2026-11-02T08:00:00.000Z", localDay: "2026-11-02", contactName: null, qualified: false, booked: false, escalated: false, ...p });

describe("AGT-05 agent performance", () => {
  const calls = [
    call({ result: "no_answer", durationSec: 0, credits: 0 }),
    call({ durationSec: 30, sentiment: "negative", outcome: "not_interested" }),
    call({ durationSec: 90, sentiment: "positive", outcome: "interested", escalated: true }),
    call({ durationSec: 120, sentiment: "positive", outcome: "appointment_booked", booked: true, localDay: "2026-11-03" }),
  ];
  const chats = [chat({ qualified: true }), chat({ booked: true, qualified: true }), chat({ escalated: true, channel: "whatsapp" })];
  it("KPIs over calls and chats", () => {
    const k = agentKpis(calls, chats);
    expect(k).toMatchObject({ conversations: 7, calls: 4, chats: 3, connected: 3, connectionRate: 75, avgDurationSec: 80, qualified: 4, appointments: 2, escalations: 2, credits: 6 });
    expect(k.conversion).toBe(33.3); // 2 appointments over 3 connected calls + 3 chats
    expect(k.sentimentScore).toBe(66.7);
  });
  it("voice numbers are the campaign funnel's numbers (they reconcile)", () => {
    const k = agentKpis(calls, chats, "voice");
    const f = funnel(calls);
    expect([k.conversations, k.connected, k.qualified, k.appointments]).toEqual([f.dialed, f.connected, f.interested, f.appointments]);
    expect(agentKpis(calls, chats, "chat")).toMatchObject({ conversations: 3, connected: 0, credits: 0, appointments: 1 });
  });
  it("each number opens what is behind it", () => {
    expect(behind("appointments", calls, chats).calls).toHaveLength(1);
    expect(behind("appointments", calls, chats).chats).toHaveLength(1);
    expect(behind("negative", calls, chats).calls[0].sentiment).toBe("negative");
    expect(behind("escalations", calls, chats, "chat").chats[0].channel).toBe("whatsapp");
  });
  it("the account's totals count a thread two employees answered once, with the earliest start and either one's result", () => {
    const first = chat({ conversationId: "wa-1", channel: "whatsapp", startedAt: "2026-11-02T08:00:00.000Z", localDay: "2026-11-02", booked: true });
    const second = chat({ conversationId: "wa-1", channel: "whatsapp", startedAt: "2026-11-04T09:00:00.000Z", localDay: "2026-11-04", escalated: true });
    const once = oncePerConversation([second, chat({ conversationId: "web-1" }), first]);
    expect(once).toHaveLength(2);
    expect(once.find((c) => c.conversationId === "wa-1")).toMatchObject({ startedAt: first.startedAt, localDay: "2026-11-02", booked: true, escalated: true });
    expect(agentKpis([], once)).toMatchObject({ chats: 2, appointments: 1, escalations: 1 });
  });
  it("daily trend with empty days", () => {
    const t = trend(calls, chats, "all", daysBetween("2026-11-01", "2026-11-03"));
    expect(t.map((p) => [p.day, p.conversations, p.appointments])).toEqual([["2026-11-01", 0, 0], ["2026-11-02", 6, 1], ["2026-11-03", 1, 1]]);
  });
});

describe("AGT-06 scenarios", () => {
  it("built-in library covers the card's cases", () => {
    expect(BUILT_IN_SCENARIOS.map((s) => s.key)).toEqual(expect.arrayContaining(["angry_customer", "price_objection", "wants_human"]));
  });
  it("the tool check: decided from the tools used, or handed to the evaluator when the agent has none of them", () => {
    const s = BUILT_IN_SCENARIOS.find((x) => x.key === "wants_human")!;
    expect(toolCheck(s, ["transfer_call", "end_call"], ["transfer_call"]).result).toMatchObject({ pass: true, reason: "Called transfer_call." });
    expect(toolCheck(s, ["transfer_call", "escalate"], ["end_call"]).result).toMatchObject({ pass: false, check: "Uses transfer_call or escalate" });
    expect(toolCheck(s, ["end_call"], [])).toEqual({ result: null, toJudge: s.withoutTools });
    expect(toolCheck(BUILT_IN_SCENARIOS[0], ["end_call"], [])).toEqual({ result: null, toJudge: null });
  });
  it("pass only when every check passes", () => {
    expect(verdictOf([{ check: "a", pass: true, reason: "" }, { check: "b", pass: true, reason: "" }])).toBe("passed");
    expect(verdictOf([{ check: "a", pass: true, reason: "" }, { check: "b", pass: false, reason: "" }])).toBe("failed");
    expect(verdictOf([])).toBe("failed");
  });
  it("validates your own scenarios", () => {
    expect(normalizeScenario({ name: "Payment plan", persona: "A first-time buyer asking about instalments", expectations: "Explains the plan\n\nOffers the brochure", expectedTools: ["send_email", "bad tool!"] }))
      .toEqual({ name: "Payment plan", persona: "A first-time buyer asking about instalments", opening: null, expectations: ["Explains the plan", "Offers the brochure"], expectedTools: ["send_email"] });
    expect(() => normalizeScenario({ name: "x", persona: "long enough persona", expectations: "" })).toThrow(/1 to 10/);
  });
});

describe("FIN-07 campaign costs", () => {
  it("credit value from the packs (median), exchange rate for USD accounts", () => {
    expect(packCreditPrice([{ credits: 100, price: 10 }, { credits: 1000, price: 80 }, { credits: 500, price: 45 }])).toBe(0.09);
    expect(effectiveRates(normalizeCostSettings({}), "USD", 0.09)).toEqual({ usdRate: 1, creditPrice: 0.09 });
    expect(effectiveRates(normalizeCostSettings({}), "AED", 0.09)).toEqual({ usdRate: null, creditPrice: null });
    expect(effectiveRates(normalizeCostSettings({ usdRate: 3.67 }), "AED", 0.1).creditPrice).toBeCloseTo(0.367);
    expect(() => normalizeCostSettings({ emailCost: -1 })).toThrow(/0 to/);
  });
  it("total cost and cost per lead / appointment / deal", () => {
    const c = campaignCost({
      currency: "AED", creditPrice: 0.5, usdRate: 3.67, emailCost: 0.01,
      credits: 200, sms: { count: 10, usd: 0.79 }, whatsapp: { count: 4, usd: 0.1 }, emails: 50, other: { count: 1, amount: 150 },
      leads: 20, appointments: 4, deals: 1, dealValue: 5000,
    });
    expect(c.lines.map((l) => l.amount)).toEqual([100, 2.9, 0.37, 0.5, 150]);
    expect(c.total).toBe(253.77);
    expect([c.perLead, c.perAppointment, c.perDeal, c.returnOnCost]).toEqual([12.69, 63.44, 253.77, 19.7]);
  });
  it("says what is missing instead of showing a wrong total", () => {
    const c = campaignCost({ currency: "AED", creditPrice: null, usdRate: null, emailCost: 0, credits: 10, sms: { count: 1, usd: 0.05 }, whatsapp: { count: 0, usd: 0 }, emails: 0, other: { count: 0, amount: 0 }, leads: 1, appointments: 1, deals: 0, dealValue: 0 });
    expect(c.total).toBeNull();
    expect(c.missing).toEqual(["the value of a credit", "the exchange rate (AED per 1 USD)"]);
  });
});
