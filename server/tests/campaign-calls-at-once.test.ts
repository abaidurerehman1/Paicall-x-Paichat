import { describe, it, expect, vi } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: {} }));

const { hasDialSlot } = await import("../calling/campaign-queue");

// Twilio + OpenAI / Plivo runs: "Calls at once = 1" with two numbers dialed both within 0.3 s, because the first call
// was not "active" yet while it was still being placed.
describe("calls at once", () => {
  it("a call still being placed takes the slot", () => {
    expect(hasDialSlot(0, 1, 1)).toBe(false);
    expect(hasDialSlot(1, 0, 1)).toBe(false);
  });

  it("the next contact is dialed once the slot is free", () => {
    expect(hasDialSlot(0, 0, 1)).toBe(true);
  });

  it("counts active and placing calls together against a larger limit", () => {
    expect(hasDialSlot(2, 0, 3)).toBe(true);
    expect(hasDialSlot(2, 1, 3)).toBe(false);
  });

  it("a missing or zero limit still allows one call at a time", () => {
    expect(hasDialSlot(0, 0, 0)).toBe(true);
    expect(hasDialSlot(0, 1, 0)).toBe(false);
  });
});
