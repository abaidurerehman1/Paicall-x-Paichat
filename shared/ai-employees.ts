/**
 * AGT-01: the AI employee — one identity (role, objectives, instructions, tone, languages, knowledge, tools) working
 * on several channels. Pure; unit-tested in server/tests/ai-employees.test.ts. The service writes the employee into
 * its channel rows (server/ai-employees/service.ts): a voice agent for the phone, a chatbot for website chat and for
 * the messaging channels (WhatsApp, SMS, email, Messenger / Instagram), which all answer with that chatbot.
 */
import { CHAT_TOOL_NAMES } from "./chat-tools";
import { normalizeWidget, WidgetInputError, type WidgetSettings } from "./chat-widget";
import { compilePlaybook, EMPTY_PLAYBOOK, normalizePlaybook, PlaybookInputError, type Playbook } from "./playbook";

export const EMPLOYEE_CHANNELS = ["phone", "web_chat", "whatsapp", "sms", "email", "messenger"] as const;
export type EmployeeChannel = (typeof EMPLOYEE_CHANNELS)[number];
export const EMPLOYEE_CHANNEL_LABEL: Record<EmployeeChannel, string> = {
  phone: "Phone", web_chat: "Website chat", whatsapp: "WhatsApp", sms: "SMS", email: "Email", messenger: "Messenger & Instagram",
};
/** Channels answered by the employee's chatbot. */
export const TEXT_CHANNELS: EmployeeChannel[] = ["web_chat", "whatsapp", "sms", "email", "messenger"];

/** The voice engines the assistant offers for an employee's phone agent (ElevenLabs needs a voice id). */
export const PHONE_PROVIDERS = ["twilio_openai", "plivo", "twilio"] as const;
/**
 * Every engine the employee form can choose — the same as the Agents page. The SIP engines are only offered when the
 * SIP plugin allows them; the agents API checks that again.
 */
export const EMPLOYEE_PHONE_ENGINES = [...PHONE_PROVIDERS, "elevenlabs-sip", "openai-sip"] as const;
export type PhoneProvider = (typeof EMPLOYEE_PHONE_ENGINES)[number];
export const PHONE_PROVIDER_LABEL: Record<PhoneProvider, string> = {
  twilio_openai: "Twilio + OpenAI voice", plivo: "Plivo + OpenAI voice", twilio: "Twilio + ElevenLabs voice",
  "elevenlabs-sip": "ElevenLabs SIP (own trunk)", "openai-sip": "OpenAI SIP (own trunk)",
};
/** ElevenLabs engines speak with an ElevenLabs voice id; the others with an OpenAI voice name. */
export const isElevenLabsEngine = (p: string | null | undefined) => p === "twilio" || p === "elevenlabs-sip";
/**
 * Every voice engine searches the employee's knowledge (the shared library, AGT-04): the OpenAI engines with their
 * knowledge tool, ElevenLabs agents with the "ask_knowledge" webhook tool. ElevenLabs' own document sync skips these
 * entries (it only sends documents it holds).
 */
export const sharesKnowledge = (provider: string | null | undefined) => Boolean(provider);
export const OPENAI_VOICES = ["alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse"] as const;
/** The OpenAI voices a phone agent can use (the Agents page offers these two as well). */
export const OPENAI_PHONE_VOICES = [...OPENAI_VOICES, "cedar", "marin"] as const;

/** Tools: the chatbot actions (CHT-06) and the phone's call transfer. Booking is shared by both. */
export const EMPLOYEE_TOOLS = [...CHAT_TOOL_NAMES, "transfer_call"] as const;
export type EmployeeTool = (typeof EMPLOYEE_TOOLS)[number];
export const EMPLOYEE_TOOL_LABEL: Record<EmployeeTool, string> = {
  book_appointment: "Book appointments", create_or_update_lead: "Capture leads", lookup_booking: "Check bookings",
  report_issue: "Report issues", handover_to_human: "Hand over to a person", transfer_call: "Transfer calls (phone)",
};

/** The prefix of a chat knowledge document in a voice agent's knowledge list (server/services/rag-knowledge.ts). */
export const CHAT_KNOWLEDGE_PREFIX = "chat:";

/**
 * The phone agent's call settings — the same fields as the Agents page (voice tuning, language and AI model, call
 * actions). Only the fields set are written to the agent; the rest keep the agent's own values.
 */
export interface PhoneCallSettings {
  language?: string;
  llmModel?: string;
  temperature?: number;
  voiceTone?: string;
  personality?: string;
  voiceStability?: number;
  voiceSimilarityBoost?: number;
  voiceSpeed?: number;
  turnTimeout?: number;
  expressiveMode?: boolean;
  detectLanguageEnabled?: boolean;
  endConversationEnabled?: boolean;
  messagingEmailEnabled?: boolean;
  messagingEmailTemplate?: string;
  messagingWhatsappEnabled?: boolean;
  messagingWhatsappTemplate?: string;
  messagingWhatsappVariables?: string;
}

/** The website chat's look and behaviour — the same fields as the chatbot builder. Null = leave the chatbot's own. */
export interface WebChatLook {
  primaryColor: string | null;
  leadCapture: boolean | null;
  voiceEnabled: boolean | null;
  temperature: number | null;
  widget: WidgetSettings | null;
}

export interface ChannelSettings {
  phone: { enabled: boolean; provider: PhoneProvider; voice: string | null; firstMessage: string | null; transferNumber: string | null; call: PhoneCallSettings };
  web_chat: { enabled: boolean; welcomeMessage: string | null } & WebChatLook;
  whatsapp: { enabled: boolean };
  sms: { enabled: boolean };
  email: { enabled: boolean };
  messenger: { enabled: boolean };
}

export interface EmployeeInput {
  name: string;
  role: string | null;
  department: string | null;
  objectives: string | null;
  instructions: string;
  tone: string | null;
  languages: string[];
  knowledgeIds: string[];
  tools: EmployeeTool[];
  channels: ChannelSettings;
  status: "active" | "paused";
  /** AGT-02: questions, objections, do / don't, closing, escalation (shared/playbook.ts). */
  playbook: Playbook;
}

export const DEFAULT_CHANNELS: ChannelSettings = {
  phone: { enabled: false, provider: "twilio_openai", voice: "alloy", firstMessage: null, transferNumber: null, call: {} },
  web_chat: { enabled: false, welcomeMessage: null, primaryColor: null, leadCapture: null, voiceEnabled: null, temperature: null, widget: null },
  whatsapp: { enabled: false },
  sms: { enabled: false },
  email: { enabled: false },
  messenger: { enabled: false },
};

export class EmployeeInputError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;
const PHONE = /^\+[1-9]\d{6,14}$/;

function text(v: unknown, max: number, what: string, required = false): string | null {
  if (v === undefined || v === null) {
    if (required) throw new EmployeeInputError(`${what} is required`);
    return null;
  }
  if (typeof v !== "string") throw new EmployeeInputError(`${what}: text`);
  const s = v.trim();
  if (!s) {
    if (required) throw new EmployeeInputError(`${what} is required`);
    return null;
  }
  if (s.length > max) throw new EmployeeInputError(`${what}: at most ${max} characters`);
  return s;
}

const SPOKEN_LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,4})?$/;
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** A number in a range, or the error naming the field. */
function numberIn(v: unknown, min: number, max: number, what: string): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < min || n > max) throw new EmployeeInputError(`${what}: a number from ${min} to ${max}`);
  return n;
}

const CALL_TEXT: Record<string, [number, string]> = {
  llmModel: [100, "AI model"], voiceTone: [50, "Voice tone"], personality: [50, "Personality"],
  messagingEmailTemplate: [200, "Email template"], messagingWhatsappTemplate: [200, "WhatsApp template"], messagingWhatsappVariables: [5000, "WhatsApp template variables"],
};
const CALL_NUMBER: Record<string, [number, number, string]> = {
  temperature: [0, 2, "Temperature"], voiceStability: [0, 1, "Stability"], voiceSimilarityBoost: [0, 1, "Similarity"],
  voiceSpeed: [0.5, 1.5, "Speech speed"], turnTimeout: [0.5, 5, "Response delay"],
};
const CALL_BOOLEAN = ["expressiveMode", "detectLanguageEnabled", "endConversationEnabled", "messagingEmailEnabled", "messagingWhatsappEnabled"] as const;

/**
 * The phone's call settings: a field sent replaces the stored one, null removes it (the agent keeps its own value),
 * a field not sent stays as it was. Unknown fields are ignored.
 */
export function normalizeCallSettings(raw: unknown, base: PhoneCallSettings = {}): PhoneCallSettings {
  if (raw === undefined || raw === null) return { ...base };
  if (typeof raw !== "object" || Array.isArray(raw)) throw new EmployeeInputError("Phone call settings: an object");
  const r = raw as Record<string, unknown>;
  const out: Record<string, unknown> = { ...base };
  const take = (k: string, parse: (v: unknown) => unknown) => {
    if (r[k] === undefined) return;
    if (r[k] === null) delete out[k];
    else out[k] = parse(r[k]);
  };
  take("language", (v) => {
    const s = text(v, 10, "Call language");
    if (!s || !SPOKEN_LANGUAGE.test(s)) throw new EmployeeInputError("Call language: a language code, e.g. en or ar");
    return s;
  });
  for (const [k, [max, what]] of Object.entries(CALL_TEXT)) take(k, (v) => text(v, max, what) ?? undefined);
  for (const [k, [min, max, what]] of Object.entries(CALL_NUMBER)) take(k, (v) => numberIn(v, min, max, what));
  for (const k of CALL_BOOLEAN) {
    take(k, (v) => {
      if (typeof v !== "boolean") throw new EmployeeInputError(`${k}: true or false`);
      return v;
    });
  }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  const call = out as PhoneCallSettings;
  if (call.messagingEmailEnabled && !call.messagingEmailTemplate) throw new EmployeeInputError("Email sending on calls: choose the email template");
  if (call.messagingWhatsappEnabled && !call.messagingWhatsappTemplate) throw new EmployeeInputError("WhatsApp sending on calls: choose the WhatsApp template");
  return call;
}

/** A website chat look field: undefined keeps the stored value, null clears it (the chatbot keeps its own). */
function lookField<T>(v: unknown, stored: T | null, parse: (v: unknown) => T): T | null {
  if (v === undefined) return stored;
  if (v === null) return null;
  return parse(v);
}

export function normalizeChannels(raw: unknown, base: ChannelSettings = DEFAULT_CHANNELS): ChannelSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  const p = r.phone && typeof r.phone === "object" ? r.phone : {};
  const provider = p.provider === undefined ? base.phone.provider : p.provider;
  if (!(EMPLOYEE_PHONE_ENGINES as readonly string[]).includes(provider)) throw new EmployeeInputError("Phone: unknown voice engine");
  let voice = p.voice === undefined ? base.phone.voice : text(p.voice, 100, "Voice");
  if (provider !== base.phone.provider && p.voice === undefined) voice = isElevenLabsEngine(provider) ? null : "alloy";
  if (!isElevenLabsEngine(provider) && voice && !(OPENAI_PHONE_VOICES as readonly string[]).includes(voice)) {
    throw new EmployeeInputError(`Voice: one of ${OPENAI_PHONE_VOICES.join(", ")}`);
  }
  const transferNumber = p.transferNumber === undefined ? base.phone.transferNumber : text(p.transferNumber, 20, "Transfer number");
  if (transferNumber && !PHONE.test(transferNumber.replace(/[\s()-]/g, ""))) throw new EmployeeInputError("Transfer number: international format, e.g. +971501234567");
  const phone = {
    enabled: bool(p.enabled, base.phone.enabled),
    provider: provider as PhoneProvider,
    voice,
    firstMessage: p.firstMessage === undefined ? base.phone.firstMessage : text(p.firstMessage, 500, "First message"),
    transferNumber: transferNumber ? transferNumber.replace(/[\s()-]/g, "") : null,
    call: normalizeCallSettings(p.call, base.phone.call ?? {}),
  };
  if (phone.enabled && isElevenLabsEngine(phone.provider) && !phone.voice) throw new EmployeeInputError("Phone: choose an ElevenLabs voice for this engine");
  const w = r.web_chat && typeof r.web_chat === "object" ? r.web_chat : {};
  const bw = base.web_chat;
  const flag = (what: string) => (v: unknown) => {
    if (typeof v !== "boolean") throw new EmployeeInputError(`${what}: true or false`);
    return v;
  };
  const simple = (k: "whatsapp" | "sms" | "email" | "messenger") => ({ enabled: bool(r[k]?.enabled, base[k].enabled) });
  return {
    phone,
    web_chat: {
      enabled: bool(w.enabled, bw.enabled),
      welcomeMessage: w.welcomeMessage === undefined ? bw.welcomeMessage : text(w.welcomeMessage, 300, "Welcome message"),
      primaryColor: lookField(w.primaryColor, bw.primaryColor ?? null, (v) => {
        if (typeof v !== "string" || !HEX_COLOR.test(v.trim())) throw new EmployeeInputError("Chat colour: a colour like #0f766e");
        return v.trim().toLowerCase();
      }),
      leadCapture: lookField(w.leadCapture, bw.leadCapture ?? null, flag("Collect name & email")),
      voiceEnabled: lookField(w.voiceEnabled, bw.voiceEnabled ?? null, flag("Voice in the chat")),
      temperature: lookField(w.temperature, bw.temperature ?? null, (v) => numberIn(v, 0, 1, "Chat creativity")),
      widget: lookField(w.widget, bw.widget ?? null, (v) => {
        try {
          return normalizeWidget(v);
        } catch (e) {
          if (e instanceof WidgetInputError) throw new EmployeeInputError(`Website chat widget: ${e.message}`);
          throw e;
        }
      }),
    },
    whatsapp: simple("whatsapp"), sms: simple("sms"), email: simple("email"), messenger: simple("messenger"),
  };
}

export function normalizeEmployee(raw: unknown, base?: EmployeeInput): EmployeeInput {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const pick = <T>(k: string, fn: (v: unknown) => T, d: T) => (r[k] === undefined ? d : fn(r[k]));
  const list = (v: unknown, what: string, max: number, test: (s: string) => boolean): string[] => {
    if (!Array.isArray(v) || v.length > max) throw new EmployeeInputError(`${what}: a list (at most ${max})`);
    const out = [...new Set(v.map((x) => String(x ?? "").trim()).filter(Boolean))];
    const bad = out.find((x) => !test(x));
    if (bad) throw new EmployeeInputError(`${what}: "${bad.slice(0, 40)}" is not valid`);
    return out;
  };
  const out: EmployeeInput = {
    name: base && r.name === undefined ? base.name : text(r.name, 100, "Name", true)!,
    role: pick("role", (v) => text(v, 100, "Role"), base?.role ?? null),
    department: pick("department", (v) => text(v, 100, "Department"), base?.department ?? null),
    objectives: pick("objectives", (v) => text(v, 2000, "Objectives"), base?.objectives ?? null),
    instructions: pick("instructions", (v) => text(v, 20000, "Instructions") ?? "", base?.instructions ?? ""),
    tone: pick("tone", (v) => text(v, 200, "Tone"), base?.tone ?? null),
    languages: pick("languages", (v) => list(v, "Languages", 10, (s) => LANG.test(s)), base?.languages ?? []),
    knowledgeIds: pick("knowledgeIds", (v) => list(v, "Knowledge", 50, (s) => UUID.test(s)), base?.knowledgeIds ?? []),
    tools: pick("tools", (v) => list(v, "Tools", EMPLOYEE_TOOLS.length, (s) => (EMPLOYEE_TOOLS as readonly string[]).includes(s)) as EmployeeTool[], base?.tools ?? []),
    channels: normalizeChannels(r.channels, base?.channels ?? DEFAULT_CHANNELS),
    status: pick("status", (v) => {
      if (v !== "active" && v !== "paused") throw new EmployeeInputError("Status: active or paused");
      return v;
    }, base?.status ?? "active"),
    playbook: pick("playbook", (v) => {
      try {
        return normalizePlaybook(v);
      } catch (e) {
        if (e instanceof PlaybookInputError) throw new EmployeeInputError(`Playbook: ${e.message}`);
        throw e;
      }
    }, base?.playbook ?? EMPTY_PLAYBOOK),
  };
  if (!out.instructions && !out.objectives && !out.role && !out.playbook.objective && !out.playbook.questions.length) {
    throw new EmployeeInputError("Write the instructions, or fill in the playbook");
  }
  const missing = transferNumberMissing(out);
  if (missing) throw new EmployeeInputError(missing);
  return out;
}

/** The playbook has an escalation rule that transfers the call to a person. */
export const hasTransferEscalation = (p: Playbook | null | undefined) => Boolean(p?.escalations.some((x) => x.action === "transfer"));

/**
 * Calls can be transferred: the "Transfer calls" tool is ticked, or an escalation rule transfers. Either way the phone
 * agent gets the transfer tool, so a rule never tells the agent to use a tool it doesn't have.
 */
export const wantsCallTransfer = (e: Pick<EmployeeInput, "tools" | "playbook">) => e.tools.includes("transfer_call") || hasTransferEscalation(e.playbook);

/** Why the employee can't be saved for lack of a transfer number (null when it can). Shared by the form and the API. */
export function transferNumberMissing(e: Pick<EmployeeInput, "tools" | "playbook"> & { channels: Pick<ChannelSettings, "phone"> }): string | null {
  if (!e.channels.phone.enabled || e.channels.phone.transferNumber || !wantsCallTransfer(e)) return null;
  const why = e.tools.includes("transfer_call") ? "The \"Transfer calls\" tool is on" : "A playbook escalation rule transfers calls";
  return `${why}: give the number to transfer to under Phone → "Transfer calls to" (e.g. +12025550123), or turn the transfer off`;
}

// ── The prompt every channel gets ────────────────────────────────────────────────────

const INSTRUCTIONS_HEADING = "## Instructions";
const PLAYBOOK_HEADING = "## Playbook";
const LANGUAGE_NAME: Record<string, string> = {
  en: "English", ar: "Arabic", es: "Spanish", fr: "French", de: "German", hi: "Hindi", ur: "Urdu", it: "Italian", pt: "Portuguese",
  ru: "Russian", zh: "Chinese", ja: "Japanese", tr: "Turkish", nl: "Dutch", fa: "Persian", tl: "Tagalog", bn: "Bengali",
};
export const languageName = (code: string) => LANGUAGE_NAME[code.split("-")[0]] ?? code;

/**
 * Which language to reply in: the customer's when the employee speaks it, otherwise the employee's first language
 * (so an Urdu-only employee answers an English question in Urdu). A language typed in Latin letters (Roman Urdu)
 * counts as that language and gets a reply in the same letters.
 */
function languageRule(codes: string[]): string {
  const names = [...new Set(codes.map(languageName))];
  const reply = names.length === 1
    ? `Always reply in ${names[0]}, whatever language the customer writes in.`
    : `If the customer writes in one of these, reply in that language; otherwise reply in ${names[0]}.`;
  return `Languages: ${names.join(", ")}. ${reply} A language written in Latin letters (for example Roman Urdu) counts as that language: reply in the same letters the customer uses.`;
}

/**
 * The system prompt written to every channel. An employee with only instructions gets them as they are (migrated
 * agents and chatbots keep their prompt byte for byte); with a role, objectives, tone or languages a short profile
 * comes first, followed by "## Instructions". A playbook (AGT-02) is added last as "## Playbook".
 */
export function composePrompt(e: Pick<EmployeeInput, "name" | "role" | "department" | "objectives" | "tone" | "languages" | "instructions"> & { playbook?: Playbook | null }): string {
  const core = composeCore(e);
  const playbook = compilePlaybook(e.playbook);
  return playbook ? `${core}\n\n${playbook}`.trim() : core;
}

function composeCore(e: Pick<EmployeeInput, "name" | "role" | "department" | "objectives" | "tone" | "languages" | "instructions">): string {
  const profile: string[] = [];
  if (e.role || e.department) {
    profile.push(`You are ${e.name}${e.role ? `, ${/^[aeiou]/i.test(e.role) ? "an" : "a"} ${e.role}` : ""}${e.department ? ` in the ${e.department} team` : ""}.`);
  }
  if (e.objectives) profile.push(`Your objectives:\n${e.objectives}`);
  if (e.tone) profile.push(`Tone: ${e.tone}.`);
  if (e.languages.length) profile.push(languageRule(e.languages));
  if (!profile.length) return e.instructions;
  return `${profile.join("\n\n")}\n\n${INSTRUCTIONS_HEADING}\n${e.instructions}`.trim();
}

/** The instructions inside a channel's prompt (an edit made on the old agent / chatbot pages comes back here). */
export function instructionsFromPrompt(prompt: string | null | undefined, e: Omit<Parameters<typeof composePrompt>[0], "instructions">): string {
  const full = String(prompt ?? "");
  // The playbook section (AGT-02) belongs to the playbook, not to the instructions.
  const pb = full.indexOf(`\n\n${PLAYBOOK_HEADING}\n`);
  const p = full.startsWith(`${PLAYBOOK_HEADING}\n`) ? "" : pb >= 0 ? full.slice(0, pb) : full;
  const hasProfile = composeCore({ ...e, instructions: "-" }) !== "-";
  if (!hasProfile) return p;
  const marker = `\n${INSTRUCTIONS_HEADING}\n`;
  const at = p.indexOf(marker);
  return at >= 0 ? p.slice(at + marker.length) : p;
}

/** The spoken language of the phone agent: the one chosen for calls, else the employee's first language. */
export const callLanguage = (call: PhoneCallSettings, languages: string[]) => call.language || languages[0]?.split("-")[0] || "en";

/**
 * Voice tool switches for the phone agent. `transferWanted` (default: the "Transfer calls" tool) is also true when a
 * playbook escalation rule transfers calls (wantsCallTransfer).
 */
export function phoneToolFlags(tools: EmployeeTool[], transferNumber: string | null, transferWanted = tools.includes("transfer_call")) {
  return {
    appointmentBookingEnabled: tools.includes("book_appointment"),
    transferEnabled: transferWanted && Boolean(transferNumber),
    transferPhoneNumber: transferWanted ? transferNumber : null,
  };
}

/** Chatbot actions (CHT-06). */
export const chatTools = (tools: EmployeeTool[]) => tools.filter((t) => (CHAT_TOOL_NAMES as readonly string[]).includes(t));

/** A phone agent's knowledge list: its own voice documents plus the employee's chat documents. */
export function phoneKnowledge(current: string[] | null | undefined, employeeKnowledge: string[], provider: string | null | undefined): string[] {
  const own = (current ?? []).filter((id) => !id.startsWith(CHAT_KNOWLEDGE_PREFIX));
  return sharesKnowledge(provider) ? [...own, ...employeeKnowledge.map((id) => `${CHAT_KNOWLEDGE_PREFIX}${id}`)] : own;
}

/** The library documents in a voice agent's knowledge list (its "chat:<id>" entries), each once. */
export function agentLibraryKnowledge(ids: string[] | null | undefined): string[] {
  return Array.from(new Set((ids ?? []).filter((id) => id.startsWith(CHAT_KNOWLEDGE_PREFIX)).map((id) => id.slice(CHAT_KNOWLEDGE_PREFIX.length))));
}

/** A library item as an agent may list it: "chat:<id>", or the old voice id it was migrated from (AGT-04). */
export interface AgentKnowledgeItem { id: string; legacyVoiceId?: string | null }

export const agentHasKnowledge = (ids: string[], item: AgentKnowledgeItem) =>
  ids.includes(`${CHAT_KNOWLEDGE_PREFIX}${item.id}`) || Boolean(item.legacyVoiceId && ids.includes(item.legacyVoiceId));

/** Ticks or unticks a library item in an agent's knowledge list; the other entries stay as they are. */
export function withAgentKnowledge(ids: string[], item: AgentKnowledgeItem, on: boolean): string[] {
  const entry = `${CHAT_KNOWLEDGE_PREFIX}${item.id}`;
  const rest = ids.filter((id) => id !== entry && id !== item.legacyVoiceId);
  return on ? [...rest, entry] : rest;
}
