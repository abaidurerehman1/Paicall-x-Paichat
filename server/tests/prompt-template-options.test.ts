/**
 * Voice tone / personality dropdown options shared by the prompt template form and the agent
 * pickers. Pure.
 */
import { describe, expect, it } from "vitest";
import { PERSONALITY_OPTIONS, VOICE_TONE_OPTIONS, optionsWithCurrent } from "@shared/prompt-template-options";

describe("tone and personality options", () => {
  it("have unique, non-empty values (Radix Select items cannot hold an empty value)", () => {
    for (const list of [VOICE_TONE_OPTIONS, PERSONALITY_OPTIONS]) {
      const values = list.map((o) => o.value);
      expect(new Set(values).size).toBe(values.length);
      expect(values.every((v) => v.trim().length > 0)).toBe(true);
    }
  });

  it("keep every value the agent screens and use-case presets already save", () => {
    const tones = VOICE_TONE_OPTIONS.map((o) => o.value);
    const personalities = PERSONALITY_OPTIONS.map((o) => o.value);
    expect(tones).toEqual(expect.arrayContaining(["professional", "friendly", "casual", "formal", "empathetic", "confident"]));
    expect(personalities).toEqual(
      expect.arrayContaining(["helpful", "enthusiastic", "empathetic", "direct", "professional", "patient", "inquisitive", "curious", "energetic"]),
    );
  });
});

describe("optionsWithCurrent", () => {
  it("returns the list unchanged for a listed or empty value", () => {
    expect(optionsWithCurrent(VOICE_TONE_OPTIONS, "friendly")).toEqual(VOICE_TONE_OPTIONS);
    expect(optionsWithCurrent(VOICE_TONE_OPTIONS, "")).toEqual(VOICE_TONE_OPTIONS);
    expect(optionsWithCurrent(VOICE_TONE_OPTIONS, "   ")).toEqual(VOICE_TONE_OPTIONS);
    expect(optionsWithCurrent(VOICE_TONE_OPTIONS, null)).toEqual(VOICE_TONE_OPTIONS);
    expect(optionsWithCurrent(VOICE_TONE_OPTIONS, undefined)).toEqual(VOICE_TONE_OPTIONS);
  });

  it("adds a saved free-text value as a last, custom option so it still shows as selected", () => {
    const legacy = "Warm, confident, professional";
    const opts = optionsWithCurrent(VOICE_TONE_OPTIONS, legacy);
    expect(opts).toHaveLength(VOICE_TONE_OPTIONS.length + 1);
    expect(opts[opts.length - 1]).toEqual({ value: legacy, label: legacy, description: "", custom: true });
    expect(opts.filter((o) => o.custom)).toHaveLength(1);
  });

  it("does not modify the shared list", () => {
    const before = PERSONALITY_OPTIONS.length;
    optionsWithCurrent(PERSONALITY_OPTIONS, "Bubbly");
    expect(PERSONALITY_OPTIONS).toHaveLength(before);
  });
});
