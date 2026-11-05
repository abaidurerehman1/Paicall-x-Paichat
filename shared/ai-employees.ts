/**
 * AGT-01: the AI employee — one identity (role, objectives, instructions, tone, languages, knowledge, tools) working
 * on several channels. Pure; unit-tested in server/tests/ai-employees.test.ts. The service writes the employee into
 * its channel rows (server/ai-employees/service.ts): a voice agent for the phone, a chatbot for website chat and for
 * the messaging channels (WhatsApp, SMS, email, Messenger / Instagram), which all answer with that chatbot.
 */
import { CHAT_TOOL_NAMES } from "./chat-tools";
import { compilePlaybook, EMPTY_PLAYBOOK, normalizePlaybook, PlaybookInputError, type Playbook } from "./playbook";

export const EMPLOYEE_CHANNELS = ["phone", "web_chat", "whatsapp", "sms", "email", "messenger"] as const;
export type EmployeeChannel = (typeof EMPLOYEE_CHANNELS)[number];
export const EMPLOYEE_CHANNEL_LABEL: Record<EmployeeChannel, string> = {
  phone: "Phone", web_chat: "Website chat", whatsapp: "WhatsApp", sms: "SMS", email: "Email", messenger: "Messenger & Instagram",
};
/** Channels answered by the employee's chatbot. */
export const TEXT_CHANNELS: EmployeeChannel[] = ["web_chat", "whatsapp", "sms", "email", "messenger"];

/** The voice engines an employee's phone agent can run on (ElevenLabs needs a voice id). */
export const PHONE_PROVIDERS = ["twilio_openai", "plivo", "twilio"] as const;
export type PhoneProvider = (typeof PHONE_PROVIDERS)[number];
export const PHONE_PROVIDER_LABEL: Record<PhoneProvider, string> = {
  twilio_openai: "Twilio + OpenAI voice", plivo: "Plivo + OpenAI voice", twilio: "Twilio + ElevenLabs voice",
};
/**
 * Every voice engine searches the employee's knowledge (the shared library, AGT-04): the OpenAI engines with their
 * knowledge tool, ElevenLabs agents with the "ask_knowledge" webhook tool. ElevenLabs' own document sync skips these
 * entries (it only sends documents it holds).
 */
export const sharesKnowledge = (provider: string | null | undefined) => Boolean(provider);
export const OPENAI_VOICES = ["alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse"] as const;

/** Tools: the chatbot actions (CHT-06) and the phone's call transfer. Booking is shared by both. */
export const EMPLOYEE_TOOLS = [...CHAT_TOOL_NAMES, "transfer_call"] as const;
export type EmployeeTool = (typeof EMPLOYEE_TOOLS)[number];
export const EMPLOYEE_TOOL_LABEL: Record<EmployeeTool, string> = {
  book_appointment: "Book appointments", create_or_update_lead: "Capture leads", lookup_booking: "Check bookings",
  report_issue: "Report issues", handover_to_human: "Hand over to a person", transfer_call: "Transfer calls (phone)",
};

/** The prefix of a chat knowledge document in a voice agent's knowledge list (server/services/rag-knowledge.ts). */
export const CHAT_KNOWLEDGE_PREFIX = "chat:";

export interface ChannelSettings {
  phone: { enabled: boolean; provider: PhoneProvider; voice: string | null; firstMessage: string | null; transferNumber: string | null };
  web_chat: { enabled: boolean; welcomeMessage: string | null };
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
  phone: { enabled: false, provider: "twilio_openai", voice: "alloy", firstMessage: null, transferNumber: null },
  web_chat: { enabled: false, welcomeMessage: null },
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

export function normalizeChannels(raw: unknown, base: ChannelSettings = DEFAULT_CHANNELS): ChannelSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  const p = r.phone && typeof r.phone === "object" ? r.phone : {};
  const provider = p.provider === undefined ? base.phone.provider : p.provider;
  if (!(PHONE_PROVIDERS as readonly string[]).includes(provider)) throw new EmployeeInputError("Phone: unknown voice engine");
  let voice = p.voice === undefined ? base.phone.voice : text(p.voice, 100, "Voice");
  if (provider !== base.phone.provider && p.voice === undefined) voice = provider === "twilio" ? null : "alloy";
  if (provider !== "twilio" && voice && !(OPENAI_VOICES as readonly string[]).includes(voice)) throw new EmployeeInputError(`Voice: one of ${OPENAI_VOICES.join(", ")}`);
  const transferNumber = p.transferNumber === undefined ? base.phone.transferNumber : text(p.transferNumber, 20, "Transfer number");
  if (transferNumber && !PHONE.test(transferNumber.replace(/[\s()-]/g, ""))) throw new EmployeeInputError("Transfer number: international format, e.g. +971501234567");
  const phone = {
    enabled: bool(p.enabled, base.phone.enabled),
    provider: provider as PhoneProvider,
    voice,
    firstMessage: p.firstMessage === undefined ? base.phone.firstMessage : text(p.firstMessage, 500, "First message"),
    transferNumber: transferNumber ? transferNumber.replace(/[\s()-]/g, "") : null,
  };
  if (phone.enabled && phone.provider === "twilio" && !phone.voice) throw new EmployeeInputError("Phone: choose an ElevenLabs voice for this engine");
  const w = r.web_chat && typeof r.web_chat === "object" ? r.web_chat : {};
  const simple = (k: "whatsapp" | "sms" | "email" | "messenger") => ({ enabled: bool(r[k]?.enabled, base[k].enabled) });
  return {
    phone,
    web_chat: {
      enabled: bool(w.enabled, base.web_chat.enabled),
      welcomeMessage: w.welcomeMessage === undefined ? base.web_chat.welcomeMessage : text(w.welcomeMessage, 300, "Welcome message"),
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
  if (out.playbook.escalations.some((x) => x.action === "transfer") && out.channels.phone.enabled && !out.channels.phone.transferNumber) {
    throw new EmployeeInputError("An escalation rule transfers calls: give the number to transfer to (Phone)");
  }
  if (!out.instructions && !out.objectives && !out.role && !out.playbook.objective && !out.playbook.questions.length) {
    throw new EmployeeInputError("Write the instructions, or fill in the playbook");
  }
  if (out.tools.includes("transfer_call") && out.channels.phone.enabled && !out.channels.phone.transferNumber) {
    throw new EmployeeInputError("Call transfer needs the number to transfer to");
  }
  return out;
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
  if (e.languages.length) {
    profile.push(`Languages: ${e.languages.map(languageName).join(", ")}. Reply in the customer's language when it is one of these.`);
  }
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

/** Voice tool switches for the phone agent. */
export function phoneToolFlags(tools: EmployeeTool[], transferNumber: string | null) {
  return {
    appointmentBookingEnabled: tools.includes("book_appointment"),
    transferEnabled: tools.includes("transfer_call") && Boolean(transferNumber),
    transferPhoneNumber: tools.includes("transfer_call") ? transferNumber : null,
  };
}

/** Chatbot actions (CHT-06). */
export const chatTools = (tools: EmployeeTool[]) => tools.filter((t) => (CHAT_TOOL_NAMES as readonly string[]).includes(t));

/** A phone agent's knowledge list: its own voice documents plus the employee's chat documents. */
export function phoneKnowledge(current: string[] | null | undefined, employeeKnowledge: string[], provider: string | null | undefined): string[] {
  const own = (current ?? []).filter((id) => !id.startsWith(CHAT_KNOWLEDGE_PREFIX));
  return sharesKnowledge(provider) ? [...own, ...employeeKnowledge.map((id) => `${CHAT_KNOWLEDGE_PREFIX}${id}`)] : own;
}
