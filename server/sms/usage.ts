/**
 * CHT-02: SMS metering per workspace — each message sent or received once, with its segments and cost from the
 * rate card (SMS_RATES, USD per segment by destination prefix; see shared/sms.ts). Billing reads the monthly summary.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { parseRateCard, smsRate, smsSegments } from "@shared/sms";

export async function meterSms(userId: string, m: {
  direction: "inbound" | "outbound"; provider: string; providerMessageId: string; ourNumber: string; otherNumber: string; body: string; category?: string | null;
}) {
  const { encoding, segments } = smsSegments(m.body);
  const rate = smsRate(parseRateCard(process.env.SMS_RATES), m.otherNumber)[m.direction];
  await utcQuery(pool,
    `INSERT INTO sms_usage (user_id, direction, provider, provider_message_id, our_number, other_number, segments, encoding, unit_cost, cost, category)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (provider, provider_message_id) DO NOTHING`,
    [userId, m.direction, m.provider, m.providerMessageId, m.ourNumber, m.otherNumber, segments, encoding, rate, Math.round(rate * segments * 100000) / 100000, m.category ?? null]);
  // IND-06: sent segments count against the plan (received ones don't).
  if (m.direction === "outbound") {
    const { recordUsage } = await import("../usage/service");
    await recordUsage(userId, "sms_segment", segments, { ref: `sms:${m.provider}:${m.providerMessageId}`, meta: { category: m.category ?? null } });
  }
  return { segments, encoding, cost: rate * segments };
}

/** Messages, segments and cost by direction for a calendar month (UTC), e.g. "2026-11". */
export async function smsUsageSummary(userId: string, month?: string) {
  const m = /^\d{4}-\d{2}$/.test(month ?? "") ? month! : new Date().toISOString().slice(0, 7);
  const { rows } = await utcQuery(pool,
    `SELECT direction, count(*)::int AS messages, coalesce(sum(segments), 0)::int AS segments, coalesce(sum(cost), 0)::float AS cost
     FROM sms_usage WHERE user_id = $1 AND created_at >= ($2 || '-01')::date AND created_at < (($2 || '-01')::date + interval '1 month')
     GROUP BY direction ORDER BY direction`, [userId, m]);
  const round = (n: number) => Math.round(n * 100000) / 100000;
  return {
    month: m,
    currency: "USD",
    byDirection: rows.map((r) => ({ ...r, cost: round(r.cost) })),
    total: {
      messages: rows.reduce((a, r) => a + r.messages, 0),
      segments: rows.reduce((a, r) => a + r.segments, 0),
      cost: round(rows.reduce((a, r) => a + r.cost, 0)),
    },
  };
}
