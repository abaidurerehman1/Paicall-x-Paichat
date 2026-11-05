/**
 * INB-08: alert the right person, right away, when a lead needs it.
 *
 *   Rules (CRM → Lead intake → Alerts): asked for a person, complaint, high score, VIP (a contact tag), large deal,
 *   qualified. Each fires once per lead per day.
 *   Who: the lead's sales rep (INB-07), else the owner.
 *   How: that person's own channels (in-app, email, WhatsApp, SMS, push) and quiet hours (Routing → rep card);
 *   "asked for a person" and complaints are urgent by default and skip quiet hours. Sent at once (not on the next
 *   job tick), through the notification queue (DSH-05) so failures retry and are logged.
 *   Content: who, why, the last thing they said, and one-tap Call / Reply / Open links.
 *
 * Sources: handovers (CHT-04, the customer asked for a person) call alertForConversation immediately; the job scans
 * new customer messages (asking for a person, complaints) and recently changed leads (score, VIP, deal value).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getDomain } from "../utils/domain";
import { getOrCreateWorkspace, getWorkspaceSettings } from "../services/workspace";
import { NotificationService } from "../services/notification-service";
import {
  ALERT_RULE_LABEL, AlertInputError, asksForHuman, DEFAULT_ALERT_SETTINGS, DEFAULT_PERSON_PREFS, isUrgent, normalizeAlertSettings, normalizePersonPrefs,
  personDeliveries, soundsLikeComplaint, standingRules, type AlertRule, type AlertSettings, type PersonAlertPrefs,
} from "@shared/lead-alerts";
import { InboundError } from "./sources";

const CLOSED_STAGES = ["not_interested", "lost", "won", "closed", "converted", "spam"];

export async function getAlertSettings(userId: string): Promise<AlertSettings> {
  const { rows } = await utcQuery(pool, `SELECT lead_alert_settings FROM workspaces WHERE user_id = $1`, [userId]);
  try {
    return normalizeAlertSettings(rows[0]?.lead_alert_settings ?? {});
  } catch {
    return DEFAULT_ALERT_SETTINGS;
  }
}

export async function saveAlertSettings(userId: string, raw: unknown) {
  let next: AlertSettings;
  try {
    next = normalizeAlertSettings(raw, await getAlertSettings(userId));
  } catch (e) {
    if (e instanceof AlertInputError) throw new InboundError(400, e.message);
    throw e;
  }
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET lead_alert_settings = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(next)]);
  return next;
}

/** A rep's alert channels (validated). */
export function parsePersonPrefs(raw: unknown, base?: unknown): PersonAlertPrefs {
  try {
    return normalizePersonPrefs(raw, base ? normalizePersonPrefs(base) : DEFAULT_PERSON_PREFS);
  } catch (e) {
    if (e instanceof AlertInputError) throw new InboundError(400, e.message);
    throw e;
  }
}

interface Recipient { name: string; email: string | null; memberKey: string; prefs: PersonAlertPrefs; repId: string | null }

/** The lead's rep, or the owner (the owner's own rep card if they have one, else their account email / approvals phone). */
async function recipientFor(userId: string, lead: any): Promise<Recipient> {
  if (lead.assigned_rep_id) {
    const { rows } = await utcQuery(pool,
      `SELECT r.id, r.assignee_type, r.assignee_id, r.alert_settings,
         CASE r.assignee_type WHEN 'user' THEN (SELECT u.email FROM users u WHERE u.id = r.assignee_id) ELSE (SELECT tm.email FROM team_members tm WHERE tm.id::text = r.assignee_id) END AS email,
         CASE r.assignee_type WHEN 'user' THEN (SELECT coalesce(u.name, u.email) FROM users u WHERE u.id = r.assignee_id)
           ELSE (SELECT coalesce(nullif(btrim(concat_ws(' ', tm.first_name, tm.last_name)), ''), tm.email) FROM team_members tm WHERE tm.id::text = r.assignee_id) END AS name
       FROM sales_reps r WHERE r.id = $1 AND r.user_id = $2`, [lead.assigned_rep_id, userId]);
    const r = rows[0];
    if (r) {
      let prefs = DEFAULT_PERSON_PREFS;
      try { prefs = normalizePersonPrefs(r.alert_settings ?? {}); } catch { /* stored values were valid when saved */ }
      return { name: r.name, email: r.email, memberKey: r.assignee_type === "team_member" ? String(r.assignee_id) : "", prefs, repId: r.id };
    }
  }
  const { rows } = await utcQuery(pool,
    `SELECT u.email, coalesce(u.name, u.email) AS name, w.approval_whatsapp,
       (SELECT alert_settings FROM sales_reps r WHERE r.user_id = u.id AND r.assignee_type = 'user' AND r.assignee_id = u.id) AS own
     FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]);
  const o = rows[0] ?? {};
  let prefs: PersonAlertPrefs = { ...DEFAULT_PERSON_PREFS, phone: o.approval_whatsapp ?? null };
  try { if (o.own) prefs = normalizePersonPrefs(o.own); } catch { /* keep defaults */ }
  return { name: o.name ?? "Owner", email: o.email ?? null, memberKey: "", prefs, repId: null };
}

const leadName = (l: any) => [l.first_name, l.last_name].filter(Boolean).join(" ") || l.phone || l.email || "A lead";
const absolute = (path: string) => `${getDomain().replace(/\/+$/, "")}${path}`;

async function lastWords(lead: any): Promise<{ text: string | null; conversationId: string | null }> {
  if (!lead.global_contact_id) return { text: null, conversationId: lead.conversation_id ?? null };
  const { rows } = await utcQuery(pool,
    `SELECT m.body, c.id AS conversation_id FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE c.user_id = $1 AND c.global_contact_id = $2 AND m.direction = 'inbound' AND m.body IS NOT NULL ORDER BY m.created_at DESC LIMIT 1`,
    [lead.user_id, lead.global_contact_id]);
  return { text: rows[0]?.body ? String(rows[0].body).slice(0, 300) : null, conversationId: rows[0]?.conversation_id ?? lead.conversation_id ?? null };
}

/**
 * Alerts about a lead for one rule (once per lead, rule and day). Returns false when the rule is off, already
 * alerted today, or the account has alerts off.
 */
export async function alertLead(userId: string, leadId: string, rule: AlertRule, detail: string): Promise<boolean> {
  const s = await getAlertSettings(userId);
  if (!s.enabled || !s.rules[rule].enabled) return false;
  const { rows } = await utcQuery(pool, `SELECT * FROM leads WHERE id = $1 AND user_id = $2`, [leadId, userId]);
  const lead = rows[0];
  if (!lead || CLOSED_STAGES.includes(lead.stage)) return false;
  const who = await recipientFor(userId, lead);
  const name = leadName(lead);
  const said = await lastWords(lead);
  const summary = `${ALERT_RULE_LABEL[rule]}: ${name}${detail ? ` — ${detail}` : ""}`.slice(0, 300);
  const claimed = await utcQuery(pool,
    `INSERT INTO lead_alerts (user_id, lead_id, rule, day, rep_id, summary) VALUES ($1, $2, $3, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD'), $4, $5)
     ON CONFLICT (lead_id, rule, day) DO NOTHING RETURNING id`, [userId, leadId, rule, who.repId, summary]);
  if (!claimed.rowCount) return false;

  const open = `/app/crm?lead=${lead.id}`;
  const reply = said.conversationId ? `/app/inbox?c=${said.conversationId}` : null;
  const call = lead.phone && String(lead.phone).startsWith("+") ? `tel:${lead.phone}` : null;
  const lines = [
    summary,
    [lead.phone, lead.email, lead.source_label].filter(Boolean).join(" · "),
    said.text ? `Last message: "${said.text}"` : null,
    call ? `Call: ${lead.phone}` : null,
    reply ? `Reply: ${absolute(reply)}` : null,
    `Open: ${absolute(open)}`,
  ].filter(Boolean) as string[];
  const message = lines.slice(1).join("\n");

  if (who.prefs.inApp) {
    await NotificationService.create({ userId, type: "lead_alert", title: summary.slice(0, 200), message: message.slice(0, 1000), link: reply ?? open, priority: isUrgent(s, rule) ? 10 : 1 }).catch(() => {});
  }
  const zone = (await getWorkspaceSettings(userId)).timezone || "UTC";
  const plan = personDeliveries(who.prefs, isUrgent(s, rule), new Date(), zone);
  const ids: string[] = [];
  for (const d of plan) {
    const { rows: made } = await utcQuery(pool,
      `INSERT INTO notification_deliveries (user_id, type, title, message, link, channel, critical, send_after, recipient_email, recipient_phone, recipient_member_key)
       VALUES ($1, 'lead_alert', $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [userId, summary.slice(0, 200), message.slice(0, 1000), reply ?? open, d.channel, isUrgent(s, rule), d.sendAfter, who.email, who.prefs.phone, who.memberKey]);
    if (d.sendAfter.getTime() <= Date.now()) ids.push(made[0].id);
  }
  if (ids.length) {
    // Now, not on the next job tick (≤ 30 s); failures stay queued and retry.
    const { sendDeliveriesNow } = await import("../notifications/delivery");
    await sendDeliveriesNow(ids).catch((e) => console.error("[Lead alerts] send failed:", e));
  }
  return true;
}

/** CHT-04 handover: the customer asked for a person in this conversation → alert about their open lead. */
export async function alertForConversation(userId: string, conversationId: string, reason: string, detail?: string | null) {
  const { rows } = await utcQuery(pool,
    `SELECT l.id FROM conversations c JOIN leads l ON l.user_id = c.user_id AND l.global_contact_id = c.global_contact_id
     WHERE c.id = $1 AND c.user_id = $2 AND NOT (l.stage = ANY ($3::text[])) ORDER BY l.created_at DESC LIMIT 1`, [conversationId, userId, CLOSED_STAGES]);
  if (!rows[0]) return false;
  const rule: AlertRule = reason === "negative_sentiment" ? "complaint" : "human_request";
  return alertLead(userId, rows[0].id, rule, detail ?? (rule === "human_request" ? "asked to speak to a person" : "sounds unhappy"));
}

const seen = new Set<string>();

/** The job: new customer messages (person / complaint) and recently changed leads (score, VIP, deal value). */
export async function runAlertChecks() {
  const { rows: accounts } = await utcQuery(pool, `SELECT user_id, lead_alert_settings FROM workspaces WHERE (lead_alert_settings->>'enabled')::boolean IS TRUE`);
  let sent = 0;
  for (const a of accounts) {
    let s: AlertSettings;
    try { s = normalizeAlertSettings(a.lead_alert_settings); } catch { continue; }
    // Messages from the last 2 minutes by people with an open lead (each message read once).
    const { rows: msgs } = await utcQuery(pool,
      `SELECT m.id, m.body, l.id AS lead_id FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id
       JOIN LATERAL (SELECT id FROM leads WHERE user_id = c.user_id AND global_contact_id = c.global_contact_id AND NOT (stage = ANY ($2::text[])) ORDER BY created_at DESC LIMIT 1) l ON true
       WHERE c.user_id = $1 AND m.direction = 'inbound' AND m.body IS NOT NULL AND m.created_at > (now() AT TIME ZONE 'UTC') - interval '2 minutes'
       ORDER BY m.created_at LIMIT 200`, [a.user_id, CLOSED_STAGES]);
    for (const m of msgs) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      if (s.rules.human_request.enabled && asksForHuman(m.body)) { if (await alertLead(a.user_id, m.lead_id, "human_request", "asked to speak to a person")) sent++; }
      else if (s.rules.complaint.enabled && soundsLikeComplaint(m.body)) { if (await alertLead(a.user_id, m.lead_id, "complaint", "sounds unhappy")) sent++; }
    }
    if (seen.size > 20_000) seen.clear();
    // Leads that changed in the last 2 minutes: the value rules.
    const { rows: leads } = await utcQuery(pool,
      `SELECT l.id, l.lead_score, l.qualification_score, l.qualification_status, l.deal_value, coalesce(g.tags, '{}') AS tags
       FROM leads l LEFT JOIN global_contacts g ON g.id = l.global_contact_id
       WHERE l.user_id = $1 AND NOT (l.stage = ANY ($2::text[])) AND l.updated_at > (now() AT TIME ZONE 'UTC') - interval '2 minutes' LIMIT 200`,
      [a.user_id, CLOSED_STAGES]);
    for (const l of leads) {
      const rules = standingRules(s, {
        leadScore: l.lead_score, qualificationScore: l.qualification_score, qualificationStatus: l.qualification_status,
        dealValue: l.deal_value == null ? null : Number(l.deal_value), tags: l.tags ?? [],
      });
      for (const rule of rules) {
        const detail = rule === "high_score" ? `score ${Math.max(l.lead_score ?? 0, l.qualification_score ?? 0)}`
          : rule === "large_deal" ? `value ${Number(l.deal_value).toLocaleString()}` : rule === "vip" ? "VIP contact" : "qualified";
        if (await alertLead(a.user_id, l.id, rule, detail)) sent++;
      }
    }
  }
  return sent;
}
