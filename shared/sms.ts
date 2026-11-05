/**
 * CHT-02: SMS rules shared by server and client — how many segments (billed parts) a text takes, the rate card,
 * and the account's SMS settings (AI replies). Pure; unit-tested in server/tests/sms.test.ts.
 */

// GSM 03.38: the basic character set (1 septet each) and the extension table (2 septets: escape + char).
const GSM_BASIC = new Set(
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà",
);
const GSM_EXTENDED = new Set("^{}\\[~]|€\f");

export type SmsEncoding = "gsm7" | "ucs2";

/** Segments a text is sent as: GSM-7 160 / 153 per part, otherwise UCS-2 70 / 67 (UTF-16 units). */
export function smsSegments(text: string): { encoding: SmsEncoding; units: number; segments: number } {
  let septets = 0;
  let gsm = true;
  for (const ch of text) {
    if (GSM_BASIC.has(ch)) septets += 1;
    else if (GSM_EXTENDED.has(ch)) septets += 2;
    else { gsm = false; break; }
  }
  if (gsm) return { encoding: "gsm7", units: septets, segments: septets <= 160 ? 1 : Math.ceil(septets / 153) };
  const units = text.length; // UTF-16 code units: emoji count 2
  return { encoding: "ucs2", units, segments: units <= 70 ? 1 : Math.ceil(units / 67) };
}

export interface SmsRates {
  /** USD per segment. */
  outbound: number;
  inbound: number;
}

const DEFAULT_RATE: SmsRates = { outbound: 0.0079, inbound: 0.0079 };

/**
 * USD per segment for a destination: the longest matching "+<prefix>" entry of the rate card, else "default".
 * Card: SMS_RATES = {"default":{"outbound":0.0079,"inbound":0.0079},"+44":{"outbound":0.04}} (indicative).
 */
export function smsRate(card: Record<string, Partial<SmsRates>>, phone: string): SmsRates {
  const base = { ...DEFAULT_RATE, ...(card.default ?? {}) };
  const digits = phone.replace(/[^\d+]/g, "");
  const prefix = Object.keys(card).filter((k) => k.startsWith("+") && digits.startsWith(k)).sort((a, b) => b.length - a.length)[0];
  return prefix ? { ...base, ...card[prefix] } : base;
}

export function parseRateCard(raw: string | undefined): Record<string, Partial<SmsRates>> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

export interface SmsSettings {
  /** The AI answers incoming SMS (same chatbot rules as WhatsApp: knowledge, handover, qualification). */
  aiEnabled: boolean;
  chatbotId: string | null;
  /** The number staff replies and AI messages go from when the conversation has none yet. */
  defaultNumberId: string | null;
  /** Longest AI reply, in segments (SMS is billed per segment). */
  maxReplySegments: number;
}

export const DEFAULT_SMS_SETTINGS: SmsSettings = { aiEnabled: false, chatbotId: null, defaultNumberId: null, maxReplySegments: 3 };

export class SmsInputError extends Error {}

export function normalizeSmsSettings(raw: unknown, base: SmsSettings = DEFAULT_SMS_SETTINGS): SmsSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const out = { ...base };
  if (r.aiEnabled !== undefined) out.aiEnabled = r.aiEnabled === true;
  if (r.chatbotId !== undefined) out.chatbotId = typeof r.chatbotId === "string" && r.chatbotId ? r.chatbotId : null;
  if (r.defaultNumberId !== undefined) out.defaultNumberId = typeof r.defaultNumberId === "string" && r.defaultNumberId ? r.defaultNumberId : null;
  if (r.maxReplySegments !== undefined) {
    const n = Number(r.maxReplySegments);
    if (!Number.isInteger(n) || n < 1 || n > 10) throw new SmsInputError("Longest AI reply: 1–10 segments");
    out.maxReplySegments = n;
  }
  if (out.aiEnabled && !out.chatbotId) throw new SmsInputError("Choose the chatbot that answers SMS");
  return out;
}

/** Plain text for SMS: no markdown, links kept, cut to the segment budget at a sentence / word end. */
export function toSmsText(text: string, maxSegments: number): string {
  let t = text
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, "$1: $2")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/^#{1,6}[ \t]+/gm, "")
    .replace(/^[ \t]*[-*][ \t]+/gm, "- ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const fits = (s: string) => smsSegments(s).segments <= maxSegments;
  if (fits(t)) return t;
  while (t.length > 1 && !fits(`${t}…`)) {
    const cut = Math.max(t.lastIndexOf(". ", t.length - 2), t.lastIndexOf(" ", t.length - 2));
    t = (cut > t.length * 0.5 ? t.slice(0, cut + 1) : t.slice(0, Math.floor(t.length * 0.9))).trimEnd();
  }
  return `${t}…`;
}

/** Sender registration notes per country (shown when connecting numbers). */
export const SENDER_GUIDANCE: Array<{ region: string; note: string }> = [
  { region: "United States", note: "Business texting from local (10-digit) numbers needs A2P 10DLC brand and campaign registration (in Twilio: Messaging → Regulatory compliance; Plivo: 10DLC). Toll-free numbers need toll-free verification. Unregistered traffic is blocked or filtered." },
  { region: "Canada", note: "Local and toll-free numbers work; toll-free verification is recommended. Keep STOP / HELP replies." },
  { region: "United Kingdom & most of Europe", note: "Long numbers work for two-way SMS. Alphanumeric sender IDs (e.g. \"PalmHomes\") can send but can't receive replies." },
  { region: "UAE & Saudi Arabia", note: "Sender IDs must be pre-registered with the telecom regulator through your provider; promotional texts need an \"AD-\" prefix and sending hours apply. Two-way SMS on local numbers is limited: use WhatsApp for conversations." },
  { region: "India", note: "DLT registration of the business, sender ID (header) and every message template is required before sending." },
  { region: "Australia", note: "Two-way SMS works on mobile numbers; alphanumeric sender IDs are being registered under the new Sender ID register." },
];
