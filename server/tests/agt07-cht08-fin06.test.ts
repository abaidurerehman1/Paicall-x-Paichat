/**
 * AGT-07 voice filters, pronunciations and voices per language; CHT-08 widget settings, page rules, language, file
 * sniffing and contrast; FIN-06 sync settings, the bill for an invoice and the sheet rows. Pure.
 */
import { describe, expect, it } from "vitest";
import {
  elevenLabsLanguagePresets, elevenLabsRules, filterVoices, normalizeLanguageVoices, normalizePronunciations, pronunciationInstruction,
  pronunciationKey, voiceFacets, voiceForLanguage, voiceLabel, VoiceInputError,
} from "@shared/voice";
import { DEFAULT_WIDGET, matchesUrl, normalizeWidget, readableOn, safeUrl, sniffMime, widgetLanguage, widgetOf, WidgetInputError } from "@shared/chat-widget";
import { billFor, billKey, defaultAccountingSettings, FinanceSyncInputError, normalizeAccountingSettings, sheetRow, SHEET_HEADERS } from "@shared/finance-sync";

const voices = [
  { voice_id: "a", name: "Layla", labels: { language: "ar", accent: "gulf", gender: "female", age: "young", "use case": "conversational" } },
  { voice_id: "b", name: "Oliver", labels: { language: "en", accent: "british", gender: "male", age: "middle_aged", use_case: "narration" } },
  { voice_id: "c", name: "Amy", labels: { language: "en", accent: "british", gender: "female", age: "young" } },
];

describe("AGT-07 voice filters", () => {
  it("reads labels however they are written and lists the choices", () => {
    expect(voiceLabel(voices[0], "use_case")).toBe("conversational");
    expect(voiceFacets(voices).accent).toEqual(["british", "gulf"]);
    expect(voiceFacets(voices).use_case).toEqual(["conversational", "narration"]);
  });
  it("filters by accent, gender and search together", () => {
    expect(filterVoices(voices, { accent: "british" }).map((v) => v.voice_id)).toEqual(["b", "c"]);
    expect(filterVoices(voices, { accent: "british", gender: "female" }).map((v) => v.voice_id)).toEqual(["c"]);
    expect(filterVoices(voices, {}, "gulf").map((v) => v.voice_id)).toEqual(["a"]);
  });
});

describe("AGT-07 pronunciations", () => {
  it("validates the list", () => {
    expect(normalizePronunciations({ entries: [{ term: " Business  Bay ", sayAs: "biz-ness bay" }, { term: "", sayAs: "" }] })).toEqual([{ term: "Business Bay", sayAs: "biz-ness bay" }]);
    expect(() => normalizePronunciations([{ term: "Bay", sayAs: "" }])).toThrow(VoiceInputError);
    expect(() => normalizePronunciations([{ term: "Bay", sayAs: "b" }, { term: "bay", sayAs: "c" }])).toThrow(/twice/);
    expect(() => normalizePronunciations([{ term: "<x>", sayAs: "b" }])).toThrow(VoiceInputError);
  });
  it("becomes ElevenLabs alias rules and an OpenAI instruction", () => {
    const e = [{ term: "Business Bay", sayAs: "biz-ness bay" }];
    expect(elevenLabsRules(e)).toEqual([{ type: "alias", string_to_replace: "Business Bay", alias: "biz-ness bay" }]);
    expect(pronunciationInstruction(e)).toContain('"Business Bay" → say "biz-ness bay"');
    expect(pronunciationInstruction([])).toBe("");
    expect(pronunciationKey(e)).toBe(pronunciationKey([{ term: "Business Bay", sayAs: "biz-ness bay" }]));
  });
});

describe("AGT-07 voices per language", () => {
  it("validates and becomes ElevenLabs language presets", () => {
    const lv = normalizeLanguageVoices([{ language: "ar", voiceId: "gulf_voice_1" }, { language: "en-GB", voiceId: "brit_2" }]);
    expect(elevenLabsLanguagePresets(lv)).toEqual({
      ar: { overrides: { tts: { voice_id: "gulf_voice_1" }, agent: { language: "ar" } } },
      en: { overrides: { tts: { voice_id: "brit_2" }, agent: { language: "en" } } },
    });
    expect(() => normalizeLanguageVoices([{ language: "arabic", voiceId: "x" }])).toThrow(/language code/);
    expect(() => normalizeLanguageVoices([{ language: "ar", voiceId: "x" }, { language: "ar", voiceId: "y" }])).toThrow(/two voices/);
  });
  it("picks the voice for a call's language, else the agent's", () => {
    const lv = [{ language: "ar", voiceId: "shimmer" }, { language: "en-GB", voiceId: "ash" }];
    expect(voiceForLanguage(lv, "ar", "alloy")).toBe("shimmer");
    expect(voiceForLanguage(lv, "en", "alloy")).toBe("ash");
    expect(voiceForLanguage(lv, "fr", "alloy")).toBe("alloy");
    expect(voiceForLanguage(lv, null, "alloy")).toBe("alloy");
  });
});

describe("CHT-08 widget settings", () => {
  it("validates proactive messages, page rules and the privacy link", () => {
    const w = normalizeWidget({ proactive: { enabled: true, message: "Need help?", delaySeconds: 5, urlRules: [{ type: "starts_with", value: "https://x.test/pricing" }] }, consent: { enabled: true, privacyUrl: "https://x.test/privacy" } });
    expect(w.proactive).toMatchObject({ enabled: true, delaySeconds: 5, urlRules: [{ type: "starts_with", value: "https://x.test/pricing" }] });
    expect(w.consent.privacyUrl).toBe("https://x.test/privacy");
    expect(() => normalizeWidget({ consent: { privacyUrl: "javascript:alert(1)" } })).toThrow(WidgetInputError);
    expect(() => normalizeWidget({ proactive: { enabled: true, message: "" } })).toThrow(/proactive message/);
    expect(() => normalizeWidget({ proactive: { delaySeconds: 9999 } })).toThrow(WidgetInputError);
    expect(widgetOf({ language: "xx" })).toEqual(DEFAULT_WIDGET);
    expect(safeUrl("")).toBeNull();
  });
  it("matches pages and picks the language", () => {
    expect(matchesUrl([], "https://x.test/a")).toBe(true);
    expect(matchesUrl([{ type: "contains", value: "/Pricing" }], "https://x.test/pricing?a=1")).toBe(true);
    expect(matchesUrl([{ type: "equals", value: "https://x.test/pricing" }], "https://x.test/pricing/")).toBe(true);
    expect(matchesUrl([{ type: "starts_with", value: "https://x.test/blog" }], "https://x.test/pricing")).toBe(false);
    expect(widgetLanguage("auto", "ar-AE")).toBe("ar");
    expect(widgetLanguage("auto", "fr-FR")).toBe("en");
    expect(widgetLanguage("ar", "en-US")).toBe("ar");
  });
  it("knows a real photo or PDF from its first bytes", () => {
    expect(sniffMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))).toBe("image/png");
    expect(sniffMime(new Uint8Array([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBP")]))).toBe("image/webp");
    expect(sniffMime(new Uint8Array([...Buffer.from("%PDF-1.7")]))).toBe("application/pdf");
    expect(sniffMime(new Uint8Array([...Buffer.from("<script>")]))).toBeNull();
  });
  it("picks readable text for the brand colour", () => {
    expect(readableOn("#0f766e")).toBe("#ffffff");
    expect(readableOn("#fde047")).toBe("#000000");
    expect(readableOn("nope")).toBe("#ffffff");
  });
});

describe("FIN-06 finance sync", () => {
  const base = defaultAccountingSettings("2026-11-01");
  const invoice = {
    id: "r1", number: 42, reference: "SUP-778", description: "AC repair, Marina Loft", category: "maintenance", status: "unpaid", currency: "AED",
    amount: 400, taxAmount: 20, total: 420, recordDate: "2026-11-10", dueDate: null, supplier: { id: "s1", name: "Cool Air LLC", email: "billing@coolair.test" },
  };
  it("validates settings", () => {
    const s = normalizeAccountingSettings({ accounts: { maintenance: "429" }, billStatus: "authorised" }, base);
    expect(s).toMatchObject({ enabled: true, fromDate: "2026-11-01", billStatus: "authorised", accounts: { maintenance: "429" } });
    expect(() => normalizeAccountingSettings({ fromDate: "11/1/2026" }, base)).toThrow(FinanceSyncInputError);
    expect(() => normalizeAccountingSettings({ accounts: { nope: "1" } }, base)).toThrow(/Unknown category/);
    expect(normalizeAccountingSettings({ accounts: { maintenance: "" } }, s).accounts).toEqual({});
  });
  it("makes the bill: supplier, their invoice number, net + tax, the mapped account", () => {
    const b = billFor(invoice, normalizeAccountingSettings({ accounts: { maintenance: "429" } }, base));
    expect(b).toMatchObject({ contactName: "Cool Air LLC", invoiceNumber: "SUP-778", date: "2026-11-10", dueDate: "2026-11-10", currency: "AED", status: "draft", total: 420, voided: false });
    expect(b.line).toEqual({ description: "AC repair, Marina Loft (Maintenance)", amount: 400, taxAmount: 20, account: "429" });
    expect(billFor({ ...invoice, reference: null, supplier: null, category: "other" }, base)).toMatchObject({ contactName: "Unspecified supplier", invoiceNumber: "INV-42", line: { account: null } });
    expect(billFor({ ...invoice, status: "void" }, base).voided).toBe(true);
    expect(billKey(billFor(invoice, base))).toBe(billKey(billFor({ ...invoice }, base)));
    expect(billKey(billFor(invoice, base))).not.toBe(billKey(billFor({ ...invoice, total: 421 }, base)));
  });
  it("writes sheet rows as plain values", () => {
    const row = sheetRow({ number: 7, recordDate: "2026-11-10", type: "expense", status: "approved", direction: "cost", description: "=HYPERLINK(\"x\")", category: "maintenance",
      supplier: "Cool Air", property: null, currency: "AED", amount: 100.004, taxAmount: 5, total: 105, dueDate: null, reference: null, parentNumber: 3, attachments: 1, updatedAt: "2026-11-10 09:00 UTC" });
    expect(row).toHaveLength(SHEET_HEADERS.length);
    expect(row.slice(0, 7)).toEqual([7, "2026-11-10", "expense", "Approved", "cost", "=HYPERLINK(\"x\")", "Maintenance"]);
    expect(row[10]).toBe(100);
    expect(row[15]).toBe("#3");
  });
});
