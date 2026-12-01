import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
vi.mock("../db", () => ({ db: {}, pool: { query: (...a: unknown[]) => query(...a) } }));

import { encrypt, isSealed, openSecret, sealSecret } from "../integrations/crypto";
import {
  encryptStoredSecrets, isSecretSettingKey, openSettingValue, sealSettingValue,
} from "../services/secret-settings";
import { openAiKey, refreshPlatformKeys, resetPlatformKeysForTests } from "../services/platform-keys";
import { secretText, setSecretColumnCodec } from "@shared/secret-column";

beforeEach(() => {
  query.mockReset();
  resetPlatformKeysForTests();
});

describe("seal / open", () => {
  it("round-trips, with a fresh random IV each time", () => {
    const a = sealSecret("sk-live-123");
    const b = sealSecret("sk-live-123");
    expect(isSealed(a)).toBe(true);
    expect(a).not.toBe(b);
    expect(a).not.toContain("sk-live-123");
    expect(openSecret(a)).toBe("sk-live-123");
  });

  it("does not encrypt twice, and leaves empty values alone", () => {
    const sealed = sealSecret("tok");
    expect(sealSecret(sealed)).toBe(sealed);
    expect(sealSecret("")).toBe("");
  });

  it("reads a value saved before encryption as it is", () => {
    expect(openSecret("sk-plain")).toBe("sk-plain");
    expect(openSecret(null)).toBeNull();
  });

  it("an encrypted value that cannot be decrypted reads as null", () => {
    const [v, iv, tag] = encrypt("x").split(":");
    expect(openSecret([v, iv, tag, "AAAA"].join(":"))).toBeNull();
  });
});

describe("secret settings", () => {
  it("knows which settings are secrets", () => {
    for (const k of ["openai_api_key", "elevenlabs_api_key", "twilio_auth_token", "stripe_secret_key", "smtp_password", "SOME_NEW_ACCESS_TOKEN"]) {
      expect(isSecretSettingKey(k)).toBe(true);
    }
    for (const k of ["twilio_account_sid", "stripe_publishable_key", "company_name", "smtp_host"]) {
      expect(isSecretSettingKey(k)).toBe(false);
    }
  });

  it("encrypts only the text of secret settings", () => {
    const sealed = sealSettingValue("openai_api_key", "sk-1") as string;
    expect(isSealed(sealed)).toBe(true);
    expect(openSettingValue("openai_api_key", sealed)).toBe("sk-1");
    expect(sealSettingValue("company_name", "Atlas")).toBe("Atlas");
    expect(sealSettingValue("smtp_password", true)).toBe(true);
    expect(sealSettingValue("twilio_account_sid", "AC123")).toBe("AC123");
  });

  it("an unreadable secret counts as not set", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const [v, iv, tag] = encrypt("x").split(":");
    expect(openSettingValue("stripe_secret_key", [v, iv, tag, "AAAA"].join(":"))).toBeNull();
  });

  it("platform keys saved encrypted in Admin are read decrypted", async () => {
    query.mockResolvedValueOnce({ rows: [{ key: "openai_api_key", value: sealSecret("sk-admin") }] });
    await refreshPlatformKeys();
    expect(openAiKey()).toBe("sk-admin");
  });
});

describe("encryptStoredSecrets (startup conversion)", () => {
  it("encrypts plain secret settings and pool keys, and nothing else", async () => {
    query.mockImplementation(async (text: string, params?: unknown[]) => {
      if (text.startsWith("SELECT key")) {
        return { rows: [{ key: "openai_api_key", value: "sk-plain" }, { key: "company_name", value: "Atlas" }, { key: "smtp_password", value: '"pw"' }] };
      }
      if (text.includes("FROM eleven_labs_credentials")) return { rows: [{ id: "e1", api_key: "el-plain" }] };
      if (text.includes("FROM openai_credentials")) return { rows: [] };
      if (text.startsWith("UPDATE")) return { rowCount: 1, rows: [], params };
      throw new Error("unexpected query " + text);
    });

    expect(await encryptStoredSecrets()).toBe(3);

    const updates = query.mock.calls.filter(([t]) => String(t).startsWith("UPDATE"));
    expect(updates.map(([t, p]) => [String(t).split(" ")[1], (p as unknown[])[0]])).toEqual([
      ["global_settings", "openai_api_key"], ["global_settings", "smtp_password"], ["eleven_labs_credentials", "e1"],
    ]);
    const [, [, sealedOpenAi, oldOpenAi]] = updates[0] as [string, string[]];
    expect(openSecret(sealedOpenAi)).toBe("sk-plain");
    expect(oldOpenAi).toBe("sk-plain"); // only replaces the value it read
    const [, [, sealedPw]] = updates[1] as [string, string[]];
    expect(openSecret(sealedPw)).toBe("pw"); // a legacy double-encoded value is stored as its text
  });
});

describe("secretText column", () => {
  it("seals on write and opens on read through the registered codec", () => {
    setSecretColumnCodec({ seal: sealSecret, open: (s) => openSecret(s) ?? "" });
    const col = secretText("api_key") as unknown as { config: { customTypeParams: { toDriver(v: string): string; fromDriver(v: string): string } } };
    const { toDriver, fromDriver } = col.config.customTypeParams;
    const stored = toDriver("el-key");
    expect(isSealed(stored)).toBe(true);
    expect(fromDriver(stored)).toBe("el-key");
    expect(fromDriver("legacy-plain")).toBe("legacy-plain");
  });
});
