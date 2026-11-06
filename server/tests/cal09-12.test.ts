import { describe, expect, it } from "vitest";
import { afterCall, callResultOf, DEFAULT_DIAL_RULES, normalizeDialRules } from "@shared/campaign-dialing";
import { fillVoicemail, isMachine } from "@shared/voicemail";
import { abVerdict, assignByRatio, neededPerVariant, normalizeVariants, twoProportionTest } from "@shared/ab-testing";
import { bestHours, breakdown, costs, factsCsv, funnel, heatmap, localParts, type CallFact } from "@shared/campaign-analytics";
import { fallbackSummary, normalizeLiveSettings, pickReps, spokenSummary } from "@shared/live-calls";
import { duePeriod } from "../campaign-analytics/period";

describe("CAL-09 voicemail", () => {
  it("recognises machines from Twilio and Plivo", () => {
    for (const a of ["machine_end_beep", "machine_end_silence", "machine_end_other", "machine_start", "fax", "machine"]) expect(isMachine(a)).toBe(true);
    for (const a of ["human", "unknown", "", null]) expect(isMachine(a)).toBe(false);
  });
  it("fills the message's variables and tidies what's missing", () => {
    expect(fillVoicemail("Hi {{first_name}}, this is {{agent_name}} about your {{budget}} villa.", { firstName: "Omar", lastName: "", custom: { budget: "2M" }, agentName: "Sara" }))
      .toBe("Hi Omar, this is Sara about your 2M villa.");
    expect(fillVoicemail("Hi {{first_name}}, call us back.", { firstName: "", lastName: "", custom: {}, agentName: "" })).toBe("Hi, call us back.");
  });
  it("the voicemail choice decides whether voicemail is retried", () => {
    const retry = normalizeDialRules({ retry: { maxAttempts: 3, retryOn: ["no_answer"] }, voicemail: { action: "retry" } });
    expect(retry.retry.retryOn).toEqual(["no_answer", "voicemail"]);
    const msg = normalizeDialRules({ retry: { maxAttempts: 3, retryOn: ["no_answer", "voicemail"] }, voicemail: { action: "message", audioUrl: "/audio/vm-1.mp3" } });
    expect(msg.retry.retryOn).toEqual(["no_answer"]);
    expect(normalizeDialRules({}).voicemail).toEqual(DEFAULT_DIAL_RULES.voicemail);
  });
  it("checks the voicemail settings", () => {
    expect(() => normalizeDialRules({ voicemail: { action: "message" } })).toThrow(/recording/);
    expect(() => normalizeDialRules({ voicemail: { action: "ai_message" } })).toThrow(/what the message should say/);
    expect(() => normalizeDialRules({ voicemail: { action: "message", audioUrl: "javascript:alert(1)" } })).toThrow(/mp3/);
    expect(() => normalizeDialRules({ voicemail: { action: "nope" } })).toThrow(/When a machine answers/);
    expect(normalizeDialRules({ voicemail: { action: "message", text: "Hi {{first_name}}" } }).voicemail).toEqual({ action: "message", audioUrl: null, text: "Hi {{first_name}}" });
  });
  it("a voicemail left finishes the contact; a voicemail with 'retry' goes back in the queue", () => {
    const ended = new Date("2026-11-06T10:00:00Z");
    expect(callResultOf("completed", { answeredBy: "machine_end_beep" }, 25)).toBe("voicemail");
    expect(afterCall(normalizeDialRules({ retry: { maxAttempts: 3 }, voicemail: { action: "message", text: "Hi" } }).retry, 1, "voicemail", ended, true))
      .toEqual({ kind: "final", contactStatus: "completed", detail: "Voicemail left" });
    const r = afterCall(normalizeDialRules({ retry: { maxAttempts: 3, minGapMinutes: 240, rotateTimeOfDay: false }, voicemail: { action: "retry" } }).retry, 1, "voicemail", ended);
    expect(r).toMatchObject({ kind: "retry", detail: "Retry 2 of 3" });
    expect(afterCall(normalizeDialRules({ retry: { maxAttempts: 3 }, voicemail: { action: "hangup" } }).retry, 1, "voicemail", ended).kind).toBe("final");
  });
});

describe("CAL-12 A/B testing", () => {
  it("validates variants", () => {
    expect(() => normalizeVariants([{ name: "A", agentId: "a", weight: 50 }])).toThrow(/2 to 4/);
    expect(() => normalizeVariants([{ name: "A", agentId: "a", weight: 50 }, { name: "B", agentId: "a", weight: 50 }])).toThrow(/same/);
    expect(() => normalizeVariants([{ name: "A", agentId: "a", weight: 0 }, { name: "B", agentId: "b", weight: 50 }])).toThrow(/share/);
    expect(normalizeVariants([])).toEqual([]);
    expect(normalizeVariants([{ agentId: "a", weight: 70 }, { agentId: "a", firstMessage: "Hello!", weight: 30 }]).map((v) => v.name)).toEqual(["A", "B"]);
  });
  it("splits contacts exactly by the ratio, also when contacts arrive later", () => {
    const picks = assignByRatio({}, { a: 70, b: 30 }, 100);
    expect(picks.filter((x) => x === "a").length).toBe(70);
    expect(picks.slice(0, 10).filter((x) => x === "b").length).toBe(3);
    const more = assignByRatio({ a: 70, b: 30 }, { a: 70, b: 30 }, 10);
    expect(more.filter((x) => x === "a").length).toBe(7);
    // Shares changed after 50 calls each: the next 100 catch up to 1:3 overall.
    const after = assignByRatio({ a: 50, b: 50 }, { a: 25, b: 75 }, 100);
    expect(after.filter((x) => x === "b").length).toBe(100);
    expect(assignByRatio({}, { a: 1, b: 0 }, 3)).toEqual(["a", "a", "a"]);
  });
  it("tests the difference between two rates", () => {
    const t = twoProportionTest({ n: 100, k: 30 }, { n: 100, k: 50 });
    expect(t.z).toBeCloseTo(2.89, 1);
    expect(t.p).toBeCloseTo(0.0039, 3);
    expect(twoProportionTest({ n: 0, k: 0 }, { n: 10, k: 5 }).p).toBe(1);
    expect(neededPerVariant(0.1, 0.15)).toBeGreaterThan(600);
  });
  it("gives a hint: winner, too early, no data", () => {
    expect(abVerdict([{ id: "a", name: "A", trials: 0, successes: 0 }, { id: "b", name: "B", trials: 0, successes: 0 }]).kind).toBe("no_data");
    const w = abVerdict([{ id: "a", name: "A", trials: 200, successes: 20 }, { id: "b", name: "B", trials: 200, successes: 50 }]);
    expect(w).toMatchObject({ kind: "winner", leaderId: "b" });
    expect(w.text).toMatch(/^B is better: 25% vs 10%/);
    const early = abVerdict([{ id: "a", name: "A", trials: 20, successes: 4 }, { id: "b", name: "B", trials: 20, successes: 6 }]);
    expect(early).toMatchObject({ kind: "too_early", leaderId: "b" });
    expect(early.text).toMatch(/more calls per variant/);
  });
});

const fact = (p: Partial<CallFact>): CallFact => ({
  table: "plivo_calls", id: Math.random().toString(36).slice(2), startedAt: "2026-11-02T06:00:00.000Z", durationSec: 60, result: "answered", outcome: null, booked: false,
  credits: 1, agentId: "ag1", agentName: "Sara", variantId: null, variantName: null, callerId: "+97140000000", contactName: "X", phone: "+971500000000",
  localDay: "2026-11-02", localHour: 10, localDow: 1, ...p,
});

describe("CAL-11 analytics", () => {
  const facts: CallFact[] = [
    fact({ result: "no_answer", durationSec: 0, credits: 0, localHour: 9 }),
    fact({ result: "voicemail", durationSec: 20, credits: 1, localHour: 9 }),
    fact({ result: "answered", durationSec: 20, credits: 1, outcome: "not_interested", localHour: 10 }),
    fact({ result: "answered", durationSec: 95, credits: 2, outcome: "interested", localHour: 10 }),
    fact({ result: "answered", durationSec: 140, credits: 3, outcome: "appointment_booked", booked: true, localHour: 11, variantId: "v1", variantName: "B" }),
    fact({ result: null, durationSec: null, credits: 0, localHour: 11 }),
  ];
  it("the funnel follows the stages", () => {
    expect(funnel(facts)).toEqual({ dialed: 6, connected: 3, conversations: 2, interested: 2, appointments: 1 });
  });
  it("the CSV's 0/1 columns add up to the funnel (reconciles with the call records)", () => {
    const [head, ...lines] = factsCsv(facts).split("\r\n");
    const cols = head.split(",");
    const sum = (c: string) => lines.reduce((s, l) => s + Number(l.split(",")[cols.indexOf(c)]), 0);
    expect(lines.length).toBe(6);
    expect([sum("dialed"), sum("connected"), sum("over_30s"), sum("interested"), sum("appointment")]).toEqual([6, 3, 2, 2, 1]);
    expect(sum("credits")).toBe(costs(facts).credits);
  });
  it("cost per connected call, interested lead and appointment", () => {
    expect(costs(facts)).toEqual({ credits: 7, perConnected: 2.33, perInterested: 3.5, perAppointment: 7 });
    expect(costs([fact({ result: "no_answer", credits: 0 })]).perAppointment).toBeNull();
  });
  it("breakdowns and the best hours", () => {
    expect(breakdown(facts, "hour").map((r) => [r.label, r.dialed, r.connected])).toEqual([["09:00", 2, 0], ["10:00", 2, 2], ["11:00", 2, 1]]);
    expect(breakdown(facts, "variant")).toHaveLength(1);
    const many = [...Array(10)].map((_, i) => fact({ localHour: 14, result: i < 8 ? "answered" : "no_answer" }))
      .concat([...Array(10)].map((_, i) => fact({ localHour: 9, result: i < 3 ? "answered" : "no_answer" })));
    expect(bestHours(many).map((h) => [h.hour, h.rate])).toEqual([[14, 80], [9, 30]]);
    const cell = heatmap(many).find((c) => c.dow === 1 && c.hour === 14)!;
    expect([cell.dialed, cell.connected, cell.rate]).toEqual([10, 8, 80]);
  });
  it("local day and hour in the campaign's zone", () => {
    expect(localParts("2026-11-01T21:30:00Z", "Asia/Dubai")).toEqual({ day: "2026-11-02", hour: 1, dow: 1 });
  });
  it("the report period", () => {
    // Monday 9 Nov 2026, 09:00 in Dubai (05:00 UTC): last week's report.
    expect(duePeriod("weekly", "Asia/Dubai", new Date("2026-11-09T05:00:00Z"))).toMatchObject({ key: "W:2026-11-02", label: "2026-11-02 to 2026-11-08" });
    expect(duePeriod("weekly", "Asia/Dubai", new Date("2026-11-09T03:00:00Z"))).toBeNull();
    const d = duePeriod("daily", "Asia/Dubai", new Date("2026-11-09T05:00:00Z"))!;
    expect(d.key).toBe("D:2026-11-08");
    expect(d.from.toISOString()).toBe("2026-11-07T20:00:00.000Z");
  });
});

describe("CAL-10 warm transfer", () => {
  it("settings", () => {
    expect(normalizeLiveSettings({}).warmTransfer).toEqual({ enabled: false, ringSeconds: 30, maxReps: 3, callbackAfterMinutes: 60 });
    expect(() => normalizeLiveSettings({ warmTransfer: { ringSeconds: 5 } })).toThrow(/10 to 60/);
  });
  it("rings free team members with a phone, fewest open leads first", () => {
    const reps = [
      { id: "1", name: "Ali", phone: "+971501", active: true, away: false, availableNow: true, openLeads: 5 },
      { id: "2", name: "Mona", phone: "+971502", active: true, away: false, availableNow: true, openLeads: 1 },
      { id: "3", name: "Zed", phone: null, active: true, away: false, availableNow: true, openLeads: 0 },
      { id: "4", name: "Away", phone: "+971504", active: true, away: true, availableNow: true, openLeads: 0 },
      { id: "5", name: "Busy", phone: "+971505", active: true, away: false, availableNow: true, openLeads: 0 },
      { id: "6", name: "Night", phone: "+971506", active: true, away: false, availableNow: false, openLeads: 0 },
    ];
    expect(pickReps(reps, new Set(["5"]), 3).map((r) => r.name)).toEqual(["Mona", "Ali"]);
    expect(pickReps(reps, new Set(), 1).map((r) => r.name)).toEqual(["Busy"]);
    expect(pickReps(reps, new Set(), 3, "6").map((r) => r.name)).toEqual(["Night"]);
  });
  it("what the team member hears", () => {
    const s = fallbackSummary({ prospectName: "Omar Saeed", campaignName: "Villa launch", transcript: [{ role: "user", text: "Can I talk to someone about the 3-bed?" }, { role: "assistant", text: "Sure." }] });
    expect(s).toBe('Omar Saeed from the Villa launch campaign asked to speak with a person. Their last words: "Can I talk to someone about the 3-bed?".');
    expect(spokenSummary("Wants a viewing.", null)).toBe("Incoming transfer from your AI assistant. Wants a viewing. Press 1 to talk to the caller now.");
  });
});

describe("CAL-10 live hub (listen / take over)", async () => {
  const { liveHub } = await import("../live-calls/hub");
  const control = () => {
    const log: string[] = [];
    return {
      log,
      c: {
        engine: "plivo" as const, recordId: "row-1", startedAt: new Date(),
        sendToCaller: (b: string) => log.push(`caller:${b}`), interruptAi: () => log.push("interrupt"),
        note: (t: string) => log.push(`note:${t.slice(0, 20)}`), prompt: (t: string) => log.push(`prompt:${t}`),
        transcript: () => [{ role: "user" as const, text: "hello", timestamp: new Date() }],
      },
    };
  };
  const listener = (name: string) => { const got: any[] = []; return { got, l: { id: name, name, send: (e: any) => got.push(e) } }; };

  it("listeners hear both sides; nobody listening costs nothing", () => {
    const { c } = control();
    liveHub.register("k1", c);
    liveHub.callerAudio("k1", "AAA"); // no listener: dropped
    const a = listener("Ann");
    expect(liveHub.listen("k1", a.l)).toBe(true);
    liveHub.callerAudio("k1", "BBB");
    liveHub.agentAudio("k1", "CCC");
    liveHub.transcript("k1", "user", "Hi");
    expect(a.got.map((e) => e.type === "audio" ? `${e.who}:${e.b64}` : e.type)).toEqual(["takeover", "caller:BBB", "agent:CCC", "transcript"]);
    expect(liveHub.find(null, "row-1")?.key).toBe("k1");
    liveHub.unregister("k1");
    expect(a.got.at(-1)).toEqual({ type: "ended" });
    expect(liveHub.has("k1")).toBe(false);
  });

  it("one supervisor takes over: the AI is interrupted, their mic goes to the caller, handing back tells the AI", () => {
    const { c, log } = control();
    liveHub.register("k2", c);
    const a = listener("Ann"), b = listener("Bob");
    liveHub.listen("k2", b.l);
    expect(liveHub.takeover("k2", a.l)).toEqual({ ok: true });
    expect(liveHub.isTakenOver("k2")).toBe(true);
    expect(log).toContain("interrupt");
    expect(liveHub.takeover("k2", b.l)).toEqual({ ok: false, error: "Ann has this call" });
    liveHub.supervisorAudio("k2", b.l, "NOPE"); // only the one who has the call
    liveHub.supervisorAudio("k2", a.l, "MIC1");
    expect(log.filter((x) => x.startsWith("caller:"))).toEqual(["caller:MIC1"]);
    expect(b.got.some((e) => e.type === "audio" && e.b64 === "MIC1")).toBe(true); // Bob hears Ann
    liveHub.leave("k2", a.l); // leaving hands the call back
    expect(liveHub.isTakenOver("k2")).toBe(false);
    expect(log.some((x) => x.startsWith("note:A member of the team"))).toBe(true);
    expect(b.got.at(-1)).toEqual({ type: "takeover", by: null });
    liveHub.unregister("k2");
  });
});
