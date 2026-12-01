import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
vi.mock("../db", () => ({ db: {}, pool: { query: (...a: unknown[]) => query(...a) } }));

import {
  normalizeKeyValue, notePlatformSettingSaved, openAiKey, elevenLabsKey, refreshPlatformKeys, resetPlatformKeysForTests,
  resolvePlatformKey, twilioKeys,
} from "../services/platform-keys";
import { resolveTwilioCredentials } from "../services/twilio-connector";

const ENV = ["OPENAI_API_KEY", "ELEVENLABS_API_KEY", "TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k]; }
  resetPlatformKeysForTests();
  query.mockReset();
});
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
});

describe("platform keys: Admin → Settings wins, .env is the fallback", () => {
  it("uses .env when nothing is saved in Admin", () => {
    process.env.OPENAI_API_KEY = " sk-env ";
    expect(resolvePlatformKey("openai")).toEqual({ value: "sk-env", source: "env" });
  });

  it("a key saved in Admin wins over .env, at once", () => {
    process.env.OPENAI_API_KEY = "sk-env";
    notePlatformSettingSaved("openai_api_key", "sk-admin");
    expect(openAiKey()).toBe("sk-admin");
    expect(resolvePlatformKey("openai")?.source).toBe("admin");
  });

  it("clearing the Admin field goes back to .env", () => {
    process.env.ELEVENLABS_API_KEY = "el-env";
    notePlatformSettingSaved("elevenlabs_api_key", "el-admin");
    notePlatformSettingSaved("elevenlabs_api_key", "  ");
    expect(elevenLabsKey()).toBe("el-env");
  });

  it("ignores settings that are not platform keys", () => {
    notePlatformSettingSaved("company_name", "Atlas");
    expect(openAiKey()).toBeNull();
  });

  it("reads the keys saved in Admin from the database", async () => {
    process.env.OPENAI_API_KEY = "sk-env";
    query.mockResolvedValueOnce({ rows: [{ key: "openai_api_key", value: "sk-db" }, { key: "elevenlabs_api_key", value: { apiKey: "el-db" } }] });
    await refreshPlatformKeys();
    expect(openAiKey()).toBe("sk-db");
    expect(elevenLabsKey()).toBe("el-db");
  });

  it("a key removed from the database is dropped on the next read", async () => {
    process.env.OPENAI_API_KEY = "sk-env";
    query.mockResolvedValueOnce({ rows: [{ key: "openai_api_key", value: "sk-db" }] });
    await refreshPlatformKeys();
    query.mockResolvedValueOnce({ rows: [] });
    await refreshPlatformKeys();
    expect(openAiKey()).toBe("sk-env");
  });

  it("keeps the last keys read when the database is unreachable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    query.mockResolvedValueOnce({ rows: [{ key: "openai_api_key", value: "sk-db" }] });
    await refreshPlatformKeys();
    query.mockRejectedValueOnce(new Error("connection refused"));
    await refreshPlatformKeys();
    expect(openAiKey()).toBe("sk-db");
  });

  it("normalizes stored values", () => {
    expect(normalizeKeyValue('"sk-quoted"')).toBe("sk-quoted");
    expect(normalizeKeyValue({ apiKey: " el " })).toBe("el");
    expect(normalizeKeyValue("[object Object]")).toBeNull();
    expect(normalizeKeyValue(42)).toBeNull();
    expect(normalizeKeyValue("")).toBeNull();
  });
});

describe("Twilio: the SID and token always come as a pair from one place", () => {
  it("Admin pair wins over .env", async () => {
    process.env.TWILIO_ACCOUNT_SID = "AC-env";
    process.env.TWILIO_AUTH_TOKEN = "tok-env";
    notePlatformSettingSaved("twilio_account_sid", "AC-admin");
    notePlatformSettingSaved("twilio_auth_token", "tok-admin");
    expect(twilioKeys()).toEqual({ accountSid: "AC-admin", authToken: "tok-admin", source: "admin" });
    expect(await resolveTwilioCredentials()).toEqual({ accountSid: "AC-admin", authToken: "tok-admin", source: "database" });
  });

  it("an Admin SID without a token is not mixed with the .env token", () => {
    process.env.TWILIO_ACCOUNT_SID = "AC-env";
    process.env.TWILIO_AUTH_TOKEN = "tok-env";
    notePlatformSettingSaved("twilio_account_sid", "AC-admin");
    expect(twilioKeys()).toEqual({ accountSid: "AC-env", authToken: "tok-env", source: "env" });
  });

  it("none when neither place has both", async () => {
    process.env.TWILIO_ACCOUNT_SID = "AC-env";
    expect(twilioKeys()).toBeNull();
    expect(await resolveTwilioCredentials()).toBeNull();
  });
});
