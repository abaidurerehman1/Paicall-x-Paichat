/**
 * CHT-01: per-message cost metering. Meta puts pricing on delivery statuses
 * ({ billable, pricing_model, category }); each billable message is recorded once with its cost
 * from the rate card (config.ts, WHATSAPP_RATES). Billing reads the monthly summary.
 */
import { pool } from "../db";
import { NotificationService } from "../services/notification-service";
import { whatsappRates } from "./config";

export async function recordStatus(userId: string, status: any) {
  const p = status?.pricing;
  if (!status?.id || !p) return;
  const category = String(p.category ?? "unknown").toLowerCase();
  const billable = p.billable !== false;
  const cost = billable ? whatsappRates()[category] ?? 0 : 0;
  await pool.query(
    `INSERT INTO whatsapp_message_usage (user_id, meta_message_id, category, pricing_model, billable, cost)
     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (meta_message_id) DO NOTHING`,
    [userId, String(status.id), category, p.pricing_model ?? null, billable, cost],
  );
  // IND-06: billable WhatsApp messages count against the plan.
  if (billable) {
    const { recordUsage } = await import("../usage/service");
    await recordUsage(userId, "whatsapp_message", 1, { ref: `wa:${status.id}`, meta: { category } });
  }
}

/** Messages and cost by category for a calendar month (UTC), e.g. "2026-11". */
export async function usageSummary(userId: string, month?: string) {
  const m = /^\d{4}-\d{2}$/.test(month ?? "") ? month! : new Date().toISOString().slice(0, 7);
  const { rows } = await pool.query(
    `SELECT category, count(*)::int AS messages, count(*) FILTER (WHERE billable)::int AS billable, coalesce(sum(cost), 0)::float AS cost
     FROM whatsapp_message_usage
     WHERE user_id = $1 AND created_at >= ($2 || '-01')::date AND created_at < (($2 || '-01')::date + interval '1 month')
     GROUP BY category ORDER BY category`,
    [userId, m],
  );
  return {
    month: m,
    currency: "USD",
    byCategory: rows,
    total: { messages: rows.reduce((a, r) => a + r.messages, 0), cost: Math.round(rows.reduce((a, r) => a + r.cost, 0) * 100000) / 100000 },
  };
}

/** Quality drops (FLAGGED / DOWNGRADE) limit how many people the number may message: tell the owner. */
export async function onQuality(userId: string, e: { event: string | null; currentLimit: string | null; display: string | null }) {
  const event = String(e.event ?? "").toUpperCase();
  if (!["FLAGGED", "DOWNGRADE"].includes(event)) return;
  await NotificationService.create({
    userId, type: "whatsapp_quality", priority: 2, link: "/app/settings?tab=messaging",
    title: event === "FLAGGED" ? "WhatsApp number quality is low" : "WhatsApp messaging limit lowered",
    message: `${e.display ?? "Your number"}: ${event.toLowerCase()}${e.currentLimit ? ` (limit ${e.currentLimit})` : ""}. Reduce marketing messages and check for blocks or reports.`,
  });
}

export async function onTemplateStatus(userId: string, e: { name: string | null; status: string | null; reason: string | null }) {
  const status = String(e.status ?? "").toUpperCase();
  if (!["APPROVED", "REJECTED", "PAUSED", "DISABLED"].includes(status)) return;
  await NotificationService.create({
    userId, type: "whatsapp_template", link: "/app/settings?tab=messaging",
    title: `WhatsApp template ${status.toLowerCase()}: ${e.name ?? ""}`.slice(0, 200),
    message: status === "APPROVED" ? "It can be used now." : `Reason: ${e.reason ?? "not given"}`,
  });
}
