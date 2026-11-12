/**
 * AGT-07: pronunciations and per-language voices on calls.
 *
 *   ElevenLabs agents   the workspace's pronunciations become an ElevenLabs pronunciation dictionary (one per ElevenLabs
 *                       account the agents use, rebuilt only when the list changes) attached to every agent's voice, and
 *                       the agent's voices per language become its `language_presets` (with language detection on, the
 *                       agent switches to that voice when the caller speaks the language). Applied after every agent save
 *                       and whenever the pronunciation list changes.
 *   OpenAI realtime     each call's instructions get the pronunciation list, and the call starts with the voice set for
 *                       its language (the voice can't change mid-call on this engine).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import {
  elevenLabsLanguagePresets, elevenLabsRules, normalizeLanguageVoices, normalizePronunciations, pronunciationKey, voiceForLanguage,
  type LanguageVoice, type Pronunciation,
} from "@shared/voice";

const OPENAI_ENGINES = new Set(["plivo", "twilio_openai", "openai-sip"]);

async function workspacePronunciations(userId: string): Promise<{ entries: Pronunciation[]; dictionaries: Record<string, { id: string; versionId: string; hash: string }> }> {
  const { rows } = await utcQuery(pool, `SELECT pronunciations, pronunciation_dictionaries FROM workspaces WHERE user_id = $1`, [userId]);
  let entries: Pronunciation[] = [];
  try { entries = normalizePronunciations(rows[0]?.pronunciations ?? []); } catch { entries = []; }
  return { entries, dictionaries: rows[0]?.pronunciation_dictionaries ?? {} };
}

/** For an OpenAI realtime call: the pronunciations for its instructions and the voice for its language. */
export async function openAiCallExtras(userId: string | null | undefined, agentId: string | null | undefined, language: string | null | undefined, voice: string) {
  if (!userId) return { pronunciations: [] as Pronunciation[], voice };
  const [{ entries }, agent] = await Promise.all([
    workspacePronunciations(userId).catch(() => ({ entries: [] as Pronunciation[] })),
    agentId ? utcQuery(pool, `SELECT language_voices, language FROM agents WHERE id = $1 AND user_id = $2`, [agentId, userId]).then((r) => r.rows[0]).catch(() => null) : null,
  ]);
  let voices: LanguageVoice[] = [];
  try { voices = normalizeLanguageVoices(agent?.language_voices ?? []); } catch { voices = []; }
  return { pronunciations: entries, voice: voiceForLanguage(voices, language ?? agent?.language ?? null, voice) };
}

/** The ElevenLabs dictionary for this account's pronunciations on one ElevenLabs API key (null: no pronunciations). */
async function dictionaryFor(userId: string, credentialKey: string, el: import("../services/elevenlabs").ElevenLabsService) {
  const { entries, dictionaries } = await workspacePronunciations(userId);
  if (!entries.length) return null;
  const hash = pronunciationKey(entries);
  const have = dictionaries[credentialKey];
  if (have?.hash === hash) return have;
  const made = have?.id ? await el.setPronunciationRules(have.id, elevenLabsRules(entries)) : await el.createPronunciationDictionary(`Pronunciations ${userId.slice(0, 8)}`, elevenLabsRules(entries));
  const next = { id: made.id, versionId: made.versionId, hash };
  await utcQuery(pool,
    `UPDATE workspaces SET pronunciation_dictionaries = pronunciation_dictionaries || jsonb_build_object($2::text, $3::jsonb), updated_at = now() WHERE user_id = $1`,
    [userId, credentialKey, JSON.stringify(next)]);
  return next;
}

/** Puts the pronunciations and voices per language on an ElevenLabs agent (no-op for OpenAI engines). */
export async function applyAgentVoiceExtras(agentId: string): Promise<{ applied: boolean; reason?: string }> {
  const { rows } = await utcQuery(pool,
    `SELECT id, user_id, eleven_labs_agent_id, eleven_labs_credential_id, telephony_provider, language_voices FROM agents WHERE id = $1`, [agentId]);
  const a = rows[0];
  if (!a?.eleven_labs_agent_id || OPENAI_ENGINES.has(a.telephony_provider ?? "twilio")) return { applied: false, reason: "not an ElevenLabs agent" };
  const { ElevenLabsPoolService } = await import("../services/elevenlabs-pool");
  const { ElevenLabsService } = await import("../services/elevenlabs");
  const credential = a.eleven_labs_credential_id ? await ElevenLabsPoolService.getCredentialById(a.eleven_labs_credential_id) : null;
  const apiKey = credential?.apiKey ?? (await ElevenLabsPoolService.getApiKeyForUserWithEnvFallback(a.user_id));
  if (!apiKey) return { applied: false, reason: "no ElevenLabs key" };
  const el = new ElevenLabsService(apiKey);
  const dictionary = await dictionaryFor(a.user_id, credential?.id ?? "default", el);
  let voices: LanguageVoice[] = [];
  try { voices = normalizeLanguageVoices(a.language_voices ?? []); } catch { voices = []; }
  await el.patchAgentRaw(a.eleven_labs_agent_id, {
    conversation_config: {
      tts: { pronunciation_dictionary_locators: dictionary ? [{ pronunciation_dictionary_id: dictionary.id, version_id: dictionary.versionId }] : [] },
      language_presets: elevenLabsLanguagePresets(voices),
    },
  });
  return { applied: true };
}

/** After an agent is saved: never fails the save (logged instead). */
export function applyAgentVoiceExtrasLater(agentId: string | null | undefined) {
  if (!agentId) return;
  applyAgentVoiceExtras(agentId).catch((e) => console.warn(`[Voice] pronunciations / language voices not applied to agent ${agentId}:`, e?.message ?? e));
}

export async function getPronunciations(userId: string) {
  return { entries: (await workspacePronunciations(userId)).entries };
}

/** Saves the list and updates every ElevenLabs agent of the account; returns how many were updated and any failures. */
export async function savePronunciations(userId: string, raw: unknown) {
  const entries = normalizePronunciations(raw);
  await utcQuery(pool, `UPDATE workspaces SET pronunciations = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(entries)]);
  const { rows } = await utcQuery(pool,
    `SELECT id, name FROM agents WHERE user_id = $1 AND eleven_labs_agent_id IS NOT NULL AND coalesce(telephony_provider, 'twilio') NOT IN ('plivo', 'twilio_openai', 'openai-sip')`, [userId]);
  let updated = 0;
  const failed: Array<{ agent: string; error: string }> = [];
  for (const r of rows) {
    try {
      if ((await applyAgentVoiceExtras(r.id)).applied) updated++;
    } catch (e: any) {
      failed.push({ agent: r.name, error: String(e?.message ?? e).slice(0, 200) });
    }
  }
  return { entries, agentsUpdated: updated, failed };
}
