/**
 * FIN-07: what a calling campaign cost, in the account's currency (FIN-01), and its cost per lead, appointment and
 * deal.
 *
 *   Calls     the credits charged for its calls (the CAL-11 call facts) × the value of a credit — set by the
 *             account, else the median price per credit of the credit packs (USD) at the account's exchange rate.
 *   Messages  SMS (sms_usage) and WhatsApp (whatsapp_message_usage) costs in USD at the exchange rate, and emails ×
 *             the account's cost per email, for messages sent to the campaign's people: a message belongs to the
 *             campaign that last called that person in the 2 days before it (once, to one campaign).
 *   Other     expenses recorded in Finance against the campaign (data providers, lists, ads…), not void/cancelled.
 *   Results   appointments as in CAL-11; leads created by the campaign; deals = its leads in a "won" stage
 *             (INB lead funnel), with their deal value → return on cost.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOrCreateWorkspace, getWorkspaceSettings } from "../services/workspace";
import { getFunnelSettings } from "../inbound/funnel";
import { funnel } from "@shared/campaign-analytics";
import { DEAD_STATUSES } from "@shared/finance";
import {
  campaignCost, CostInputError, DEFAULT_COST_SETTINGS, effectiveRates, normalizeCostSettings, packCreditPrice, type CostSettings,
} from "@shared/campaign-costs";
import { callFacts, type Range } from "../campaign-analytics/service";
import { zoneOf } from "../campaign-dialing/service";

export class CostError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const CALL_TABLES = ["calls", "plivo_calls", "twilio_openai_calls"];
const MESSAGE_WINDOW_DAYS = 2;

export async function getCostSettings(userId: string): Promise<CostSettings> {
  const { rows } = await utcQuery(pool, `SELECT campaign_cost_settings FROM workspaces WHERE user_id = $1`, [userId]);
  try {
    return normalizeCostSettings(rows[0]?.campaign_cost_settings ?? {});
  } catch {
    return DEFAULT_COST_SETTINGS;
  }
}

/** The settings, and the rates they lead to (for the settings form). */
export async function costSettingsView(userId: string) {
  const [s, ws, packUsd] = await Promise.all([getCostSettings(userId), getWorkspaceSettings(userId), packPrice()]);
  const currency = (ws.currency || "USD").toUpperCase();
  return { settings: s, currency, packUsdPerCredit: packUsd, effective: effectiveRates(s, currency, packUsd) };
}

export async function saveCostSettings(userId: string, raw: unknown) {
  let s: CostSettings;
  try {
    s = normalizeCostSettings(raw, await getCostSettings(userId));
  } catch (e) {
    if (e instanceof CostInputError) throw new CostError(400, e.message);
    throw e;
  }
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET campaign_cost_settings = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(s)]);
  return costSettingsView(userId);
}

async function packPrice(): Promise<number | null> {
  const { rows } = await utcQuery(pool, `SELECT credits, price FROM credit_packages WHERE is_active`);
  return packCreditPrice(rows.map((r) => ({ credits: Number(r.credits), price: Number(r.price) })));
}

/** SMS / WhatsApp / email sent to the campaign's people that belong to this campaign (the last to call them). */
async function messageCosts(userId: string, campaignId: string, range: Range) {
  const callsOf = (where: string) => CALL_TABLES.map((t) => `SELECT campaign_id, global_contact_id, coalesce(started_at, created_at) AS at FROM ${t} WHERE user_id = $1 AND ${where}`).join(" UNION ALL ");
  const { rows } = await utcQuery(pool,
    `WITH people AS (SELECT DISTINCT global_contact_id FROM (${callsOf("campaign_id = $2 AND global_contact_id IS NOT NULL")}) p),
     msgs AS (
       SELECT m.id, m.provider_message_id, m.occurred_at, cv.channel, cv.global_contact_id
       FROM conversation_messages m JOIN conversations cv ON cv.id = m.conversation_id
       WHERE m.user_id = $1 AND m.direction = 'outbound' AND cv.channel IN ('sms', 'whatsapp', 'email')
         AND cv.global_contact_id IN (SELECT global_contact_id FROM people)
         AND ($3::timestamp IS NULL OR m.occurred_at >= $3) AND ($4::timestamp IS NULL OR m.occurred_at < $4)
     ),
     owned AS (
       SELECT msgs.*, (SELECT k.campaign_id FROM (${callsOf("global_contact_id = msgs.global_contact_id")}) k
                       WHERE k.at <= msgs.occurred_at AND k.at > msgs.occurred_at - make_interval(days => $5) ORDER BY k.at DESC LIMIT 1) AS campaign_id
       FROM msgs
     )
     SELECT o.channel, count(*)::int AS n,
            coalesce(sum(CASE o.channel
              WHEN 'sms' THEN (SELECT su.cost FROM sms_usage su WHERE su.user_id = $1 AND su.provider_message_id = o.provider_message_id LIMIT 1)
              WHEN 'whatsapp' THEN (SELECT w.cost FROM whatsapp_message_usage w WHERE w.meta_message_id = o.provider_message_id LIMIT 1)
            END), 0)::float AS usd
     FROM owned o WHERE o.campaign_id = $2 GROUP BY o.channel`,
    [userId, campaignId, range.from, range.to, MESSAGE_WINDOW_DAYS]);
  const get = (ch: string) => rows.find((r) => r.channel === ch) ?? { n: 0, usd: 0 };
  return { sms: { count: get("sms").n, usd: Number(get("sms").usd) }, whatsapp: { count: get("whatsapp").n, usd: Number(get("whatsapp").usd) }, emails: get("email").n };
}

/** What the campaign cost in the period (all time when no range), and per result. */
export async function costOfCampaign(userId: string, campaignId: string, range: Range = { from: null, to: null }) {
  const { rows: cs } = await utcQuery(pool, `SELECT id, user_id, schedule_timezone FROM campaigns WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`, [campaignId, userId]);
  if (!cs[0]) throw new CostError(404, "Campaign not found");
  const [view, facts, messages, funnelSettings] = await Promise.all([
    costSettingsView(userId), callFacts(userId, [campaignId], range, await zoneOf(cs[0])), messageCosts(userId, campaignId, range), getFunnelSettings(userId),
  ]);
  const { rows: other } = await utcQuery(pool,
    `SELECT count(*)::int AS n, coalesce(sum(total), 0)::float AS amount FROM finance_records
     WHERE user_id = $1 AND campaign_id = $2 AND direction = 'cost' AND upper(currency) = $3 AND NOT (status = ANY ($4::text[]))
       AND ($5::timestamp IS NULL OR record_date >= $5::date) AND ($6::timestamp IS NULL OR record_date < $6::date)`,
    [userId, campaignId, view.currency, DEAD_STATUSES, range.from, range.to]);
  const { rows: leads } = await utcQuery(pool,
    `SELECT count(*)::int AS leads,
            count(*) FILTER (WHERE stage = ANY ($3::text[]))::int AS deals,
            coalesce(sum(deal_value) FILTER (WHERE stage = ANY ($3::text[])), 0)::float AS deal_value
     FROM leads WHERE user_id = $1 AND campaign_id = $2
       AND ($4::timestamp IS NULL OR created_at >= $4) AND ($5::timestamp IS NULL OR created_at < $5)`,
    [userId, campaignId, funnelSettings.wonStages, range.from, range.to]);
  return campaignCost({
    currency: view.currency, ...view.effective, emailCost: view.settings.emailCost,
    credits: facts.reduce((s, f) => s + (f.credits || 0), 0),
    sms: messages.sms, whatsapp: messages.whatsapp, emails: messages.emails,
    other: { count: other[0].n, amount: Number(other[0].amount) },
    leads: leads[0].leads, appointments: funnel(facts).appointments, deals: leads[0].deals, dealValue: Number(leads[0].deal_value),
  });
}
