import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const notifyAdmins = vi.fn(async () => {});
const create = vi.fn(async () => {});
vi.mock("../services/notification-service", () => ({ NotificationService: { notifyAdmins, create } }));

import {
  ALERT_COOLDOWN_MS, classifyProviderError, noteProviderError, problemTitle, reportProviderProblem, resetProviderHealthForTests,
} from "../services/provider-health";

/** Alerts are sent in the background (a lazy import, then the notification): let them finish. */
const flush = () => new Promise((r) => setTimeout(r, 25));

describe("classifyProviderError", () => {
  it("OpenAI: out of credits, bad key, refused realtime socket; ordinary errors are not problems", () => {
    expect(classifyProviderError("openai", { status: 429, body: '{"error":{"code":"insufficient_quota","type":"insufficient_quota"}}' })?.kind).toBe("out_of_credits");
    expect(classifyProviderError("openai", { code: "insufficient_quota", message: "You exceeded your current quota" })?.kind).toBe("out_of_credits");
    expect(classifyProviderError("openai", { status: 401, body: '{"error":{"code":"invalid_api_key"}}' })?.kind).toBe("key_invalid");
    expect(classifyProviderError("openai", { message: "Unexpected server response: 401" })?.kind).toBe("key_invalid");
    expect(classifyProviderError("openai", { message: "Unexpected server response: 429" })?.kind).toBe("limit_reached");
    // A plain rate limit (retried by the SDK), a cancelled response or a dropped socket need no alert.
    expect(classifyProviderError("openai", { status: 429, body: '{"error":{"code":"rate_limit_exceeded"}}' })).toBeNull();
    expect(classifyProviderError("openai", { code: "response_cancel_not_active" })).toBeNull();
    expect(classifyProviderError("openai", { message: "getaddrinfo EAI_AGAIN api.openai.com" })).toBeNull();
  });

  it("ElevenLabs: quota, payment, blocked account, bad key; a missing permission or bad request is not", () => {
    expect(classifyProviderError("elevenlabs", { status: 401, body: '{"detail":{"status":"quota_exceeded","message":"This request exceeds your quota"}}' })?.kind).toBe("out_of_credits");
    expect(classifyProviderError("elevenlabs", { status: 402, body: "{}" })?.kind).toBe("out_of_credits");
    expect(classifyProviderError("elevenlabs", { status: 401, body: '{"detail":{"status":"detected_unusual_activity"}}' })?.kind).toBe("account_blocked");
    expect(classifyProviderError("elevenlabs", { status: 401, body: '{"detail":{"status":"invalid_api_key"}}' })?.kind).toBe("key_invalid");
    expect(classifyProviderError("elevenlabs", { status: 401, body: '{"detail":{"status":"missing_permissions"}}' })).toBeNull();
    expect(classifyProviderError("elevenlabs", { status: 422, body: '{"detail":"agent_id is required"}' })).toBeNull();
    expect(classifyProviderError("elevenlabs", { status: 429, body: '{"detail":{"status":"too_many_concurrent_requests"}}' })).toBeNull();
  });

  it("Twilio: balance, inactive account, credentials, geo permissions; an invalid number is not", () => {
    expect(classifyProviderError("twilio", { message: "Insufficient funds to complete the request" })?.kind).toBe("out_of_credits");
    expect(classifyProviderError("twilio", { code: 10001, message: "Account is not active" })?.kind).toBe("account_blocked");
    expect(classifyProviderError("twilio", { status: 401, code: 20003, message: "Authenticate" })?.kind).toBe("key_invalid");
    expect(classifyProviderError("twilio", { status: 400, code: 21408, message: "Permission to send an SMS has not been enabled for the region" })?.kind).toBe("permission");
    expect(classifyProviderError("twilio", { status: 400, code: "21215" })?.kind).toBe("permission");
    expect(classifyProviderError("twilio", { status: 400, code: 21211, message: "Invalid 'To' Phone Number" })).toBeNull();
  });

  it("Resend: quota and key; a bad sender address is not", () => {
    expect(classifyProviderError("resend", { code: "daily_quota_exceeded", message: "You have reached your daily email sending quota" })?.kind).toBe("limit_reached");
    expect(classifyProviderError("resend", { code: "invalid_api_Key", message: "API key is invalid" })?.kind).toBe("key_invalid");
    expect(classifyProviderError("resend", { code: "invalid_from_address", message: "Invalid from field" })).toBeNull();
  });

  it("HubSpot: the record limit (402) and the daily API limit; a duplicate contact is not", () => {
    const limit = { status: 402, message: "HubSpot POST /crm/v3/objects/calls failed (402): Portal 1 cannot create another BUCKETED_OBJECTS. It has exceeded the limit of 3000" };
    expect(classifyProviderError("hubspot", limit)?.kind).toBe("limit_reached");
    expect(classifyProviderError("hubspot", { status: 429, body: { policyName: "DAILY" } })?.kind).toBe("limit_reached");
    expect(classifyProviderError("hubspot", { status: 429, body: { policyName: "TEN_SECONDLY_ROLLING" } })).toBeNull();
    expect(classifyProviderError("hubspot", { status: 409, message: "Contact already exists" })).toBeNull();
  });

  it("never throws on odd input", () => {
    const circular: any = {};
    circular.self = circular;
    expect(classifyProviderError("openai", { body: circular })).toBeNull();
    expect(classifyProviderError("twilio", {})).toBeNull();
  });
});

describe("reportProviderProblem", () => {
  const saved = process.env.PROVIDER_ALERTS;
  beforeEach(() => {
    resetProviderHealthForTests();
    notifyAdmins.mockClear();
    create.mockClear();
    process.env.PROVIDER_ALERTS = "on";
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.PROVIDER_ALERTS;
    else process.env.PROVIDER_ALERTS = saved;
  });

  const quota = classifyProviderError("openai", { code: "insufficient_quota" })!;

  it("alerts the admins once per cooldown, then again after it", async () => {
    const t0 = 1_000_000;
    expect(reportProviderProblem(quota, {}, t0)).toBe(true);
    expect(reportProviderProblem(quota, {}, t0 + 1000)).toBe(false);
    expect(reportProviderProblem(quota, {}, t0 + ALERT_COOLDOWN_MS - 1)).toBe(false);
    await flush();
    expect(notifyAdmins).toHaveBeenCalledTimes(1);
    expect(notifyAdmins).toHaveBeenCalledWith("OpenAI is out of credits", expect.stringContaining("platform.openai.com"), "critical");
    expect(reportProviderProblem(quota, {}, t0 + ALERT_COOLDOWN_MS)).toBe(true);
    await flush();
    expect(notifyAdmins).toHaveBeenCalledTimes(2);
  });

  it("a different problem or provider alerts on its own", async () => {
    reportProviderProblem(quota, {}, 1);
    reportProviderProblem(classifyProviderError("openai", { status: 401 })!, {}, 2);
    reportProviderProblem(classifyProviderError("elevenlabs", { status: 402 })!, {}, 3);
    await flush();
    expect(notifyAdmins).toHaveBeenCalledTimes(3);
  });

  it("an account's own connection alerts that owner (bell + banner), not the admins", async () => {
    const p = noteProviderError("hubspot", { status: 402, message: "exceeded the limit of 3000" }, { userId: "u1", link: "/app/integrations" });
    expect(p?.kind).toBe("limit_reached");
    await flush();
    expect(notifyAdmins).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      userId: "u1", type: "integration_error", title: "HubSpot has reached a plan limit", displayType: "both", link: "/app/integrations",
    }));
    // Another account with the same problem is told too.
    noteProviderError("hubspot", { status: 402 }, { userId: "u2" });
    await flush();
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("ordinary errors raise nothing", async () => {
    expect(noteProviderError("twilio", { status: 400, code: 21211 })).toBeNull();
    await flush();
    expect(notifyAdmins).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("outside production (and without PROVIDER_ALERTS=on) it only logs", async () => {
    delete process.env.PROVIDER_ALERTS;
    expect(reportProviderProblem(quota, {}, 5)).toBe(true);
    await flush();
    expect(notifyAdmins).not.toHaveBeenCalled();
  });

  it("titles read plainly", () => {
    expect(problemTitle(quota)).toBe("OpenAI is out of credits");
    expect(problemTitle(classifyProviderError("twilio", { code: 21408 })!)).toBe("Twilio refused a destination");
  });
});
