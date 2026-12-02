import { describe, it, expect, vi } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: {} }));
vi.mock("../services/email-service", () => ({ emailService: {} }));

const { isNonElevenLabsBatchJob } = await import("../services/campaign-executor");

describe("campaign batch job IDs", () => {
  it("keeps Twilio-OpenAI and Plivo runs away from ElevenLabs batch calling", () => {
    expect(isNonElevenLabsBatchJob("twilio-openai-0479a453-8340-4344-a1d6-e50d9dde712a")).toBe(true);
    expect(isNonElevenLabsBatchJob("twilio_openai-abc")).toBe(true);
    expect(isNonElevenLabsBatchJob("plivo-abc")).toBe(true);
  });

  it("sends real ElevenLabs batch IDs to ElevenLabs", () => {
    expect(isNonElevenLabsBatchJob("btcal_01jx2abc")).toBe(false);
  });
});
