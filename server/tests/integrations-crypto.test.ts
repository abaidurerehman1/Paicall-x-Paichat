import crypto from "crypto";
import { describe, expect, it } from "vitest";
import { decrypt, encrypt, pkceChallenge, randomToken } from "../integrations/crypto";

describe("PLT-08 integration secrets", () => {
  it("encrypts and decrypts", () => {
    const enc = encrypt("ya29.secret-access-token");
    expect(enc.startsWith("v1:")).toBe(true);
    expect(enc).not.toContain("secret-access-token");
    expect(decrypt(enc)).toBe("ya29.secret-access-token");
  });

  it("same input encrypts differently every time (random IV)", () => {
    expect(encrypt("x")).not.toBe(encrypt("x"));
  });

  it("tampered or foreign values decrypt to null, never throw", () => {
    const enc = encrypt("token");
    const parts = enc.split(":");
    parts[3] = Buffer.from("other").toString("base64");
    expect(decrypt(parts.join(":"))).toBeNull();
    expect(decrypt("not-encrypted")).toBeNull();
    expect(decrypt(null)).toBeNull();
  });

  it("PKCE S256 challenge matches RFC 7636 (appendix B example)", () => {
    expect(pkceChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });

  it("random tokens are url-safe and long enough", () => {
    const t = randomToken(32);
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Set(Array.from({ length: 50 }, () => randomToken(16))).size).toBe(50);
    expect(crypto.randomBytes).toBeTypeOf("function");
  });
});
