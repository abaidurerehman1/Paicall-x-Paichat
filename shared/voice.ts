/**
 * AGT-07: voices for each market and correct pronunciation. Pure: the voice pickers, the settings page, the call
 * engines and the tests share it.
 *
 *   Filters      a voice's labels (ElevenLabs: language, accent, gender, age, use case) → the choices in each filter
 *   Pronunciation  the workspace's list ("Business Bay" → "biz-ness bay"): as ElevenLabs alias rules (a pronunciation
 *                dictionary on every ElevenLabs agent) and as an instruction for the OpenAI realtime engines
 *   Language voices  the voice per language of a multilingual agent: ElevenLabs language presets (it switches voice
 *                when it detects the language), and the voice an OpenAI call starts with for its language
 */

// ── Filters ──────────────────────────────────────────────────────────────────────────

export const VOICE_FILTER_KEYS = ["language", "accent", "gender", "age", "use_case"] as const;
export type VoiceFilterKey = (typeof VOICE_FILTER_KEYS)[number];
export const VOICE_FILTER_LABEL: Record<VoiceFilterKey, string> = { language: "Language", accent: "Accent", gender: "Gender", age: "Age", use_case: "Use case" };

export interface LabelledVoice { voice_id: string; name: string; category?: string; labels?: Record<string, string> | null }

const tidy = (s: string) => s.trim().toLowerCase().replace(/[\s-]+/g, "_");

/** A voice's value for a filter ("use case", "use_case" and "usecase" are the same label). */
export function voiceLabel(v: LabelledVoice, key: VoiceFilterKey): string | null {
  const labels = v.labels ?? {};
  for (const [k, val] of Object.entries(labels)) {
    if (tidy(k).replace(/_/g, "") === key.replace(/_/g, "") && String(val ?? "").trim()) return tidy(String(val));
  }
  return null;
}

/** The choices each filter offers (only values some voice has), sorted. */
export function voiceFacets(voices: LabelledVoice[]): Record<VoiceFilterKey, string[]> {
  const out = Object.fromEntries(VOICE_FILTER_KEYS.map((k) => [k, new Set<string>()])) as Record<VoiceFilterKey, Set<string>>;
  for (const v of voices) for (const k of VOICE_FILTER_KEYS) { const l = voiceLabel(v, k); if (l) out[k].add(l); }
  return Object.fromEntries(VOICE_FILTER_KEYS.map((k) => [k, [...out[k]].sort()])) as Record<VoiceFilterKey, string[]>;
}

/** Voices matching every chosen filter and the search text. */
export function filterVoices<T extends LabelledVoice>(voices: T[], filters: Partial<Record<VoiceFilterKey, string>>, search = ""): T[] {
  const q = search.trim().toLowerCase();
  return voices.filter((v) => {
    for (const k of VOICE_FILTER_KEYS) if (filters[k] && voiceLabel(v, k) !== filters[k]) return false;
    if (!q) return true;
    return [v.name, v.category ?? "", ...Object.values(v.labels ?? {})].some((x) => String(x).toLowerCase().includes(q));
  });
}

/** "british" → "British", "middle_aged" → "Middle aged". */
export const facetLabel = (s: string) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

// ── Pronunciation ────────────────────────────────────────────────────────────────────

export interface Pronunciation { term: string; sayAs: string }
export const MAX_PRONUNCIATIONS = 200;

export class VoiceInputError extends Error {}

export function normalizePronunciations(raw: unknown): Pronunciation[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as any).entries) ? (raw as any).entries : null;
  if (!list) throw new VoiceInputError("entries: a list of { term, sayAs }");
  if (list.length > MAX_PRONUNCIATIONS) throw new VoiceInputError(`At most ${MAX_PRONUNCIATIONS} pronunciations`);
  const out: Pronunciation[] = [];
  const seen = new Set<string>();
  for (const e of list) {
    const term = String(e?.term ?? "").replace(/\s+/g, " ").trim();
    const sayAs = String(e?.sayAs ?? "").replace(/\s+/g, " ").trim();
    if (!term && !sayAs) continue;
    if (!term || term.length > 80) throw new VoiceInputError("Each word or name is 1–80 characters");
    if (!sayAs || sayAs.length > 120) throw new VoiceInputError(`Write how "${term.slice(0, 40)}" is said (up to 120 characters)`);
    if (/[<>{}]/.test(term + sayAs)) throw new VoiceInputError("Pronunciations can't contain < > { }");
    const key = term.toLowerCase();
    if (seen.has(key)) throw new VoiceInputError(`"${term}" is listed twice`);
    seen.add(key);
    out.push({ term, sayAs });
  }
  return out;
}

/** ElevenLabs pronunciation-dictionary rules (aliases: the TTS reads the alias where the term appears). */
export const elevenLabsRules = (entries: Pronunciation[]) => entries.map((e) => ({ type: "alias" as const, string_to_replace: e.term, alias: e.sayAs }));

/** The OpenAI realtime engines speak from the model's own text: the list goes into its instructions. */
export function pronunciationInstruction(entries: Pronunciation[]): string {
  if (!entries.length) return "";
  return `\n\nPRONUNCIATION: say these words exactly like this when you speak them:\n${entries.map((e) => `- "${e.term}" → say "${e.sayAs}"`).join("\n")}`;
}

/** A stable fingerprint of the list (the dictionary is only rebuilt when it changes). */
export const pronunciationKey = (entries: Pronunciation[]) => JSON.stringify(entries.map((e) => [e.term, e.sayAs]));

// ── Voice per language ───────────────────────────────────────────────────────────────

export interface LanguageVoice { language: string; voiceId: string }
const LANG = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

export function normalizeLanguageVoices(raw: unknown): LanguageVoice[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new VoiceInputError("languageVoices: a list of { language, voiceId }");
  const out: LanguageVoice[] = [];
  for (const x of raw.slice(0, 20)) {
    const language = String(x?.language ?? "").trim();
    const voiceId = String(x?.voiceId ?? "").trim();
    if (!language && !voiceId) continue;
    if (!LANG.test(language)) throw new VoiceInputError(`"${language.slice(0, 20)}" is not a language code (e.g. ar, en, fr)`);
    if (!voiceId || voiceId.length > 100 || !/^[\w.-]+$/.test(voiceId)) throw new VoiceInputError(`Choose a voice for ${language}`);
    if (out.some((o) => o.language === language)) throw new VoiceInputError(`${language} has two voices`);
    out.push({ language, voiceId });
  }
  return out;
}

/**
 * ElevenLabs `language_presets`: per detected language, the voice (and language) to switch to. Language detection must
 * be on for the agent to switch.
 */
export function elevenLabsLanguagePresets(voices: LanguageVoice[]): Record<string, { overrides: { tts: { voice_id: string }; agent: { language: string } } }> {
  return Object.fromEntries(voices.map((v) => {
    const code = v.language.split("-")[0];
    return [code, { overrides: { tts: { voice_id: v.voiceId }, agent: { language: code } } }];
  }));
}

/** The voice an OpenAI realtime call starts with: the one set for the call's language, else the agent's own. */
export function voiceForLanguage(voices: LanguageVoice[], language: string | null | undefined, fallback: string): string {
  if (!language) return fallback;
  const code = language.toLowerCase();
  return voices.find((v) => v.language.toLowerCase() === code)?.voiceId ?? voices.find((v) => v.language.split("-")[0] === code.split("-")[0])?.voiceId ?? fallback;
}
