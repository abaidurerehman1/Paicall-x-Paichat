/**
 * CMP-06: a messaging campaign's report, per step and per channel, from what was recorded:
 *   sent         outbound messages of the campaign's automation (conversation_messages, metadata nodeId)
 *   delivered    email: provider "delivered" (bulk_email_messages) or opened / clicked; SMS: carrier report;
 *                WhatsApp: delivered or read
 *   read         WhatsApp read receipts
 *   opened / clicked   people whose email was opened / a link clicked (message_events, counted once per person and step)
 *   bounced / complained / failed
 *   replied      people who replied (CMP-05, automatic replies left out), counted on the last step sent before
 *   interested   replies the AI classed as interested
 *   unsubscribed people who opted out on that channel within 7 days of the step (last step before)
 * Attribution (last touch): an appointment booked, or a lead reaching a won stage, within 7 / 30 days after a
 * campaign message belongs to the campaign (and to the last step before it).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getFunnelSettings } from "../inbound/funnel";
import type { CampaignStep } from "@shared/messaging-campaigns";

export interface StepRow {
  key: string; label: string; channel: string | null;
  sent: number; delivered: number; read: number; opened: number; clicked: number; bounced: number; complained: number; failed: number;
  replied: number; interested: number; unsubscribed: number; appointments: number; deals: number;
}

const CHANNEL: Record<string, string> = { email: "email", sms: "sms", whatsapp: "whatsapp", call: "call" };

/** Why a step's sends were refused before any message existed (e.g. WhatsApp rejecting the template). */
export interface StepFailure { key: string; label: string; count: number; reason: string }

export async function campaignReport(userId: string, campaign: { automation_id: string | null; steps: CampaignStep[]; enrolled: number }) {
  const steps = campaign.steps;
  const empty = (s: CampaignStep, i: number): StepRow => ({
    key: s.key, label: `${i + 1}. ${s.type === "email" ? `Email${s.subject ? `: ${s.subject}` : ""}` : s.type === "sms" ? "SMS" : s.type === "whatsapp" ? `WhatsApp: ${s.templateName ?? ""}` : s.type === "call" ? "AI call" : s.type}`,
    channel: CHANNEL[s.type] ?? null,
    sent: 0, delivered: 0, read: 0, opened: 0, clicked: 0, bounced: 0, complained: 0, failed: 0, replied: 0, interested: 0, unsubscribed: 0, appointments: 0, deals: 0,
  });
  const rows = steps.map(empty);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const A = campaign.automation_id;
  if (!A) return { steps: rows, channels: totals(rows), people: { enrolled: campaign.enrolled, active: 0, finished: 0, exited: {} }, attributed: { appointments: 0, deals: 0, dealValue: 0 }, failures: [] as StepFailure[] };

  // Messages and their delivery state.
  const { rows: sent } = await utcQuery(pool, 
    `SELECT m.metadata->>'nodeId' AS node, cv.channel,
            count(*)::int AS sent,
            count(*) FILTER (WHERE cv.channel <> 'email' AND lower(coalesce(m.delivery_status, '')) IN ('delivered', 'read')
                             OR cv.channel = 'email' AND b.status IN ('delivered', 'complained'))::int AS delivered,
            count(*) FILTER (WHERE lower(coalesce(m.delivery_status, '')) = 'read')::int AS read,
            count(*) FILTER (WHERE b.status = 'bounced')::int AS bounced,
            count(*) FILTER (WHERE b.status = 'complained')::int AS complained,
            count(*) FILTER (WHERE lower(coalesce(m.delivery_status, '')) IN ('failed', 'undelivered') OR b.status = 'failed')::int AS failed
     FROM conversation_messages m JOIN conversations cv ON cv.id = m.conversation_id
     LEFT JOIN bulk_email_messages b ON cv.channel = 'email' AND b.user_id = m.user_id AND b.provider_message_id = m.provider_message_id
     WHERE m.user_id = $1 AND m.direction = 'outbound' AND m.metadata->>'automationId' = $2
     GROUP BY 1, 2`, [userId, A]);
  for (const s of sent) {
    const r = byKey.get(s.node);
    if (!r) continue;
    r.sent += s.sent; r.delivered += s.delivered; r.read += s.read; r.bounced += s.bounced; r.complained += s.complained; r.failed += s.failed;
  }
  // Sends refused outright (no message was created: e.g. WhatsApp rejecting the template, number not connected)
  // only show in the step results. They count as failed, with the latest reason, so a run with nothing sent
  // doesn't read as "0 failed".
  const { rows: refused } = await utcQuery(pool,
    `SELECT s.node_id AS node, count(DISTINCT s.run_id)::int AS n, (array_agg(s.message ORDER BY s.started_at DESC))[1] AS reason
     FROM automation_run_steps s JOIN automation_runs ar ON ar.id = s.run_id
     WHERE ar.automation_id = $1 AND s.status = 'failed'
     GROUP BY 1`, [A]);
  const failures: StepFailure[] = [];
  for (const x of refused) {
    const r = byKey.get(x.node);
    if (!r) continue;
    r.failed += x.n;
    failures.push({ key: r.key, label: r.label, count: x.n, reason: String(x.reason ?? "Not sent") });
  }
  // Opens and clicks: once per person (run) and step; an open or click also proves delivery.
  const { rows: ev } = await utcQuery(pool, 
    `SELECT node_id, count(DISTINCT run_id) FILTER (WHERE type IN ('opened', 'clicked'))::int AS opened, count(DISTINCT run_id) FILTER (WHERE type = 'clicked')::int AS clicked
     FROM message_events WHERE user_id = $1 AND automation_id = $2 GROUP BY node_id`, [userId, A]);
  for (const e of ev) {
    const r = byKey.get(e.node_id);
    if (r) { r.opened = e.opened; r.clicked = e.clicked; }
  }
  // Email delivered = provider-delivered ∪ opened (an open without a delivered webhook still proves delivery).
  const { rows: emailDelivered } = await utcQuery(pool, 
    `SELECT m.metadata->>'nodeId' AS node, count(DISTINCT m.metadata->>'runId')::int AS n
     FROM conversation_messages m JOIN conversations cv ON cv.id = m.conversation_id
     LEFT JOIN bulk_email_messages b ON b.user_id = m.user_id AND b.provider_message_id = m.provider_message_id
     WHERE m.user_id = $1 AND m.direction = 'outbound' AND cv.channel = 'email' AND m.metadata->>'automationId' = $2
       AND (b.status IN ('delivered', 'complained') OR EXISTS (SELECT 1 FROM message_events x WHERE x.run_id = m.metadata->>'runId' AND x.node_id = m.metadata->>'nodeId' AND x.type IN ('opened', 'clicked')))
     GROUP BY 1`, [userId, A]);
  for (const d of emailDelivered) { const r = byKey.get(d.node); if (r) r.delivered = d.n; }

  // Replies, on the last step sent before them.
  const { rows: rep } = await utcQuery(pool, 
    `SELECT last.node, count(*)::int AS replied, count(*) FILTER (WHERE cr.intent = 'interested')::int AS interested
     FROM campaign_replies cr
     CROSS JOIN LATERAL (SELECT m.metadata->>'nodeId' AS node FROM conversation_messages m
                         WHERE m.user_id = cr.user_id AND m.direction = 'outbound' AND m.metadata->>'runId' = cr.run_id AND m.occurred_at <= cr.created_at
                         ORDER BY m.occurred_at DESC LIMIT 1) last
     WHERE cr.user_id = $1 AND cr.automation_id = $2 AND NOT coalesce(cr.auto_reply, false)
     GROUP BY 1`, [userId, A]);
  for (const x of rep) { const r = byKey.get(x.node); if (r) { r.replied = x.replied; r.interested = x.interested; } }

  // Unsubscribes / STOP within 7 days after a step, on the channel of that step.
  const { rows: uns } = await utcQuery(pool, 
    `SELECT last.node, count(DISTINCT s.id)::int AS n
     FROM automation_runs r
     JOIN global_contact_identities gi ON gi.contact_id = r.global_contact_id
     JOIN messaging_suppressions s ON s.user_id = r.user_id AND s.match_key = gi.match_key
       AND s.reason IN ('unsubscribe', 'stop', 'preference_centre')
     CROSS JOIN LATERAL (SELECT m.metadata->>'nodeId' AS node, cv.channel FROM conversation_messages m JOIN conversations cv ON cv.id = m.conversation_id
                         WHERE m.user_id = r.user_id AND m.direction = 'outbound' AND m.metadata->>'runId' = r.id
                           AND m.occurred_at <= s.created_at AND m.occurred_at > s.created_at - interval '7 days'
                         ORDER BY m.occurred_at DESC LIMIT 1) last
     WHERE r.user_id = $1 AND r.automation_id = $2 AND s.channel = last.channel
     GROUP BY 1`, [userId, A]);
  for (const x of uns) { const r = byKey.get(x.node); if (r) r.unsubscribed = x.n; }

  // Attribution: appointments (7 days) and won leads (30 days) after a campaign message, on the last step before.
  const won = (await getFunnelSettings(userId)).wonStages;
  const { rows: appts } = await utcQuery(pool, 
    `SELECT last.node, count(DISTINCT ap.id)::int AS n
     FROM automation_runs r JOIN appointments ap ON ap.user_id = r.user_id AND ap.global_contact_id = r.global_contact_id
       AND coalesce(ap.status, '') NOT IN ('cancelled', 'canceled')
     CROSS JOIN LATERAL (SELECT m.metadata->>'nodeId' AS node FROM conversation_messages m
                         WHERE m.user_id = r.user_id AND m.direction = 'outbound' AND m.metadata->>'runId' = r.id
                           AND m.occurred_at <= ap.created_at AND m.occurred_at > ap.created_at - interval '7 days'
                         ORDER BY m.occurred_at DESC LIMIT 1) last
     WHERE r.user_id = $1 AND r.automation_id = $2 GROUP BY 1`, [userId, A]);
  for (const x of appts) { const r = byKey.get(x.node); if (r) r.appointments = x.n; }
  const { rows: deals } = await utcQuery(pool, 
    `SELECT last.node, count(DISTINCT l.id)::int AS n, coalesce(sum(l.deal_value), 0)::float AS value
     FROM automation_runs r JOIN leads l ON l.user_id = r.user_id AND l.global_contact_id = r.global_contact_id AND l.stage = ANY ($3::text[])
     CROSS JOIN LATERAL (SELECT m.metadata->>'nodeId' AS node FROM conversation_messages m
                         WHERE m.user_id = r.user_id AND m.direction = 'outbound' AND m.metadata->>'runId' = r.id
                           AND m.occurred_at <= l.updated_at AND m.occurred_at > l.updated_at - interval '30 days'
                         ORDER BY m.occurred_at DESC LIMIT 1) last
     WHERE r.user_id = $1 AND r.automation_id = $2 GROUP BY 1`, [userId, A, won]);
  let dealValue = 0;
  for (const x of deals) { const r = byKey.get(x.node); if (r) r.deals = x.n; dealValue += Number(x.value); }

  // Where people are in the sequence, and why they left it early (replied, unsubscribed, booked, customer…).
  const { rows: people } = await utcQuery(pool, 
    `SELECT status, exit_reason, count(*)::int AS n FROM automation_runs WHERE automation_id = $1 GROUP BY 1, 2`, [A]);
  const exited: Record<string, number> = {};
  for (const p of people) if (p.status === "exited" && p.exit_reason) exited[p.exit_reason] = (exited[p.exit_reason] ?? 0) + p.n;
  const count = (st: string[]) => people.filter((p) => st.includes(p.status)).reduce((s, p) => s + p.n, 0);
  return {
    steps: rows,
    channels: totals(rows),
    people: { enrolled: campaign.enrolled, active: count(["active", "waiting"]), finished: count(["completed"]), exited },
    attributed: { appointments: rows.reduce((s, r) => s + r.appointments, 0), deals: rows.reduce((s, r) => s + r.deals, 0), dealValue: Math.round(dealValue * 100) / 100 },
    failures,
  };
}

function totals(rows: StepRow[]) {
  const out: Record<string, Omit<StepRow, "key" | "label" | "channel">> = {};
  for (const r of rows) {
    if (!r.channel) continue;
    const t = (out[r.channel] ??= { sent: 0, delivered: 0, read: 0, opened: 0, clicked: 0, bounced: 0, complained: 0, failed: 0, replied: 0, interested: 0, unsubscribed: 0, appointments: 0, deals: 0 });
    for (const k of Object.keys(t) as Array<keyof typeof t>) t[k] += r[k];
  }
  return out;
}
