import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "recordings-test-"));
process.env.RECORDINGS_DIR = dir;

vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));

const store = await import("../services/recording-store");
const { RecordingService } = await import("../services/recording-service");

const audio = (bytes = 4096, fill = 7) => Buffer.alloc(bytes, fill);

describe("recording store (server disk)", () => {
  beforeAll(async () => {
    await fs.mkdir(dir, { recursive: true });
  });

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("saves, reads back and deletes a call's recording", async () => {
    expect(await store.saveRecording("call-1", audio(), "audio/mpeg")).toBe(true);

    expect(await store.readRecording("call-1")).toEqual({ audioBuffer: audio(), contentType: "audio/mpeg" });
    expect(await store.deleteRecording("call-1")).toBe(true);
    expect(await store.readRecording("call-1")).toBeNull();
    expect(await store.deleteRecording("call-1")).toBe(false);
  });

  it("keeps one file per call: a new save in another format replaces the old one", async () => {
    await store.saveRecording("call-2", audio(4096, 1), "audio/mpeg");
    await store.saveRecording("call-2", audio(4096, 2), "audio/wav; codecs=1");

    expect(await store.readRecording("call-2")).toEqual({ audioBuffer: audio(4096, 2), contentType: "audio/wav" });
    expect((await fs.readdir(dir)).filter((n) => n.startsWith("call-2."))).toEqual(["call-2.wav"]);
  });

  it("refuses audio that is only a file header and ids that are not call ids", async () => {
    expect(await store.saveRecording("call-3", audio(44), "audio/mpeg")).toBe(false);
    expect(await store.saveRecording("../escape", audio(), "audio/mpeg")).toBe(false);
    expect(await store.readRecording("../escape")).toBeNull();
    expect(await fs.readdir(dir)).not.toContain("call-3.mp3");
  });

  it("sweeps recordings of deleted calls and stale half-written files, keeping the rest", async () => {
    await store.saveRecording("kept", audio(), "audio/mpeg");
    await store.saveRecording("gone", audio(), "audio/mpeg");
    const staleTemp = path.join(dir, "half.123-1.tmp");
    await fs.writeFile(staleTemp, "x");
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    await fs.utimes(staleTemp, old, old);
    const freshTemp = path.join(dir, "writing.456-2.tmp");
    await fs.writeFile(freshTemp, "x");

    const removed = await store.sweepOrphanRecordings(async (ids) => new Set(ids.filter((id) => id !== "gone")));

    expect(removed).toBe(2);
    const left = await fs.readdir(dir);
    expect(left).toContain("kept.mp3");
    expect(left).toContain("writing.456-2.tmp");
    expect(left).not.toContain("gone.mp3");
    expect(left).not.toContain("half.123-1.tmp");
  });
});

describe("RecordingService with the disk copy", () => {
  const call = (id: string, extra: Record<string, unknown> = {}) =>
    ({ id, elevenLabsConversationId: "conv_1", recordingUrl: null, twilioSid: null, metadata: {}, ...extra }) as any;

  it("plays the saved copy without asking the provider", async () => {
    await store.saveRecording("call-disk", audio(), "audio/mpeg");
    const service = new RecordingService();
    const fetchSpy = vi.spyOn(service, "fetchElevenLabsRecording");

    const result = await service.getRecordingAudio(call("call-disk"));

    expect(result).toEqual({ audioBuffer: audio(), contentType: "audio/mpeg", source: "disk" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("saves a recording fetched from the provider, so the next play comes from disk", async () => {
    const service = new RecordingService();
    vi.spyOn(service, "fetchElevenLabsRecording").mockResolvedValue({ audioBuffer: audio(5000, 3), contentType: "audio/mpeg", source: "elevenlabs" });

    const first = await service.getRecordingAudio(call("call-fetched"));
    const second = await service.getRecordingAudio(call("call-fetched"));

    expect(first).toMatchObject({ source: "elevenlabs" });
    expect(second).toEqual({ audioBuffer: audio(5000, 3), contentType: "audio/mpeg", source: "disk" });
  });

  it("does not play a recording that was deleted under retention or a privacy request", async () => {
    await store.saveRecording("call-erased", audio(), "audio/mpeg");

    const result = await new RecordingService().getRecordingAudio(call("call-erased", { metadata: { recordingDeletedAt: "2026-12-01" } }));

    expect(result).toMatchObject({ error: "This recording was deleted" });
  });

  it("deletes the saved copy along with the provider's", async () => {
    await store.saveRecording("call-delete", audio(), "audio/mpeg");

    const done = await new RecordingService().deleteRecordingAtProvider({ id: "call-delete", elevenLabsConversationId: null, recordingUrl: null, metadata: {} });

    expect(done).toEqual(["disk"]);
    expect(await store.readRecording("call-delete")).toBeNull();
  });
});
