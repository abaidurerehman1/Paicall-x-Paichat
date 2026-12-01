import { describe, it, expect, vi, beforeEach } from "vitest";

const agentsRows: Array<{ id: string; eleven_labs_agent_id: string }> = [];
vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: agentsRows })) } }));
const settings = new Map<string, unknown>();
vi.mock("../storage", () => ({
  storage: {
    getGlobalSetting: vi.fn(async (k: string) => (settings.has(k) ? { value: settings.get(k) } : undefined)),
    updateGlobalSetting: vi.fn(async (k: string, v: unknown) => void settings.set(k, v)),
  },
}));

/** Fake ElevenLabs agents by id: their prompt tools, or missing (404). */
const elevenLabs = new Map<string, any[] | "missing" | "down">();
const patches: Array<{ id: string; payload: any }> = [];
vi.mock("../services/elevenlabs", () => ({
  ElevenLabsService: class {
    async getAgent(id: string) {
      const tools = elevenLabs.get(id);
      if (tools === "missing") throw new Error("ElevenLabs API error: 404 - document_not_found");
      if (tools === "down") throw new Error("ElevenLabs API error: 503");
      return { conversation_config: { agent: { prompt: { tools } } } };
    }
    async patchAgentRaw(id: string, payload: any) {
      patches.push({ id, payload });
      elevenLabs.set(id, payload.conversation_config.agent.prompt.tools);
    }
  },
}));
vi.mock("../services/elevenlabs-pool", () => ({ ElevenLabsPoolService: { getCredentialForAgent: vi.fn(async () => ({ apiKey: "k" })) } }));

const { END_CALL_TOOL, ensureEndCallTool, backfillEndCallTool } = await import("../services/end-call-tool");
const { ElevenLabsService } = await import("../services/elevenlabs");

const knowledgeTool = { type: "webhook", name: "ask_knowledge_abc", api_schema: { url: "https://app.example.com/rag" } };

describe("ensureEndCallTool", () => {
  beforeEach(() => {
    patches.length = 0;
    elevenLabs.clear();
  });

  it("adds end_call to an agent without it, keeping its other tools", async () => {
    elevenLabs.set("el_1", [knowledgeTool]);

    expect(await ensureEndCallTool(new (ElevenLabsService as any)(), "el_1")).toBe(true);
    expect(patches[0].payload).toEqual({ conversation_config: { agent: { prompt: { tools: [knowledgeTool, END_CALL_TOOL] } } } });
  });

  it("leaves an agent that already has it alone", async () => {
    elevenLabs.set("el_2", [{ type: "system", name: "end_call", description: "x" }]);

    expect(await ensureEndCallTool(new (ElevenLabsService as any)(), "el_2")).toBe(false);
    expect(patches).toHaveLength(0);
  });
});

describe("backfillEndCallTool", () => {
  beforeEach(() => {
    patches.length = 0;
    elevenLabs.clear();
    settings.clear();
    agentsRows.length = 0;
  });

  it("fixes every agent once, skips agents removed at ElevenLabs, and does not run again", async () => {
    agentsRows.push({ id: "a1", eleven_labs_agent_id: "el_1" }, { id: "a2", eleven_labs_agent_id: "el_2" }, { id: "a3", eleven_labs_agent_id: "el_gone" });
    elevenLabs.set("el_1", [knowledgeTool]).set("el_2", [END_CALL_TOOL]).set("el_gone", "missing");

    expect(await backfillEndCallTool()).toEqual({ added: 1, failed: 0 });
    expect(await backfillEndCallTool()).toEqual({ added: 0, failed: 0 });
    expect(patches.map((p) => p.id)).toEqual(["el_1"]);
  });

  it("is retried at the next start when an agent could not be reached", async () => {
    agentsRows.push({ id: "a1", eleven_labs_agent_id: "el_down" });
    elevenLabs.set("el_down", "down");

    expect(await backfillEndCallTool()).toEqual({ added: 0, failed: 1 });
    elevenLabs.set("el_down", []);
    expect(await backfillEndCallTool()).toEqual({ added: 1, failed: 0 });
  });
});
