import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock("../calling/compliance", () => ({ assertDialable: vi.fn(async () => {}) }));

import { ElevenLabsService, takesFirstMessageOverride } from "../services/elevenlabs";

type Call = { method: string; path: string; body?: any };

/**
 * Fake ElevenLabs API: one agent (its override settings in `agent`) and the outbound-call route.
 * Every request is recorded; an unknown route answers 404 like the real API.
 */
function mockElevenLabs(agent: { id: string; overrides: Record<string, any> }, callResponse: Record<string, unknown>) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const path = new URL(url).pathname;
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, body });

    const json = (payload: unknown) => new Response(JSON.stringify(payload), { status: 200 });
    if (path === `/v1/convai/agents/${agent.id}` && method === "GET") return json({ agent_id: agent.id, platform_settings: { overrides: agent.overrides } });
    if (path === `/v1/convai/agents/${agent.id}` && method === "PATCH") {
      agent.overrides = body.platform_settings.overrides;
      return json({ agent_id: agent.id });
    }
    if (path === "/v1/convai/twilio/outbound-call" && method === "POST") return json(callResponse);
    return new Response(JSON.stringify({ detail: "Not Found" }), { status: 404 });
  }));
  return calls;
}

const ok = { success: true, message: "ok", conversation_id: "conv_1", callSid: "CA1" };
const call = (agentId: string) => ({ phoneNumberId: "phnum_1", toNumber: "+15551234567", agentId });
const lockedOverrides = () => ({
  enable_conversation_initiation_client_data_from_webhook: true,
  conversation_config_override: { agent: { first_message: false, language: false, prompt: { prompt: false } }, tts: { voice_id: false } },
});

describe("ElevenLabsService.initiateOutboundCall", () => {
  const service = new ElevenLabsService("test-key");

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts to /v1/convai/twilio/outbound-call and returns the conversation and call ids", async () => {
    const agent = { id: "agent_route", overrides: lockedOverrides() };
    const calls = mockElevenLabs(agent, ok);

    const result = await service.initiateOutboundCall({ ...call(agent.id), firstMessage: "Hello" });

    expect(result).toEqual({ conversation_id: "conv_1", call_sid: "CA1" });
    expect(calls.at(-1)).toMatchObject({
      method: "POST",
      path: "/v1/convai/twilio/outbound-call",
      body: {
        agent_id: agent.id,
        agent_phone_number_id: "phnum_1",
        to_number: "+15551234567",
        conversation_initiation_client_data: { conversation_config_override: { agent: { first_message: "Hello" } } },
      },
    });
  });

  it("allows the first-message override on the agent before calling, keeping its other settings", async () => {
    const agent = { id: "agent_locked", overrides: lockedOverrides() };
    const calls = mockElevenLabs(agent, ok);

    await service.initiateOutboundCall({ ...call(agent.id), firstMessage: "Hello" });

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      `GET /v1/convai/agents/${agent.id}`,
      `PATCH /v1/convai/agents/${agent.id}`,
      "POST /v1/convai/twilio/outbound-call",
    ]);
    expect(agent.overrides).toEqual({
      enable_conversation_initiation_client_data_from_webhook: true,
      conversation_config_override: { agent: { first_message: true, language: false, prompt: { prompt: false } }, tts: { voice_id: false } },
    });
  });

  it("does not change an agent that already allows it, and does not recheck it on the next call", async () => {
    const agent = { id: "agent_open", overrides: { conversation_config_override: { agent: { first_message: true } } } };
    const calls = mockElevenLabs(agent, ok);

    await service.initiateOutboundCall({ ...call(agent.id), firstMessage: "Hello" });
    await service.initiateOutboundCall({ ...call(agent.id), firstMessage: "Hello again" });

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      `GET /v1/convai/agents/${agent.id}`,
      "POST /v1/convai/twilio/outbound-call",
      "POST /v1/convai/twilio/outbound-call",
    ]);
  });

  it("leaves the agent alone when the call overrides nothing", async () => {
    const agent = { id: "agent_plain", overrides: lockedOverrides() };
    const calls = mockElevenLabs(agent, ok);

    await service.initiateOutboundCall(call(agent.id));

    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /v1/convai/twilio/outbound-call"]);
  });

  it("allows language and voice for a call start that overrides them", async () => {
    const agent = { id: "agent_bridge", overrides: lockedOverrides() };
    mockElevenLabs(agent, ok);

    await service.ensureCallOverridesAllowed(agent.id, ["language", "voice_id"]);

    expect(agent.overrides.conversation_config_override).toEqual({
      agent: { first_message: false, language: true, prompt: { prompt: false } },
      tts: { voice_id: true },
    });
  });

  it("throws ElevenLabs' message when the call is rejected", async () => {
    const agent = { id: "agent_rejected", overrides: lockedOverrides() };
    mockElevenLabs(agent, { success: false, message: "Number not allowed", conversation_id: null, callSid: null });

    await expect(service.initiateOutboundCall(call(agent.id))).rejects.toThrow("Number not allowed");
  });
});

describe("takesFirstMessageOverride", () => {
  it("is false for flow agents (their workflow opens the call) and true for the others", () => {
    expect(takesFirstMessageOverride({ type: "flow" })).toBe(false);
    expect(takesFirstMessageOverride({ type: "natural" })).toBe(true);
    expect(takesFirstMessageOverride({ type: "incoming" })).toBe(true);
    expect(takesFirstMessageOverride({})).toBe(true);
  });
});
