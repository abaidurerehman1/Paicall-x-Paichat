import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));

import { ElevenLabsService } from "../services/elevenlabs";

/** Fake ElevenLabs audio endpoint answering with `bytes` bytes of audio. */
function mockAudio(bytes: number) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(bytes), { status: 200, headers: { "content-type": "audio/mpeg" } })));
}

describe("ElevenLabsService.getConversationAudio", () => {
  const service = new ElevenLabsService("test-key");

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the audio of a call that connected", async () => {
    mockAudio(50_000);

    const result = await service.getConversationAudio("conv_1");

    expect(result.audioBuffer?.length).toBe(50_000);
    expect(result.contentType).toBe("audio/mpeg");
  });

  it("reports no audio for a call that never connected (a bare 44-byte header)", async () => {
    mockAudio(44);

    const result = await service.getConversationAudio("conv_2");

    expect(result.audioBuffer).toBeNull();
    expect(result.error).toMatch(/no audio/);
  });
});
