/**
 * PLT-13: metrics, sampled once a minute into monitoring_metric_samples (kept 14 days).
 *
 * Failure definitions follow the rest of the app: a call failed when its status is failed/error
 * (busy, no-answer and cancelled are normal outcomes); a message failed when its delivery status
 * is failed/undelivered/error (as in messaging-tracking/engagement.ts).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { percentile, takeProviderWindows } from "./provider-latency";

export type MetricValues = Record<string, number>;

const FINAL_CALL = `('completed','failed','error','busy','no-answer','no_answer','cancelled','canceled')`;
const FAILED_CALL = `('failed','error')`;
const FINAL_MESSAGE = `('sent','delivered','read','completed','failed','undelivered','error')`;
const FAILED_MESSAGE = `('failed','undelivered','error')`;

/** name → SQL returning one row with numeric columns; each column becomes metric `<name>.<column>`. */
const DB_METRICS: Record<string, string> = {
  calls: `
    SELECT count(*) FILTER (WHERE status IN ${FINAL_CALL}) AS finished_15m,
           count(*) FILTER (WHERE status IN ${FAILED_CALL}) AS failed_15m
    FROM (
      SELECT lower(status) AS status FROM calls WHERE created_at >= now() - interval '15 minutes'
      UNION ALL SELECT lower(status) FROM plivo_calls WHERE created_at >= now() - interval '15 minutes'
      UNION ALL SELECT lower(status) FROM twilio_openai_calls WHERE created_at >= now() - interval '15 minutes'
    ) c`,
  messages: `
    SELECT count(*) FILTER (WHERE s IN ${FINAL_MESSAGE}) AS outbound_15m,
           count(*) FILTER (WHERE s IN ${FAILED_MESSAGE}) AS failed_15m
    FROM (SELECT lower(coalesce(delivery_status, '')) AS s FROM conversation_messages
          WHERE direction = 'outbound' AND created_at >= now() - interval '15 minutes') m`,
  webhooks: `
    SELECT count(*) AS total_15m, count(*) FILTER (WHERE NOT success) AS failed_15m
    FROM webhook_logs WHERE created_at >= now() - interval '15 minutes'`,
  queue: `
    SELECT
      (SELECT count(*) FROM automation_runs
        WHERE status IN ('active', 'waiting') AND next_run_at < now() - interval '5 minutes') AS automations_overdue,
      (SELECT count(*) FROM campaign_jobs WHERE status = 'pending') AS campaign_jobs_pending,
      (SELECT coalesce(extract(epoch FROM now() - min(created_at)), 0) FROM campaign_jobs WHERE status = 'pending') AS campaign_jobs_oldest_s,
      (SELECT count(*) FROM notification_deliveries
        WHERE status = 'pending' AND send_after < now() - interval '5 minutes') AS notifications_overdue`,
  errors: `
    SELECT count(*) FILTER (WHERE source = 'server') AS server_5m,
           count(*) FILTER (WHERE source = 'client') AS client_5m
    FROM monitoring_error_events WHERE created_at >= now() - interval '5 minutes'`,
};

const ratio = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0);

/** Reads every metric now. A failing query skips its metrics and is reported in `failedGroups`. */
export async function collectMetrics(): Promise<{ values: MetricValues; failedGroups: string[] }> {
  const values: MetricValues = {};
  const failedGroups: string[] = [];
  for (const [group, sql] of Object.entries(DB_METRICS)) {
    try {
      const { rows } = await utcQuery(pool, sql);
      for (const [col, v] of Object.entries(rows[0] ?? {})) values[`${group}.${col}`] = Number(v) || 0;
    } catch (err) {
      failedGroups.push(group);
      console.warn(`[Monitoring] metric group "${group}" failed:`, (err as Error)?.message);
    }
  }
  if (values["calls.finished_15m"] !== undefined) values["calls.failure_rate_15m"] = ratio(values["calls.failed_15m"], values["calls.finished_15m"]);
  if (values["messages.outbound_15m"] !== undefined) values["messages.failure_rate_15m"] = ratio(values["messages.failed_15m"], values["messages.outbound_15m"]);
  if (values["webhooks.total_15m"] !== undefined) values["webhooks.failure_rate_15m"] = ratio(values["webhooks.failed_15m"], values["webhooks.total_15m"]);

  for (const [provider, w] of takeProviderWindows()) {
    values[`provider.${provider}.requests_1m`] = w.requests;
    values[`provider.${provider}.failures_1m`] = w.failures;
    const p95 = percentile(w.durationsMs, 95);
    if (p95 !== null) values[`provider.${provider}.p95_ms`] = Math.round(p95);
  }
  return { values, failedGroups };
}

export async function storeMetrics(values: MetricValues): Promise<void> {
  const names = Object.keys(values);
  if (!names.length) return;
  await pool.query(
    `INSERT INTO monitoring_metric_samples (name, value, sampled_at)
     SELECT n, v, now() AT TIME ZONE 'UTC' FROM unnest($1::text[], $2::float8[]) AS t(n, v)`,
    [names, names.map((n) => values[n])],
  );
}

/** Last value per metric, and its samples over the last `hours` (for the Monitoring page charts). */
export async function metricSeries(hours = 24): Promise<Record<string, Array<{ t: string; v: number }>>> {
  const { rows } = await utcQuery(pool,
    `SELECT name, sampled_at, value FROM monitoring_metric_samples
     WHERE sampled_at >= now() - make_interval(hours => $1) ORDER BY name, sampled_at`,
    [hours]);
  const out: Record<string, Array<{ t: string; v: number }>> = {};
  for (const r of rows) (out[r.name] ??= []).push({ t: new Date(r.sampled_at).toISOString(), v: Number(r.value) });
  return out;
}
