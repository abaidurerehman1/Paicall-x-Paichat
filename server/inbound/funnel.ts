/**
 * INB-13: the inbound funnel — for leads created in a date range (the account's time zone), split by lead source,
 * first response channel, salesperson or AI agent:
 *
 *   leads → responded (first response time: median / p90) → qualified (INB-06) → booked (an appointment for the
 *   person after the lead came in) → won (the account's won stages); lost (lost stages, or a lost reason) with
 *   the reasons; and the trend per day (per week past 62 days).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOrCreateWorkspace } from "../services/workspace";
import { zoneOf } from "../scheduling/calendar";
import {
  DEFAULT_FUNNEL_SETTINGS, FUNNEL_DIMENSIONS, FunnelInputError, lostReasonLabel, normalizeFunnelSettings, parseRange,
  stageKey, type FunnelDimension, type FunnelRow, type FunnelSettings,
} from "@shared/funnel";
import { localInstant } from "@shared/scheduling";
import { DEFAULT_STAGES } from "../storage/crm-storage";
import { InboundError } from "./sources";

export async function getFunnelSettings(userId: string): Promise<FunnelSettings> {
  const { rows } = await utcQuery(pool, `SELECT lead_funnel_settings FROM workspaces WHERE user_id = $1`, [userId]);
  try {
    return normalizeFunnelSettings(rows[0]?.lead_funnel_settings ?? {});
  } catch {
    return DEFAULT_FUNNEL_SETTINGS;
  }
}

export async function saveFunnelSettings(userId: string, raw: unknown) {
  let next: FunnelSettings;
  try {
    next = normalizeFunnelSettings(raw, await getFunnelSettings(userId));
  } catch (e) {
    if (e instanceof FunnelInputError) throw new InboundError(400, e.message);
    throw e;
  }
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET lead_funnel_settings = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(next)]);
  return next;
}

/** The group key and label of each dimension (SQL over the per-lead rows below). */
const GROUP: Record<FunnelDimension, { key: string; label: string }> = {
  source: { key: "coalesce(nullif(b.source_label, ''), b.source_type)", label: "coalesce(nullif(b.source_label, ''), initcap(replace(b.source_type, '_', ' ')))" },
  channel: { key: "coalesce(b.first_response_channel, 'none')", label: "coalesce(b.first_response_channel, 'No response yet')" },
  rep: { key: "coalesce(b.assigned_rep_id, 'none')", label: "coalesce(b.rep_name, 'Unassigned')" },
  agent: { key: "coalesce(b.agent_id, 'none')", label: "coalesce(b.agent_name, 'No AI agent')" },
};

/** One row per lead in the range, with its funnel flags. $1 user, $2 / $3 range (UTC), $4 won stages, $5 lost stages. */
const BASE = `
  SELECT l.id, l.source_type, l.source_label, l.first_response_channel, l.assigned_rep_id, l.response_seconds, l.created_at,
         (l.first_response_at IS NOT NULL) AS responded,
         (l.qualification_status = 'qualified') AS qualified,
         (coalesce(l.has_appointment, false) OR EXISTS (
            SELECT 1 FROM appointments a WHERE a.user_id = l.user_id AND a.global_contact_id = l.global_contact_id
              AND a.created_at >= l.created_at - interval '1 hour' AND a.status NOT IN ('cancelled', 'canceled'))) AS booked,
         (l.stage = ANY ($4::text[])) AS won,
         (l.stage = ANY ($5::text[]) OR (l.lost_reason IS NOT NULL AND NOT l.stage = ANY ($4::text[]))) AS lost,
         l.lost_reason,
         CASE r.assignee_type
           WHEN 'user' THEN (SELECT coalesce(u.name, u.email) FROM users u WHERE u.id = r.assignee_id)
           WHEN 'team_member' THEN (SELECT coalesce(nullif(btrim(concat_ws(' ', tm.first_name, tm.last_name)), ''), tm.email) FROM team_members tm WHERE tm.id::text = r.assignee_id)
         END AS rep_name,
         coalesce(c.agent_id, ic.agent_id) AS agent_id,
         (SELECT ag.name FROM agents ag WHERE ag.id = coalesce(c.agent_id, ic.agent_id)) AS agent_name
  FROM leads l
  LEFT JOIN sales_reps r ON r.id = l.assigned_rep_id
  LEFT JOIN campaigns c ON c.id = l.campaign_id
  LEFT JOIN incoming_connections ic ON ic.id = l.incoming_connection_id
  WHERE l.user_id = $1 AND l.created_at >= $2::timestamptz AT TIME ZONE 'UTC' AND l.created_at < $3::timestamptz AT TIME ZONE 'UTC'
    AND coalesce(l.stage, '') <> 'spam'`;

const AGG = `count(*)::int AS leads,
  count(*) FILTER (WHERE b.responded)::int AS responded,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY b.response_seconds) FILTER (WHERE b.response_seconds IS NOT NULL) AS median,
  percentile_cont(0.9) WITHIN GROUP (ORDER BY b.response_seconds) FILTER (WHERE b.response_seconds IS NOT NULL) AS p90,
  count(*) FILTER (WHERE b.qualified)::int AS qualified,
  count(*) FILTER (WHERE b.booked)::int AS booked,
  count(*) FILTER (WHERE b.won)::int AS won,
  count(*) FILTER (WHERE b.lost)::int AS lost`;

const toRow = (r: any): FunnelRow => ({
  key: String(r.key ?? "all"), label: String(r.label ?? "All leads"), leads: r.leads, responded: r.responded,
  medianResponseSeconds: r.median == null ? null : Math.round(Number(r.median)), p90ResponseSeconds: r.p90 == null ? null : Math.round(Number(r.p90)),
  qualified: r.qualified, booked: r.booked, won: r.won, lost: r.lost,
});

export async function funnelReport(userId: string, q: { from?: unknown; to?: unknown; by?: unknown }) {
  let range: ReturnType<typeof parseRange>;
  try {
    range = parseRange(q.from, q.to);
  } catch (e) {
    if (e instanceof FunnelInputError) throw new InboundError(400, e.message);
    throw e;
  }
  const by: FunnelDimension = (FUNNEL_DIMENSIONS as readonly string[]).includes(String(q.by)) ? (q.by as FunnelDimension) : "source";
  const [zone, settings] = await Promise.all([zoneOf(userId), getFunnelSettings(userId)]);
  const start = localInstant(range.from, "00:00", zone);
  const [y, m, d] = range.to.split("-").map(Number);
  const end = localInstant(new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10), "00:00", zone);
  const params = [userId, start, end, settings.wonStages, settings.lostStages];
  const g = GROUP[by];

  const [totals, groups, trend, reasons] = await Promise.all([
    utcQuery(pool, `WITH b AS (${BASE}) SELECT ${AGG} FROM b`, params),
    utcQuery(pool, `WITH b AS (${BASE}) SELECT ${g.key} AS key, min(${g.label}) AS label, ${AGG} FROM b GROUP BY 1 ORDER BY count(*) DESC, 2 LIMIT 100`, params),
    utcQuery(pool,
      `WITH b AS (${BASE}) SELECT to_char(date_trunc('${range.bucket}', (b.created_at AT TIME ZONE 'UTC') AT TIME ZONE $6), 'YYYY-MM-DD') AS key, ${AGG}
       FROM b GROUP BY 1 ORDER BY 1`, [...params, zone]),
    utcQuery(pool,
      `WITH b AS (${BASE}) SELECT coalesce(b.lost_reason, 'not_recorded') AS reason, ${g.key} AS key, count(*)::int AS n FROM b WHERE b.lost GROUP BY 1, 2`, params),
  ]);

  // Lost reasons: overall, and per group (for the selected dimension).
  const overall = new Map<string, number>();
  const perGroup = new Map<string, Record<string, number>>();
  for (const r of reasons.rows) {
    overall.set(r.reason, (overall.get(r.reason) ?? 0) + r.n);
    const pg = perGroup.get(r.key) ?? {};
    pg[r.reason] = (pg[r.reason] ?? 0) + r.n;
    perGroup.set(r.key, pg);
  }
  return {
    range: { ...range, timezone: zone },
    by,
    settings,
    totals: toRow(totals.rows[0]),
    rows: groups.rows.map((r) => ({ ...toRow(r), lostReasons: perGroup.get(r.key) ?? {} })),
    trend: trend.rows.map((r) => ({ ...toRow(r), label: r.key })),
    lostReasons: [...overall.entries()].sort((a, b) => b[1] - a[1]).map(([reason, count]) => ({ reason, label: lostReasonLabel(reason), count })),
  };
}

/** Staff record (or clear) why a lead was lost. */
export async function setLostReason(userId: string, leadId: string, reason: string | null) {
  const { rowCount } = await utcQuery(pool,
    `UPDATE leads SET lost_reason = $3, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1 AND user_id = $2`, [leadId, userId, reason]);
  if (!rowCount) throw new InboundError(404, "Lead not found");
  return { lostReason: reason };
}

/** The account's lead stages (for choosing won / lost stages). */
export async function stageOptions(userId: string) {
  const { rows } = await utcQuery(pool, `SELECT name FROM lead_stages WHERE user_id = $1 ORDER BY "order"`, [userId]);
  const { rows: used } = await utcQuery(pool, `SELECT DISTINCT stage FROM leads WHERE user_id = $1 AND stage IS NOT NULL LIMIT 100`, [userId]);
  const keys = new Map<string, string>();
  // Same key the CRM stores on a lead (crm-routes): the default stages have short keys ("New Lead" → "new").
  for (const r of rows) keys.set(DEFAULT_STAGES.find((d) => d.name === r.name)?.stage ?? stageKey(r.name), r.name);
  for (const r of used) if (!keys.has(r.stage)) keys.set(r.stage, String(r.stage).replace(/_/g, " "));
  return [...keys.entries()].map(([key, label]) => ({ key, label }));
}
