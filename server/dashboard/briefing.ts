/**
 * DSH-03: the briefing, read from the data (shapes and text in shared/briefing.ts).
 *
 *   briefing(userId)                 "What's happening today?" — holiday homes, yesterday's calling, what waits
 *   campaignPerformance(userId, …)   calls, connected, interested, appointments, follow-ups, needs a person,
 *                                    per campaign, over a local date range (calls from every calling engine)
 *
 * Days are the account's time zone (Settings → Workspace). Holiday homes appear when the account has
 * properties; calling when it has campaigns.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getWorkspaceSettings } from "../services/workspace";
import { ASSIGNEE_NAME_SQL } from "../tasks/service";
import { localDay, type Briefing, type BriefingStay, type BriefingTask, type BriefingTicket, type CampaignPerformance } from "@shared/briefing";
import { zonedInstant } from "@shared/maintenance-quotes";

const OPEN_TASK = `('pending', 'accepted', 'in_progress', 'delayed', 'blocked')`;
const CLEANING_TYPES = `('turnover', 'cleaning', 'inspection')`;
const FINAL_TICKET = `('resolved', 'verified', 'closed', 'cancelled')`;
const INTERESTED = `('hot', 'warm', 'appointment_booked', 'form_submitted', 'call_transfer')`;
const FAILED_CALL = `('failed', 'busy', 'no-answer', 'no_answer', 'canceled', 'cancelled')`;

const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d ? String(d) : null);
const n = (v: unknown) => Number(v ?? 0);

let sipCallsExists: Promise<boolean> | null = null;
/** sip_calls belongs to the SIP plugin and may not exist. */
function hasSipCalls() {
  sipCallsExists ??= pool.query(`SELECT to_regclass('public.sip_calls') IS NOT NULL AS ok`).then((r) => r.rows[0]?.ok === true).catch(() => false);
  return sipCallsExists;
}

/** Campaign calls of every engine in [start, end), as one set. $1 = start, $2 = end. */
async function campaignCallsSql() {
  const part = (table: string, duration = "duration") =>
    `SELECT id, campaign_id, status, ${duration} AS duration FROM ${table} WHERE campaign_id IS NOT NULL AND created_at >= $1 AND created_at < $2`;
  const parts = [part("calls"), part("plivo_calls"), part("twilio_openai_calls")];
  if (await hasSipCalls()) parts.push(part("sip_calls", "NULL::int"));
  return parts.join(" UNION ALL ");
}

/** Local date (YYYY-MM-DD) → the instant it starts in `zone`. */
function startOf(date: string, zone: string) {
  const [y, m, d] = date.split("-").map(Number);
  return zonedInstant(y, m, d, 0, 0, zone);
}

export const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Calling results per campaign for local dates from..to (inclusive). */
export async function campaignPerformance(userId: string, range: { from: string; to: string; campaignId?: string }, zone?: string) {
  const tz = zone ?? ((await getWorkspaceSettings(userId)).timezone || "UTC");
  if (!DATE.test(range.from) || !DATE.test(range.to) || range.from > range.to) throw new Error("Dates must be YYYY-MM-DD, from on or before to");
  const start = startOf(range.from, tz);
  const [y, m, d] = range.to.split("-").map(Number);
  const end = zonedInstant(y, m, d + 1, 0, 0, tz);
  const params: unknown[] = [start, end, userId];
  const only = range.campaignId ? (params.push(range.campaignId), `AND cp.id = $${params.length}`) : "";
  const { rows } = await utcQuery(pool,
    `WITH c AS (${await campaignCallsSql()}),
     calls_by AS (
       SELECT campaign_id, count(*)::int AS calls,
              count(*) FILTER (WHERE status = 'completed')::int AS completed,
              count(*) FILTER (WHERE coalesce(duration, 0) > 0)::int AS connected,
              count(*) FILTER (WHERE status IN ${FAILED_CALL})::int AS failed,
              round(avg(duration) FILTER (WHERE duration > 0))::int AS avg_duration
       FROM c GROUP BY campaign_id),
     leads_by AS (
       SELECT campaign_id,
              count(*) FILTER (WHERE ai_category IN ${INTERESTED})::int AS interested,
              count(*) FILTER (WHERE has_appointment OR ai_category = 'appointment_booked')::int AS appointments,
              count(*) FILTER (WHERE ai_category = 'need_follow_up' OR (has_callback AND NOT callback_completed))::int AS follow_ups,
              count(*) FILTER (WHERE ai_category IN ('hot', 'call_transfer') OR has_transfer)::int AS needs_human
       FROM leads WHERE user_id = $3 AND campaign_id IS NOT NULL AND coalesce(last_call_at, created_at) >= $1 AND coalesce(last_call_at, created_at) < $2
       GROUP BY campaign_id)
     SELECT cp.id, cp.name, cp.status, coalesce(cb.calls, 0) AS calls, coalesce(cb.completed, 0) AS completed, coalesce(cb.connected, 0) AS connected,
            coalesce(cb.failed, 0) AS failed, cb.avg_duration, coalesce(lb.interested, 0) AS interested, coalesce(lb.appointments, 0) AS appointments,
            coalesce(lb.follow_ups, 0) AS follow_ups, coalesce(lb.needs_human, 0) AS needs_human
     FROM campaigns cp LEFT JOIN calls_by cb ON cb.campaign_id = cp.id LEFT JOIN leads_by lb ON lb.campaign_id = cp.id
     WHERE cp.user_id = $3 AND cp.deleted_at IS NULL ${only} AND (cb.calls > 0 OR lb.interested > 0 OR lb.follow_ups > 0 OR lb.needs_human > 0 OR lb.appointments > 0)
     ORDER BY coalesce(cb.calls, 0) DESC, cp.name`, params);
  const campaigns: CampaignPerformance[] = rows.map((r) => ({
    campaignId: r.id, name: r.name, status: r.status, calls: n(r.calls), completed: n(r.completed), connected: n(r.connected), failed: n(r.failed),
    interested: n(r.interested), appointments: n(r.appointments), followUps: n(r.follow_ups), needsHuman: n(r.needs_human),
    avgDurationSec: r.avg_duration == null ? null : n(r.avg_duration),
  }));
  const sum = (k: keyof CampaignPerformance) => campaigns.reduce((a, c) => a + (c[k] as number), 0);
  const totals = {
    calls: sum("calls"), completed: sum("completed"), connected: sum("connected"), failed: sum("failed"),
    interested: sum("interested"), appointments: sum("appointments"), followUps: sum("followUps"), needsHuman: sum("needsHuman"),
  };
  return { from: range.from, to: range.to, timezone: tz, campaigns, totals };
}

const stay = (r: any): BriefingStay => ({
  id: r.id, guest: r.guest_name || "Guest", property: r.property, time: r.t ? String(r.t).slice(0, 5) : null,
  guests: r.guests_count == null ? null : n(r.guests_count), channel: r.channel,
});
const ticket = (r: any): BriefingTicket => ({
  id: r.id, number: n(r.number), title: r.title, property: r.property ?? null, urgency: r.urgency, status: r.status,
  supplier: r.supplier ?? null, scheduledFor: iso(r.scheduled_for),
});

/** "What's happening today?" for the account (now, or the local date given). */
export async function briefing(userId: string, date?: string): Promise<Briefing> {
  const tz = (await getWorkspaceSettings(userId)).timezone || "UTC";
  const today = date && DATE.test(date) ? { date, start: startOf(date, tz), end: localDay(startOf(date, tz), tz).end } : localDay(new Date(), tz);
  const yesterday = localDay(today.start, tz, -1);
  const q = (sql: string, params: unknown[]) => utcQuery(pool, sql, params).then((r) => r.rows);

  const [{ properties, campaigns }] = await q(
    `SELECT (SELECT count(*) FROM properties WHERE user_id = $1 AND archived_at IS NULL)::int AS properties,
            (SELECT count(*) FROM campaigns WHERE user_id = $1 AND deleted_at IS NULL)::int AS campaigns`, [userId]);

  let holidayHomes: Briefing["holidayHomes"] = null;
  if (properties > 0) {
    const [ins, outs, cleaning, newIssues, counts, jobs] = await Promise.all([
      q(`SELECT r.id, r.guest_name, r.guests_count, r.channel, r.arrival_time AS t, p.name AS property FROM reservations r JOIN properties p ON p.id = r.property_id
         WHERE r.user_id = $1 AND r.kind = 'booking' AND r.status <> 'cancelled' AND r.check_in = $2::date ORDER BY r.arrival_time NULLS LAST, p.name`, [userId, today.date]),
      q(`SELECT r.id, r.guest_name, r.guests_count, r.channel, r.departure_time AS t, p.name AS property FROM reservations r JOIN properties p ON p.id = r.property_id
         WHERE r.user_id = $1 AND r.kind = 'booking' AND r.status <> 'cancelled' AND r.check_out = $2::date ORDER BY r.departure_time NULLS LAST, p.name`, [userId, today.date]),
      q(`SELECT t.id, t.number, t.title, t.type, t.status, t.due_at, p.name AS property, ${ASSIGNEE_NAME_SQL} AS assignee
         FROM tasks t LEFT JOIN properties p ON p.id = t.property_id
         WHERE t.user_id = $1 AND t.type IN ${CLEANING_TYPES} AND t.status <> 'cancelled' AND t.due_at >= $2 AND t.due_at < $3 ORDER BY t.due_at`, [userId, today.start, today.end]),
      q(`SELECT t.id, t.number, t.title, t.urgency, t.status, t.scheduled_for, p.name AS property FROM maintenance_tickets t LEFT JOIN properties p ON p.id = t.property_id
         WHERE t.user_id = $1 AND t.created_at >= $2 AND t.created_at < $3 ORDER BY t.created_at`, [userId, yesterday.start, today.end]),
      q(`SELECT (SELECT count(*) FROM maintenance_tickets WHERE user_id = $1 AND status NOT IN ${FINAL_TICKET})::int AS open_issues,
                (SELECT count(*) FROM maintenance_tickets WHERE user_id = $1 AND urgency = 'emergency' AND status NOT IN ${FINAL_TICKET})::int AS emergencies,
                (SELECT count(*) FROM maintenance_quote_rounds WHERE user_id = $1 AND status = 'open')::int AS quote_rounds,
                (SELECT count(DISTINCT property_id) FROM property_supplies WHERE user_id = $1 AND archived_at IS NULL AND on_hand <= reorder_level)::int AS low_stock`, [userId]),
      q(`SELECT t.id, t.number, t.title, t.urgency, t.status, t.scheduled_for, p.name AS property, s.name AS supplier
         FROM maintenance_tickets t LEFT JOIN properties p ON p.id = t.property_id LEFT JOIN suppliers s ON s.id = t.supplier_id
         WHERE t.user_id = $1 AND t.scheduled_for >= $2 AND t.scheduled_for < $3 AND t.status NOT IN ('closed', 'cancelled') ORDER BY t.scheduled_for`, [userId, today.start, today.end]),
    ]);
    const cleaningTasks: BriefingTask[] = cleaning.map((r: any) => ({
      id: r.id, number: n(r.number), title: r.title, type: r.type, property: r.property ?? null, assignee: r.assignee ?? null, status: r.status, dueAt: iso(r.due_at),
    }));
    holidayHomes = {
      checkIns: ins.map(stay), checkOuts: outs.map(stay), cleaning: cleaningTasks,
      unassignedCleaning: cleaningTasks.filter((t) => !t.assignee).length,
      newIssues: newIssues.map(ticket), openIssues: n(counts[0].open_issues), emergencies: n(counts[0].emergencies),
      maintenanceToday: jobs.map(ticket), quoteRoundsOpen: n(counts[0].quote_rounds), lowStockProperties: n(counts[0].low_stock),
    };
  }

  let sales: Briefing["sales"] = null;
  if (campaigns > 0) {
    const perf = await campaignPerformance(userId, { from: yesterday.date, to: yesterday.date }, tz);
    const [leads] = await q(
      `SELECT count(*)::int AS new_leads, count(*) FILTER (WHERE ai_category = 'hot')::int AS hot FROM leads WHERE user_id = $1 AND created_at >= $2 AND created_at < $3`,
      [userId, yesterday.start, yesterday.end]);
    sales = {
      period: { from: yesterday.date, to: yesterday.date, label: `yesterday, ${yesterday.date}` },
      campaigns: perf.campaigns, totals: perf.totals, newLeads: n(leads.new_leads), hotLeads: n(leads.hot),
    };
  }

  const [w] = await q(
    `SELECT (SELECT count(*) FROM approval_requests WHERE user_id = $1 AND status = 'pending')::int AS approvals,
            (SELECT count(*) FROM finance_records WHERE user_id = $1 AND type IN ('quote', 'estimate') AND status = 'open' AND direction = 'cost')::int AS expenses_to_approve,
            (SELECT count(*) FROM tasks WHERE user_id = $1 AND status IN ${OPEN_TASK} AND due_at < (now() AT TIME ZONE 'UTC'))::int AS overdue,
            (SELECT count(*) FROM tasks WHERE user_id = $1 AND status <> 'cancelled' AND due_at >= $2 AND due_at < $3)::int AS due_today,
            (SELECT count(*) FROM conversations WHERE user_id = $1 AND handover_at IS NOT NULL AND status <> 'closed')::int AS waiting,
            (SELECT count(*) FROM finance_flags WHERE user_id = $1 AND status = 'open')::int AS flags`, [userId, today.start, today.end]);
  const expenses = await q(
    `SELECT currency, count(*)::int AS n, sum(total)::float AS amount FROM finance_records
     WHERE user_id = $1 AND type = 'expense' AND status NOT IN ('void', 'rejected', 'expired', 'cancelled') AND created_at >= $2 AND created_at < $3 GROUP BY currency ORDER BY currency`,
    [userId, yesterday.start, yesterday.end]);

  return {
    date: today.date, timezone: tz, holidayHomes, sales,
    work: {
      pendingApprovals: n(w.approvals), expensesToApprove: n(w.expenses_to_approve), overdueTasks: n(w.overdue), tasksDueToday: n(w.due_today),
      conversationsWaiting: n(w.waiting), financeFlagsOpen: n(w.flags),
      expensesYesterday: { count: expenses.reduce((a: number, r: any) => a + n(r.n), 0), totals: expenses.map((r: any) => ({ currency: r.currency, amount: n(r.amount) })) },
    },
  };
}
