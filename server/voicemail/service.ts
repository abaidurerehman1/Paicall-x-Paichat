/**
 * CAL-09: what a campaign does when an answering machine picks up (Plivo and Twilio + OpenAI calls).
 *
 *   Dial      a campaign whose "when a machine answers" is not "off" asks the provider to detect machines:
 *             Twilio  MachineDetection=DetectMessageEnd, asynchronously — the agent talks as usual and Twilio calls
 *                     back after the greeting's beep (or silence) with AnsweredBy;
 *             Plivo   machine_detection=true with a callback, early in the greeting.
 *   Machine   the call is marked (metadata.answeredBy) and, by the campaign's choice:
 *             hangup / retry   the call is hung up (retry: the CAL-05 retry rules call it again later)
 *             message          after the beep the recording plays (or the text is read), then the call ends
 *             ai_message       a message written for this contact from the campaign's brief, in the agent's voice
 *             Plivo waits for the beep itself (<Wait beep="true"/>) while the AI message is prepared.
 *   Result    metadata.voicemail { action, left } — the CAL-05 results job records the attempt as "voicemail"
 *             and, when a message was left, the contact as done ("Voicemail left").
 */
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getDomain } from "../utils/domain";
import { getOpenAIBaseUrl } from "../modules/chat/chat-text";
import { rulesOf } from "../campaign-dialing/service";
import { fillVoicemail, isMachine } from "@shared/voicemail";
import type { VoicemailRules } from "@shared/campaign-dialing";
import { plivoCredsFor, plivoRest, plivoXml, sign, twilioCredsFor, twilioRest, twiml, verify, xmlEscape } from "../telephony/rest";

import { openAiKey } from "../services/platform-keys";
const AUDIO_DIR = path.join(process.cwd(), "public", "audio");
const PER_CALL_PREFIX = "vmc-"; // AI messages for one call (pruned after 2 days)
const RECORDING_PREFIX = "vm-"; // a campaign's generated recording
const TTS_MODEL = () => process.env.VOICEMAIL_TTS_MODEL || "gpt-4o-mini-tts";
const WRITE_MODEL = () => process.env.VOICEMAIL_MODEL || "gpt-4o-mini";

export class VoicemailError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const ENGINES_WITH_AMD = ["plivo", "twilio_openai"];
export const supportsVoicemail = (provider: string | null | undefined) => ENGINES_WITH_AMD.includes(String(provider ?? ""));

// ── Dial: what to ask the provider for ───────────────────────────────────────────────

async function campaignVoicemail(campaignId: string): Promise<VoicemailRules | null> {
  const { rows } = await utcQuery(pool, `SELECT dial_rules, retry_enabled, config FROM campaigns WHERE id = $1`, [campaignId]);
  if (!rows[0]) return null;
  const vm = rulesOf(rows[0]).voicemail;
  return vm.action === "off" ? null : vm;
}

/** Twilio create-call options for a campaign call (none when the campaign doesn't detect machines). */
export async function twilioAmdOptions(campaignId: string | null | undefined): Promise<Record<string, unknown>> {
  if (!campaignId || !(await campaignVoicemail(campaignId))) return {};
  return {
    machineDetection: "DetectMessageEnd",
    asyncAmd: "true",
    asyncAmdStatusCallback: `${getDomain()}/api/voicemail/twilio/${campaignId}?s=${sign("vm-twilio", campaignId)}`,
    asyncAmdStatusCallbackMethod: "POST",
    machineDetectionTimeout: 30,
  };
}

/** Plivo create-call options for a campaign call (`callId` is our plivo_calls row). */
export async function plivoAmdOptions(campaignId: string | null | undefined, callId: string): Promise<Record<string, unknown>> {
  if (!campaignId || !(await campaignVoicemail(campaignId))) return {};
  return {
    machineDetection: "true",
    machineDetectionTime: 5000,
    machineDetectionUrl: `${getDomain()}/api/voicemail/plivo/${callId}?s=${sign("vm-plivo", callId)}`,
    machineDetectionMethod: "POST",
  };
}

// ── The call and what to say ─────────────────────────────────────────────────────────

type Table = "twilio_openai_calls" | "plivo_calls";

async function loadCall(table: Table, where: "id" | "twilio_call_sid", value: string) {
  const { rows } = await utcQuery(pool,
    `SELECT k.id, k.user_id, k.campaign_id, k.contact_id, k.agent_id, k.from_number, k.to_number, k.metadata, k.status,
            ${table === "plivo_calls" ? "k.plivo_call_uuid AS call_key, k.plivo_phone_number_id" : "k.twilio_call_sid AS call_key"},
            c.dial_rules, c.retry_enabled, c.config, c.name AS campaign_name,
            ct.first_name, ct.last_name, ct.custom_fields,
            a.name AS agent_name, a.openai_voice, a.language
     FROM ${table} k JOIN campaigns c ON c.id = k.campaign_id
     LEFT JOIN contacts ct ON ct.id = k.contact_id LEFT JOIN agents a ON a.id = k.agent_id
     WHERE k.${where} = $1`, [value]);
  return rows[0] ?? null;
}

async function mergeMeta(table: Table, id: string, patch: Record<string, unknown>) {
  await utcQuery(pool, `UPDATE ${table} SET metadata = coalesce(metadata, '{}'::jsonb) || $2::jsonb WHERE id = $1`, [id, JSON.stringify(patch)]);
}

const absolute = (url: string) => (url.startsWith("/") ? `${getDomain()}${url}` : url);

/** A short voicemail for this person from the campaign's brief (AI), or the brief with its {{variables}} filled in. */
export async function writeMessage(brief: string, call: any): Promise<string> {
  const vars = { firstName: call.first_name ?? "", lastName: call.last_name ?? "", custom: call.custom_fields ?? {}, agentName: call.agent_name ?? "" };
  const fallback = fillVoicemail(brief, vars);
  const key = openAiKey();
  if (!key) return fallback;
  try {
    const res = await fetch(`${getOpenAIBaseUrl()}/v1/chat/completions`, {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(6000),
      body: JSON.stringify({
        model: WRITE_MODEL(), temperature: 0.4, max_tokens: 200,
        messages: [
          { role: "system", content: `You write the voicemail a business leaves for one person. 25 to 60 words, natural spoken style, no placeholders, no emojis, language: ${call.language || "en"}. Greet the person by first name when known. Follow the brief: who is calling, why, and how to call back. Output only the message.` },
          { role: "user", content: JSON.stringify({ brief, person: { firstName: vars.firstName, lastName: vars.lastName, details: vars.custom }, caller: vars.agentName }) },
        ],
      }),
    });
    if (!res.ok) return fallback;
    const text = String((await res.json())?.choices?.[0]?.message?.content ?? "").trim();
    return text.length >= 10 && text.length <= 1000 && !/\{\{/.test(text) ? text : fallback;
  } catch {
    return fallback;
  }
}

/** Speaks `text` in the agent's OpenAI voice into public/audio; returns "/audio/<file>" or null. */
export async function speak(text: string, voice: string | null | undefined, prefix = PER_CALL_PREFIX): Promise<string | null> {
  const key = openAiKey();
  if (!key || !text.trim()) return null;
  for (const v of [...new Set([voice || "alloy", "alloy"])]) {
    try {
      const res = await fetch(`${getOpenAIBaseUrl()}/v1/audio/speech`, {
        method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ model: TTS_MODEL(), voice: v, input: text.slice(0, 1000), response_format: "mp3" }),
      });
      if (!res.ok) continue;
      const audio = Buffer.from(await res.arrayBuffer());
      if (audio.length < 100) continue;
      fs.mkdirSync(AUDIO_DIR, { recursive: true });
      const file = `${prefix}${randomUUID()}.mp3`;
      fs.writeFileSync(path.join(AUDIO_DIR, file), audio);
      if (prefix === PER_CALL_PREFIX) pruneCallAudio();
      return `/audio/${file}`;
    } catch {
      // try the default voice, then give up (the text is read instead)
    }
  }
  return null;
}

let lastPrune = 0;
function pruneCallAudio() {
  if (Date.now() - lastPrune < 3600_000) return;
  lastPrune = Date.now();
  try {
    const cutoff = Date.now() - 2 * 86400_000;
    for (const f of fs.readdirSync(AUDIO_DIR)) {
      if (!f.startsWith(PER_CALL_PREFIX)) continue;
      const p = path.join(AUDIO_DIR, f);
      if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p);
    }
  } catch {
    // best effort
  }
}

/** What to play: a recording URL, or text to read. */
async function messageFor(vm: VoicemailRules, call: any): Promise<{ audioUrl: string | null; text: string | null }> {
  if (vm.action === "message") return { audioUrl: vm.audioUrl ? absolute(vm.audioUrl) : null, text: vm.audioUrl ? null : fillVoicemail(vm.text ?? "", { firstName: call.first_name ?? "", lastName: call.last_name ?? "", custom: call.custom_fields ?? {}, agentName: call.agent_name ?? "" }) };
  const text = await writeMessage(vm.text ?? "", call);
  const audio = await speak(text, call.openai_voice);
  return { audioUrl: audio ? absolute(audio) : null, text };
}

const sayOrPlay = (m: { audioUrl: string | null; text: string | null }, engine: "twilio" | "plivo") =>
  m.audioUrl ? `<Play>${xmlEscape(m.audioUrl)}</Play>` : engine === "twilio" ? `<Say>${xmlEscape(m.text ?? "")}</Say>` : `<Speak>${xmlEscape(m.text ?? "")}</Speak>`;

// ── Twilio: AnsweredBy after the greeting ────────────────────────────────────────────

export async function handleTwilioAmd(campaignId: string, sig: unknown, body: Record<string, any>) {
  if (!verify("vm-twilio", campaignId, sig)) throw new VoicemailError(403, "Bad signature");
  const callSid = String(body.CallSid ?? "");
  const answeredBy = String(body.AnsweredBy ?? "unknown");
  const call = callSid ? await loadCall("twilio_openai_calls", "twilio_call_sid", callSid) : null;
  if (!call || call.campaign_id !== campaignId) return { handled: false };
  await mergeMeta("twilio_openai_calls", call.id, { answeredBy });
  if (!isMachine(answeredBy)) return { handled: false, answeredBy };
  const vm = rulesOf(call).voicemail;
  if (vm.action === "off") return { handled: false, answeredBy };
  const creds = await twilioCredsFor(call.from_number);
  let left = false;
  let detail: string | null = null;
  try {
    if (vm.action === "message" || vm.action === "ai_message") {
      if (/^fax/.test(answeredBy)) {
        await twilioRest.hangup(creds, callSid);
      } else {
        const m = await messageFor(vm, call);
        await twilioRest.updateCall(creds, callSid, twiml(`${sayOrPlay(m, "twilio")}<Hangup/>`));
        left = true;
        detail = m.text ?? m.audioUrl;
      }
    } else {
      await twilioRest.hangup(creds, callSid);
    }
  } catch (e: any) {
    detail = `Could not act on the voicemail: ${e?.message ?? e}`;
  }
  await mergeMeta("twilio_openai_calls", call.id, { voicemail: { action: vm.action, left, at: new Date().toISOString(), detail: detail?.slice(0, 1000) ?? null } });
  return { handled: true, answeredBy, action: vm.action, left };
}

// ── Plivo: machine detected early → wait for the beep → message ──────────────────────

const pendingMessages = new Map<string, Promise<{ audioUrl: string | null; text: string | null }>>();

export async function handlePlivoAmd(callId: string, sig: unknown, body: Record<string, any>) {
  if (!verify("vm-plivo", callId, sig)) throw new VoicemailError(403, "Bad signature");
  const call = await loadCall("plivo_calls", "id", callId);
  if (!call) return { handled: false };
  const machine = /^(true|machine)$/i.test(String(body.Machine ?? body.MachineDetected ?? body.AnsweredBy ?? ""));
  await mergeMeta("plivo_calls", call.id, { answeredBy: machine ? "machine" : "human" });
  if (!machine) return { handled: false };
  const vm = rulesOf(call).voicemail;
  if (vm.action === "off") return { handled: false };
  const callUuid = String(body.CallUUID ?? call.call_key ?? "");
  const creds = await plivoCredsFor(call);
  let left = false;
  let detail: string | null = null;
  try {
    if (vm.action === "message" || vm.action === "ai_message") {
      // Prepared while Plivo waits for the beep; the second XML picks it up.
      const ready = messageFor(vm, call);
      pendingMessages.set(callId, ready);
      setTimeout(() => pendingMessages.delete(callId), 120_000).unref();
      await plivoRest.redirect(creds, callUuid, `${getDomain()}/api/voicemail/plivo/${callId}/wait?s=${sign("vm-plivo", callId)}`);
      left = true;
      detail = (await ready.catch(() => null))?.text ?? null;
    } else {
      await plivoRest.hangup(creds, callUuid);
    }
  } catch (e: any) {
    detail = `Could not act on the voicemail: ${e?.message ?? e}`;
  }
  await mergeMeta("plivo_calls", call.id, { voicemail: { action: vm.action, left, at: new Date().toISOString(), detail: detail?.slice(0, 1000) ?? null } });
  return { handled: true, action: vm.action, left };
}

/** First XML: wait for the beep (up to 30 s), then fetch the message. */
export function plivoWaitXml(callId: string, sig: unknown): string {
  if (!verify("vm-plivo", callId, sig)) throw new VoicemailError(403, "Bad signature");
  const next = `${getDomain()}/api/voicemail/plivo/${callId}/message?s=${sign("vm-plivo", callId)}`;
  return plivoXml(`<Wait length="30" beep="true"/><Redirect method="POST">${xmlEscape(next)}</Redirect>`);
}

/** Second XML: the message, then hang up. */
export async function plivoMessageXml(callId: string, sig: unknown): Promise<string> {
  if (!verify("vm-plivo", callId, sig)) throw new VoicemailError(403, "Bad signature");
  let m = await Promise.race([pendingMessages.get(callId) ?? Promise.resolve(null), new Promise<null>((r) => setTimeout(() => r(null), 10_000))]).catch(() => null);
  if (!m) {
    const call = await loadCall("plivo_calls", "id", callId);
    const vm = call ? rulesOf(call).voicemail : null;
    m = vm && vm.action !== "off" ? { audioUrl: vm.audioUrl ? absolute(vm.audioUrl) : null, text: vm.text } : null;
  }
  pendingMessages.delete(callId);
  return plivoXml(`${m && (m.audioUrl || m.text) ? sayOrPlay(m, "plivo") : ""}<Hangup/>`);
}

// ── Campaign settings: a recording made from text in the agent's voice ───────────────

export async function generateRecording(userId: string, campaignId: string, text: unknown) {
  const t = String(text ?? "").trim();
  if (t.length < 5 || t.length > 1000) throw new VoicemailError(400, "Write the message (5 to 1,000 characters)");
  const { rows } = await utcQuery(pool,
    `SELECT a.openai_voice FROM campaigns c LEFT JOIN agents a ON a.id = c.agent_id WHERE c.id = $1 AND c.user_id = $2 AND c.deleted_at IS NULL`, [campaignId, userId]);
  if (!rows[0]) throw new VoicemailError(404, "Campaign not found");
  if (!openAiKey()) throw new VoicemailError(503, "Text-to-speech needs OPENAI_API_KEY; upload a recording instead");
  const url = await speak(t, rows[0].openai_voice, RECORDING_PREFIX);
  if (!url) throw new VoicemailError(502, "The recording could not be generated; try again or upload one");
  return { audioUrl: url };
}
