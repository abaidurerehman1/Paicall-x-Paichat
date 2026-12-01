/**
 * PLT-13: alert rules on the minute metrics (docs/PLT-13_OBSERVABILITY.md has the runbook).
 *
 * A rule fires when its condition holds on FIRE_AFTER consecutive evaluations (one per minute,
 * so an alert is out within ~3 minutes of a spike) and resolves on the first healthy evaluation.
 * Each change is stored in monitoring_alerts (at most one firing row per rule) and sent once to
 * the platform admins by email and as an in-app notification. Thresholds can be changed in
 * Admin → Monitoring (global setting "monitoring_alert_settings").
 */
import { pool } from "../db";
import { storage } from "../storage";
import { emailService } from "../services/email-service";
import { button, callout, getEmailBrand, heading, html, multiline, paragraph, renderEmail } from "../services/email-layout";
import { utcQuery } from "../utils/utc-query";
import type { MetricValues } from "./metrics";

export const FIRE_AFTER = 2;
const SETTINGS_KEY = "monitoring_alert_settings";

export interface RuleSettings {
  enabled: boolean;
  threshold: number;
  minVolume?: number;
}

interface RuleDefinition {
  id: string;
  title: string;
  /** Shown next to the threshold field. */
  thresholdLabel: string;
  minVolumeLabel?: string;
  defaults: RuleSettings;
  evaluate(m: MetricValues, s: RuleSettings): { firing: boolean; value: number; detail: string } | null;
}

const has = (m: MetricValues, ...names: string[]) => names.every((n) => typeof m[n] === "number");

export const RULES: RuleDefinition[] = [
  {
    id: "call_failures",
    title: "Call failure rate",
    thresholdLabel: "% of finished calls failed (last 15 min)",
    minVolumeLabel: "only with at least this many finished calls",
    defaults: { enabled: true, threshold: 30, minVolume: 10 },
    evaluate: (m, s) => has(m, "calls.failure_rate_15m", "calls.finished_15m") ? {
      firing: m["calls.finished_15m"] >= (s.minVolume ?? 0) && m["calls.failure_rate_15m"] >= s.threshold,
      value: m["calls.failure_rate_15m"],
      detail: `${m["calls.failed_15m"]} of ${m["calls.finished_15m"]} calls failed in the last 15 minutes (${m["calls.failure_rate_15m"]}%).`,
    } : null,
  },
  {
    id: "queue_stuck",
    title: "Work queue stuck",
    thresholdLabel: "overdue automation runs or notifications",
    minVolumeLabel: "or oldest pending campaign call older than (seconds)",
    defaults: { enabled: true, threshold: 50, minVolume: 600 },
    evaluate: (m, s) => {
      if (!has(m, "queue.automations_overdue", "queue.notifications_overdue", "queue.campaign_jobs_oldest_s")) return null;
      const worst = Math.max(m["queue.automations_overdue"], m["queue.notifications_overdue"]);
      const oldest = m["queue.campaign_jobs_oldest_s"];
      return {
        firing: worst >= s.threshold || oldest >= (s.minVolume ?? Infinity),
        value: worst,
        detail: `${m["queue.automations_overdue"]} automation runs and ${m["queue.notifications_overdue"]} notifications are more than 5 minutes overdue; `
          + `${m["queue.campaign_jobs_pending"] ?? 0} campaign calls pending, the oldest for ${Math.round(oldest / 60)} min.`,
      };
    },
  },
  {
    id: "error_spike",
    title: "Server error spike",
    thresholdLabel: "server errors in the last 5 minutes",
    defaults: { enabled: true, threshold: 20 },
    evaluate: (m, s) => has(m, "errors.server_5m") ? {
      firing: m["errors.server_5m"] >= s.threshold,
      value: m["errors.server_5m"],
      detail: `${m["errors.server_5m"]} server errors in the last 5 minutes.`,
    } : null,
  },
  {
    id: "message_failures",
    title: "Message delivery failures",
    thresholdLabel: "% of outbound messages failed (last 15 min)",
    minVolumeLabel: "only with at least this many outbound messages",
    defaults: { enabled: true, threshold: 25, minVolume: 20 },
    evaluate: (m, s) => has(m, "messages.failure_rate_15m", "messages.outbound_15m") ? {
      firing: m["messages.outbound_15m"] >= (s.minVolume ?? 0) && m["messages.failure_rate_15m"] >= s.threshold,
      value: m["messages.failure_rate_15m"],
      detail: `${m["messages.failed_15m"]} of ${m["messages.outbound_15m"]} outbound messages failed in the last 15 minutes (${m["messages.failure_rate_15m"]}%).`,
    } : null,
  },
  {
    id: "provider_degraded",
    title: "AI / telephony provider slow or failing",
    thresholdLabel: "p95 response time (ms), any provider, last minute",
    minVolumeLabel: "or % failed calls to a provider (with at least 10 calls)",
    defaults: { enabled: true, threshold: 20000, minVolume: 20 },
    evaluate: (m, s) => {
      const providers = Object.keys(m).filter((k) => k.endsWith(".requests_1m")).map((k) => k.split(".")[1]);
      if (!providers.length) return { firing: false, value: 0, detail: "No provider calls in the last minute." };
      let worst = { firing: false, value: 0, detail: "" };
      for (const p of providers) {
        const requests = m[`provider.${p}.requests_1m`];
        const failures = m[`provider.${p}.failures_1m`] ?? 0;
        const p95 = m[`provider.${p}.p95_ms`] ?? 0;
        const failPct = requests > 0 ? Math.round((failures / requests) * 100) : 0;
        const slow = p95 >= s.threshold;
        const failing = requests >= 10 && failPct >= (s.minVolume ?? 101);
        if ((slow || failing) && (!worst.firing || p95 > worst.value)) {
          worst = { firing: true, value: p95, detail: `${p}: ${requests} calls in the last minute, ${failures} failed (${failPct}%), p95 ${p95} ms.` };
        }
      }
      return worst.firing ? worst : { firing: false, value: 0, detail: "Providers respond normally." };
    },
  },
  {
    id: "webhook_failures",
    title: "Outgoing webhook failures",
    thresholdLabel: "failed webhook deliveries (last 15 min)",
    minVolumeLabel: "and at least this % of deliveries failed",
    defaults: { enabled: true, threshold: 10, minVolume: 50 },
    evaluate: (m, s) => has(m, "webhooks.failed_15m", "webhooks.failure_rate_15m") ? {
      firing: m["webhooks.failed_15m"] >= s.threshold && m["webhooks.failure_rate_15m"] >= (s.minVolume ?? 0),
      value: m["webhooks.failed_15m"],
      detail: `${m["webhooks.failed_15m"]} of ${m["webhooks.total_15m"]} webhook deliveries failed in the last 15 minutes.`,
    } : null,
  },
];

export async function getRuleSettings(): Promise<Record<string, RuleSettings>> {
  const stored = ((await storage.getGlobalSetting(SETTINGS_KEY))?.value ?? {}) as Record<string, Partial<RuleSettings>>;
  return Object.fromEntries(RULES.map((r) => [r.id, { ...r.defaults, ...(stored[r.id] ?? {}) }]));
}

export async function saveRuleSettings(changes: Record<string, Partial<RuleSettings>>): Promise<Record<string, RuleSettings>> {
  const current = await getRuleSettings();
  for (const [id, change] of Object.entries(changes)) {
    if (!current[id]) throw new Error(`Unknown alert rule: ${id}`);
    current[id] = { ...current[id], ...change };
  }
  await storage.updateGlobalSetting(SETTINGS_KEY, current);
  return current;
}

/** Active platform admins' addresses plus Admin → Branding → Admin Email, without duplicates. */
async function recipients(): Promise<{ emails: string[]; adminIds: string[] }> {
  const { rows } = await pool.query(
    `SELECT id, email FROM users WHERE role = 'admin' AND is_active AND NOT is_deleted`);
  const configured = (await storage.getGlobalSetting("admin_email"))?.value;
  const emails = new Set<string>(rows.map((r) => String(r.email).toLowerCase()));
  if (typeof configured === "string" && configured.includes("@")) emails.add(configured.trim().toLowerCase());
  return { emails: [...emails], adminIds: rows.map((r) => r.id) };
}

async function notify(kind: "fired" | "resolved", rule: RuleDefinition, detail: string): Promise<void> {
  const { emails, adminIds } = await recipients();
  const title = kind === "fired" ? `Alert: ${rule.title}` : `Resolved: ${rule.title}`;
  const when = new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";
  const link = "/admin?tab=monitoring";
  const runbook = `What to check: docs/PLT-13_OBSERVABILITY.md, section "${rule.title}".`;
  const brand = await getEmailBrand();
  const body = renderEmail(brand, {
    preheader: `${title} (${when})`,
    reason: "you are a platform admin (or the Admin Email in Admin → Branding).",
    body: [
      heading(title),
      callout(html`<strong>${kind === "fired" ? "Firing" : "Resolved"}</strong> · ${when}`, kind === "fired" ? "danger" : "success"),
      paragraph(multiline(detail)),
      kind === "fired" ? paragraph(runbook, { muted: true, small: true }) : null,
      button("Open Admin → Monitoring", `${brand.baseUrl ?? ""}${link}`),
    ],
  });
  await Promise.allSettled(emails.map((to) => emailService.sendEmail(to, title, body, undefined, { text: `${title} (${when})\n${detail}\n${kind === "fired" ? runbook : ""}` })));
  for (const userId of adminIds) {
    await pool.query(
      `INSERT INTO notifications (user_id, type, title, message, link, icon, priority)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [userId, kind === "fired" ? "monitoring_alert" : "monitoring_resolved", title, detail.slice(0, 500), link,
        kind === "fired" ? "AlertTriangle" : "CheckCircle2", kind === "fired" ? 10 : 0],
    ).catch(() => undefined);
  }
}

// rule id → consecutive failing evaluations (per process; reset on restart).
const streaks = new Map<string, number>();

/** Evaluates every enabled rule against the latest metrics; fires and resolves alerts. */
export async function evaluateAlerts(metrics: MetricValues): Promise<void> {
  const settings = await getRuleSettings();
  const { rows: firing } = await pool.query(`SELECT id, rule FROM monitoring_alerts WHERE status = 'firing'`);
  const firingByRule = new Map<string, string>(firing.map((r) => [r.rule, r.id]));

  for (const rule of RULES) {
    const s = settings[rule.id];
    const result = s.enabled ? rule.evaluate(metrics, s) : { firing: false, value: 0, detail: "Rule switched off." };
    if (!result) continue; // metrics for this rule were not available this minute
    const openId = firingByRule.get(rule.id);

    if (result.firing) {
      const streak = (streaks.get(rule.id) ?? 0) + 1;
      streaks.set(rule.id, streak);
      if (openId || streak < FIRE_AFTER) continue;
      const { rows } = await pool.query(
        `INSERT INTO monitoring_alerts (rule, message, value, threshold, notified_at)
         VALUES ($1, $2, $3, $4, now() AT TIME ZONE 'UTC') ON CONFLICT DO NOTHING RETURNING id`,
        [rule.id, result.detail, result.value, s.threshold]);
      if (rows.length) await notify("fired", rule, result.detail);
    } else {
      streaks.set(rule.id, 0);
      if (!openId) continue;
      const { rowCount } = await pool.query(
        `UPDATE monitoring_alerts SET status = 'resolved', resolved_at = now() AT TIME ZONE 'UTC'
         WHERE id = $1 AND status = 'firing'`, [openId]);
      if (rowCount) await notify("resolved", rule, result.detail);
    }
  }
}

export async function alertHistory(limit = 100) {
  const { rows } = await utcQuery(pool,
    `SELECT id, rule, status, message, value, threshold, started_at, resolved_at FROM monitoring_alerts
     ORDER BY started_at DESC LIMIT $1`, [limit]);
  return rows.map((r) => ({
    id: r.id, rule: r.rule, title: RULES.find((x) => x.id === r.rule)?.title ?? r.rule, status: r.status,
    message: r.message, value: r.value, threshold: r.threshold, startedAt: r.started_at, resolvedAt: r.resolved_at,
  }));
}
