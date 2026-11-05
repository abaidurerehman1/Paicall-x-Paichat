/**
 * CHT-02: SMS segments, rates, settings and AI reply text; CHT-06 chatbot tool lists; INB-03 Meta webhook signatures.
 */
import crypto from "crypto";
import { describe, expect, it } from "vitest";
import { normalizeSmsSettings, parseRateCard, smsRate, smsSegments, SmsInputError, toSmsText } from "@shared/sms";
import { normalizeChatTools } from "@shared/chat-tools";
import { defaultMapping, validMetaSignature } from "@shared/meta-leads";

describe("CHT-02 SMS", () => {
  it("counts GSM-7 and UCS-2 segments", () => {
    expect(smsSegments("Hello")).toEqual({ encoding: "gsm7", units: 5, segments: 1 });
    expect(smsSegments("a".repeat(160)).segments).toBe(1);
    expect(smsSegments("a".repeat(161)).segments).toBe(2);
    expect(smsSegments("a".repeat(306)).segments).toBe(2);
    expect(smsSegments("a".repeat(307)).segments).toBe(3);
    expect(smsSegments("€".repeat(80))).toMatchObject({ encoding: "gsm7", units: 160, segments: 1 }); // extension table: 2 septets
    expect(smsSegments("Hi 😀")).toMatchObject({ encoding: "ucs2", segments: 1 });
    expect(smsSegments("مرحبا".repeat(15))).toMatchObject({ encoding: "ucs2", units: 75, segments: 2 });
  });

  it("rates: longest prefix wins, default otherwise", () => {
    const card = parseRateCard('{"default":{"outbound":0.01,"inbound":0.005},"+44":{"outbound":0.04},"+447":{"outbound":0.05}}');
    expect(smsRate(card, "+447700900123")).toEqual({ outbound: 0.05, inbound: 0.005 });
    expect(smsRate(card, "+442071234567").outbound).toBe(0.04);
    expect(smsRate(card, "+14155550100")).toEqual({ outbound: 0.01, inbound: 0.005 });
    expect(smsRate(parseRateCard("not json"), "+1").outbound).toBeGreaterThan(0);
  });

  it("settings: a chatbot is required for AI replies; reply length 1–10", () => {
    expect(() => normalizeSmsSettings({ aiEnabled: true })).toThrow(SmsInputError);
    expect(normalizeSmsSettings({ aiEnabled: true, chatbotId: "b1" })).toMatchObject({ aiEnabled: true, chatbotId: "b1", maxReplySegments: 3 });
    expect(() => normalizeSmsSettings({ maxReplySegments: 11 })).toThrow(/1–10/);
  });

  it("AI replies become plain text within the segment budget", () => {
    expect(toSmsText("**Yes!** See [our prices](https://x.co/p)\n\n- one\n- two", 3)).toBe("Yes! See our prices: https://x.co/p\n\n- one\n- two");
    const long = toSmsText("This is a sentence. ".repeat(40), 2);
    expect(smsSegments(long).segments).toBeLessThanOrEqual(2);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("CHT-06 chatbot tools", () => {
  it("keeps only known tools, once", () => {
    expect(normalizeChatTools(["book_appointment", "rm_rf", "book_appointment", "handover_to_human"])).toEqual(["book_appointment", "handover_to_human"]);
    expect(() => normalizeChatTools("book_appointment")).toThrow();
  });
});

describe("INB-03 Meta lead ads", () => {
  it("maps the standard form questions to lead fields", () => {
    expect(defaultMapping([
      { key: "full_name", type: "FULL_NAME" }, { key: "email", type: "EMAIL" }, { key: "phone_number", type: "PHONE" },
      { key: "budget_range", type: "CUSTOM" }, { key: "work_email", type: "EMAIL" },
    ])).toEqual({ name: "full_name", email: "email", phone: "phone_number" });
  });

  it("checks Meta's webhook signature over the raw body", () => {
    const body = Buffer.from('{"object":"page"}');
    const sig = `sha256=${crypto.createHmac("sha256", "s3cret").update(body).digest("hex")}`;
    expect(validMetaSignature(body, sig, "s3cret")).toBe(true);
    expect(validMetaSignature(body, sig, "other")).toBe(false);
    expect(validMetaSignature(body, "sha256=00", "s3cret")).toBe(false);
    expect(validMetaSignature(body, undefined, "s3cret")).toBe(false);
    expect(validMetaSignature(undefined, sig, "s3cret")).toBe(false);
  });
});
