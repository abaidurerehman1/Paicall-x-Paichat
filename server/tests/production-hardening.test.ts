import crypto from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

// Modules that would open the database or call providers are replaced; the code under test is real.
vi.mock("../db", () => ({ db: {} }));
vi.mock("../storage", () => ({ storage: {} }));
vi.mock("../services/stripe-service", () => ({ getStripeClient: vi.fn() }));
vi.mock("../services/twilio-connector", () => ({
  resolveTwilioCredentialsForE164: vi.fn(async () => null),
  resolveTwilioCredentials: vi.fn(async () => null),
}));

import { buildMercadoPagoManifest, isValidMercadoPagoSignature, parseMercadoPagoSignatureHeader } from "../engines/payment/gateways/mercadopago/signature";
import { isSendOnlyResendKeyError } from "../services/resend-key";
import { isEncryptedTwilioAuthToken, openTwilioAuthToken, sealTwilioAuthToken } from "../services/twilio-credential-secret";
import { validateTwilioWebhook } from "../middleware/webhookValidation";

describe("Mercado Pago webhook signature", () => {
  const secret = "test-webhook-secret";
  const sign = (manifest: string) => crypto.createHmac("sha256", secret).update(manifest).digest("hex");

  it("signs id, request-id and ts in Mercado Pago's documented format", () => {
    expect(buildMercadoPagoManifest("123456", "req-1", "1700000000")).toBe("id:123456;request-id:req-1;ts:1700000000;");
  });

  it("lowercases an alphanumeric data.id and leaves out missing parts", () => {
    expect(buildMercadoPagoManifest("ABC123", "req-1", "1")).toBe("id:abc123;request-id:req-1;ts:1;");
    expect(buildMercadoPagoManifest(undefined, "req-1", "1")).toBe("request-id:req-1;ts:1;");
    expect(buildMercadoPagoManifest("9", undefined, "1")).toBe("id:9;ts:1;");
  });

  it("reads ts and v1 from the header, in any order and with spaces", () => {
    expect(parseMercadoPagoSignatureHeader("ts=17, v1=abcd")).toEqual({ ts: "17", v1: "abcd" });
    expect(parseMercadoPagoSignatureHeader("v1=abcd,ts=17")).toEqual({ ts: "17", v1: "abcd" });
    expect(parseMercadoPagoSignatureHeader("ts=17")).toBeNull();
    expect(parseMercadoPagoSignatureHeader(undefined)).toBeNull();
  });

  it("accepts a genuine notification (the payment id is part of the signed text)", () => {
    const v1 = sign("id:123456;request-id:req-1;ts:1700000000;");
    expect(isValidMercadoPagoSignature({ secret, signatureHeader: `ts=1700000000,v1=${v1}`, requestId: "req-1", dataId: "123456" })).toBe(true);
  });

  it("rejects the signature the old code expected (empty id) and any tampering", () => {
    const header = (v1: string) => `ts=1700000000,v1=${v1}`;
    const good = sign("id:123456;request-id:req-1;ts:1700000000;");
    const base = { secret, requestId: "req-1", dataId: "123456" };
    expect(isValidMercadoPagoSignature({ ...base, signatureHeader: header(sign("id:;request-id:req-1;ts:1700000000;")) })).toBe(false);
    expect(isValidMercadoPagoSignature({ ...base, dataId: "999", signatureHeader: header(good) })).toBe(false);
    expect(isValidMercadoPagoSignature({ ...base, signatureHeader: header(good.replace(/.$/, (c) => (c === "0" ? "1" : "0"))) })).toBe(false);
    expect(isValidMercadoPagoSignature({ ...base, signatureHeader: header("not-hex") })).toBe(false);
    expect(isValidMercadoPagoSignature({ ...base, signatureHeader: header("abcd") })).toBe(false);
    expect(isValidMercadoPagoSignature({ ...base, secret: "", signatureHeader: header(good) })).toBe(false);
    expect(isValidMercadoPagoSignature({ ...base, signatureHeader: undefined })).toBe(false);
  });
});

describe("Resend sending-only key", () => {
  it("is recognised by its error name or message", () => {
    expect(isSendOnlyResendKeyError({ name: "restricted_api_key", message: "" })).toBe(true);
    expect(isSendOnlyResendKeyError({ message: "This API key is restricted to only send emails" })).toBe(true);
  });

  it("does not hide a wrong or revoked key", () => {
    expect(isSendOnlyResendKeyError({ name: "validation_error", message: "API key is invalid" })).toBe(false);
    expect(isSendOnlyResendKeyError(null)).toBe(false);
  });
});

describe("Users' Twilio auth tokens at rest", () => {
  it("are stored encrypted and read back unchanged", () => {
    const sealed = sealTwilioAuthToken("abc123token");
    expect(isEncryptedTwilioAuthToken(sealed)).toBe(true);
    expect(sealed).not.toContain("abc123token");
    expect(openTwilioAuthToken(sealed)).toBe("abc123token");
  });

  it("encrypts the same token differently each time", () => {
    expect(sealTwilioAuthToken("same")).not.toBe(sealTwilioAuthToken("same"));
  });

  it("still reads tokens saved in plain text before encryption", () => {
    expect(openTwilioAuthToken("legacyplaintoken")).toBe("legacyplaintoken");
  });

  it("gives null for a damaged encrypted value instead of a wrong token", () => {
    const sealed = sealTwilioAuthToken("abc123token");
    const damaged = sealed.slice(0, -4) + (sealed.endsWith("AAAA") ? "BBBB" : "AAAA");
    expect(openTwilioAuthToken(damaged)).toBeNull();
  });
});

describe("Twilio webhook without any auth token to check against", () => {
  const env = process.env.NODE_ENV;
  afterEach(() => {
    process.env.NODE_ENV = env;
  });

  const run = async () => {
    const req: any = { headers: {}, body: { To: "+15550001111", From: "+15550002222" } };
    const res: any = { statusCode: 200, body: null, status(c: number) { this.statusCode = c; return this; }, json(b: unknown) { this.body = b; return this; } };
    const next = vi.fn();
    await validateTwilioWebhook(req, res, next);
    return { res, next };
  };

  it("is rejected in production", async () => {
    process.env.NODE_ENV = "production";
    const { res, next } = await run();
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(401);
  });

  it("is let through in development, as before", async () => {
    process.env.NODE_ENV = "development";
    const { res, next } = await run();
    expect(next).toHaveBeenCalledOnce();
    expect(res.statusCode).toBe(200);
  });
});
