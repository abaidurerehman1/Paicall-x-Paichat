/**
 * CAL-10: warm transfer of a live AI call to a person on the team (Plivo and Twilio + OpenAI calls).
 *
 *   1. The AI's transfer tool (when the workspace switched warm transfer on), or a supervisor on the Live calls
 *      board, starts it. The AI keeps the caller company meanwhile.
 *   2. Available team members (INB-07 sales reps: active, not away, in working hours, with a phone, not on
 *      another transfer) are rung at the same time from the call's number.
 *   3. Whoever answers hears a short summary of the call and presses 1. The first to press 1 gets it: the caller
 *      and that team member are put in a conference (the AI's stream ends), the other phones stop ringing.
 *   4. Nobody within the ring time (30 s by default) → the AI tells the caller a colleague will call back,
 *      and a callback (CAL-08) is booked.
 *
 * Webhook URLs carry the transfer's random token. Transfers live in this process (timers); one left "ringing" by a
 * restart is closed by the sweep.
 */
import { randomBytes } from "crypto";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getDomain } from "../utils/domain";
import { getOpenAIBaseUrl } from "../modules/chat/chat-text";
import { getWorkspaceSettings } from "../services/workspace";
import { listReps } from "../inbound/routing";
import { createCallback } from "../call-wrapup/service";
import { callbackText } from "@shared/callbacks";
import { fallbackSummary, pickReps, spokenSummary, type TransferCandidate } from "@shared/live-calls";
import { liveHub, type LiveEngine } from "./hub";
import { getLiveSettings } from "./settings";
import { plivoCredsFor, plivoRest, plivoXml, twilioCredsFor, twilioRest, twiml, xmlEscape } from "../telephony/rest";

import { openAiKey } from "../services/platform-keys";
export class TransferError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const TABLE: Record<LiveEngine, "twilio_openai_calls" | "plivo_calls"> = { "twilio-openai": "twilio_openai_calls", plivo: "plivo_calls" };
const KEY_COL: Record<LiveEngine, string> = { "twilio-openai": "twilio_call_sid", plivo: "plivo_call_uuid" };
/** Time a team member who answered has to listen to the summary and press 1. */
const DECIDE_MS = 20_000;

type Rep = { repId: string; name: string; phone: string; legId: string | null; state: "ringing" | "answered" | "declined" | "no_answer" | "connected" | "failed" };

export interface StartTransfer { engine: LiveEngine; callKey?: string | null; recordId?: string | null; requestedBy: "ai" | "supervisor"; repId?: string | null }

async function callRow(engine: LiveEngine, key: string | null | undefined, recordId: string | null | undefined) {
  const t = TABLE[engine];
  const { rows } = await utcQuery(pool,
    `SELECT k.*, k.${KEY_COL[engine]} AS call_key, c.name AS campaign_name, ct.first_name, ct.last_name
     FROM ${t} k LEFT JOIN campaigns c ON c.id = k.campaign_id LEFT JOIN contacts ct ON ct.id = k.contact_id
     WHERE ${recordId ? "k.id = $1" : `k.${KEY_COL[engine]} = $1`} LIMIT 1`, [recordId ?? key]);
  return rows[0] ?? null;
}

/** Our number and the caller's, whichever way the call went. */
const numbersOf = (call: any) => (call.call_direction === "inbound"
  ? { ours: call.to_number as string, prospect: call.from_number as string }
  : { ours: call.from_number as string, prospect: call.to_number as string });

async function candidates(userId: string): Promise<TransferCandidate[]> {
  const reps = await listReps(userId);
  return reps.map((r) => ({
    id: r.id, name: r.name, phone: typeof r.alertSettings?.phone === "string" && r.alertSettings.phone ? String(r.alertSettings.phone) : null,
    // listReps says why someone can't take a lead now (null = can); a full lead queue doesn't stop a transfer.
    active: r.active, away: r.away, availableNow: canTakeCall(r.availableNow), openLeads: r.openLeads,
  }));
}

/** Free for a call now: on shift, active, not away (the INB-07 reason, if any, is only about their lead queue). */
export const canTakeCall = (reason: string | null) => reason === null || reason === "at their limit";

/** Team members on another transfer right now. */
async function busyReps(userId: string): Promise<Set<string>> {
  const { rows } = await utcQuery(pool,
    `SELECT reps, accepted_rep_id, status FROM call_transfers WHERE user_id = $1 AND status IN ('ringing', 'connected') AND created_at > (now() AT TIME ZONE 'UTC') - interval '2 hours'`, [userId]);
  const busy = new Set<string>();
  for (const r of rows) {
    if (r.status === "connected" && r.accepted_rep_id) busy.add(r.accepted_rep_id);
    if (r.status === "ringing") for (const x of r.reps as Rep[]) if (["ringing", "answered"].includes(x.state)) busy.add(x.repId);
  }
  return busy;
}

/** Two sentences for the team member, from the live transcript (AI), else the caller's last words. */
async function summarize(call: any, transcript: Array<{ role: string; text: string }>): Promise<string> {
  const prospectName = [call.first_name, call.last_name].filter(Boolean).join(" ") || null;
  const fallback = fallbackSummary({ prospectName, campaignName: call.campaign_name ?? null, transcript });
  const key = openAiKey();
  if (!key || !transcript.length) return fallback;
  try {
    const res = await fetch(`${getOpenAIBaseUrl()}/v1/chat/completions`, {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        model: process.env.TRANSFER_SUMMARY_MODEL || "gpt-4o-mini", temperature: 0.2, max_tokens: 120,
        messages: [
          { role: "system", content: "A salesperson is about to take over this phone call from an AI assistant. In at most two short sentences (40 words), say who the caller is and what they want. Plain spoken English, no lists." },
          { role: "user", content: JSON.stringify({ caller: prospectName, campaign: call.campaign_name ?? null, transcript: transcript.slice(-20) }) },
        ],
      }),
    });
    if (!res.ok) return fallback;
    const text = String((await res.json())?.choices?.[0]?.message?.content ?? "").trim();
    return text.length >= 10 && text.length <= 600 ? text : fallback;
  } catch {
    return fallback;
  }
}

const url = (id: string, token: string, p: string) => `${getDomain()}/api/live-transfer/${id}/${p}?t=${token}`;

const timers = new Map<string, NodeJS.Timeout>();

/**
 * Starts a warm transfer. `started: false` means "not for us" (warm transfer off, or the call isn't one of our
 * engines' calls): the caller does what it did before. `message` is what the AI should do now.
 */
export async function startWarmTransfer(p: StartTransfer): Promise<{ started: boolean; message: string; transferId?: string }> {
  const call = await callRow(p.engine, p.callKey, p.recordId);
  if (!call) {
    if (p.requestedBy === "supervisor") throw new TransferError(404, "Call not found");
    return { started: false, message: "" };
  }
  const settings = (await getLiveSettings(call.user_id)).warmTransfer;
  if (p.requestedBy === "ai" && !settings.enabled) return { started: false, message: "" };

  const { rows: open } = await utcQuery(pool, `SELECT id FROM call_transfers WHERE call_table = $1 AND call_id = $2 AND status = 'ringing'`, [TABLE[p.engine], call.id]);
  if (open[0]) return { started: true, transferId: open[0].id, message: "Still looking for a colleague: keep the caller company a little longer." };

  const live = liveHub.find(call.call_key, call.id);
  const transcript = live?.control.transcript() ?? [];
  const { ours, prospect } = numbersOf(call);
  const prospectName = [call.first_name, call.last_name].filter(Boolean).join(" ") || null;
  const reps = pickReps(await candidates(call.user_id), await busyReps(call.user_id), settings.maxReps, p.repId);
  if (p.requestedBy === "supervisor" && p.repId && !reps.length) throw new TransferError(400, "That team member has no phone number (Lead routing → their alerts)");

  const summary = await summarize(call, transcript);
  const token = randomBytes(16).toString("hex");
  const { rows } = await utcQuery(pool,
    `INSERT INTO call_transfers (user_id, engine, call_table, call_id, call_key, campaign_id, prospect_name, prospect_phone, from_number, summary, token, reps, requested_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13) RETURNING id`,
    [call.user_id, p.engine, TABLE[p.engine], call.id, call.call_key, call.campaign_id, prospectName, prospect, ours, summary, token,
      JSON.stringify(reps.map((r): Rep => ({ repId: r.id, name: r.name, phone: r.phone!, legId: null, state: "ringing" }))), p.requestedBy]);
  const id = rows[0].id as string;

  if (!reps.length) {
    const when = await noAnswer(id, "Nobody on the team is available right now");
    return { started: true, transferId: id, message: when };
  }

  // Ring them all; a failed dial just leaves that person out.
  const legs = await Promise.all(reps.map(async (r, i) => {
    try {
      if (p.engine === "twilio-openai") {
        return await twilioRest.createCall(await twilioCredsFor(ours), {
          to: r.phone!, from: ours, url: url(id, token, `rep/${i}`), timeoutSeconds: settings.ringSeconds, statusCallback: url(id, token, `rep/${i}/status`),
        });
      }
      return await plivoRest.createCall(await plivoCredsFor(call), {
        to: r.phone!, from: ours, answerUrl: url(id, token, `rep/${i}`), ringTimeoutSeconds: settings.ringSeconds, hangupUrl: url(id, token, `rep/${i}/status`),
      });
    } catch (e: any) {
      console.error(`[Warm transfer] could not ring ${r.name}:`, e?.message ?? e);
      return null;
    }
  }));
  const rung: Rep[] = reps.map((r, i) => ({ repId: r.id, name: r.name, phone: r.phone!, legId: legs[i] || null, state: legs[i] ? "ringing" : "failed" }));
  // Only the leg ids and failed dials change here; webhooks that already arrived keep their state.
  for (const [i, r] of rung.entries()) await setRep(id, i, r.legId ? { legId: r.legId } : { state: "failed" });
  if (legs.every((l) => !l)) {
    const when = await noAnswer(id, "Team members could not be rung");
    return { started: true, transferId: id, message: when };
  }
  schedule(id, settings.ringSeconds * 1000);
  return {
    started: true, transferId: id,
    message: "You are connecting the caller with a colleague now. Tell them briefly and ask them to stay on the line. Keep talking with them naturally while you wait, and do not end the call.",
  };
}

function schedule(id: string, ms: number) {
  clearTimeout(timers.get(id));
  const t = setTimeout(() => { timers.delete(id); void deadline(id); }, ms);
  t.unref?.();
  timers.set(id, t);
}

/** Ring time is up: a team member still listening to the summary gets a little longer; otherwise nobody came. */
async function deadline(id: string) {
  const t = await transferById(id);
  if (!t || t.status !== "ringing") return;
  const reps = t.reps as Rep[];
  if (reps.some((r) => r.state === "answered") && Date.now() - new Date(t.created_at).getTime() < (await ringMs(t.user_id)) + DECIDE_MS) {
    schedule(id, DECIDE_MS);
    return;
  }
  await noAnswer(id, "No team member took the call in time");
}

async function ringMs(userId: string) {
  return (await getLiveSettings(userId)).warmTransfer.ringSeconds * 1000;
}

async function transferById(id: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM call_transfers WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

async function setRep(id: string, i: number, patch: Partial<Rep>) {
  await utcQuery(pool, `UPDATE call_transfers SET reps = jsonb_set(reps, ARRAY[$2::text], (reps -> $2::int) || $3::jsonb) WHERE id = $1`, [id, String(i), JSON.stringify(patch)]);
}

async function hangupLegs(t: any, except: number | null) {
  const reps = t.reps as Rep[];
  await Promise.all(reps.map(async (r, i) => {
    if (i === except || !r.legId || !["ringing", "answered"].includes(r.state)) return;
    try {
      if (t.engine === "twilio-openai") await twilioRest.hangup(await twilioCredsFor(t.from_number), r.legId);
      else await plivoRest.hangup(await plivoCredsFor(await callRow("plivo", null, t.call_id)), r.legId);
    } catch {
      // already gone
    }
  }));
}

/**
 * Nobody took it: book a callback (CAL-08) and tell the AI. Returns what the AI should say (also sent to it, for
 * the ring-time case where the tool call has already returned).
 */
async function noAnswer(id: string, reason: string): Promise<string> {
  const { rows } = await utcQuery(pool, `UPDATE call_transfers SET status = 'no_answer', ended_at = now() AT TIME ZONE 'UTC', detail = $2 WHERE id = $1 AND status = 'ringing' RETURNING *`, [id, reason]);
  const t = rows[0];
  if (!t) return "";
  clearTimeout(timers.get(id));
  timers.delete(id);
  await hangupLegs(t, null);
  const call = await callRow(t.engine, null, t.call_id);
  const zone = (await getWorkspaceSettings(t.user_id)).timezone || "UTC";
  const dueAt = new Date(Date.now() + (await getLiveSettings(t.user_id)).warmTransfer.callbackAfterMinutes * 60_000);
  let when = "soon";
  try {
    const callbackId = await createCallback(t.user_id, {
      globalContactId: call?.global_contact_id ?? null, agentId: call?.agent_id ?? null, phone: t.prospect_phone, timezone: zone, dueAt,
      reason: "Asked to speak with a person; nobody on the team was free", summary: t.summary,
      sourceCallTable: t.call_table, sourceCallId: t.call_id, requestedBy: "ai",
    });
    when = callbackText(dueAt, zone);
    await utcQuery(pool, `UPDATE call_transfers SET callback_id = $2 WHERE id = $1`, [id, callbackId]);
  } catch (e: any) {
    console.error("[Warm transfer] callback not booked:", e?.message ?? e);
  }
  const say = `Nobody from the team can take the call right now. Apologise briefly, tell the caller a colleague will call them back ${when}, ask whether that time suits them, then keep helping them.`;
  const live = liveHub.find(t.call_key, t.call_id);
  if (live && t.requested_by === "ai") live.control.prompt(say);
  else if (live) live.control.note(`A transfer to the team found nobody free. A callback is booked ${when}.`);
  return say;
}

// ── Webhooks from the team member's phone ────────────────────────────────────────────

async function own(id: string, token: unknown, leg?: number) {
  const t = /^[0-9a-f-]{36}$/i.test(id) ? await transferById(id) : null;
  if (!t || String(token ?? "") !== t.token) throw new TransferError(403, "Unknown transfer");
  if (leg !== undefined && !(Number.isInteger(leg) && leg >= 0 && leg < (t.reps as Rep[]).length)) throw new TransferError(404, "Unknown leg");
  return t;
}

const markup = (engine: string, inner: string) => (engine === "twilio-openai" ? twiml(inner) : plivoXml(inner));
const say = (engine: string, text: string) => (engine === "twilio-openai" ? `<Say>${xmlEscape(text)}</Say>` : `<Speak>${xmlEscape(text)}</Speak>`);
const room = (id: string) => `transfer-${id}`;
const conference = (engine: string, id: string) => (engine === "twilio-openai"
  ? `<Dial><Conference beep="false" startConferenceOnEnter="true" endConferenceOnExit="true">${room(id)}</Conference></Dial>`
  : `<Conference startConferenceOnEnter="true" endConferenceOnExit="true" waitSound="" enterSound="" exitSound="">${room(id)}</Conference>`);

/** The team member answered: the summary, then "press 1". */
export async function repAnswered(id: string, i: number, token: unknown): Promise<string> {
  const t = await own(id, token, i);
  if (t.status !== "ringing") return markup(t.engine, `${say(t.engine, "Thanks, this call has already been taken care of.")}<Hangup/>`);
  await setRep(id, i, { state: "answered" });
  const accept = xmlEscape(url(id, t.token, `accept/${i}`));
  const text = xmlEscape(spokenSummary(t.summary, t.prospect_name));
  const gather = t.engine === "twilio-openai"
    ? `<Gather numDigits="1" timeout="8" action="${accept}" method="POST"><Say>${text}</Say></Gather>`
    : `<GetDigits action="${accept}" method="POST" numDigits="1" timeout="8" retries="1" validDigits="1"><Speak>${text}</Speak></GetDigits>`;
  return markup(t.engine, `${gather}${say(t.engine, "No key pressed. Goodbye.")}<Hangup/>`);
}

/** The team member pressed a key: 1 takes the call (first one wins). */
export async function repPressed(id: string, i: number, token: unknown, digits: unknown): Promise<string> {
  const t = await own(id, token, i);
  if (String(digits ?? "") !== "1") {
    await setRep(id, i, { state: "declined" });
    return markup(t.engine, `${say(t.engine, "OK, goodbye.")}<Hangup/>`);
  }
  const rep = (t.reps as Rep[])[i];
  const { rows } = await utcQuery(pool,
    `UPDATE call_transfers SET status = 'connected', accepted_rep_id = $2, connected_at = now() AT TIME ZONE 'UTC' WHERE id = $1 AND status = 'ringing' RETURNING *`, [id, rep?.repId ?? null]);
  if (!rows[0]) return markup(t.engine, `${say(t.engine, "Sorry, this call has already been taken or has ended.")}<Hangup/>`);
  clearTimeout(timers.get(id));
  timers.delete(id);
  await setRep(id, i, { state: "connected" });
  try {
    if (t.engine === "twilio-openai") {
      await twilioRest.updateCall(await twilioCredsFor(t.from_number), t.call_key, twiml(conference(t.engine, id)));
    } else {
      await plivoRest.redirect(await plivoCredsFor(await callRow("plivo", null, t.call_id)), t.call_key, url(id, t.token, "conference"));
    }
  } catch (e: any) {
    await utcQuery(pool, `UPDATE call_transfers SET status = 'failed', detail = $2, ended_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [id, `Could not move the caller: ${e?.message ?? e}`.slice(0, 500)]);
    return markup(t.engine, `${say(t.engine, "Sorry, the caller could not be connected.")}<Hangup/>`);
  }
  await hangupLegs(rows[0], i);
  await utcQuery(pool,
    `UPDATE ${t.call_table} SET was_transferred = true, transferred_to = $2, transferred_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [t.call_id, rep?.phone ?? null]);
  return markup(t.engine, `${say(t.engine, "Connecting you now.")}${conference(t.engine, id)}`);
}

/** Plivo: the caller's leg joins the conference. */
export async function prospectConference(id: string, token: unknown): Promise<string> {
  await own(id, token);
  return plivoXml(conference("plivo", id));
}

/** A team member's phone finished (no answer, busy, hung up). When nobody is left ringing, don't wait for the timer. */
export async function repLegStatus(id: string, i: number, token: unknown, body: Record<string, any>) {
  const t = await own(id, token, i);
  const status = String(body.CallStatus ?? body.HangupCause ?? "").toLowerCase();
  const rep = (t.reps as Rep[])[i];
  if (!rep || !["ringing", "answered"].includes(rep.state)) return;
  if (/no-answer|busy|failed|canceled|cancel|completed|normal_clearing|no_answer|user_busy|rejected|hangup/.test(status) || body.HangupCause) {
    await setRep(id, i, { state: rep.state === "answered" ? "declined" : "no_answer" });
    const fresh = await transferById(id);
    if (fresh?.status === "ringing" && (fresh.reps as Rep[]).every((r) => !["ringing", "answered"].includes(r.state))) {
      await noAnswer(id, "No team member took the call");
    }
  }
}

/** Transfers left "ringing" by a restart (their timers were lost). */
export async function sweepTransfers() {
  await utcQuery(pool,
    `UPDATE call_transfers SET status = 'failed', detail = 'Interrupted (server restarted)', ended_at = now() AT TIME ZONE 'UTC'
     WHERE status = 'ringing' AND created_at < (now() AT TIME ZONE 'UTC') - interval '5 minutes'`);
}
