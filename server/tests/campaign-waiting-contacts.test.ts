import { describe, it, expect, vi } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: {} }));
vi.mock("../services/email-service", () => ({ emailService: {} }));

const { campaignStatusAfterBatch } = await import("../services/campaign-executor");

// A campaign with "1 call at a time" and two numbers: the first batch holds one number, the second waits. ElevenLabs
// reports that batch "completed" as soon as the call is placed; the campaign used to be marked completed then and the
// second number was never called.
describe("campaign status after an ElevenLabs batch", () => {
  it("stays running while contacts wait for the next batch", () => {
    expect(campaignStatusAfterBatch("completed", 1)).toBe("running");
  });

  it("is completed when nobody is waiting", () => {
    expect(campaignStatusAfterBatch("completed", 0)).toBe("completed");
  });

  it("a failed or cancelled batch ends the campaign as before", () => {
    expect(campaignStatusAfterBatch("failed", 3)).toBe("failed");
    expect(campaignStatusAfterBatch("cancelled", 3)).toBe("cancelled");
  });

  it("a batch still going changes nothing", () => {
    expect(campaignStatusAfterBatch("pending", 1)).toBeNull();
    expect(campaignStatusAfterBatch("in_progress", 0)).toBeNull();
  });
});
