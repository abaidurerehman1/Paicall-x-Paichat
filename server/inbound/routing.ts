/**
 * INB-07: lead routing — new leads go to the right sales rep with no manual step.
 *
 *   Reps       the owner or team members, each with working hours (account time zone), away switch, the
 *              languages / countries / products they cover and an optional open-lead limit.
 *   Rules      first matching rule (source, language, country, product, value range) picks a rep among its
 *              reps: round robin or fewest open leads. Off shift, away, at their limit or not covering the
 *              lead → skipped. Nobody available → wait for the next rep on shift, or give it to the owner.
 *   When       on creation, or once qualified (the AI marks a call lead hot / warm / booked), per settings.
 *   SLA        a lead not contacted within slaMinutes (stage moved on, a person messaged them, or "Mark
 *              contacted") goes to the next rep, up to maxReassignments; then the owner is alerted.
 * Every assignment is kept (lead_assignments) and the rep is told (bell + email).
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOrCreateWorkspace, getWorkspaceSettings } from "../services/workspace";
import { NotificationService } from "../services/notification-service";
import { emailService } from "../services/email-service";
import { button, getEmailBrand, heading, keyValues, paragraph, renderEmail } from "../services/email-layout";
import { getDomain } from "../utils/domain";
import {
  DEFAULT_ROUTING_SETTINGS, LeadInputError, normalizeRoutingSettings, pickRep, repCanTake, ruleMatches, type RepState, type RoutableLead, type RoutingSettings,
} from "@shared/inbound";
import { InboundError } from "./sources";

const ID = /^[0-9a-f-]{36}$/i;
const CLOSED_STAGES = ["not_interested", "lost", "won", "closed", "converted", "spam"];
/** AI categories that count as qualified (lead processor). */
export const QUALIFIED_CATEGORIES = ["hot", "warm", "appointment_booked", "form_submitted", "call_transfer"];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

// ── Settings ─────────────────────────────────────────────────────────────────────────

export async function getRoutingSettings(userId: string): Promise<RoutingSettings> {
  const { rows } = await utcQuery(pool, `SELECT lead_routing_settings FROM workspaces WHERE user_id = $1`, [userId]);
  try {
    return normalizeRoutingSettings(rows[0]?.lead_routing_settings ?? {});
  } catch {
    return DEFAULT_ROUTING_SETTINGS;
  }
}

export async function saveRoutingSettings(userId: string, raw: unknown) {
  let next: RoutingSettings;
  try {
    next = normalizeRoutingSettings(raw, await getRoutingSettings(userId));
  } catch (e) {
    if (e instanceof LeadInputError) throw new InboundError(400, e.message);
    throw e;
  }
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET lead_routing_settings = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(next)]);
  return next;
}

// ── Reps ─────────────────────────────────────────────────────────────────────────────

const REP_SELECT = `SELECT r.*,
    CASE r.assignee_type WHEN 'user' THEN (SELECT coalesce(u.name, u.email) FROM users u WHERE u.id = r.assignee_id)
      ELSE (SELECT coalesce(nullif(btrim(concat_ws(' ', tm.first_name, tm.last_name)), ''), tm.email) FROM team_members tm WHERE tm.id::text = r.assignee_id) END AS name,
    CASE r.assignee_type WHEN 'user' THEN (SELECT u.email FROM users u WHERE u.id = r.assignee_id)
      ELSE (SELECT tm.email FROM team_members tm WHERE tm.id::text = r.assignee_id) END AS email,
    (SELECT count(*) FROM leads l WHERE l.assigned_rep_id = r.id AND NOT (l.stage = ANY ($2::text[])))::int AS open_leads
  FROM sales_reps r`;

function repRow(r: any) {
  return {
    id: r.id as string, assigneeType: r.assignee_type as "user" | "team_member", assigneeId: r.assignee_id as string,
    name: (r.name ?? "Removed person") as string, email: (r.email ?? null) as string | null, active: r.active as boolean, away: r.away as boolean,
    languages: r.languages as string[], countries: r.countries as string[], products: r.products as string[],
    workingHours: r.working_hours as RepState["workingHours"], maxOpenLeads: r.max_open_leads as number | null, openLeads: r.open_leads as number,
    alertSettings: (r.alert_settings ?? null) as Record<string, unknown> | null, calendarConnectionId: (r.calendar_connection_id ?? null) as string | null,
  };
}

export async function listReps(userId: string) {
  const { rows } = await utcQuery(pool, `${REP_SELECT} WHERE r.user_id = $1 ORDER BY r.created_at`, [userId, CLOSED_STAGES]);
  const zone = (await getWorkspaceSettings(userId)).timezone || "UTC";
  const anyLead: RoutableLead = { sourceId: null, language: null, country: null, product: null, value: null };
  return rows.map(repRow).map((r) => ({ ...r, availableNow: repCanTake({ ...r, languages: [], countries: [], products: [] }, anyLead, new Date(), zone) }));
}

const list = z.array(z.string().trim().min(1).max(60)).max(50);
const repInput = z.object({
  assigneeType: z.enum(["user", "team_member"]),
  assigneeId: z.string().min(1).max(100),
  active: z.boolean().optional(),
  away: z.boolean().optional(),
  languages: list.optional(),
  countries: list.optional(),
  products: list.optional(),
  workingHours: z.object({ days: z.array(z.number().int().min(0).max(6)).max(7), start: z.string().regex(HHMM), end: z.string().regex(HHMM) }).nullable().optional(),
  maxOpenLeads: z.number().int().min(1).max(10_000).nullable().optional(),
  alertSettings: z.record(z.unknown()).optional(),
  calendarConnectionId: z.string().nullable().optional(),
});

async function assertPerson(userId: string, type: string, id: string) {
  if (type === "user") {
    if (id !== userId) throw new InboundError(400, "Only the account owner or its team members can receive leads");
    return;
  }
  const { rows } = await utcQuery(pool,
    `SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.id::text = $1 AND t.user_id = $2 AND tm.status = 'active'`, [id, userId]);
  if (!rows[0]) throw new InboundError(400, "That team member is not active in this account");
}

export async function saveRep(userId: string, raw: unknown, id?: string) {
  const input = id ? repInput.partial().parse(raw) : repInput.parse(raw);
  if (input.calendarConnectionId) {
    const { assertCalendar } = await import("../scheduling/calendar");
    await assertCalendar(userId, input.calendarConnectionId).catch((e) => { throw new InboundError(400, e.message); });
  }
  let alerts: string | null = null;
  if (input.alertSettings !== undefined) {
    const { parsePersonPrefs } = await import("./alerts");
    const current = id ? (await utcQuery(pool, `SELECT alert_settings FROM sales_reps WHERE id = $1 AND user_id = $2`, [id, userId])).rows[0]?.alert_settings : null;
    alerts = JSON.stringify(parsePersonPrefs(input.alertSettings, current ?? undefined));
  }
  if (id) {
    if (!ID.test(id)) throw new InboundError(404, "Rep not found");
    const { rows } = await utcQuery(pool,
      `UPDATE sales_reps SET active = coalesce($3, active), away = coalesce($4, away), languages = coalesce($5, languages), countries = coalesce($6, countries),
         products = coalesce($7, products),
         working_hours = CASE WHEN $8::boolean THEN $9::jsonb ELSE working_hours END,
         max_open_leads = CASE WHEN $10::boolean THEN $11 ELSE max_open_leads END,
         alert_settings = coalesce($12::jsonb, alert_settings),
         calendar_connection_id = CASE WHEN $13::boolean THEN $14 ELSE calendar_connection_id END, updated_at = now() AT TIME ZONE 'UTC'
       WHERE id = $1 AND user_id = $2 RETURNING id`,
      [id, userId, input.active ?? null, input.away ?? null, input.languages ?? null, input.countries ?? null, input.products ?? null,
        input.workingHours !== undefined, input.workingHours ? JSON.stringify(input.workingHours) : null, input.maxOpenLeads !== undefined, input.maxOpenLeads ?? null,
        alerts, input.calendarConnectionId !== undefined, input.calendarConnectionId ?? null]);
    if (!rows[0]) throw new InboundError(404, "Rep not found");
  } else {
    await assertPerson(userId, input.assigneeType!, input.assigneeId!);
    const { rows } = await utcQuery(pool,
      `INSERT INTO sales_reps (user_id, assignee_type, assignee_id, active, away, languages, countries, products, working_hours, max_open_leads, alert_settings, calendar_connection_id)
       VALUES ($1, $2, $3, coalesce($4, true), coalesce($5, false), coalesce($6, '{}'::text[]), coalesce($7, '{}'::text[]), coalesce($8, '{}'::text[]), $9, $10, $11::jsonb, $12)
       ON CONFLICT (user_id, assignee_type, assignee_id) DO NOTHING RETURNING id`,
      [userId, input.assigneeType, input.assigneeId, input.active ?? null, input.away ?? null, input.languages ?? null, input.countries ?? null,
        input.products ?? null, input.workingHours ? JSON.stringify(input.workingHours) : null, input.maxOpenLeads ?? null, alerts, input.calendarConnectionId ?? null]);
    if (!rows[0]) throw new InboundError(409, "That person is already a sales rep");
    id = rows[0].id;
  }
  return (await listReps(userId)).find((r) => r.id === id)!;
}

export async function deleteRep(userId: string, id: string) {
  if (!ID.test(id)) throw new InboundError(404, "Rep not found");
  await utcQuery(pool, `UPDATE lead_routing_rules SET rep_ids = array_remove(rep_ids, $2) WHERE user_id = $1`, [userId, id]);
  await utcQuery(pool, `DELETE FROM sales_reps WHERE id = $1 AND user_id = $2`, [id, userId]);
}

// ── Rules ────────────────────────────────────────────────────────────────────────────

const ruleInput = z.object({
  name: z.string().trim().min(1).max(100),
  enabled: z.boolean().default(true),
  match: z.object({
    sourceIds: z.array(z.string()).max(50).optional(),
    languages: list.optional(), countries: list.optional(), products: list.optional(),
    minValue: z.number().nonnegative().nullable().optional(), maxValue: z.number().nonnegative().nullable().optional(),
  }).default({}),
  strategy: z.enum(["round_robin", "least_open"]).default("round_robin"),
  repIds: z.array(z.string()).min(1, "Choose at least one rep").max(100),
});

const ruleRow = (r: any) => ({
  id: r.id as string, name: r.name as string, position: r.position as number, enabled: r.enabled as boolean, match: r.match,
  strategy: r.strategy as "round_robin" | "least_open", repIds: r.rep_ids as string[],
});

export async function listRules(userId: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM lead_routing_rules WHERE user_id = $1 ORDER BY position, created_at`, [userId]);
  return rows.map(ruleRow);
}

async function assertReps(userId: string, repIds: string[]) {
  const { rows } = await utcQuery(pool, `SELECT id FROM sales_reps WHERE user_id = $1 AND id = ANY ($2::varchar[])`, [userId, repIds]);
  if (rows.length !== new Set(repIds).size) throw new InboundError(400, "A chosen rep is not in this account");
}

export async function saveRule(userId: string, raw: unknown, id?: string) {
  const input = ruleInput.parse(raw);
  await assertReps(userId, input.repIds);
  if (input.match.minValue != null && input.match.maxValue != null && input.match.minValue > input.match.maxValue) throw new InboundError(400, "Minimum value is above the maximum");
  if (id) {
    if (!ID.test(id)) throw new InboundError(404, "Rule not found");
    const { rows } = await utcQuery(pool,
      `UPDATE lead_routing_rules SET name = $3, enabled = $4, match = $5::jsonb, strategy = $6, rep_ids = $7, updated_at = now() AT TIME ZONE 'UTC'
       WHERE id = $1 AND user_id = $2 RETURNING *`, [id, userId, input.name, input.enabled, JSON.stringify(input.match), input.strategy, [...new Set(input.repIds)]]);
    if (!rows[0]) throw new InboundError(404, "Rule not found");
    return ruleRow(rows[0]);
  }
  // cursor -1: round robin starts with the first rep.
  const { rows } = await utcQuery(pool,
    `INSERT INTO lead_routing_rules (user_id, name, enabled, match, strategy, rep_ids, cursor, position)
     VALUES ($1::varchar, $2, $3, $4::jsonb, $5, $6, -1, coalesce((SELECT max(position) + 1 FROM lead_routing_rules WHERE user_id = $1::varchar), 0)) RETURNING *`,
    [userId, input.name, input.enabled, JSON.stringify(input.match), input.strategy, [...new Set(input.repIds)]]);
  return ruleRow(rows[0]);
}

export async function deleteRule(userId: string, id: string) {
  if (!ID.test(id)) throw new InboundError(404, "Rule not found");
  await utcQuery(pool, `DELETE FROM lead_routing_rules WHERE id = $1 AND user_id = $2`, [id, userId]);
}

/** New order of the rules (all of the account's rule ids, first wins). */
export async function reorderRules(userId: string, ids: unknown) {
  const current = await listRules(userId);
  if (!Array.isArray(ids) || ids.length !== current.length || current.some((r) => !ids.includes(r.id))) throw new InboundError(400, "Send every rule id once, in the new order");
  for (const [i, id] of (ids as string[]).entries()) await utcQuery(pool, `UPDATE lead_routing_rules SET position = $3 WHERE id = $1 AND user_id = $2`, [id, userId, i]);
  return listRules(userId);
}

// ── Assigning ────────────────────────────────────────────────────────────────────────

const routable = (l: any): RoutableLead => ({
  sourceId: l.source_id ?? null, language: l.language ?? null, country: l.country ?? null, product: l.product ?? null,
  value: l.deal_value == null ? null : Number(l.deal_value),
});

const leadName = (l: any) => [l.first_name, l.last_name].filter(Boolean).join(" ") || l.phone || l.email || "a lead";

async function tellRep(userId: string, rep: ReturnType<typeof repRow>, lead: any, reason: string) {
  const link = `/app/crm?lead=${lead.id}`;
  await NotificationService.create({
    userId, type: "lead_assigned", title: `${rep.name}: new lead ${leadName(lead)}`.slice(0, 200),
    message: [reason, lead.source_label, lead.phone, lead.email].filter(Boolean).join(" · ").slice(0, 500), link, priority: 1,
  }).catch(() => {});
  if (rep.email) {
    const url = `${getDomain().replace(/\/+$/, "")}${link}`;
    const body = renderEmail(await getEmailBrand(), {
      preheader: `${leadName(lead)} was assigned to you. ${reason}`,
      reason: "a lead was assigned to you.",
      body: [
        heading(`New lead for you: ${leadName(lead)}`),
        paragraph(reason),
        keyValues([
          ["Source", lead.source_label ?? "lead"],
          ...(lead.phone ? [["Phone", lead.phone] as [string, string]] : []),
          ...(lead.email ? [["Email", lead.email] as [string, string]] : []),
        ]),
        button("Open the lead", url),
      ],
    });
    await emailService.sendEmail(rep.email, `New lead for you: ${leadName(lead)}`.slice(0, 150), body,
      undefined, { text: `${leadName(lead)}\n${lead.phone ?? ""} ${lead.email ?? ""}\n${reason}\n${url}` }).catch(() => {});
  }
}

async function assign(userId: string, lead: any, rep: ReturnType<typeof repRow> | null, reason: "rule" | "sla" | "manual" | "owner", detail: string, ruleId: string | null = null) {
  await utcQuery(pool,
    `UPDATE leads SET assigned_rep_id = $3, assigned_user_id = $4, assigned_at = now() AT TIME ZONE 'UTC',
       reassignments = reassignments + CASE WHEN $5 = 'sla' THEN 1 ELSE 0 END, updated_at = now() AT TIME ZONE 'UTC'
     WHERE id = $1 AND user_id = $2`,
    [lead.id, userId, rep?.id ?? null, !rep || rep.assigneeType === "user" ? userId : null, reason]);
  await utcQuery(pool,
    `INSERT INTO lead_assignments (user_id, lead_id, rep_id, rule_id, reason, detail) VALUES ($1, $2, $3, $4, $5, $6)`,
    [userId, lead.id, rep?.id ?? null, ruleId, reason, detail.slice(0, 300)]);
  // PLT-05: the contact's owner follows the lead (team members only).
  if (rep?.assigneeType === "team_member" && lead.global_contact_id) {
    await utcQuery(pool, `UPDATE global_contacts SET owner_member_id = $3 WHERE id = $1 AND user_id = $2`, [lead.global_contact_id, userId, rep.assigneeId]).catch(() => {});
  }
  if (rep) await tellRep(userId, rep, lead, detail);
  else {
    await NotificationService.create({ userId, type: "lead_assigned", title: `New lead for you: ${leadName(lead)}`.slice(0, 200), message: detail, link: `/app/crm?lead=${lead.id}`, priority: 1 }).catch(() => {});
  }
}

/**
 * Routes a lead now (one at a time per account, so round robin is fair). `exclude`: reps who had it already.
 * Returns the rep id, "owner", or null (nobody available: it waits).
 */
export async function routeLead(userId: string, leadId: string, opts: { exclude?: string[]; reason?: "rule" | "sla" } = {}): Promise<string | null> {
  const settings = await getRoutingSettings(userId);
  if (!settings.enabled) return null;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`lead-routing:${userId}`]);
    const { rows: leads } = await utcQuery(client, `SELECT * FROM leads WHERE id = $1 AND user_id = $2`, [leadId, userId]);
    const lead = leads[0];
    if (!lead || CLOSED_STAGES.includes(lead.stage)) {
      await client.query("COMMIT");
      return null;
    }
    const [{ rows: ruleRows }, { rows: repRows }] = await Promise.all([
      utcQuery(client, `SELECT * FROM lead_routing_rules WHERE user_id = $1 AND enabled = true ORDER BY position, created_at`, [userId]),
      utcQuery(client, `${REP_SELECT} WHERE r.user_id = $1`, [userId, CLOSED_STAGES]),
    ]);
    const reps = repRows.map(repRow);
    const zone = (await getWorkspaceSettings(userId)).timezone || "UTC";
    const target = routable(lead);
    const now = new Date();
    for (const rule of ruleRows) {
      if (!ruleMatches(rule.match ?? {}, target)) continue;
      const picked = pickRep({ strategy: rule.strategy, repIds: rule.rep_ids, cursor: rule.cursor }, reps, target, now, zone, opts.exclude ?? []);
      if (!picked) continue; // nobody available in this rule: the next rule may have someone
      await utcQuery(client, `UPDATE lead_routing_rules SET cursor = $2 WHERE id = $1`, [rule.id, picked.cursor]);
      await client.query("COMMIT");
      const rep = reps.find((r) => r.id === picked.repId)!;
      const why = opts.reason === "sla" ? `Reassigned: not contacted within ${settings.slaMinutes} min (rule "${rule.name}")` : `Rule "${rule.name}"`;
      await assign(userId, lead, rep, opts.reason ?? "rule", why, rule.id);
      return rep.id;
    }
    await client.query("COMMIT");
    if (opts.exclude?.length) return null; // SLA: the caller escalates
    if (settings.whenNobody === "owner") {
      await assign(userId, lead, null, "owner", "No rep available: assigned to the owner");
      return "owner";
    }
    // Marked as waiting: the routing job gives it to the first rep who comes on shift.
    await utcQuery(pool,
      `INSERT INTO lead_assignments (user_id, lead_id, reason, detail)
       SELECT $1::varchar, $2::varchar, 'waiting', 'No rep available yet' WHERE NOT EXISTS (SELECT 1 FROM lead_assignments WHERE lead_id = $2::varchar AND reason = 'waiting')`,
      [userId, lead.id]);
    return null;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** A new lead (inbound or from a call). */
export async function onLeadCreated(userId: string, leadId: string) {
  const s = await getRoutingSettings(userId);
  if (!s.enabled || s.assignOn !== "created") return null;
  return routeLead(userId, leadId);
}

/** The AI qualified a lead (hot / warm / booked …): route it if nobody has it yet. */
export async function onLeadQualified(userId: string, leadId: string) {
  const s = await getRoutingSettings(userId);
  if (!s.enabled) return null;
  const { rows } = await utcQuery(pool, `SELECT assigned_rep_id, assigned_user_id FROM leads WHERE id = $1 AND user_id = $2`, [leadId, userId]);
  if (!rows[0] || rows[0].assigned_rep_id || rows[0].assigned_user_id) return null;
  return routeLead(userId, leadId);
}

export async function assignManually(userId: string, leadId: string, repId: string) {
  if (!ID.test(leadId) || !ID.test(repId)) throw new InboundError(404, "Lead or rep not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM leads WHERE id = $1 AND user_id = $2`, [leadId, userId]);
  if (!rows[0]) throw new InboundError(404, "Lead not found");
  const rep = (await listReps(userId)).find((r) => r.id === repId);
  if (!rep) throw new InboundError(404, "Rep not found");
  await assign(userId, rows[0], rep, "manual", "Assigned by hand");
}

/** A person reached the lead: stops its SLA timer and the instant response. */
export async function markContacted(userId: string, leadId: string) {
  if (!ID.test(leadId)) throw new InboundError(404, "Lead not found");
  const { rowCount } = await utcQuery(pool,
    `UPDATE leads SET contacted_at = coalesce(contacted_at, now() AT TIME ZONE 'UTC'), updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1 AND user_id = $2`, [leadId, userId]);
  if (!rowCount) throw new InboundError(404, "Lead not found");
  const { cancelResponse } = await import("./response");
  await cancelResponse(userId, leadId);
}

// ── Background: waiting leads and the SLA ────────────────────────────────────────────

/** When a person contacted the lead after it was assigned (stage moved on, or a staff message), else null. */
async function contactedAt(lead: any): Promise<Date | null> {
  if (lead.stage && lead.stage !== "new") return new Date();
  if (!lead.global_contact_id) return null;
  const { rows } = await utcQuery(pool,
    `SELECT min(m.created_at) AS at FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE c.user_id = $1 AND c.global_contact_id = $2 AND m.direction = 'outbound' AND m.sender_type = 'staff' AND m.created_at >= $3`,
    [lead.user_id, lead.global_contact_id, lead.assigned_at]);
  return rows[0]?.at ?? null;
}

export async function runRoutingChecks() {
  const { rows: accounts } = await utcQuery(pool,
    `SELECT user_id, lead_routing_settings FROM workspaces WHERE (lead_routing_settings->>'enabled')::boolean IS TRUE`);
  let routed = 0, reassigned = 0;
  for (const a of accounts) {
    let s: RoutingSettings;
    try { s = normalizeRoutingSettings(a.lead_routing_settings); } catch { continue; }
    try {
      // 1. Leads routing could not place yet (nobody on shift): only those, never older unassigned leads.
      const { rows: waiting } = await utcQuery(pool,
        `SELECT l.id FROM leads l WHERE l.user_id = $1 AND l.assigned_rep_id IS NULL AND l.assigned_user_id IS NULL AND l.contacted_at IS NULL
           AND NOT (l.stage = ANY ($2::text[])) AND l.created_at > (now() AT TIME ZONE 'UTC') - interval '7 days'
           AND EXISTS (SELECT 1 FROM lead_assignments x WHERE x.lead_id = l.id AND x.reason = 'waiting')
         ORDER BY l.created_at LIMIT 50`, [a.user_id, CLOSED_STAGES]);
      for (const l of waiting) if (await routeLead(a.user_id, l.id)) routed++;

      // 2. SLA: assigned, not contacted in time.
      if (!s.slaMinutes) continue;
      const { rows: late } = await utcQuery(pool,
        `SELECT * FROM leads WHERE user_id = $1 AND assigned_at IS NOT NULL AND contacted_at IS NULL AND NOT (stage = ANY ($2::text[]))
           AND assigned_at < (now() AT TIME ZONE 'UTC') - make_interval(mins => $3)
           AND NOT EXISTS (SELECT 1 FROM lead_assignments x WHERE x.lead_id = leads.id AND x.reason = 'escalated' AND x.created_at >= leads.assigned_at)
         ORDER BY assigned_at LIMIT 50`, [a.user_id, CLOSED_STAGES, s.slaMinutes]);
      for (const lead of late) {
        const reached = await contactedAt(lead);
        if (reached) {
          await utcQuery(pool, `UPDATE leads SET contacted_at = $2 WHERE id = $1 AND contacted_at IS NULL`, [lead.id, reached]);
          continue;
        }
        const { rows: had } = await utcQuery(pool, `SELECT DISTINCT rep_id FROM lead_assignments WHERE lead_id = $1 AND rep_id IS NOT NULL`, [lead.id]);
        const previous = had.map((h) => h.rep_id as string);
        const next = lead.reassignments < s.maxReassignments ? await routeLead(a.user_id, lead.id, { exclude: previous, reason: "sla" }) : null;
        const name = leadName(lead);
        if (next) {
          reassigned++;
          await NotificationService.create({
            userId: a.user_id, type: "lead_sla", priority: 1, title: `SLA missed: ${name} reassigned`.slice(0, 200),
            message: `Not contacted within ${s.slaMinutes} minutes, so it went to the next rep.`, link: `/app/crm?lead=${lead.id}`,
          }).catch(() => {});
        } else {
          await utcQuery(pool,
            `INSERT INTO lead_assignments (user_id, lead_id, rep_id, reason, detail) VALUES ($1, $2, $3, 'escalated', $4)`,
            [a.user_id, lead.id, lead.assigned_rep_id, `Not contacted within ${s.slaMinutes} min; no one else to give it to`]);
          await NotificationService.create({
            userId: a.user_id, type: "lead_sla", priority: 1, title: `SLA missed: ${name} still not contacted`.slice(0, 200),
            message: `Not contacted within ${s.slaMinutes} minutes and no other rep is available. Please follow up.`, link: `/app/crm?lead=${lead.id}`,
          }).catch(() => {});
        }
      }
    } catch (e) {
      console.error("[Lead routing] account check failed:", a.user_id, e);
    }
  }
  return { routed, reassigned };
}

/** Assignment history for one lead (CRM lead details). */
export async function assignmentsFor(userId: string, leadId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT a.reason, a.detail, a.created_at, a.rep_id,
       (SELECT CASE r.assignee_type WHEN 'user' THEN (SELECT coalesce(u.name, u.email) FROM users u WHERE u.id = r.assignee_id)
          ELSE (SELECT coalesce(nullif(btrim(concat_ws(' ', tm.first_name, tm.last_name)), ''), tm.email) FROM team_members tm WHERE tm.id::text = r.assignee_id) END
        FROM sales_reps r WHERE r.id = a.rep_id) AS rep_name
     FROM lead_assignments a WHERE a.lead_id = $1 AND a.user_id = $2 ORDER BY a.created_at`, [leadId, userId]);
  return rows.map((r) => ({ reason: r.reason, detail: r.detail, repId: r.rep_id, repName: r.rep_name, at: r.created_at }));
}
