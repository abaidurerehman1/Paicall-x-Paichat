import { describe, expect, it } from "vitest";
import { DEFAULT_HANDOVER_SETTINGS as S, detectHandover, isHumanRequest, matchKeyword, negativeScore } from "../handover/detect";

describe("CHT-04 asking for a person", () => {
  it.each([
    "I want to talk to a person",
    "Can I speak with someone please?",
    "connect me to an agent",
    "human please",
    "Agent!",
    "I need a real person",
    "transfer me to customer service",
    "I don't want a bot",
    "can you put me through to the support team",
    "quiero hablar con una persona",
    "أريد التحدث مع موظف",
    "kisi insaan se baat karni hai",
  ])("detects %s", (t) => expect(isHumanRequest(t)).toBe(true));

  it.each([
    "What are your opening hours?",
    "How much is a person ticket for 2 people?",
    "The agent fee is included?",
    "Is parking available for staff and visitors",
    "Thanks, that helps",
  ])("does not trigger on %s", (t) => expect(isHumanRequest(t)).toBe(false));
});

describe("CHT-04 upset customers and keywords", () => {
  it("scores angry messages", () => {
    expect(negativeScore("This is the WORST service, absolutely useless!!!")).toBeGreaterThanOrEqual(2);
    expect(negativeScore("THIS IS RIDICULOUS I HAVE WAITED FOR HOURS")).toBeGreaterThanOrEqual(2);
    expect(negativeScore("Thanks a lot, great help")).toBe(0);
    expect(negativeScore("The worst part is choosing a colour")).toBe(1); // one word is not enough
  });

  it("matches owner keywords as whole words, any case", () => {
    expect(matchKeyword("I want a REFUND for my order", ["refund", "complaint"])).toBe("refund");
    expect(matchKeyword("refunded already?", ["refund"])).toBeNull();
    expect(matchKeyword("cancel my booking", ["cancel my booking"])).toBe("cancel my booking");
    expect(matchKeyword("price (approx)?", ["(approx"])).toBe("(approx"); // special characters are literal
  });
});

describe("CHT-04 detectHandover priority and settings", () => {
  it("person request first, then keyword, then sentiment", () => {
    const s = { ...S, keywords: ["refund"] };
    expect(detectHandover("refund now, let me talk to a person", s)?.reason).toBe("human_request");
    expect(detectHandover("I want a refund", s)?.reason).toBe("keyword");
    expect(detectHandover("Terrible, useless service!!!", s)?.reason).toBe("negative_sentiment");
    expect(detectHandover("What time do you open?", s)).toBeNull();
  });

  it("respects switches", () => {
    expect(detectHandover("talk to a human", { ...S, enabled: false })).toBeNull();
    expect(detectHandover("talk to a human", { ...S, onHumanRequest: false })).toBeNull();
    expect(detectHandover("Terrible, useless service!!!", { ...S, onNegativeSentiment: false })).toBeNull();
  });
});
