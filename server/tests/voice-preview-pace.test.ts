import { describe, it, expect, vi } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: {} }));

const { previewPace } = await import("../services/voice-preview");

describe("voice preview pace", () => {
  it("normal speed asks for nothing", () => {
    expect(previewPace(1)).toBeNull();
    expect(previewPace(undefined)).toBeNull();
    expect(previewPace("abc")).toBeNull();
  });
  it("another speed is asked for in words", () => {
    expect(previewPace(0.8)).toBe("Speak at about 0.8 times your normal pace (slower than usual).");
    expect(previewPace(1.2)).toBe("Speak at about 1.2 times your normal pace (faster than usual).");
  });
});
