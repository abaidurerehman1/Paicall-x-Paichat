/**
 * AI employee channels with the full settings of their pages: the phone's call settings (as on the Agents page) and
 * the website chat's look (as in the chatbot builder). Pure.
 */
import { describe, expect, it } from "vitest";
import { callLanguage, DEFAULT_CHANNELS, EmployeeInputError, isElevenLabsEngine, normalizeCallSettings, normalizeChannels, normalizeEmployee } from "@shared/ai-employees";
import { DEFAULT_WIDGET } from "@shared/chat-widget";

const base = { name: "Sara", instructions: "Answer questions about our clinic.", channels: { phone: { enabled: true }, web_chat: { enabled: true } } };

describe("phone call settings", () => {
  it("keeps what is sent, removes what is cleared, leaves the rest", () => {
    const c = normalizeCallSettings({ llmModel: "gpt-realtime", temperature: 0.8, voiceTone: "friendly", endConversationEnabled: true, language: "ar" });
    expect(c).toEqual({ llmModel: "gpt-realtime", temperature: 0.8, voiceTone: "friendly", endConversationEnabled: true, language: "ar" });
    const next = normalizeCallSettings({ temperature: null, voiceSpeed: 1.1 }, c);
    expect(next.temperature).toBeUndefined();
    expect(next).toMatchObject({ llmModel: "gpt-realtime", voiceSpeed: 1.1, language: "ar" });
    expect(normalizeCallSettings(undefined, c)).toEqual(c);
    expect(normalizeCallSettings({ unknownField: 1 })).toEqual({});
  });

  it("checks ranges, types and templates", () => {
    expect(() => normalizeCallSettings({ temperature: 3 })).toThrow(/Temperature/);
    expect(() => normalizeCallSettings({ voiceStability: -0.1 })).toThrow(/Stability/);
    expect(() => normalizeCallSettings({ turnTimeout: 9 })).toThrow(/Response delay/);
    expect(() => normalizeCallSettings({ expressiveMode: "yes" })).toThrow(EmployeeInputError);
    expect(() => normalizeCallSettings({ language: "english" })).toThrow(/language code/);
    expect(() => normalizeCallSettings({ messagingEmailEnabled: true })).toThrow(/email template/);
    expect(() => normalizeCallSettings({ messagingWhatsappEnabled: true, messagingWhatsappTemplate: "" })).toThrow(/WhatsApp template/);
    expect(normalizeCallSettings({ messagingEmailEnabled: true, messagingEmailTemplate: "Booking confirmed" }).messagingEmailTemplate).toBe("Booking confirmed");
    expect(() => normalizeCallSettings([1])).toThrow(EmployeeInputError);
  });

  it("travel with the phone channel; the call language falls back to the employee's", () => {
    const e = normalizeEmployee({ ...base, languages: ["en", "ar"], channels: { phone: { enabled: true, call: { voiceTone: "casual" } } } });
    expect(e.channels.phone.call).toEqual({ voiceTone: "casual" });
    expect(callLanguage(e.channels.phone.call, e.languages)).toBe("en");
    expect(callLanguage({ language: "ar" }, ["en"])).toBe("ar");
    expect(callLanguage({}, [])).toBe("en");
    // An update without call settings keeps the stored ones.
    const updated = normalizeEmployee({ instructions: "New" }, e);
    expect(updated.channels.phone.call).toEqual({ voiceTone: "casual" });
  });

  it("every engine of the Agents page, with the right kind of voice", () => {
    expect(isElevenLabsEngine("twilio") && isElevenLabsEngine("elevenlabs-sip")).toBe(true);
    expect(isElevenLabsEngine("openai-sip")).toBe(false);
    const sip = normalizeChannels({ phone: { enabled: true, provider: "openai-sip", voice: "marin" } });
    expect(sip.phone).toMatchObject({ provider: "openai-sip", voice: "marin" });
    expect(() => normalizeChannels({ phone: { enabled: true, provider: "elevenlabs-sip" } })).toThrow(/ElevenLabs voice/);
    expect(normalizeChannels({ phone: { enabled: true, provider: "elevenlabs-sip", voice: "21m00Tcm4TlvDq8ikWAM" } }).phone.voice).toBe("21m00Tcm4TlvDq8ikWAM");
    expect(() => normalizeChannels({ phone: { provider: "skype" } })).toThrow(/unknown voice engine/);
    // Switching from an OpenAI engine to ElevenLabs drops the OpenAI voice name.
    expect(normalizeChannels({ phone: { provider: "twilio" } }, DEFAULT_CHANNELS).phone.voice).toBeNull();
  });
});

describe("website chat look", () => {
  it("is unset by default, so the chatbot keeps its own", () => {
    expect(normalizeChannels({ web_chat: { enabled: true } }).web_chat).toEqual({
      enabled: true, welcomeMessage: null, primaryColor: null, leadCapture: null, voiceEnabled: null, temperature: null, widget: null,
    });
  });

  it("takes the builder's fields and checks them", () => {
    const w = normalizeChannels({ web_chat: { enabled: true, primaryColor: "#1D4ED8", leadCapture: true, voiceEnabled: false, temperature: 0.3, widget: { proactive: { enabled: true, message: "Need help?" } } } }).web_chat;
    expect(w).toMatchObject({ primaryColor: "#1d4ed8", leadCapture: true, voiceEnabled: false, temperature: 0.3 });
    expect(w.widget?.proactive).toMatchObject({ enabled: true, message: "Need help?" });
    expect(w.widget?.language).toBe(DEFAULT_WIDGET.language);
    expect(() => normalizeChannels({ web_chat: { primaryColor: "blue" } })).toThrow(/colour/);
    expect(() => normalizeChannels({ web_chat: { temperature: 1.5 } })).toThrow(/creativity/);
    expect(() => normalizeChannels({ web_chat: { leadCapture: "yes" } })).toThrow(EmployeeInputError);
    expect(() => normalizeChannels({ web_chat: { widget: { consent: { enabled: true, text: "" } } } })).toThrow(/Website chat widget/);
  });

  it("keeps stored values unless changed or cleared", () => {
    const stored = normalizeChannels({ web_chat: { enabled: true, primaryColor: "#0f766e", temperature: 0.2 } });
    const next = normalizeChannels({ web_chat: { temperature: null } }, stored);
    expect(next.web_chat).toMatchObject({ primaryColor: "#0f766e", temperature: null, enabled: true });
  });
});
