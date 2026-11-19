/**
 * PLT-13: the monitoring job. Every MONITORING_JOB_MS (default 60 s): collect metrics, store them,
 * evaluate alert rules. Once an hour: delete old data (errors 30 days, samples 14 days, resolved
 * alerts 180 days). One process runs it; failures are logged and the next minute tries again.
 */
import { pool } from "../db";
import { evaluateAlerts } from "./alerts";
import { collectMetrics, storeMetrics } from "./metrics";

const JOB_MS = () => Math.max(Number(process.env.MONITORING_JOB_MS) || 60_000, 5_000);
const RETENTION_EVERY_MS = 60 * 60_000;

let timer: NodeJS.Timeout | null = null;
let running = false;
let lastRetention = 0;

export async function runMonitoringOnce(): Promise<void> {
  if (running) return; // a slow minute must not overlap the next one
  running = true;
  try {
    const { values } = await collectMetrics();
    await storeMetrics(values);
    await evaluateAlerts(values);
    if (Date.now() - lastRetention >= RETENTION_EVERY_MS) {
      lastRetention = Date.now();
      await applyRetention();
    }
  } catch (err) {
    console.error("[Monitoring] job failed:", (err as Error)?.message);
  } finally {
    running = false;
  }
}

export async function applyRetention(): Promise<void> {
  await pool.query(`DELETE FROM monitoring_error_events WHERE created_at < now() - interval '30 days'`);
  await pool.query(`DELETE FROM monitoring_metric_samples WHERE sampled_at < now() - interval '14 days'`);
  await pool.query(`DELETE FROM monitoring_alerts WHERE status = 'resolved' AND resolved_at < now() - interval '180 days'`);
}

export function startMonitoringJob(): void {
  if (timer) return;
  timer = setInterval(() => void runMonitoringOnce(), JOB_MS());
  timer.unref?.();
}
