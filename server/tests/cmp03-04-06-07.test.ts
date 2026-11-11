import { describe, expect, it } from "vitest";
import { compileCampaign, normalizeBrandVoice, normalizeCampaign, normalizeSteps, unknownTokens, DEFAULT_SETTINGS } from "@shared/messaging-campaigns";
import { bannedIn, checkContent, nextWindow, shouldPause, spamScore } from "@shared/messaging-limits";
import { evaluateCondition, isAllowedTime, nextAllowedTimeAll, renderTemplate } from "../automations/logic";
import { validateGraph, settingsSchema } from "../automations/definition";

const LIST = "11111111-1111-1111-1111-111111111111", LIST2 = "22222222-2222-2222-2222-222222222222";

describe("CMP-03 campaign definition", () => {
  it("validates the campaign", () => {
    expect(() => normalizeCampaign({ name: "" })).toThrow(/name/);
    expect(() => normalizeCampaign({ name: "X", audience: { include: [LIST], exclude: [LIST] } })).toThrow(/both included/);
    const c = normalizeCampaign({ name: "Villa launch", audience: { include: [LIST, "bad"], exclude: [LIST2] } });
    expect(c.audience).toEqual({ include: [LIST], exclude: [LIST2] });
    expect(c.settings).toEqual(DEFAULT_SETTINGS);
  });
  it("validates the steps (conditions point back to a message; opens only for email)", () => {
    expect(() => normalizeSteps([{ type: "condition", stepKey: "s9", event: "opened" }])).toThrow(/earlier message/);
    expect(() => normalizeSteps([{ key: "a", type: "sms", body: "Hi" }, { type: "condition", stepKey: "a", event: "opened" }])).toThrow(/only emails/);
    expect(() => normalizeSteps([{ type: "wait", days: 0, hours: 0 }])).toThrow(/1 hour to 90 days/);
    const s = normalizeSteps([{ key: "e1", type: "email", subject: "Hi", body: "Hello" }, { type: "wait", days: 2 }, { type: "condition", stepKey: "e1", event: "opened", negate: true }]);
    expect(s.map((x) => x.key)).toEqual(["e1", "s2", "s3"]);
  });
  it("compiles into a valid automation: steps in order, conditions continue on yes, send window and stop rules", () => {
    const steps = normalizeSteps([
      { key: "e1", type: "email", subject: "New villas", body: "Hi {{contact.firstName|there}}" },
      { key: "w1", type: "wait", days: 2 },
      { key: "c1", type: "condition", stepKey: "e1", event: "opened", negate: true },
      { key: "w2", type: "sms", body: "Did you see our email?" },
    ]);
    const a = compileCampaign({ steps, settings: { ...DEFAULT_SETTINGS, fromPhoneNumberId: "num-1" } });
    expect(() => validateGraph(a.graph)).not.toThrow();
    expect(a.graph.edges.map((e) => `${e.source}>${e.target}${e.sourceHandle ? `:${e.sourceHandle}` : ""}`)).toEqual(["trigger>e1", "e1>w1", "w1>c1", "c1>w2:yes"]);
    expect(a.graph.nodes.find((n) => n.id === "c1")!.data.config).toEqual({ match: "all", rules: [{ field: "engagement.e1.opened", op: "neq", value: "true" }] });
    expect(a.graph.nodes.find((n) => n.id === "w1")!.data.config).toEqual({ amount: 2, unit: "days" });
    const settings = settingsSchema.parse(a.settings);
    expect(settings.quietHours).toEqual({ enabled: true, start: "09:00", end: "18:00", days: [1, 2, 3, 4, 5] });
    expect(settings.exitOn).toEqual(["replied", "unsubscribed", "booked", "customer"]);
  });
  it("flags unknown personalisation tokens", () => {
    expect(unknownTokens("Hi {{contact.firstName|there}} at {{contact.company}}, {{contact.customFields.budget}} {{lead.stage}}")).toEqual([]);
    expect(unknownTokens("Hi {{contact.firstname}} {{first_name}}")).toEqual(["contact.firstname", "first_name"]);
  });
  it("brand voice", () => {
    expect(normalizeBrandVoice({ tone: "", dos: "Short sentences\n\nUse the first name" })).toMatchObject({ tone: "Friendly and professional", dos: ["Short sentences", "Use the first name"] });
  });
});

describe("CMP-04 engine", () => {
  const ctx = { contact: { firstName: "", company: "Palm" }, engagement: { e1: { opened: true, replied: false } } };
  it("tokens with fallbacks", () => {
    expect(renderTemplate("Hi {{contact.firstName|there}}, from {{contact.company|us}}", ctx)).toBe("Hi there, from Palm");
    expect(renderTemplate("Hi {{contact.firstName}}!", ctx)).toBe("Hi !");
    expect(renderTemplate("{{contact.company|x}}", { contact: { company: "<b>" } }, { html: true })).toBe("&lt;b&gt;");
  });
  it("conditions on engagement", () => {
    expect(evaluateCondition(ctx, "all", [{ field: "engagement.e1.opened", op: "eq", value: "true" }])).toBe(true);
    expect(evaluateCondition(ctx, "all", [{ field: "engagement.e1.replied", op: "eq", value: "true" }])).toBe(false);
    expect(evaluateCondition(ctx, "all", [{ field: "engagement.e9.opened", op: "neq", value: "true" }])).toBe(true); // never sent = not opened
  });
  it("no step outside the send window in any of the contact's time zones", () => {
    const w = { enabled: true, start: "09:00", end: "18:00", days: [1, 2, 3, 4, 5] };
    // A US number may be in New York or Los Angeles: Monday 07:00 in LA (10:00 NY) waits for 09:00 LA (12:00 NY).
    const at = new Date("2026-11-09T15:00:00Z");
    const zones = ["America/New_York", "America/Los_Angeles"];
    const t = nextAllowedTimeAll(at, zones, w);
    expect(t.toISOString()).toBe("2026-11-09T17:00:00.000Z");
    expect(zones.every((z) => isAllowedTime(t, z, w))).toBe(true);
    // Business days only: a Saturday in Dubai goes to Monday 09:00 Dubai.
    expect(nextAllowedTimeAll(new Date("2026-11-07T08:00:00Z"), ["Asia/Dubai"], w).toISOString()).toBe("2026-11-09T05:00:00.000Z");
  });
  it("the became-customer stop rule is a valid setting", () => {
    expect(settingsSchema.parse({}).exitOn).toContain("customer");
  });
});

describe("CMP-07 limits", () => {
  it("spam score", () => {
    expect(spamScore("Hi Omar, the new villas are ready. Would a viewing on Tuesday work?").score).toBe(0);
    const bad = spamScore("ACT NOW!!! 100% FREE money, GUARANTEED winner. Click here: https://bit.ly/x", "FREE CASH");
    expect(bad.score).toBeGreaterThanOrEqual(6);
    expect(bad.reasons.join(" ")).toMatch(/CAPITALS|Spam-like|shorteners/);
  });
  it("banned words, whole words only", () => {
    expect(bannedIn("This is a scam offer", ["scam", "fraud"])).toEqual(["scam"]);
    expect(bannedIn("A scampi dinner", ["scam"])).toEqual([]);
    expect(checkContent("Hello", "Hi", ["fraud"]).blocked).toBe(false);
    expect(checkContent("Totally not fraud", "Hi", ["fraud"]).blocked).toBe(true);
  });
  it("bounce rate above 5% pauses (after 40 emails)", () => {
    expect(shouldPause({ sent: 30, bounced: 10, complained: 0 }).pause).toBe(false);
    expect(shouldPause({ sent: 100, bounced: 5, complained: 0 }).pause).toBe(false);
    expect(shouldPause({ sent: 100, bounced: 6, complained: 0 })).toEqual({ pause: true, reason: "Bounce rate 6% (6 of 100 emails) is above 5%" });
    expect(shouldPause({ sent: 1000, bounced: 0, complained: 4 }).pause).toBe(true);
  });
  it("over the cap waits for the next window", () => {
    expect(nextWindow("hour", new Date("2026-11-06T10:42:00Z")).toISOString()).toBe("2026-11-06T11:00:00.000Z");
    expect(nextWindow("day", new Date("2026-11-06T23:59:00Z")).toISOString()).toBe("2026-11-07T00:00:00.000Z");
  });
});
