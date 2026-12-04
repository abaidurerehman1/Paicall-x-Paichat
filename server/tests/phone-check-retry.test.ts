import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: {} }));

import { isTransientNetworkError, PHONE_CHECK_RETRY_DELAYS_MS } from "../engines/elevenlabs-migration/phone-migrator";
import { ExternalServiceError } from "../utils/errors";

// A campaign failed with "Phone number not available on ElevenLabs: Failed to verify phone: fetch failed": one
// network hiccup during the pre-flight phone check failed the whole campaign and blamed the number.
describe("phone check: which failures are retried", () => {
  it("network failures and busy answers are retried", () => {
    expect(isTransientNetworkError(new TypeError("fetch failed"))).toBe(true);
    expect(isTransientNetworkError(new Error("ElevenLabs API timeout after 30000ms: /convai/phone-numbers/x"))).toBe(true);
    expect(isTransientNetworkError(Object.assign(new Error("connect"), { code: "ETIMEDOUT", message: "connect ETIMEDOUT 1.2.3.4:443" }))).toBe(true);
    expect(isTransientNetworkError(new ExternalServiceError("ElevenLabs", "ElevenLabs API error: 503 - busy", undefined, { statusCode: 503 }))).toBe(true);
    expect(isTransientNetworkError(new Error("ElevenLabs API error: 429 - too_many_concurrent_requests"))).toBe(true);
  });

  it("real answers are not retried (missing number, bad key, bad request)", () => {
    expect(isTransientNetworkError(new ExternalServiceError("ElevenLabs", "ElevenLabs API error: 404 - not found", undefined, { statusCode: 404 }))).toBe(false);
    expect(isTransientNetworkError(new Error("ElevenLabs API error: 401 - invalid_api_key"))).toBe(false);
    expect(isTransientNetworkError(new Error("ElevenLabs API error: 422 - bad phone id"))).toBe(false);
    expect(isTransientNetworkError(undefined)).toBe(false);
  });

  it("tries twice more, a few seconds apart", () => {
    expect(PHONE_CHECK_RETRY_DELAYS_MS).toEqual([2000, 5000]);
  });
});
