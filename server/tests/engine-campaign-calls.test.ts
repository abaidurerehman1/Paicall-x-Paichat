import { describe, it, expect, vi } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: {} }));

const { engineCallAsCall, isNonElevenLabsBatchJob } = await import("../calling/engine-campaign-calls");

const at = new Date("2026-12-02T11:00:07Z");
const row = {
  id: "imVItlJisux9jtYLViWyF", userId: "u1", campaignId: "camp1", contactId: "c1", agentId: "a1",
  twilioPhoneNumberId: "p1", openaiCredentialId: null, twilioCallSid: "CAf033", fromNumber: "+14795282832",
  toNumber: "+923160698655", openaiSessionId: null, openaiVoice: null, openaiModel: null, status: "completed",
  callDirection: "outgoing", duration: 38, recordingUrl: "/recordings/x.mp3", recordingDuration: 38, transcript: "hi",
  aiSummary: null, leadQualityScore: null, sentiment: null, classification: null, keyPoints: null, nextActions: null,
  wasTransferred: false, transferredTo: null, transferredAt: null, startedAt: at, answeredAt: at, endedAt: at,
  metadata: { batchCall: true }, globalContactId: null, createdAt: at,
} as any;

describe("OpenAI-engine campaign calls", () => {
  it("read as campaign calls: status, contact, duration, recording and the engine", () => {
    const call = engineCallAsCall(row, "twilio_openai");
    expect(call).toMatchObject({
      id: row.id, campaignId: "camp1", contactId: "c1", status: "completed", duration: 38, toNumber: "+923160698655",
      phoneNumber: "+923160698655", twilioSid: "CAf033", recordingUrl: "/recordings/x.mp3", engineType: "twilio_openai",
    });
    expect(call.metadata).toMatchObject({ batchCall: true, telephonyProvider: "twilio_openai" });
  });

  it("takes a Plivo call's UUID as its provider ID", () => {
    const { twilioCallSid, ...rest } = row;
    expect(engineCallAsCall({ ...rest, plivoCallUuid: "uuid-1", plivoPhoneNumberId: "p1", recordingId: null } as any, "plivo").twilioSid).toBe("uuid-1");
  });

  it("recognise engine runs by their batch job ID", () => {
    expect(isNonElevenLabsBatchJob("twilio-openai-camp1")).toBe(true);
    expect(isNonElevenLabsBatchJob("plivo-camp1")).toBe(true);
    expect(isNonElevenLabsBatchJob("btcal_01jx")).toBe(false);
  });
});
