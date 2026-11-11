/**
 * CMP-07: sending limits, content checks and abuse protection for marketing messages (email, SMS, WhatsApp).
 *
 *   Caps         marketing messages per workspace per hour and per day, from the plan (plans.max_messages_per_hour
 *                / _per_day; null = PLATFORM_MESSAGE_CAPS). Counted atomically (messaging_quota_usage). A message
 *                over the cap is not dropped: the channel answers "deferred" with the next window, and the
 *                automation run waits and sends it then. Email also keeps the per-domain throttle and warm-up (CMP-01).
 *   Content      banned words (the platform's list, admin → moderation) and a spam score, checked before an
 *                automation goes live and before a campaign launches: banned words or a high score block.
 *   Reputation   every 5 minutes, each live automation's emails of the last 7 days: bounce rate > 5% or complaints
 *                > 0.3% (40+ emails) pause it, alert the owner and put it in the admins' review queue; it can't
 *                resume until an admin clears it.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { NotificationService } from "../services/notification-service";
import {
  checkContent, nextWindow, PLATFORM_MESSAGE_CAPS, shouldPause, type ContentVerdict,
} from "@shared/messaging-limits";

export class LimitsError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// ── Caps ─────────────────────────────────────────────────────────────────────────────

export async function messagingCaps(userId: string): Promise<{ perHour: number; perDay: number }> {
  const { rows } = await utcQuery(pool, 
    `SELECT p.max_messages_per_hour, p.max_messages_per_day FROM users u LEFT JOIN plans p ON p.name = coalesce(u.plan_type, 'free') WHERE u.id = $1`, [userId]);
  return {
    perHour: rows[0]?.max_messages_per_hour ?? (Number(process.env.MESSAGES_PER_HOUR) || PLATFORM_MESSAGE_CAPS.perHour),
    perDay: rows[0]?.max_messages_per_day ?? (Number(process.env.MESSAGES_PER_DAY) || PLATFORM_MESSAGE_CAPS.perDay),
  };
}

/**
 * Takes one marketing message from the workspace's hourly and daily allowance. Over a cap nothing is taken and
 * the answer says when the next window opens (the message waits for it).
 */
export async function takeMessagingQuota(userId: string, now = new Date()): Promise<{ ok: true } | { ok: false; retryAt: Date; detail: string }> {
  const caps = await messagingCaps(userId);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const windows: Array<["hour" | "day", number]> = [["hour", caps.perHour], ["day", caps.perDay]];
    for (const [w, cap] of windows) {
      const { rows } = await client.query(
        `INSERT INTO messaging_quota_usage (user_id, "window", window_start, count) VALUES ($1, $2, date_trunc($2, $3::timestamptz AT TIME ZONE 'UTC'), 1)
         ON CONFLICT (user_id, "window", window_start) DO UPDATE SET count = messaging_quota_usage.count + 1 RETURNING count`,
        [userId, w, now.toISOString()]);
      if (rows[0].count > cap) {
        await client.query("ROLLBACK");
        return { ok: false, retryAt: nextWindow(w, now), detail: `Sending limit reached (${cap.toLocaleString("en-US")} marketing messages per ${w}); queued for the next ${w}` };
      }
    }
    await client.query("COMMIT");
    return { ok: true };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Messages used and left now (for the campaign checks). */
export async function quotaStatus(userId: string, now = new Date()) {
  const caps = await messagingCaps(userId);
  const { rows } = await utcQuery(pool, 
    `SELECT "window", count FROM messaging_quota_usage WHERE user_id = $1 AND (("window" = 'hour' AND window_start = date_trunc('hour', $2::timestamptz AT TIME ZONE 'UTC'))
       OR ("window" = 'day' AND window_start = date_trunc('day', $2::timestamptz AT TIME ZONE 'UTC')))`, [userId, now.toISOString()]);
  const used = (w: string) => Number(rows.find((r) => r.window === w)?.count ?? 0);
  return { caps, usedHour: used("hour"), usedDay: used("day") };
}

// ── Content ──────────────────────────────────────────────────────────────────────────

let bannedCache: { words: string[]; at: number } | null = null;
export async function bannedWords(): Promise<string[]> {
  if (bannedCache && Date.now() - bannedCache.at < 60_000) return bannedCache.words;
  const { rows } = await utcQuery(pool, `SELECT word FROM banned_words WHERE is_active`).catch(() => ({ rows: [] as any[] }));
  bannedCache = { words: rows.map((r) => String(r.word)), at: Date.now() };
  return bannedCache.words;
}

export async function contentOf(text: string, subject = ""): Promise<ContentVerdict> {
  return checkContent(text, subject, await bannedWords());
}

/** The marketing message steps of an automation graph that would be blocked (banned words, spam score). */
export async function graphContentProblems(graph: { nodes: Array<{ id: string; type: string; data?: { label?: string; config?: any } }> }) {
  const problems: Array<{ nodeId: string; label: string; verdict: ContentVerdict }> = [];
  for (const n of graph.nodes) {
    const c = n.data?.config ?? {};
    if (c.category === "transactional") continue;
    let verdict: ContentVerdict | null = null;
    if (n.type === "send_email") verdict = await contentOf(String(c.body ?? ""), String(c.subject ?? ""));
    if (n.type === "send_sms") verdict = await contentOf(String(c.body ?? ""));
    if (n.type === "send_whatsapp" && Array.isArray(c.bodyParams)) verdict = await contentOf(c.bodyParams.join("\n"));
    if (verdict?.blocked) problems.push({ nodeId: n.id, label: n.data?.label || n.type, verdict });
  }
  return problems;
}

export const describeBlock = (v: ContentVerdict) => [
  v.banned.length ? `banned words: ${v.banned.join(", ")}` : null,
  v.spam.score >= 6 ? `looks like spam (score ${v.spam.score}/10: ${v.spam.reasons.join("; ")})` : null,
].filter(Boolean).join("; ");

// ── Reputation: auto-pause and admin review ──────────────────────────────────────────

/** Email results of an automation over the last 7 days. */
export async function emailRates(automationId: string) {
  const { rows } = await utcQuery(pool, 
    `SELECT count(*)::int AS sent, count(*) FILTER (WHERE b.status = 'bounced')::int AS bounced, count(*) FILTER (WHERE b.status = 'complained')::int AS complained
     FROM bulk_email_messages b JOIN automation_runs r ON b.reference = 'automation:' || r.id
     WHERE r.automation_id = $1 AND b.created_at > now() - interval '7 days' AND b.status NOT IN ('blocked', 'failed')`, [automationId]);
  return rows[0] as { sent: number; bounced: number; complained: number };
}

/** Pauses live automations whose emails bounce or are reported too often. Returns how many were paused. */
export async function runReputationCheck(): Promise<number> {
  const { rows: live } = await utcQuery(pool, 
    `SELECT DISTINCT a.id, a.user_id, a.name FROM automations a JOIN automation_runs r ON r.automation_id = a.id
     JOIN bulk_email_messages b ON b.reference = 'automation:' || r.id
     WHERE a.status = 'active' AND b.created_at > now() - interval '7 days'`);
  let paused = 0;
  for (const a of live) {
    const rates = await emailRates(a.id);
    const verdict = shouldPause(rates);
    if (!verdict.pause) continue;
    const { rowCount } = await utcQuery(pool, 
      `UPDATE automations SET status = 'paused', paused_reason = $2, review_status = 'needs_review', updated_at = now() WHERE id = $1 AND status = 'active'`,
      [a.id, verdict.reason]);
    if (!rowCount) continue;
    paused++;
    await utcQuery(pool, `UPDATE messaging_campaigns SET status = 'paused', updated_at = now() WHERE automation_id = $1 AND status IN ('running', 'scheduled')`, [a.id]);
    const { rows: c } = await utcQuery(pool, `SELECT id FROM messaging_campaigns WHERE automation_id = $1 LIMIT 1`, [a.id]);
    await NotificationService.create({
      userId: a.user_id, type: "campaign_paused", priority: 10,
      title: `"${a.name}" was paused automatically`,
      message: `${verdict.reason}. Sending stopped to protect your domain's reputation. Clean the list (remove bad addresses), then an admin reviews it before it can resume.`,
      link: c[0] ? `/app/messaging-campaigns/${c[0].id}` : `/app/automations/${a.id}`,
    }).catch((e) => console.error("[Messaging limits] alert failed:", e?.message ?? e));
  }
  return paused;
}

export async function reviewQueue() {
  const { rows } = await utcQuery(pool, 
    `SELECT a.id, a.name, a.user_id, a.paused_reason, a.review_status, a.updated_at, u.email AS owner_email, u.name AS owner_name,
            (SELECT c.id FROM messaging_campaigns c WHERE c.automation_id = a.id LIMIT 1) AS campaign_id
     FROM automations a JOIN users u ON u.id = a.user_id WHERE a.review_status IN ('needs_review', 'blocked') ORDER BY a.updated_at DESC LIMIT 200`);
  const out = [];
  for (const r of rows) out.push({ ...r, rates: await emailRates(r.id) });
  return out;
}

/** An admin's decision: "clear" lets the owner resume; "block" keeps it stopped. */
export async function decideReview(automationId: string, decision: unknown, note: unknown) {
  if (decision !== "clear" && decision !== "block") throw new LimitsError(400, "decision: clear or block");
  const { rows } = await utcQuery(pool, 
    `UPDATE automations SET review_status = $2, updated_at = now() WHERE id = $1 AND review_status IN ('needs_review', 'blocked') RETURNING user_id, name`,
    [automationId, decision === "clear" ? "cleared" : "blocked"]);
  if (!rows[0]) throw new LimitsError(404, "Nothing to review");
  const text = typeof note === "string" && note.trim() ? ` Note: ${note.trim().slice(0, 500)}` : "";
  await NotificationService.create({
    userId: rows[0].user_id, type: "campaign_paused",
    title: decision === "clear" ? `"${rows[0].name}" may resume` : `"${rows[0].name}" stays stopped`,
    message: (decision === "clear" ? "An admin reviewed the paused sending; you can resume it." : "An admin reviewed the paused sending and kept it stopped.") + text,
  }).catch(() => {});
  return { reviewStatus: decision === "clear" ? "cleared" : "blocked" };
}

let timer: NodeJS.Timeout | null = null;
export function startReputationJob() {
  if (timer) return;
  const every = Number(process.env.REPUTATION_JOB_MS) || 300_000;
  const run = () => runReputationCheck().then((n) => { if (n) console.log(`[Messaging limits] paused ${n} automation(s)`); }).catch((e) => console.error("[Messaging limits]", e?.message ?? e));
  setTimeout(run, Math.min(60_000, every)).unref?.();
  timer = setInterval(run, every);
  timer.unref?.();
}
