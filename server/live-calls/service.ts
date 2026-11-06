/**
 * CAL-10: the Live calls board — every call of the workspace on the line now (all engines, from the database),
 * with what supervisors can do: read the transcript, listen / take over (realtime.ts), whisper to the AI,
 * transfer to a team member, hang up. Listening, whispering and transfer need our own audio bridge (Plivo,
 * Twilio + OpenAI); ElevenLabs calls are listed but run on ElevenLabs' side.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { listReps } from "../inbound/routing";
import { liveHub, type LiveEngine } from "./hub";
import { canTakeCall, startWarmTransfer, TransferError } from "./warm-transfer";
import { plivoCredsFor, plivoRest, twilioCredsFor, twilioRest } from "../telephony/rest";

export { TransferError as LiveCallError };

const IN_CALL = ["initiated", "connecting", "ringing", "in-progress", "in_progress", "answered", "active", "dialing"];
const TABLES = {
  twilio_openai_calls: { engine: "twilio-openai" as const, key: "twilio_call_sid" },
  plivo_calls: { engine: "plivo" as const, key: "plivo_call_uuid" },
  calls: { engine: "elevenlabs" as const, key: "twilio_sid" },
};
type Table = keyof typeof TABLES;

export async function listLiveCalls(userId: string) {
  const part = (t: Table) => `
    SELECT '${t}' AS call_table, k.id, k.${TABLES[t].key} AS call_key, k.status, k.call_direction, k.from_number, k.to_number,
           coalesce(k.started_at, k.created_at) AS started_at, k.campaign_id, k.contact_id, k.agent_id
    FROM ${t} k WHERE k.user_id = $1 AND k.status = ANY ($2::text[]) AND coalesce(k.started_at, k.created_at) > (now() AT TIME ZONE 'UTC') - interval '4 hours'`;
  const { rows } = await utcQuery(pool,
    `SELECT k.*, c.name AS campaign_name, a.name AS agent_name, nullif(btrim(concat_ws(' ', ct.first_name, ct.last_name)), '') AS contact_name,
            (SELECT json_build_object('id', x.id, 'status', x.status) FROM call_transfers x WHERE x.call_table = k.call_table AND x.call_id = k.id ORDER BY x.created_at DESC LIMIT 1) AS transfer
     FROM (${part("twilio_openai_calls")} UNION ALL ${part("plivo_calls")} UNION ALL ${part("calls")}) k
     LEFT JOIN campaigns c ON c.id = k.campaign_id LEFT JOIN agents a ON a.id = k.agent_id LEFT JOIN contacts ct ON ct.id = k.contact_id
     ORDER BY k.started_at DESC LIMIT 200`, [userId, IN_CALL]);
  return rows.map((r) => {
    const engine = TABLES[r.call_table as Table].engine;
    const live = engine === "elevenlabs" ? null : liveHub.find(r.call_key, r.id);
    return {
      table: r.call_table as Table, id: r.id as string, engine, status: r.status as string, direction: r.call_direction as string,
      prospect: r.call_direction === "inbound" ? r.from_number : r.to_number, ourNumber: r.call_direction === "inbound" ? r.to_number : r.from_number,
      contactName: r.contact_name as string | null, campaignId: r.campaign_id as string | null, campaignName: r.campaign_name as string | null,
      agentName: r.agent_name as string | null, startedAt: r.started_at as Date,
      listenable: !!live, liveKey: live?.key ?? null, takenOver: live ? liveHub.isTakenOver(live.key) : false,
      transfer: r.transfer as { id: string; status: string } | null,
    };
  });
}

async function owned(userId: string, table: string, id: string) {
  if (!(table in TABLES)) throw new TransferError(404, "Call not found");
  const t = table as Table;
  const { rows } = await utcQuery(pool, `SELECT k.*, k.${TABLES[t].key} AS call_key FROM ${t} k WHERE k.id = $1 AND k.user_id = $2`, [id, userId]);
  if (!rows[0]) throw new TransferError(404, "Call not found");
  return { t, call: rows[0], engine: TABLES[t].engine };
}

/** The live call of a row this account owns, for the WebSocket (null if not on our bridges / ended). */
export async function liveKeyFor(userId: string, table: string, id: string): Promise<string | null> {
  const { call, engine } = await owned(userId, table, id);
  if (engine === "elevenlabs") return null;
  return liveHub.find(call.call_key, call.id)?.key ?? null;
}

export async function callTranscript(userId: string, table: string, id: string) {
  const { call, engine } = await owned(userId, table, id);
  const live = engine === "elevenlabs" ? null : liveHub.find(call.call_key, call.id);
  if (live) return { live: true, parts: live.control.transcript().map((p) => ({ role: p.role, text: p.text, at: p.timestamp })) };
  const text = String(call.transcript ?? "");
  return { live: false, parts: text ? text.split("\n").filter(Boolean).map((line) => ({ role: /^(user|caller|customer)\s*:/i.test(line) ? "user" : "assistant", text: line.replace(/^[^:]{1,20}:\s*/, ""), at: null })) : [] };
}

export async function whisper(userId: string, table: string, id: string, raw: unknown) {
  const text = String(raw ?? "").trim();
  if (!text || text.length > 500) throw new TransferError(400, "Write the guidance (up to 500 characters)");
  const { call, engine } = await owned(userId, table, id);
  const live = engine === "elevenlabs" ? null : liveHub.find(call.call_key, call.id);
  if (!live) throw new TransferError(409, "This call can't be coached from here (it has ended, or runs on ElevenLabs)");
  live.control.note(`Guidance from your supervisor, for you only. Do not read it out or mention it; follow it from your next answer: ${text}`);
  return { sent: true };
}

export async function transferCall(userId: string, table: string, id: string, repId: unknown) {
  const { engine, call } = await owned(userId, table, id);
  if (engine === "elevenlabs") throw new TransferError(409, "ElevenLabs calls are transferred by the agent itself");
  const r = await startWarmTransfer({ engine: engine as LiveEngine, recordId: call.id, requestedBy: "supervisor", repId: repId ? String(repId) : null });
  // The AI hears that a colleague is being found, and keeps the caller company.
  const live = liveHub.find(call.call_key, call.id);
  if (live && r.message) live.control.note(r.message);
  return { transferId: r.transferId ?? null };
}

export async function hangupCall(userId: string, table: string, id: string) {
  const { engine, call } = await owned(userId, table, id);
  if (!call.call_key) throw new TransferError(409, "The call has no provider id yet");
  if (engine === "twilio-openai") await twilioRest.hangup(await twilioCredsFor(call.call_direction === "inbound" ? call.to_number : call.from_number), call.call_key);
  else if (engine === "plivo") await plivoRest.hangup(await plivoCredsFor(call), call.call_key);
  else throw new TransferError(409, "End ElevenLabs calls from ElevenLabs");
  return { ended: true };
}

/** Team members a supervisor can transfer to (with a phone), and whether they are free now. */
export async function transferTargets(userId: string) {
  const reps = await listReps(userId);
  return reps.map((r) => ({
    id: r.id, name: r.name, phone: (typeof r.alertSettings?.phone === "string" && r.alertSettings.phone) || null,
    available: r.active && !r.away && canTakeCall(r.availableNow),
  }));
}

export async function recentTransfers(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT x.id, x.status, x.prospect_name, x.prospect_phone, x.summary, x.reps, x.accepted_rep_id, x.requested_by, x.callback_id, x.detail, x.created_at, x.connected_at
     FROM call_transfers x WHERE x.user_id = $1 ORDER BY x.created_at DESC LIMIT 20`, [userId]);
  return rows.map((r) => ({
    id: r.id, status: r.status, prospectName: r.prospect_name, prospectPhone: r.prospect_phone, summary: r.summary, requestedBy: r.requested_by,
    acceptedBy: (r.reps as Array<{ repId: string; name: string }>).find((x) => x.repId === r.accepted_rep_id)?.name ?? null,
    rung: (r.reps as Array<{ name: string; state: string }>).map((x) => ({ name: x.name, state: x.state })),
    callbackBooked: !!r.callback_id, detail: r.detail, createdAt: r.created_at, connectedAt: r.connected_at,
  }));
}
