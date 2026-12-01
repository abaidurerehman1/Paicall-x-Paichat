import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));
vi.mock("../calling/compliance", () => ({ assertDialable: vi.fn(async () => {}) }));

import { ElevenLabsService } from "../services/elevenlabs";

/** Fake ElevenLabs API that only knows the real outbound-call route. */
function mockOutboundCall(response: Record<string, unknown>) {
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname;
    if (init.method === "POST" && path === "/v1/convai/twilio/outbound-call") {
      return new Response(JSON.stringify(response), { status: 200 });
    }
    return new Response(JSON.stringify({ detail: "Not Found" }), { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const call = { phoneNumberId: "phnum_1", toNumber: "+15551234567", agentId: "agent_1" };

describe("ElevenLabsService.initiateOutboundCall", () => {
  const service = new ElevenLabsService("test-key");

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("posts to /v1/convai/twilio/outbound-call and returns the conversation and call ids", async () => {
    const fetchMock = mockOutboundCall({ success: true, message: "ok", conversation_id: "conv_1", callSid: "CA1" });

    const result = await service.initiateOutboundCall({ ...call, firstMessage: "Hello" });

    expect(result).toEqual({ conversation_id: "conv_1", call_sid: "CA1" });
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toMatchObject({
      agent_id: "agent_1",
      agent_phone_number_id: "phnum_1",
      to_number: "+15551234567",
      conversation_initiation_client_data: { conversation_config_override: { agent: { first_message: "Hello" } } },
    });
  });

  it("throws ElevenLabs' message when the call is rejected", async () => {
    mockOutboundCall({ success: false, message: "Number not allowed", conversation_id: null, callSid: null });

    await expect(service.initiateOutboundCall(call)).rejects.toThrow("Number not allowed");
  });
});
