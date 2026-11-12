/**
 * IND-06: usage metering against the plan.
 *
 *   assertUsage    before an action: throws UsageLimitError (402, upgradeRequired) when the plan's rule is "block"
 *                  and the allowance is used up, or "overage" and the credits don't cover it
 *   recordUsage    after an action: one usage record (once per action ref), with the overage credits charged
 *                  ("overage") or the owner asked to upgrade ("prompt", one notification a month per kind)
 *   summary        this month's use per kind against the plan, overage charged, recent records (Billing → Usage)
 *   property meter a daily record of the properties under management (the Holiday-home Ops add-on is per property)
 *
 * Allowances come from plans.usage_limits (Admin → Billing → Plans); a kind without settings is unlimited, so nothing
 * changes for plans that haven't been configured.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import {
  decide, limitFor, monthStart, normalizeUsageLimits, USAGE_KIND_INFO, USAGE_KINDS, type UsageKind, type UsageLimits,
} from "@shared/usage";

export class UsageLimitError extends Error {
  readonly status = 402;
  readonly code = "usage_limit";
  readonly upgradeRequired = true;
  constructor(message: string, readonly kind: UsageKind) { super(message); }
}

const limitsCache = new Map<string, { at: number; limits: UsageLimits; plan: string | null }>();

export async function planLimits(userId: string): Promise<{ limits: UsageLimits; plan: string | null }> {
  const hit = limitsCache.get(userId);
  if (hit && Date.now() - hit.at < 60_000) return hit;
  const { getUserPlanCapabilities } = await import("../services/membership-service");
  const caps: any = await getUserPlanCapabilities(userId).catch(() => null);
  const plan = caps?.planName ?? null;
  const { rows } = plan ? await utcQuery(pool, `SELECT usage_limits FROM plans WHERE name = $1`, [plan]) : { rows: [] as any[] };
  let limits: UsageLimits = {};
  try { limits = normalizeUsageLimits(rows[0]?.usage_limits ?? {}); } catch { limits = {}; }
  const v = { at: Date.now(), limits, plan };
  limitsCache.set(userId, v);
  return v;
}

export const forgetPlanLimits = () => limitsCache.clear();

/** This month's use of a kind (sum, or the month's peak for properties). */
export async function usedThisMonth(userId: string, kind: UsageKind): Promise<number> {
  const agg = USAGE_KIND_INFO[kind].aggregate === "max" ? "max" : "sum";
  const { rows } = await utcQuery(pool,
    `SELECT coalesce(${agg}(quantity), 0)::float AS n FROM usage_events WHERE user_id = $1 AND kind = $2 AND created_at >= $3::timestamptz AT TIME ZONE 'UTC'`,
    [userId, kind, monthStart().toISOString()]);
  return Number(rows[0]?.n ?? 0);
}

async function balance(userId: string) {
  const { rows } = await utcQuery(pool, `SELECT credits FROM users WHERE id = $1`, [userId]);
  return Number(rows[0]?.credits) || 0;
}

/** Throws when the plan's rule stops this action now. */
export async function assertUsage(userId: string, kind: UsageKind, quantity = 1) {
  const { limits } = await planLimits(userId);
  const limit = limitFor(limits, kind);
  if (limit.included === null) return;
  const d = decide(kind, limit, await usedThisMonth(userId, kind), quantity, limit.rule === "overage" ? await balance(userId) : 0);
  if (!d.allowed) throw new UsageLimitError(d.message, kind);
}

/** Whether the action may run (for callers that report instead of throwing). */
export async function checkUsage(userId: string, kind: UsageKind, quantity = 1): Promise<{ allowed: boolean; message?: string }> {
  try { await assertUsage(userId, kind, quantity); return { allowed: true }; } catch (e) {
    if (e instanceof UsageLimitError) return { allowed: false, message: e.message };
    throw e;
  }
}

/**
 * Records one billable action. `ref` makes it idempotent (the same message / call is recorded once). Overage is
 * charged in credits at once; "prompt" notifies the owner once a month per kind. Never throws (metering must not
 * break the action that already happened); problems are logged.
 */
export async function recordUsage(userId: string, kind: UsageKind, quantity: number, opts: { ref?: string | null; meta?: Record<string, unknown> } = {}) {
  if (!userId || !(quantity > 0) || !(USAGE_KINDS as readonly string[]).includes(kind)) return null;
  try {
    const { limits } = await planLimits(userId);
    const limit = limitFor(limits, kind);
    const used = limit.included === null ? 0 : await usedThisMonth(userId, kind);
    const d = limit.included === null ? null : decide(kind, limit, used, quantity, limit.rule === "overage" ? await balance(userId) : Number.MAX_SAFE_INTEGER);
    const overage = !!d && (d.allowed ? d.overageUnits > 0 : true);
    const { rows } = await utcQuery(pool,
      `INSERT INTO usage_events (user_id, kind, quantity, overage, ref, meta) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, kind, ref) WHERE ref IS NOT NULL DO NOTHING RETURNING id`,
      [userId, kind, quantity, overage, opts.ref ?? null, JSON.stringify(opts.meta ?? {})]);
    const id = rows[0]?.id as string | undefined;
    if (!id || !d) return id ?? null;
    if (d.allowed && d.credits > 0) {
      const { chargeCredits } = await import("../prospecting/metering");
      const taken = await chargeCredits(userId, d.credits, `usage:${id}`, `Over the plan: ${d.overageUnits.toLocaleString("en-US")} ${USAGE_KIND_INFO[kind].unit} (${USAGE_KIND_INFO[kind].label})`);
      await utcQuery(pool, `UPDATE usage_events SET credits = $2 WHERE id = $1`, [id, taken]);
    }
    if ((d.allowed && d.prompt) || !d.allowed) await promptUpgrade(userId, kind, limit.included!);
    return id;
  } catch (e: any) {
    console.error(`[Usage] ${kind} not recorded for ${userId}:`, e?.message ?? e);
    return null;
  }
}

/** One notification a month per kind: "you've used your plan's allowance". */
async function promptUpgrade(userId: string, kind: UsageKind, included: number) {
  const month = monthStart().toISOString().slice(0, 7);
  const { rowCount } = await utcQuery(pool,
    `INSERT INTO usage_events (user_id, kind, quantity, ref, meta) VALUES ($1, $2, 0, $3, '{"notice": true}'::jsonb)
     ON CONFLICT (user_id, kind, ref) WHERE ref IS NOT NULL DO NOTHING`, [userId, kind, `notice:${month}`]);
  if (!rowCount) return;
  const info = USAGE_KIND_INFO[kind];
  const { NotificationService } = await import("../services/notification-service");
  await NotificationService.create({
    userId, type: "usage_limit", priority: 1,
    title: `${info.label}: your plan's allowance is used up`,
    message: `This month's ${included.toLocaleString("en-US")} ${info.unit} are used. Upgrade your plan to keep everything running smoothly.`,
    link: "/app/billing?tab=usage",
  }).catch(() => {});
}

/** Billing → Usage: each kind this month against the plan. */
export async function summary(userId: string) {
  const { limits, plan } = await planLimits(userId);
  const since = monthStart();
  const { rows } = await utcQuery(pool,
    `SELECT kind, coalesce(sum(quantity), 0)::float AS sum, coalesce(max(quantity), 0)::float AS max, coalesce(sum(credits), 0)::int AS credits,
            count(*) FILTER (WHERE overage)::int AS overage_records
     FROM usage_events WHERE user_id = $1 AND created_at >= $2::timestamptz AT TIME ZONE 'UTC' AND NOT (meta ? 'notice') GROUP BY kind`,
    [userId, since.toISOString()]);
  const { rows: recent } = await utcQuery(pool,
    `SELECT kind, quantity::float AS quantity, credits, overage, meta, created_at FROM usage_events
     WHERE user_id = $1 AND NOT (meta ? 'notice') ORDER BY created_at DESC LIMIT 30`, [userId]);
  const { rows: named } = plan ? await utcQuery(pool, `SELECT coalesce(display_name, name) AS name FROM plans WHERE name = $1`, [plan]) : { rows: [] as any[] };
  return {
    plan: named[0]?.name ?? plan, periodStart: since.toISOString().slice(0, 10), credits: await balance(userId),
    kinds: USAGE_KINDS.map((k) => {
      const r = rows.find((x: any) => x.kind === k);
      const info = USAGE_KIND_INFO[k];
      const used = r ? (info.aggregate === "max" ? r.max : r.sum) : 0;
      const l = limitFor(limits, k);
      return {
        kind: k, label: info.label, unit: info.unit, per: info.per, note: info.note, used, included: l.included, rule: l.rule, overageCredits: l.overageCredits,
        creditsCharged: r?.credits ?? 0, percent: l.included ? Math.min(100, Math.round((used / l.included) * 100)) : null,
        over: l.included !== null && used > l.included,
      };
    }),
    recent: recent.map((r: any) => ({ kind: r.kind, quantity: r.quantity, credits: r.credits, overage: r.overage, meta: r.meta, at: r.created_at })),
  };
}

// ── Properties under management (daily) ──────────────────────────────────────────────

export async function meterProperties(): Promise<number> {
  const day = new Date().toISOString().slice(0, 10);
  const { rows } = await utcQuery(pool, `SELECT user_id, count(*)::int AS n FROM properties GROUP BY user_id`);
  for (const r of rows) await recordUsage(r.user_id, "property_managed", r.n, { ref: `properties:${day}`, meta: { day } });
  return rows.length;
}

let started = false;
export function startUsageJobs() {
  if (started) return;
  started = true;
  const run = () => meterProperties().catch((e) => console.error("[Usage] property meter:", e?.message ?? e));
  setTimeout(run, 60_000).unref?.();
  setInterval(run, Number(process.env.USAGE_PROPERTY_JOB_MS) || 6 * 60 * 60_000).unref?.();
}
