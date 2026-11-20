import { describe, expect, it } from "vitest";
import { draftText, fallbackDraft, normalizeCriteria, normalizeDraft } from "@shared/prospecting";

// PRO-03: the AI sometimes answers a text field (the call script) with an object or a list; the draft showed
// "[object Object]". It is turned into readable numbered text instead.
describe("draft text from the AI", () => {
  it("a script given as sections becomes numbered 'Section: text' lines", () => {
    const script = { opening: "Hi, this is AIDA.", qualifyingQuestion: "Do you handle bookings by phone?", value: "We answer 24/7.", opt_out: "Say stop anytime." };
    expect(draftText(script)).toBe(
      "1. Opening: Hi, this is AIDA.\n2. Qualifying question: Do you handle bookings by phone?\n3. Value: We answer 24/7.\n4. Opt out: Say stop anytime.");
  });

  it("a list becomes numbered lines, and keeps numbers it already has", () => {
    expect(draftText(["Greet", "Ask", "Book"])).toBe("1. Greet\n2. Ask\n3. Book");
    expect(draftText(["1. Greet", "2. Ask"])).toBe("1. Greet\n2. Ask");
  });

  it("nested sections, empty parts and plain text", () => {
    expect(draftText({ objections: ["Too busy: it takes 15 minutes", ""], booking: null })).toBe("1. Objections: 1. Too busy: it takes 15 minutes");
    expect(draftText("  plain text  ")).toBe("plain text");
    expect(draftText(undefined)).toBe("");
  });

  it("the draft never stores [object Object]", () => {
    const base = fallbackDraft(normalizeCriteria({}), { offer: null, objective: null }, "Atlas AI");
    const d = normalizeDraft({ agent: { script: { opening: "Hi there", booking: "Tuesday or Wednesday?" } }, proposal: ["We answer calls.", "Free demo."] }, base);
    expect(d.agent.script).toBe("1. Opening: Hi there\n2. Booking: Tuesday or Wednesday?");
    expect(d.proposal).toBe("1. We answer calls.\n2. Free demo.");
    expect(JSON.stringify(d)).not.toContain("[object Object]");
    // An empty structure keeps what was there.
    expect(normalizeDraft({ agent: { script: {} } }, base).agent.script).toBe(base.agent.script);
  });
});
