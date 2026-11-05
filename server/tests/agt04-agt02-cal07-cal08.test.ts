/**
 * AGT-04 knowledge entries; AGT-02 playbook (validation, prompt, answers, escalation); CAL-07 outcomes; CAL-08 callback times.
 */
import { describe, expect, it } from "vitest";
import { answerSources, normalizeStructured, refreshDue, structuredText, textHash, KnowledgeInputError } from "@shared/knowledge";
import { compilePlaybook, normalizePlaybook, parseAnswers, PlaybookInputError, ruleHits, answerKey } from "@shared/playbook";
import { composePrompt, instructionsFromPrompt, normalizeEmployee } from "@shared/ai-employees";
import {
  DEFAULT_OUTCOMES, FALLBACK_OUTCOME, normalizeOutcomes, OutcomeInputError, outcomeFromLegacy, parseClassification, transcriptAsText, customerLines,
} from "@shared/call-outcomes";
import { callbackContext, parseCallbackTime, validCallbackTime, zonedTime } from "@shared/callbacks";

describe("AGT-04 knowledge library", () => {
  it("a catalogue is indexed with its current prices", () => {
    const s = normalizeStructured("catalog", { items: [{ name: "2-bed villa", price: "2,450,000", currency: "aed", unit: "unit" }, { name: "Viewing" }] });
    const text = structuredText("Villas", s);
    expect(text).toContain("2-bed villa — price: AED 2,450,000 per unit");
    expect(text).toContain("Viewing — price on request");
    expect(() => normalizeStructured("catalog", { items: [{ name: "x", price: "abc" }] })).toThrow(KnowledgeInputError);
  });
  it("FAQ, hours, website", () => {
    expect(structuredText("FAQ", normalizeStructured("faq", { items: [{ question: "Pets?", answer: "Yes" }] }))).toContain("Q: Pets?\nA: Yes");
    const h = normalizeStructured("hours", { days: [{ day: "Monday", open: "09:00", close: "18:00" }], timezone: "Asia/Dubai" });
    const t = structuredText("Office", h);
    expect(t).toContain("Monday: 09:00 – 18:00");
    expect(t).toContain("Sunday: closed");
    expect(() => normalizeStructured("hours", { days: [{ day: "Monday", open: "9am", close: "6pm" }] })).toThrow(/HH:MM/);
    expect(normalizeStructured("website", { url: "palm.example/prices", refresh: "daily" })).toEqual({ kind: "website", url: "https://palm.example/prices", refresh: "daily" });
    expect(() => normalizeStructured("website", { url: "ftp://x" })).toThrow(KnowledgeInputError);
  });
  it("re-crawl timing and change detection", () => {
    const now = new Date("2026-11-05T12:00:00Z");
    expect(refreshDue("daily", new Date("2026-11-04T11:00:00Z"), now)).toBe(true);
    expect(refreshDue("weekly", new Date("2026-11-01T12:00:00Z"), now)).toBe(false);
    expect(refreshDue("off", null, now)).toBe(false);
    expect(textHash("a  b\nc")).toBe(textHash("a b c"));
    expect(textHash("price 10")).not.toBe(textHash("price 11"));
  });
  it("answer sources: unique names, best first", () => {
    expect(answerSources([{ file_name: "faq", score: 0.4 }, { file_name: "prices.pdf", score: 0.9 }, { file_name: "faq", score: 0.3 }])).toEqual(["prices.pdf", "faq"]);
  });
});

describe("AGT-02 playbook", () => {
  const raw = {
    objective: "Book a viewing", openingLine: "Hi, Sara from Palm Homes!",
    questions: [{ question: "What is your budget?", type: "number" }, { question: "How many bedrooms?", type: "choice", options: ["1", "2", "3+"], required: false }],
    objections: [{ objection: "Too expensive", response: "We have payment plans over 5 years." }],
    dos: ["Confirm the date back"], donts: ["Promise discounts"], closing: "Offer Tuesday or Thursday viewings",
    escalations: [{ trigger: "keyword", value: "lawyer, complaint", action: "notify" }, { trigger: "high_value", value: "5,000,000", action: "task" }, { trigger: "asks_for_human", action: "transfer" }],
  };
  it("a playbook from a form", () => {
    const p = normalizePlaybook(raw);
    expect(p.questions.map((q) => q.key)).toEqual(["what_is_your_budget", "how_many_bedrooms"]);
    expect(p.escalations[1].value).toBe("5000000");
    expect(() => normalizePlaybook({ questions: [{ question: "x", type: "choice", options: ["a"] }] })).toThrow(PlaybookInputError);
    expect(() => normalizePlaybook({ escalations: [{ trigger: "keyword", action: "notify" }] })).toThrow(/words/);
    expect(answerKey("2 Budget?")).toBe("q_2_budget");
  });
  it("compiles into the prompt every channel gets, and comes back out", () => {
    const p = normalizePlaybook(raw);
    const text = compilePlaybook(p);
    expect(text).toContain("1. What is your budget? (required");
    expect(text).toContain('- "Too expensive" → We have payment plans over 5 years.');
    expect(text).toContain("Never:\n- Promise discounts");
    expect(text).toContain("If the customer asks for a person, a manager or a human: transfer the call");
    const e = { name: "Sara", role: "consultant", department: null, objectives: null, tone: null, languages: [] as string[] };
    const prompt = composePrompt({ ...e, instructions: "Be warm.", playbook: p });
    expect(prompt.endsWith(text)).toBe(true);
    expect(instructionsFromPrompt(prompt, e)).toBe("Be warm.");
    expect(instructionsFromPrompt(composePrompt({ ...e, role: null, instructions: "Only text", playbook: p }), { ...e, role: null })).toBe("Only text");
  });
  it("a sales agent without writing a prompt; transfer escalation needs a number", () => {
    expect(normalizeEmployee({ name: "Sara", playbook: { objective: "Book viewings" }, channels: { web_chat: { enabled: true } } }).playbook.objective).toBe("Book viewings");
    expect(() => normalizeEmployee({ name: "Sara", playbook: raw, channels: { phone: { enabled: true } } })).toThrow(/transfer/);
  });
  it("answers are read safely and stored by field", () => {
    const p = normalizePlaybook(raw);
    expect(parseAnswers(p, '{"answers":{"what_is_your_budget":"about 2.5M AED","how_many_bedrooms":"3+"}}')).toEqual({ what_is_your_budget: 2.5, how_many_bedrooms: "3+" });
    expect(parseAnswers(p, '{"answers":{"how_many_bedrooms":"five"}}')).toEqual({});
  });
  it("escalation rules on words and amounts", () => {
    const p = normalizePlaybook(raw);
    expect(ruleHits(p, "I will call my lawyer").map((e) => e.trigger)).toEqual(["keyword"]);
    expect(ruleHits(p, "our budget is 6 million").map((e) => e.trigger)).toEqual(["high_value"]);
    expect(ruleHits(p, "budget 2,000,000")).toEqual([]);
  });
});

describe("CAL-07 outcomes", () => {
  it("built-ins are always there and keep their meaning", () => {
    const list = normalizeOutcomes([{ key: "voicemail_left", label: "Voicemail left", action: "none" }, { key: "interested", label: "Hot", action: "task" }]);
    expect(list.map((o) => o.key)).toEqual(["voicemail_left", "interested", ...DEFAULT_OUTCOMES.filter((d) => d.key !== "interested").map((d) => d.key)]);
    expect(list.find((o) => o.key === "interested")).toMatchObject({ label: "Hot", action: "task", builtIn: true });
    expect(() => normalizeOutcomes([{ key: "do_not_call", label: "DNC", action: "none" }])).toThrow(OutcomeInputError);
    expect(() => normalizeOutcomes([{ key: "x", label: "X" }])).toThrow(OutcomeInputError);
  });
  it("exactly one outcome: unknown answers fall back", () => {
    expect(parseClassification(DEFAULT_OUTCOMES, '{"outcome":"callback_requested","confidence":91,"callbackWhen":"tomorrow 3pm","summary":"Busy now"}'))
      .toEqual({ outcome: "callback_requested", confidence: 91, callbackWhen: "tomorrow 3pm", summary: "Busy now" });
    expect(parseClassification(DEFAULT_OUTCOMES, '{"outcome":"maybe"}').outcome).toBe(FALLBACK_OUTCOME);
    expect(outcomeFromLegacy("hot")).toBe("interested");
    expect(outcomeFromLegacy("appointment_booked")).toBe("appointment_booked");
    expect(outcomeFromLegacy("")).toBeNull();
  });
  it("transcripts from every engine", () => {
    expect(transcriptAsText([{ role: "agent", message: "Hi" }, { role: "user", message: "Call me tomorrow" }])).toBe("Agent: Hi\nUser: Call me tomorrow");
    expect(customerLines("Agent: price is 5M\nUser: too much")).toBe("too much");
  });
});

describe("CAL-08 callback times", () => {
  const now = new Date("2026-11-05T10:00:00Z"); // Thursday, 14:00 in Dubai
  const dubai = "Asia/Dubai";
  it("relative times in the contact's zone", () => {
    expect(parseCallbackTime("tomorrow at 3pm", now, dubai)!.toISOString()).toBe("2026-11-06T11:00:00.000Z");
    expect(parseCallbackTime("in 2 hours", now, dubai)!.toISOString()).toBe("2026-11-05T12:00:00.000Z");
    expect(parseCallbackTime("Monday 10:30", now, dubai)!.toISOString()).toBe("2026-11-09T06:30:00.000Z");
    expect(parseCallbackTime("at 4", now, dubai)!.toISOString()).toBe("2026-11-05T12:00:00.000Z"); // 4 pm today
    expect(parseCallbackTime("9am", now, dubai)!.toISOString()).toBe("2026-11-06T05:00:00.000Z"); // already past today → tomorrow
    expect(parseCallbackTime("2026-11-07T15:00", now, dubai)!.toISOString()).toBe("2026-11-07T11:00:00.000Z");
    expect(parseCallbackTime("tomorrow afternoon", now, dubai)!.toISOString()).toBe("2026-11-06T11:00:00.000Z");
    expect(parseCallbackTime("whenever", now, dubai)).toBeNull();
  });
  it("daylight saving and limits", () => {
    expect(zonedTime(2026, 3, 30, 9, 0, "Europe/London").toISOString()).toBe("2026-03-30T08:00:00.000Z");
    expect(validCallbackTime(new Date(now.getTime() + 10_000), now)).toBe(false);
    expect(validCallbackTime(new Date(now.getTime() + 61 * 86_400_000), now)).toBe(false);
  });
  it("the callback opens with context", () => {
    const t = callbackContext({ requestedAt: new Date("2026-11-04T09:00:00Z"), now, timeZone: dubai, reason: "the 2-bed villa", summary: "Wants a viewing", name: "Omar" });
    expect(t).toContain("as discussed yesterday about the 2-bed villa");
    expect(t).toContain("What was said last time: Wants a viewing");
  });
});
