/**
 * CAL-05 / CAL-06: a campaign's retries and pacing, for every engine.
 *
 *   Retries   a job (every 10 s) reads each finished campaign call (calls, plivo_calls, twilio_openai_calls) once:
 *             its result (answered, no answer, busy, voicemail, failed) becomes an attempt on the contact, and the
 *             campaign's rules decide — answered or not retried → done; otherwise "pending" again with next_call_at
 *             at least the gap later. The engines' own "postponed contact" path then dials it (campaign-scheduler
 *             dispatchDeferredContacts), still through DNC, calling hours and the frequency cap (CAL-01/02).
 *   Pacing    right before every dial (Plivo, Twilio + OpenAI: gateQueuedContact) the campaign's limits are checked —
 *             attempts used, gap since the last call, calls per day / hour / per caller ID per day, calls at once,
 *             and the workspace's share. ElevenLabs dials a batch at its own pace, so its batches are cut to what
 *             the limits allow now (capBatch); the rest waits for the next batch.
 *   Waiting   when a cap stops a campaign, campaigns.dial_status says why ("Daily cap reached; continues tomorrow").
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getWorkspaceSettings } from "../services/workspace";
import {
  afterCall, batchAllowance, callResultOf, DEFAULT_DIAL_RULES, DialRulesInputError, nextDayStart, normalizeDialRules, pacingDecision, PLATFORM_CAPS,
  retryGate, type DialRules, type PacingCounts, type PlanDialCaps,
} from "@shared/campaign-dialing";
import { isTimeZone } from "@shared/callbacks";
import { callerIdFor, poolCallerIdToday } from "../caller-id/service";

const JOB_MS = Math.max(Number(process.env.CAMPAIGN_RESULTS_JOB_MS) || 10_000, 500);
const SETTLE_SECONDS = Number(process.env.CAMPAIGN_RESULTS_SETTLE_S) || 15;
const CALL_TABLES = ["calls", "plivo_calls", "twilio_openai_calls"] as const;
/** Not finished yet (a call row can be created "pending" before it is dialed). */
const NOT_FINISHED = ["pending", "queued", "initiated", "connecting", "ringing", "in-progress", "in_progress", "answered", "active", "dialing"];
/** On the line now: ringing or connected (pre-created "pending" rows are not calls yet). */
const IN_CALL = ["initiated", "connecting", "ringing", "in-progress", "in_progress", "answered", "active", "dialing"];

export class DialRulesError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// ── Rules ────────────────────────────────────────────────────────────────────────────

export async function planCaps(userId: string): Promise<PlanDialCaps> {
  const { rows } = await utcQuery(pool,
    `SELECT p.max_concurrent_calls, p.max_calls_per_day FROM users u LEFT JOIN plans p ON p.name = coalesce(u.plan_type, 'free') WHERE u.id = $1`, [userId]);
  return {
    maxConcurrent: rows[0]?.max_concurrent_calls ?? PLATFORM_CAPS.maxConcurrent,
    maxPerDay: rows[0]?.max_calls_per_day ?? PLATFORM_CAPS.maxPerDay,
  };
}

/** A campaign's rules (older campaigns: "retry" switched on = 3 attempts, 4 hours apart). */
export function rulesOf(c: { dial_rules?: unknown; retry_enabled?: boolean; config?: any }): DialRules {
  try {
    const legacy = c.dial_rules ? {} : {
      retry: c.retry_enabled ? { maxAttempts: 3 } : {},
      pacing: c.config?.maxConcurrentCalls ? { maxConcurrent: Number(c.config.maxConcurrentCalls) } : {},
    };
    return normalizeDialRules(c.dial_rules ?? legacy, { maxConcurrent: 500, maxPerDay: null });
  } catch {
    return DEFAULT_DIAL_RULES;
  }
}

async function campaignRow(userId: string, campaignId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT c.*, a.telephony_provider FROM campaigns c LEFT JOIN agents a ON a.id = c.agent_id WHERE c.id = $1 AND c.user_id = $2 AND c.deleted_at IS NULL`,
    [campaignId, userId]);
  if (!rows[0]) throw new DialRulesError(404, "Campaign not found");
  return rows[0];
}

export async function getDialRules(userId: string, campaignId: string) {
  const c = await campaignRow(userId, campaignId);
  const caps = await planCaps(userId);
  return { rules: rulesOf(c), caps, provider: c.telephony_provider ?? "twilio", dialStatus: c.dial_status as string | null };
}

export async function saveDialRules(userId: string, campaignId: string, raw: unknown) {
  const c = await campaignRow(userId, campaignId);
  const caps = await planCaps(userId);
  let rules: DialRules;
  try {
    rules = normalizeDialRules(raw, caps, rulesOf(c));
  } catch (e) {
    if (e instanceof DialRulesInputError) throw new DialRulesError(400, e.message);
    throw e;
  }
  // CAL-09: machine detection runs on our own call engines; ElevenLabs places its calls itself.
  if (rules.voicemail.action !== "off" && !["plivo", "twilio_openai"].includes(String(c.telephony_provider ?? ""))) {
    throw new DialRulesError(400, "Voicemail handling needs a Plivo or Twilio + OpenAI agent on this campaign");
  }
  // The Plivo / Twilio + OpenAI runs read their calls-at-once limit from config.maxConcurrentCalls.
  await utcQuery(pool,
    `UPDATE campaigns SET dial_rules = $3::jsonb, retry_enabled = $4,
       config = coalesce(config, '{}'::jsonb) || jsonb_build_object('maxConcurrentCalls', $5::int) WHERE id = $1 AND user_id = $2`,
    [campaignId, userId, JSON.stringify(rules), rules.retry.maxAttempts > 1, rules.pacing.maxConcurrent]);
  return getDialRules(userId, campaignId);
}

// ── Counts for pacing ────────────────────────────────────────────────────────────────

export async function zoneOf(c: any): Promise<string> {
  if (isTimeZone(c.schedule_timezone)) return c.schedule_timezone;
  const ws = await getWorkspaceSettings(c.user_id).catch(() => null);
  return isTimeZone(ws?.timezone) ? ws!.timezone! : "UTC";
}

async function callerIdOf(c: any): Promise<string | null> {
  if (c.plivo_phone_number_id) {
    const { rows } = await utcQuery(pool, `SELECT phone_number FROM plivo_phone_numbers WHERE id = $1`, [c.plivo_phone_number_id]);
    if (rows[0]) return rows[0].phone_number;
  }
  if (c.phone_number_id) {
    const { rows } = await utcQuery(pool, `SELECT phone_number FROM phone_numbers WHERE id = $1`, [c.phone_number_id]);
    if (rows[0]) return rows[0].phone_number;
  }
  return null;
}

const liveUnion = (where: string) => CALL_TABLES.map((t) =>
  `SELECT 1 FROM ${t} WHERE ${where} AND status = ANY ($7::text[]) AND created_at > (now() AT TIME ZONE 'UTC') - interval '2 hours'`).join(" UNION ALL ");

export async function pacingCounts(c: any, now = new Date()): Promise<{ counts: PacingCounts; zone: string }> {
  const zone = await zoneOf(c);
  const dayStart = new Date(nextDayStart(now, zone).getTime() - 86_400_000);
  const callerId = await callerIdOf(c);
  const caps = await planCaps(c.user_id);
  const { rows } = await utcQuery(pool,
    `SELECT
       (SELECT count(*)::int FROM (${liveUnion("campaign_id = $1")}) x) AS live,
       (SELECT count(*)::int FROM call_attempts WHERE campaign_id = $1 AND created_at > $3::timestamptz AT TIME ZONE 'UTC' - interval '1 hour') AS last_hour,
       (SELECT min(created_at) FROM call_attempts WHERE campaign_id = $1 AND created_at > $3::timestamptz AT TIME ZONE 'UTC' - interval '1 hour') AS oldest,
       (SELECT count(*)::int FROM call_attempts WHERE campaign_id = $1 AND created_at >= $4::timestamptz AT TIME ZONE 'UTC') AS today,
       (SELECT count(*)::int FROM (${CALL_TABLES.map((t) => `SELECT 1 FROM ${t} WHERE user_id = $2 AND $5::text IS NOT NULL AND from_number = $5 AND created_at >= $4::timestamptz AT TIME ZONE 'UTC'`).join(" UNION ALL ")}) y) AS caller_today,
       (SELECT count(*)::int FROM (${liveUnion("user_id = $2")}) z) AS ws_live,
       $6::int AS ws_max`,
    [c.id, c.user_id, now.toISOString(), dayStart.toISOString(), callerId, caps.maxConcurrent, IN_CALL]);
  const r = rows[0];
  // CAL-13: with a number pool, the caller-ID cap only bites when the pool's freest number is at it.
  const poolToday = await poolCallerIdToday(c, zone, now);
  return {
    zone,
    counts: {
      live: r.live, lastHour: r.last_hour, oldestInLastHour: r.oldest ? new Date(r.oldest) : null, today: r.today,
      callerIdToday: poolToday ?? r.caller_today, workspaceLive: r.ws_live, workspaceMax: r.ws_max,
    },
  };
}

async function setDialStatus(campaignId: string, status: string | null) {
  await utcQuery(pool, `UPDATE campaigns SET dial_status = $2 WHERE id = $1 AND dial_status IS DISTINCT FROM $2`, [campaignId, status]);
}

// ── The gate before a dial (Plivo, Twilio + OpenAI) ──────────────────────────────────

export type GateResult =
  | { ok: true }
  | { ok: false; final: true; detail: string }
  | { ok: false; final: false; retryAt: Date; reason: string; detail: string };

/** Campaign rules for one contact right before it is dialed. Nothing is written here except the campaign's status line. */
export async function campaignGate(userId: string, campaignId: string, contact: { id: string }, now = new Date()): Promise<GateResult> {
  const c = await campaignRow(userId, campaignId).catch(() => null);
  if (!c) return { ok: true };
  const rules = rulesOf(c);
  const { rows } = await utcQuery(pool, `SELECT attempts, last_attempt_at FROM contacts WHERE id = $1`, [contact.id]);
  const g = retryGate(rules.retry, rows[0]?.attempts ?? 0, rows[0]?.last_attempt_at ? new Date(rows[0].last_attempt_at) : null, now);
  if (!g.ok) return g.final ? { ok: false, final: true, detail: g.detail } : { ok: false, final: false, retryAt: g.retryAt, reason: "retry_gap", detail: g.detail };
  const { counts, zone } = await pacingCounts(c, now);
  const p = pacingDecision(rules.pacing, counts, now, zone);
  if (!p.ok) {
    if (p.pauses) await setDialStatus(campaignId, p.detail);
    return { ok: false, final: false, retryAt: p.retryAt, reason: p.reason, detail: p.detail };
  }
  if (c.dial_status) await setDialStatus(campaignId, null);
  return { ok: true };
}

/**
 * CAL-13: the number to call this contact from — from the campaign's pool (local presence, rotation, under the
 * per-caller-ID cap), or null to use the campaign's own number.
 */
export async function fromNumberFor(userId: string, campaignId: string, contactPhone: string): Promise<{ id: string; phone: string; local: boolean } | null> {
  const c = await campaignRow(userId, campaignId).catch(() => null);
  if (!c?.number_pool) return null;
  return callerIdFor(c, contactPhone, await zoneOf(c), rulesOf(c).pacing.perCallerIdPerDay);
}

// ── ElevenLabs batches ───────────────────────────────────────────────────────────────

/**
 * Cuts an ElevenLabs batch to what the campaign may dial now: contacts out of attempts are finished, contacts
 * within the gap wait, and the batch takes no more than the calls-at-once / hourly / daily / caller-ID room. The
 * rest stay "pending" with a due time; the scheduler submits them in the next batch once this one has finished.
 */
export async function capBatch<T extends { id: string; attempts?: number | null; lastAttemptAt?: Date | null }>(
  campaign: { id: string; userId: string }, list: T[], now = new Date()): Promise<{ dial: T[]; waiting: number }> {
  if (!list.length) return { dial: [], waiting: 0 };
  const c = await campaignRow(campaign.userId, campaign.id);
  const rules = rulesOf(c);
  const eligible: T[] = [];
  const finished: string[] = [];
  const later: Array<{ id: string; at: Date }> = [];
  for (const k of list) {
    const g = retryGate(rules.retry, k.attempts ?? 0, k.lastAttemptAt ?? null, now);
    if (g.ok) eligible.push(k);
    else if (g.final) finished.push(k.id);
    else later.push({ id: k.id, at: g.retryAt });
  }
  const { counts, zone } = await pacingCounts(c, now);
  const room = batchAllowance(rules.pacing, counts);
  const dial = eligible.slice(0, room);
  const rest = eligible.slice(room);
  if (rest.length) {
    const p = pacingDecision(rules.pacing, { ...counts, live: counts.live + dial.length, today: counts.today + dial.length, lastHour: counts.lastHour + dial.length, callerIdToday: counts.callerIdToday + dial.length }, now, zone);
    // Calls-at-once / fair-share: due now (the next batch goes once this one is done); caps: at the cap's reset.
    const at = !p.ok && p.pauses ? p.retryAt : now;
    for (const k of rest) later.push({ id: k.id, at });
    if (!p.ok && p.pauses) await setDialStatus(campaign.id, p.detail);
  } else if (c.dial_status && dial.length) await setDialStatus(campaign.id, null);
  if (finished.length) await utcQuery(pool, `UPDATE contacts SET status = 'failed', next_call_at = NULL WHERE id = ANY ($1::varchar[])`, [finished]);
  for (const l of later) await utcQuery(pool, `UPDATE contacts SET status = 'pending', next_call_at = $2 WHERE id = $1`, [l.id, l.at]);
  return { dial, waiting: later.length };
}

// ── Results job (CAL-05) ─────────────────────────────────────────────────────────────

async function finishedCalls() {
  const parts = CALL_TABLES.map((t) =>
    `SELECT '${t}' AS call_table, k.id, k.user_id, k.campaign_id, k.contact_id, k.status, k.metadata, k.duration,
            coalesce(k.started_at, k.created_at) AS started_at, coalesce(k.ended_at, k.created_at) AS ended_at
     FROM ${t} k
     WHERE k.campaign_id IS NOT NULL AND k.contact_id IS NOT NULL AND NOT (coalesce(k.status, 'pending') = ANY ($1::text[]))
       AND k.created_at > (now() AT TIME ZONE 'UTC') - interval '7 days'
       AND coalesce(k.ended_at, k.created_at) < (now() AT TIME ZONE 'UTC') - make_interval(secs => $2)
       AND NOT EXISTS (SELECT 1 FROM campaign_call_results r WHERE r.call_table = '${t}' AND r.call_id = k.id)`);
  const { rows } = await utcQuery(pool, `${parts.join(" UNION ALL ")} ORDER BY started_at LIMIT 200`, [NOT_FINISHED, SETTLE_SECONDS]);
  return rows;
}

export async function runResultsJob() {
  const calls = await finishedCalls();
  for (const k of calls) {
    try {
      await recordResult(k);
    } catch (e: any) {
      console.error(`[Campaign retries] ${k.call_table}/${k.id}:`, e?.message ?? e);
    }
  }
  return calls.length;
}

async function recordResult(k: any) {
  const result = callResultOf(k.status, k.metadata, k.duration === null || k.duration === undefined ? null : Number(k.duration));
  if (!result) return;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: cs } = await utcQuery(client,
      `SELECT k.id, k.status, k.attempts, c.id AS campaign_id, c.status AS campaign_status, c.dial_rules, c.retry_enabled, c.config
       FROM contacts k JOIN campaigns c ON c.id = k.campaign_id WHERE k.id = $1 FOR UPDATE OF k`, [k.contact_id]);
    const contact = cs[0];
    if (!contact) { await client.query("ROLLBACK"); return; }
    const attempt = (contact.attempts ?? 0) + 1;
    const plan = contact.status === "skipped"
      ? { kind: "final" as const, contactStatus: "failed" as const, detail: "Skipped (not allowed to call)" }
      : afterCall(rulesOf(contact).retry, attempt, result, new Date(k.ended_at), k.metadata?.voicemail?.left === true);
    const inserted = await utcQuery(client,
      `INSERT INTO campaign_call_results (user_id, campaign_id, contact_id, call_table, call_id, attempt, result, call_started_at, decision, retry_at, detail)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (call_table, call_id) DO NOTHING`,
      [k.user_id, k.campaign_id, k.contact_id, k.call_table, k.id, attempt, result, k.started_at, plan.kind, plan.kind === "retry" ? plan.retryAt : null, plan.detail]);
    if (!inserted.rowCount) { await client.query("ROLLBACK"); return; }
    if (contact.status === "skipped") {
      await utcQuery(client, `UPDATE contacts SET attempts = $2, last_attempt_at = $3, last_result = $4 WHERE id = $1`, [k.contact_id, attempt, k.started_at, result]);
    } else if (plan.kind === "retry") {
      await utcQuery(client,
        `UPDATE contacts SET attempts = $2, last_attempt_at = $3, last_result = $4, status = 'pending', next_call_at = $5 WHERE id = $1`,
        [k.contact_id, attempt, k.started_at, result, plan.retryAt]);
      // A finished campaign comes back to life for its retries (the scheduler dials them when due).
      if (["completed", "failed"].includes(contact.campaign_status)) {
        await utcQuery(client,
          `UPDATE campaigns SET status = 'running', batch_job_status = 'waiting_for_retries', completed_at = NULL, dial_status = 'Retrying unanswered contacts' WHERE id = $1`,
          [k.campaign_id]);
      }
    } else {
      await utcQuery(client,
        `UPDATE contacts SET attempts = $2, last_attempt_at = $3, last_result = $4, status = $5, next_call_at = NULL WHERE id = $1`,
        [k.contact_id, attempt, k.started_at, result, plan.contactStatus]);
    }
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Attempts per contact and the next retry (campaign detail). */
export async function contactAttempts(userId: string, campaignId: string) {
  await campaignRow(userId, campaignId);
  const { rows } = await utcQuery(pool,
    `SELECT k.id, k.first_name, k.last_name, k.phone, k.status, k.attempts, k.last_attempt_at, k.last_result, k.next_call_at,
            coalesce((SELECT json_agg(json_build_object('attempt', r.attempt, 'result', r.result, 'at', r.call_started_at, 'decision', r.decision, 'detail', r.detail) ORDER BY r.attempt)
                      FROM campaign_call_results r WHERE r.contact_id = k.id), '[]') AS history
     FROM contacts k WHERE k.campaign_id = $1 ORDER BY k.attempts DESC, k.next_call_at NULLS LAST, k.created_at LIMIT 2000`, [campaignId]);
  return rows.map((r) => ({
    id: r.id, name: [r.first_name, r.last_name].filter(Boolean).join(" "), phone: r.phone, status: r.status, attempts: r.attempts,
    lastAttemptAt: r.last_attempt_at, lastResult: r.last_result, nextCallAt: r.status === "pending" ? r.next_call_at : null, history: r.history,
  }));
}

let started = false;
export function startCampaignResultsJob() {
  if (started) return;
  started = true;
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try { await runResultsJob(); } catch (e) { console.error("[Campaign retries]", e); } finally { running = false; }
  }, JOB_MS).unref?.();
}
