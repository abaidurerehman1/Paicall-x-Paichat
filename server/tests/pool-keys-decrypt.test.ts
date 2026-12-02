import { describe, it, expect, vi, beforeEach } from "vitest";

process.env.INTEGRATIONS_ENCRYPTION_KEY ||= "test-encryption-key-for-pool-keys-0123456789";

/** The pools pick a key with raw SQL (FOR UPDATE SKIP LOCKED), which skips the secretText column's decryption. */
const execute = vi.fn();
vi.mock("../db", () => ({ db: { execute: (...a: unknown[]) => execute(...a) }, pool: {} }));

const { sealSecret } = await import("../integrations/crypto");
const { OpenAIPoolService } = await import("../engines/plivo/services/openai-pool.service");
const { ElevenLabsPoolService } = await import("../services/elevenlabs-pool");

const row = (apiKey: string) => ({
  id: "cred1", name: "Primary", api_key: apiKey, model_tier: "paid", max_concurrency: 50, current_load: 1,
  total_assigned_agents: 0, total_assigned_users: 0, max_agents_threshold: 100, is_active: true,
});

beforeEach(() => execute.mockReset());

describe("calling pool keys stored encrypted", () => {
  it("OpenAI pool hands the plain key to the call, not the stored 'v1:' text", async () => {
    execute.mockResolvedValue({ rows: [row(sealSecret("sk-live-abc123"))] });
    const cred = await OpenAIPoolService.reserveSlot();
    expect(cred?.apiKey).toBe("sk-live-abc123");
  });

  it("still reads a key saved before encryption", async () => {
    execute.mockResolvedValue({ rows: [row("sk-old-plain")] });
    expect((await OpenAIPoolService.reserveSlot())?.apiKey).toBe("sk-old-plain");
  });

  it("ElevenLabs pool does the same", async () => {
    execute.mockResolvedValue({ rows: [row(sealSecret("xi-key-789"))] });
    const cred = await ElevenLabsPoolService.reserveSlot();
    expect(cred?.apiKey).toBe("xi-key-789");
  });
});
