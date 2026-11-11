/**
 * CAL-13: caller IDs per campaign and number health (Plivo and Twilio + OpenAI campaigns rotate; every engine's
 * numbers are health-checked).
 *
 *   Pool       campaigns.number_pool { enabled, numberIds, localPresence, skipFlagged } — numbers of the campaign's
 *              engine (Twilio phone_numbers / plivo_phone_numbers) owned by the account.
 *   Dialing    before each call the run asks callerIdFor(): the most local number (country, then area code) among
 *              those under the CAL-06 per-caller-ID daily cap, flagged numbers left out while others remain, least
 *              used today first, ties round-robin. The CAL-06 gate counts the pool's freest number, so the campaign
 *              only waits for tomorrow when every number is at its cap.
 *   Health     a job (hourly) computes each number's answer rate over the last 7 days (outbound calls, every engine)
 *              against the account's average; a number with 20+ calls answering at less than half of it is
 *              flagged (number_health) and the account is notified once. It clears when the rate recovers.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { NotificationService } from "../services/notification-service";
import {
  callerIdGuidance, DEFAULT_POOL, normalizePool, numberHealth, pickNumber, PoolInputError, type NumberPool,
} from "@shared/caller-id";
import { countryForDigits } from "@shared/phone-timezone";
import { nextDayStart } from "@shared/campaign-dialing";

export class CallerIdError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const ENGINES: Record<string, "twilio" | "plivo"> = { twilio_openai: "twilio", plivo: "plivo" };
const CALL_TABLES = ["calls", "plivo_calls", "twilio_openai_calls"];
const WINDOW_DAYS = () => Math.max(1, Number(process.env.NUMBER_HEALTH_DAYS) || 7);
const LIVE = ["pending", "queued", "initiated", "connecting", "ringing", "in-progress", "in_progress", "answered", "active", "dialing"];

export const poolOf = (c: { number_pool?: unknown }): NumberPool => {
  try {
    return normalizePool(c.number_pool ?? {});
  } catch {
    return DEFAULT_POOL;
  }
};

/** The account's numbers for an engine. */
export async function accountNumbers(userId: string, engine: "twilio" | "plivo") {
  const table = engine === "plivo" ? "plivo_phone_numbers" : "phone_numbers";
  const { rows } = await utcQuery(pool,
    `SELECT n.id, n.phone_number, n.friendly_name, n.country, h.flagged, h.reason, h.dialed, h.answered, h.average_rate
     FROM ${table} n LEFT JOIN number_health h ON h.user_id = n.user_id AND h.phone = n.phone_number
     WHERE n.user_id = $1 AND coalesce(n.status, 'active') NOT IN ('released', 'deleted', 'inactive') ORDER BY n.created_at`, [userId]);
  return rows.map((r) => ({
    id: r.id as string, phone: r.phone_number as string, name: (r.friendly_name ?? null) as string | null,
    country: (r.country || countryForDigits(String(r.phone_number).replace(/\D/g, "")) || null) as string | null,
    flagged: r.flagged === true, reason: (r.reason ?? null) as string | null,
    dialed: Number(r.dialed ?? 0), answered: Number(r.answered ?? 0), averageRate: r.average_rate === null || r.average_rate === undefined ? null : Number(r.average_rate),
  }));
}

async function campaignOf(userId: string, campaignId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT c.*, a.telephony_provider FROM campaigns c LEFT JOIN agents a ON a.id = c.agent_id WHERE c.id = $1 AND c.user_id = $2 AND c.deleted_at IS NULL`,
    [campaignId, userId]);
  if (!rows[0]) throw new CallerIdError(404, "Campaign not found");
  return rows[0];
}

export async function getPool(userId: string, campaignId: string) {
  const c = await campaignOf(userId, campaignId);
  const engine = ENGINES[String(c.telephony_provider ?? "")] ?? null;
  return {
    supported: !!engine,
    pool: poolOf(c),
    numbers: engine ? await accountNumbers(userId, engine) : [],
    defaultNumberId: (engine === "plivo" ? c.plivo_phone_number_id : c.phone_number_id) as string | null,
  };
}

export async function savePool(userId: string, campaignId: string, raw: unknown) {
  const c = await campaignOf(userId, campaignId);
  const engine = ENGINES[String(c.telephony_provider ?? "")];
  let p: NumberPool;
  try {
    p = normalizePool(raw, poolOf(c));
  } catch (e) {
    if (e instanceof PoolInputError) throw new CallerIdError(400, e.message);
    throw e;
  }
  if (p.enabled && !engine) throw new CallerIdError(400, "Number rotation needs a Plivo or Twilio + OpenAI agent (ElevenLabs dials a batch from one number)");
  if (p.numberIds.length) {
    const mine = new Set((await accountNumbers(userId, engine ?? "twilio")).map((n) => n.id));
    const unknown = p.numberIds.filter((id) => !mine.has(id));
    if (unknown.length) throw new CallerIdError(400, "Some numbers are not this account's numbers for the campaign's calling engine");
  }
  await utcQuery(pool, `UPDATE campaigns SET number_pool = $3::jsonb WHERE id = $1 AND user_id = $2`, [campaignId, userId, JSON.stringify(p)]);
  return getPool(userId, campaignId);
}

// ── Dialing ──────────────────────────────────────────────────────────────────────────

/** The pool's numbers with their calls today (campaign's day) and health. */
export async function poolState(c: any, zone: string, now = new Date()) {
  const p = poolOf(c);
  const engine = ENGINES[String(c.telephony_provider ?? "")];
  if (!p.enabled || !engine || !p.numberIds.length) return null;
  const table = engine === "plivo" ? "plivo_phone_numbers" : "phone_numbers";
  const dayStart = new Date(nextDayStart(now, zone).getTime() - 86_400_000);
  const { rows } = await utcQuery(pool,
    `SELECT n.id, n.phone_number AS phone, coalesce(h.flagged, false) AS flagged,
            (SELECT count(*)::int FROM (${CALL_TABLES.map((t) => `SELECT 1 FROM ${t} k WHERE k.user_id = $1 AND k.from_number = n.phone_number AND k.created_at >= $3`).join(" UNION ALL ")}) x) AS today
     FROM ${table} n LEFT JOIN number_health h ON h.user_id = n.user_id AND h.phone = n.phone_number
     WHERE n.user_id = $1 AND n.id = ANY ($2::varchar[])`, [c.user_id, p.numberIds, dayStart]);
  return { pool: p, engine, numbers: rows.map((r) => ({ id: r.id as string, phone: r.phone as string, today: Number(r.today), flagged: r.flagged === true })) };
}

const cursors = new Map<string, number>();

/**
 * The number to call this contact from, or null to use the campaign's own number (no pool). `perDayCap` is the
 * CAL-06 per-caller-ID daily limit.
 */
export async function callerIdFor(c: any, contactPhone: string, zone: string, perDayCap: number | null): Promise<{ id: string; phone: string; local: boolean } | null> {
  const s = await poolState(c, zone);
  if (!s) return null;
  const cursor = cursors.get(c.id) ?? 0;
  cursors.set(c.id, cursor + 1);
  const pick = pickNumber(s.numbers, contactPhone, { localPresence: s.pool.localPresence, skipFlagged: s.pool.skipFlagged, perDayCap }, cursor)
    // Every number at its cap: the CAL-06 gate should have held the call; use the least used one.
    ?? pickNumber(s.numbers, contactPhone, { localPresence: s.pool.localPresence, skipFlagged: s.pool.skipFlagged, perDayCap: null }, cursor);
  return pick ? { id: pick.number.id, phone: pick.number.phone, local: pick.local } : null;
}

/** For the CAL-06 gate: calls today of the pool's freest usable number (null without a pool). */
export async function poolCallerIdToday(c: any, zone: string, now = new Date()): Promise<number | null> {
  const s = await poolState(c, zone, now);
  if (!s || !s.numbers.length) return null;
  const usable = s.pool.skipFlagged && s.numbers.some((n) => !n.flagged) ? s.numbers.filter((n) => !n.flagged) : s.numbers;
  return Math.min(...usable.map((n) => n.today));
}

// ── Health ───────────────────────────────────────────────────────────────────────────

/** Answer rate per caller ID over the window, from the outbound calls of every engine (as CAL-05 reads results). */
async function statsFor(userId: string) {
  const answered = `lower(k.status) IN ('completed', 'connected', 'transferred', 'done', 'success') AND coalesce(k.duration, 0) > 0
    AND coalesce(k.metadata->>'answeredBy', k.metadata->>'answered_by', k.metadata->>'machineDetection', k.metadata->>'amd_status', '') !~* '(machine|voicemail|fax)'
    AND coalesce(k.metadata->>'outcome', '') <> 'voicemail_left'`;
  const { rows } = await utcQuery(pool,
    `SELECT phone, count(*)::int AS dialed, count(*) FILTER (WHERE ok)::int AS answered FROM (
       ${CALL_TABLES.map((t) => `SELECT k.from_number AS phone, (${answered}) AS ok FROM ${t} k
          WHERE k.user_id = $1 AND k.call_direction = 'outbound' AND k.from_number IS NOT NULL AND NOT (lower(k.status) = ANY ($2::text[]))
            AND coalesce(k.started_at, k.created_at) > (now() AT TIME ZONE 'UTC') - make_interval(days => $3)`).join(" UNION ALL ")}
     ) x GROUP BY phone`, [userId, LIVE, WINDOW_DAYS()]);
  return rows.map((r) => ({ phone: r.phone as string, dialed: r.dialed as number, answered: r.answered as number }));
}

/** Recomputes one account's number health; returns the numbers newly flagged. */
export async function checkNumbers(userId: string): Promise<string[]> {
  const health = numberHealth(await statsFor(userId));
  const newlyFlagged: string[] = [];
  for (const h of health) {
    const { rows } = await utcQuery(pool,
      `WITH prev AS (SELECT flagged FROM number_health WHERE user_id = $1 AND phone = $2)
       INSERT INTO number_health (user_id, phone, dialed, answered, average_rate, flagged, reason, flagged_at, checked_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $6 THEN now() AT TIME ZONE 'UTC' END, now() AT TIME ZONE 'UTC')
       ON CONFLICT (user_id, phone) DO UPDATE SET dialed = EXCLUDED.dialed, answered = EXCLUDED.answered, average_rate = EXCLUDED.average_rate,
         reason = EXCLUDED.reason, checked_at = EXCLUDED.checked_at,
         flagged_at = CASE WHEN EXCLUDED.flagged AND NOT number_health.flagged THEN now() AT TIME ZONE 'UTC' ELSE number_health.flagged_at END,
         cleared_at = CASE WHEN number_health.flagged AND NOT EXCLUDED.flagged THEN now() AT TIME ZONE 'UTC' WHEN EXCLUDED.flagged THEN NULL ELSE number_health.cleared_at END,
         flagged = EXCLUDED.flagged
       RETURNING flagged, coalesce((SELECT flagged FROM prev), false) AS was_flagged`,
      [userId, h.phone, h.dialed, h.answered, h.averageRate === null ? null : h.averageRate.toFixed(4), h.flagged, h.reason]);
    const r = rows[0];
    if (r?.flagged && !r.was_flagged) newlyFlagged.push(h.phone);
  }
  // Numbers with no calls in the window any more are no longer judged.
  const seen = health.map((h) => h.phone);
  await utcQuery(pool,
    `UPDATE number_health SET flagged = false, cleared_at = now() AT TIME ZONE 'UTC', reason = NULL, dialed = 0, answered = 0
     WHERE user_id = $1 AND NOT (phone = ANY ($2::text[])) AND (flagged OR dialed > 0)`, [userId, seen]);
  for (const phone of newlyFlagged) {
    const h = health.find((x) => x.phone === phone)!;
    await NotificationService.create({
      userId, type: "number_health", title: `Caller ID ${phone}: answer rate dropped`,
      message: `${h.reason}. Campaigns rotating numbers will skip it; consider resting it or registering it (Phone numbers → Number health).`,
      link: "/app/phone-numbers", priority: 5,
    });
  }
  return newlyFlagged;
}

export async function runNumberHealthJob() {
  const { rows } = await utcQuery(pool,
    `SELECT DISTINCT user_id FROM (${CALL_TABLES.map((t) => `SELECT user_id FROM ${t} WHERE call_direction = 'outbound' AND coalesce(started_at, created_at) > (now() AT TIME ZONE 'UTC') - make_interval(days => $1)`).join(" UNION ")}
       UNION SELECT user_id FROM number_health WHERE flagged OR dialed > 0) u WHERE user_id IS NOT NULL`, [WINDOW_DAYS()]);
  let flagged = 0;
  for (const { user_id } of rows) {
    try {
      flagged += (await checkNumbers(user_id)).length;
    } catch (e: any) {
      console.error("[Number health]", e?.message ?? e);
    }
  }
  return flagged;
}

let timer: NodeJS.Timeout | null = null;
export function startNumberHealthJob() {
  if (timer) return;
  const every = Number(process.env.NUMBER_HEALTH_JOB_MS) || 3_600_000;
  const run = () => runNumberHealthJob().catch((e) => console.error("[Number health]", e?.message ?? e));
  setTimeout(run, Math.min(90_000, every)).unref?.();
  timer = setInterval(run, every);
  timer.unref?.();
}

/** Every caller ID the account dialed from recently, with its health and registration guidance. */
export async function healthReport(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT h.*, coalesce(p.friendly_name, t.friendly_name) AS name, coalesce(p.country, t.country) AS country
     FROM number_health h
     LEFT JOIN plivo_phone_numbers p ON p.user_id = h.user_id AND p.phone_number = h.phone
     LEFT JOIN phone_numbers t ON t.user_id = h.user_id AND t.phone_number = h.phone
     WHERE h.user_id = $1 AND (h.dialed > 0 OR h.flagged) ORDER BY h.flagged DESC, h.dialed DESC`, [userId]);
  return {
    windowDays: WINDOW_DAYS(),
    numbers: rows.map((r) => {
      const country = (r.country || countryForDigits(String(r.phone).replace(/\D/g, "")) || null) as string | null;
      return {
        phone: r.phone as string, name: (r.name ?? null) as string | null, country, dialed: r.dialed as number, answered: r.answered as number,
        rate: r.dialed ? Math.round((r.answered / r.dialed) * 1000) / 10 : null,
        averageRate: r.average_rate === null ? null : Math.round(Number(r.average_rate) * 1000) / 10,
        flagged: r.flagged as boolean, reason: (r.reason ?? null) as string | null, flaggedAt: r.flagged_at, checkedAt: r.checked_at,
        guidance: callerIdGuidance(country),
      };
    }),
  };
}
