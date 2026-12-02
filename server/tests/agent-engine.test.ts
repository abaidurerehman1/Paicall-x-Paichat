import { describe, it, expect } from "vitest";
import { runsOnOpenAI } from "@shared/agent-types";

describe("runsOnOpenAI", () => {
  it("is true for the OpenAI Realtime engines (no ElevenLabs side to sync)", () => {
    expect(runsOnOpenAI("twilio_openai")).toBe(true);
    expect(runsOnOpenAI("plivo")).toBe(true);
    expect(runsOnOpenAI("openai-sip")).toBe(true);
  });

  it("is false for ElevenLabs engines and when no engine is set", () => {
    expect(runsOnOpenAI("twilio")).toBe(false);
    expect(runsOnOpenAI("elevenlabs-sip")).toBe(false);
    expect(runsOnOpenAI(null)).toBe(false);
    expect(runsOnOpenAI(undefined)).toBe(false);
  });
});
