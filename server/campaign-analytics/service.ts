/**
 * CAL-11: campaign analytics. One "call fact" per call the campaign placed, read from the raw call records of every
 * engine (calls, plivo_calls, twilio_openai_calls) with its CAL-07 outcome, any appointment booked on it, the
 * credits charged for it (credit_transactions, else calls.credits_used) and its A/B variant (CAL-12). Everything
 * shown — funnel, breakdowns, heatmap, costs — is computed from those facts (shared/campaign-analytics.ts), and
 * the same facts download as CSV, so the numbers reconcile with the call records.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { callResultOf } from "@shared/campaign-dialing";
import {
  BREAKDOWNS, bestHours, breakdown, costs, factsCsv, funnel, heatmap, localParts, type CallFact,
} from "@shared/campaign-analytics";
import { zoneOf } from "../campaign-dialing/service";

export class AnalyticsError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Rows that are not calls yet (an ElevenLabs batch creates its rows before it dials). */
const NOT_PLACED = ["pending", "queued"];
const DAY_MS = 86400_000;

export interface Range { from: Date | null; to: Date | null }

export function parseRange(q: { from?: unknown; to?: unknown }): Range {
  const d = (v: unknown) => {
    if (!v) return null;
    const t = new Date(String(v));
    if (Number.isNaN(t.getTime())) throw new AnalyticsError(400, "Dates: YYYY-MM-DD");
    return t;
  };
  const from = d(q.from), to = d(q.to);
  // A date-only "to" includes that whole day.
  return { from, to: to && /^\d{4}-\d{2}-\d{2}$/.test(String(q.to)) ? new Date(to.getTime() + DAY_MS) : to };
}

async function campaignsOf(userId: string, ids: string[]) {
  const { rows } = await utcQuery(pool,
    `SELECT c.id, c.user_id, c.name, c.status, c.schedule_timezone, c.total_contacts, c.created_at
     FROM campaigns c WHERE c.id = ANY ($1::varchar[]) AND c.user_id = $2 AND c.deleted_at IS NULL`, [ids, userId]);
  return rows;
}

/**
 * The call facts of one account, oldest first: of these campaigns (null = any call, inbound included) and/or of
 * these agents (AGT-05). Campaign analytics and agent performance read the same facts, so they reconcile.
 */
export async function callFacts(userId: string, campaignIds: string[] | null, range: Range = { from: null, to: null }, zone = "UTC", agentIds: string[] | null = null): Promise<Array<CallFact & { campaignId: string | null }>> {
  if ((campaignIds && !campaignIds.length) || (agentIds && !agentIds.length)) return [];
  // The call's agent: its voice agent, else (calls answered by an incoming agent) that agent, else the one in its metadata.
  const part = (table: string, engine: string, key: string, ownCredits: string, agent = "k.agent_id") => `
    SELECT '${table}' AS call_table, k.id, k.campaign_id, k.contact_id, k.status, k.duration, k.metadata, k.from_number, k.to_number, k.call_direction,
           k.sentiment, coalesce(k.was_transferred, false) AS was_transferred,
           coalesce(k.started_at, k.created_at) AS started_at, coalesce(${agent}, k.metadata->>'agentId') AS agent_id,
           '${engine}' AS engine, k.${key} AS call_key, ${ownCredits} AS own_credits
    FROM ${table} k
    WHERE ($1::varchar[] IS NULL OR k.campaign_id = ANY ($1::varchar[])) AND k.user_id = $2 AND NOT (k.status = ANY ($3::text[]))
      AND ($6::varchar[] IS NULL OR coalesce(${agent}, k.metadata->>'agentId') = ANY ($6::varchar[]))
      AND ($4::timestamp IS NULL OR coalesce(k.started_at, k.created_at) >= $4) AND ($5::timestamp IS NULL OR coalesce(k.started_at, k.created_at) < $5)`;
  const { rows } = await utcQuery(pool,
    `WITH k AS (
       ${part("calls", "elevenlabs-twilio", "twilio_sid", "k.credits_used", "coalesce(k.agent_id, k.incoming_agent_id)")}
       UNION ALL ${part("plivo_calls", "plivo-openai", "plivo_call_uuid", "NULL::int")}
       UNION ALL ${part("twilio_openai_calls", "twilio-openai", "twilio_call_sid", "NULL::int")}
     )
     SELECT k.*, o.outcome, a.name AS agent_name,
            -- AGT-02 / CAL-07 escalations are noted in the outcome's actions; CAL-10 transfers on the call
            (k.was_transferred OR coalesce(o.actions::text, '') ~ '(Escalated during the call|Escalation task|Team alerted)') AS escalated,
            ct.first_name, ct.last_name, ct.phone,
            v.id AS variant_id, v.name AS variant_name,
            EXISTS (SELECT 1 FROM appointments ap WHERE ap.user_id = $2 AND ap.call_id = k.id AND coalesce(ap.status, '') NOT IN ('cancelled', 'canceled')) AS booked,
            coalesce((SELECT -sum(t.amount) FROM credit_transactions t
                      WHERE t.user_id = $2 AND t.amount < 0 AND t.reference IN (k.engine || ':' || k.id, k.engine || ':' || coalesce(k.call_key, ''))), k.own_credits, 0)::int AS credits
     FROM k
     LEFT JOIN call_outcomes o ON o.call_table = k.call_table AND o.call_id = k.id
     LEFT JOIN agents a ON a.id = k.agent_id
     LEFT JOIN contacts ct ON ct.id = k.contact_id
     LEFT JOIN campaign_variants v ON v.id = k.metadata->>'variantId' -- the variant the call was placed with (CAL-12)
     ORDER BY k.started_at, k.id`,
    [campaignIds, userId, NOT_PLACED, range.from, range.to, agentIds]);
  return rows.map((r) => {
    const startedAt = new Date(r.started_at);
    const lp = localParts(startedAt, zone);
    const duration = r.duration === null || r.duration === undefined ? null : Number(r.duration);
    return {
      campaignId: r.campaign_id,
      table: r.call_table, id: r.id, startedAt: startedAt.toISOString(), durationSec: duration,
      result: callResultOf(r.status, r.metadata, duration), outcome: r.outcome ?? null, booked: r.booked === true, credits: Number(r.credits) || 0,
      agentId: r.agent_id ?? null, agentName: r.agent_name ?? null, variantId: r.variant_id ?? null, variantName: r.variant_name ?? null,
      callerId: r.from_number ?? null, contactName: [r.first_name, r.last_name].filter(Boolean).join(" ") || null,
      phone: r.phone ?? (r.call_direction === "inbound" ? r.from_number : r.to_number) ?? null,
      localDay: lp.day, localHour: lp.hour, localDow: lp.dow,
      sentiment: r.sentiment ?? null, escalated: r.escalated === true, direction: r.call_direction ?? null,
    };
  });
}

async function oneCampaign(userId: string, id: string) {
  const [c] = await campaignsOf(userId, [id]);
  if (!c) throw new AnalyticsError(404, "Campaign not found");
  return { c, zone: await zoneOf(c) };
}

export async function campaignAnalytics(userId: string, campaignId: string, range: Range) {
  const { c, zone } = await oneCampaign(userId, campaignId);
  const facts = await callFacts(userId, [campaignId], range, zone);
  const fn = funnel(facts);
  // FIN-07: the campaign's cost in money (calls, messages, other expenses) and per result.
  const { costOfCampaign } = await import("../campaign-costs/service");
  const money = await costOfCampaign(userId, campaignId, range).catch((e) => { console.error("[Campaign costs]", e?.message ?? e); return null; });
  return {
    money,
    campaign: { id: c.id, name: c.name, status: c.status, totalContacts: c.total_contacts },
    zone, range: { from: range.from, to: range.to },
    funnel: fn,
    costs: costs(facts, fn),
    live: facts.filter((f) => f.result === null).length,
    breakdowns: Object.fromEntries(BREAKDOWNS.map((k) => [k, breakdown(facts, k)])),
    heatmap: heatmap(facts),
    bestHours: bestHours(facts),
  };
}

export async function campaignCallsCsv(userId: string, campaignId: string, range: Range) {
  const { c, zone } = await oneCampaign(userId, campaignId);
  return { name: c.name as string, csv: factsCsv(await callFacts(userId, [campaignId], range, zone)) };
}

/** Campaigns side by side (up to 10). */
export async function compareCampaigns(userId: string, ids: string[], range: Range) {
  const unique = [...new Set(ids)].slice(0, 10);
  if (!unique.length) throw new AnalyticsError(400, "Choose the campaigns to compare");
  const cs = await campaignsOf(userId, unique);
  const { costOfCampaign } = await import("../campaign-costs/service");
  const out: Array<{ id: string; name: string; status: string; funnel: ReturnType<typeof funnel>; costs: ReturnType<typeof costs>; money: { currency: string; total: number | null; perAppointment: number | null } | null; connectRate: number | null; interestRate: number | null; appointmentRate: number | null }> = [];
  for (const c of cs) {
    const facts = await callFacts(userId, [c.id], range, await zoneOf(c));
    const fn = funnel(facts);
    out.push({
      id: c.id, name: c.name, status: c.status, funnel: fn, costs: costs(facts, fn),
      money: await costOfCampaign(userId, c.id, range).then((m) => ({ currency: m.currency, total: m.total, perAppointment: m.perAppointment })).catch(() => null),
      connectRate: fn.dialed ? Math.round((fn.connected / fn.dialed) * 1000) / 10 : null,
      interestRate: fn.connected ? Math.round((fn.interested / fn.connected) * 1000) / 10 : null,
      appointmentRate: fn.connected ? Math.round((fn.appointments / fn.connected) * 1000) / 10 : null,
    });
  }
  return unique.map((id) => out.find((o) => o.id === id)).filter(Boolean);
}
