import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));

import { ElevenLabsService } from "../services/elevenlabs";

const URL_OURS = "https://app.example.com/api/webhooks/elevenlabs";

type Call = { method: string; path: string; body?: any };

/** Fake ElevenLabs API: workspace webhooks + ConvAI settings, recording every call. */
function mockElevenLabs(state: { webhooks: any[]; settings: any }) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const path = new URL(url).pathname.replace(/^\/v1/, "");
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, body });

    let payload: unknown;
    if (method === "GET" && path === "/workspace/webhooks") payload = { webhooks: state.webhooks };
    else if (method === "POST" && path === "/workspace/webhooks") payload = { webhook_id: "wh_new", webhook_secret: "wsec_new" };
    else if (method === "GET" && path === "/convai/settings") payload = state.settings;
    else if (method === "PATCH" && path === "/convai/settings") payload = body;
    else return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(payload), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return calls;
}

const webhook = (overrides: Record<string, unknown> = {}) => ({
  webhook_id: "wh_ours",
  name: "Post-call webhook",
  webhook_url: URL_OURS,
  is_disabled: false,
  is_auto_disabled: false,
  auth_type: "hmac",
  ...overrides,
});

describe("ElevenLabsService.ensurePostCallWebhook", () => {
  const service = new ElevenLabsService("test-key");
  let onCreated: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    onCreated = vi.fn(async () => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("creates an HMAC webhook when none points at our URL, saves its secret and selects it", async () => {
    const calls = mockElevenLabs({
      webhooks: [webhook({ webhook_id: "wh_other", webhook_url: "https://elsewhere.example.com/hook" })],
      settings: { webhooks: { post_call_webhook_id: null, events: [] } },
    });

    const result = await service.ensurePostCallWebhook(URL_OURS, { reuseExisting: true, onCreated });

    expect(result).toEqual({ webhookId: "wh_new", created: true, selected: true });
    expect(onCreated).toHaveBeenCalledWith({ webhookId: "wh_new", webhookSecret: "wsec_new" });
    const create = calls.find((c) => c.method === "POST");
    expect(create?.body).toEqual({ settings: { auth_type: "hmac", name: "Post-call webhook", webhook_url: URL_OURS } });
    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch?.body).toEqual({ webhooks: { post_call_webhook_id: "wh_new", events: ["transcript", "audio", "call_initiation_failure"] } });
  });

  it("selects an existing enabled webhook with our URL without creating one", async () => {
    const calls = mockElevenLabs({
      webhooks: [webhook({ webhook_id: "wh_disabled", is_disabled: true }), webhook()],
      settings: { webhooks: { post_call_webhook_id: null, events: ["transcript"] } },
    });

    const result = await service.ensurePostCallWebhook(URL_OURS, { reuseExisting: true, onCreated });

    expect(result).toEqual({ webhookId: "wh_ours", created: false, selected: true });
    expect(onCreated).not.toHaveBeenCalled();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    expect(calls.find((c) => c.method === "PATCH")?.body.webhooks.post_call_webhook_id).toBe("wh_ours");
  });

  it("changes nothing when our webhook is already selected with every event the app handles", async () => {
    const calls = mockElevenLabs({
      webhooks: [webhook()],
      settings: { webhooks: { post_call_webhook_id: "wh_ours", events: ["call_initiation_failure", "transcript", "audio"] } },
    });

    const result = await service.ensurePostCallWebhook(URL_OURS, { reuseExisting: true, onCreated });

    expect(result).toEqual({ webhookId: "wh_ours", created: false, selected: false });
    expect(calls.map((c) => c.method)).toEqual(["GET", "GET"]);
  });

  it("keeps the other webhook settings and adds the missing events to the existing ones", async () => {
    const calls = mockElevenLabs({
      webhooks: [webhook()],
      settings: {
        webhooks: {
          post_call_webhook_id: "wh_previous",
          events: ["call_initiation_failure"],
          transcript_format: "json",
          exclude_transcript: false,
        },
      },
    });

    await service.ensurePostCallWebhook(URL_OURS, { reuseExisting: true, onCreated });

    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({
      webhooks: {
        post_call_webhook_id: "wh_ours",
        events: ["call_initiation_failure", "transcript", "audio"],
        transcript_format: "json",
        exclude_transcript: false,
      },
    });
  });

  it("selects the audio event (the recording) when only the transcript is sent", async () => {
    const calls = mockElevenLabs({
      webhooks: [webhook()],
      settings: { webhooks: { post_call_webhook_id: "wh_ours", events: ["transcript"] } },
    });

    const result = await service.ensurePostCallWebhook(URL_OURS, { reuseExisting: true, onCreated });

    expect(result.selected).toBe(true);
    expect(calls.find((c) => c.method === "PATCH")?.body.webhooks.events).toEqual(["transcript", "audio", "call_initiation_failure"]);
  });

  it("creates a new webhook instead of reusing one whose secret the caller does not hold", async () => {
    const calls = mockElevenLabs({
      webhooks: [webhook()],
      settings: { webhooks: { post_call_webhook_id: "wh_ours", events: ["transcript"] } },
    });

    const result = await service.ensurePostCallWebhook(URL_OURS, { reuseExisting: false, onCreated });

    expect(result).toEqual({ webhookId: "wh_new", created: true, selected: true });
    expect(calls.some((c) => c.method === "GET" && c.path === "/workspace/webhooks")).toBe(false);
    expect(onCreated).toHaveBeenCalledWith({ webhookId: "wh_new", webhookSecret: "wsec_new" });
  });
});
