/**
 * DSH-05: notifications on the channels the account chose (Settings → Notifications).
 *
 *   NotificationService.create() → routeNotification(): the bell (unless switched off for the type) and one
 *   notification_deliveries row per extra channel, due now, after quiet hours, or at the digest time.
 *   runNotificationDeliveries() (every minute) sends what is due: email, WhatsApp (the approvals / alert
 *   number), SMS (the Staff → Dispatch SMS number) and push (dashboard browsers that turned it on).
 *   Due digest rows of one account go out as one email.
 *
 * Every channel is best effort: a failure is retried twice, then kept as failed with the reason (never
 * blocks the notification itself). Critical alerts skip quiet hours (shared/notifications.ts).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { emailService } from "../services/email-service";
import { getOrCreateWorkspace, getWorkspaceSettings } from "../services/workspace";
import { importPlugin } from "../utils/plugin-import";
import { getDomain } from "../utils/domain";
import { getTwilioClientForPhoneNumberId } from "../services/twilio-connector";
import { getDispatchSettings } from "../staff/settings";
import { pushToAccount } from "../staff/push";
import {
  CRITICAL_PRIORITY, normalizeNotificationSettings, defaultNotificationSettings, planDeliveries, preferenceFor, notificationType,
  type ExternalChannel, type NotificationSettings,
} from "@shared/notifications";

const MAX_ATTEMPTS = 3;
const BATCH = 50;

export async function getNotificationSettings(userId: string): Promise<NotificationSettings> {
  const { rows } = await utcQuery(pool, `SELECT notification_settings FROM workspaces WHERE user_id = $1`, [userId]);
  try {
    return normalizeNotificationSettings(rows[0]?.notification_settings ?? {});
  } catch {
    return defaultNotificationSettings(); // stored values are validated on save; never fail a notification on them
  }
}

export async function saveNotificationSettings(userId: string, raw: unknown) {
  const next = normalizeNotificationSettings(raw, await getNotificationSettings(userId));
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET notification_settings = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(next)]);
  return next;
}

export interface RoutedNotification {
  userId: string;
  type: string;
  title: string;
  message: string;
  link?: string | null;
  priority?: number;
}

/** Queues the extra channels and says whether the bell shows it. Never throws. */
export async function routeNotification(n: RoutedNotification): Promise<{ inApp: boolean }> {
  try {
    const [settings, ws] = await Promise.all([getNotificationSettings(n.userId), getWorkspaceSettings(n.userId)]);
    const pref = preferenceFor(settings, n.type);
    const priority = n.priority ?? 0;
    const critical = pref.critical || priority >= CRITICAL_PRIORITY;
    const plan = planDeliveries({ pref, priority, now: new Date(), zone: ws.timezone || "UTC", settings });
    for (const d of plan) {
      await utcQuery(pool,
        `INSERT INTO notification_deliveries (user_id, type, title, message, link, channel, digest, critical, send_after)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [n.userId, n.type, n.title.slice(0, 200), n.message.slice(0, 1000), n.link ?? null, d.channel, d.digest, critical, d.sendAfter]);
    }
    // A critical alert always reaches the bell, whatever the type's setting.
    return { inApp: pref.inApp || critical };
  } catch (e) {
    console.error("[Notifications] routing failed (bell only):", e);
    return { inApp: true };
  }
}

// ── Sending ──────────────────────────────────────────────────────────────────────────

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const absolute = (link: string | null) => (link ? (/^https?:\/\//.test(link) ? link : `${getDomain().replace(/\/+$/, "")}${link.startsWith("/") ? "" : "/"}${link}`) : null);

type Row = { id: string; user_id: string; type: string; title: string; message: string; link: string | null; channel: ExternalChannel; attempts: number };

async function recipients(userId: string) {
  const settings = await getNotificationSettings(userId);
  const { rows } = await utcQuery(pool,
    `SELECT u.email, w.approval_whatsapp FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]);
  return { email: settings.alertEmail || rows[0]?.email || null, phone: settings.alertPhone || rows[0]?.approval_whatsapp || null };
}

class SkipError extends Error {}

async function sendEmail(to: string | null, subject: string, items: Row[]) {
  if (!to) throw new SkipError("No email address for alerts");
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:auto">
      ${items.map((r) => {
        const link = absolute(r.link);
        return `<div style="margin:0 0 16px">
          <p style="margin:0 0 4px;font-weight:bold">${esc(r.title)}</p>
          <p style="margin:0 0 4px;white-space:pre-wrap">${esc(r.message)}</p>
          ${link ? `<a href="${esc(link)}" style="color:#4f46e5">Open</a>` : ""}
        </div>`;
      }).join("")}
      <p style="color:#666;font-size:12px">Change what you receive in Settings → Notifications.</p>
    </div>`;
  const text = items.map((r) => [r.title, r.message, absolute(r.link)].filter(Boolean).join("\n")).join("\n\n");
  const res = await emailService.sendEmail(to, subject, html, undefined, { text });
  if (!res.success) throw new Error(res.error ?? "Email not sent");
}

async function sendWhatsApp(userId: string, to: string | null, r: Row) {
  if (!to) throw new SkipError("No WhatsApp number for alerts");
  const { metaWhatsAppService } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts");
  if (typeof metaWhatsAppService?.sendText !== "function") throw new SkipError("WhatsApp is not connected");
  const link = absolute(r.link);
  await metaWhatsAppService.sendText(userId, to, `${r.title}\n\n${r.message}${link ? `\n\n${link}` : ""}`.slice(0, 1500));
}

async function sendSms(userId: string, to: string | null, r: Row) {
  if (!to) throw new SkipError("No phone number for alerts");
  const settings = await getDispatchSettings(userId);
  if (!settings.smsFromPhoneNumberId) throw new SkipError("No SMS number is set (Staff → Dispatch)");
  const { rows } = await utcQuery(pool, `SELECT id, phone_number FROM phone_numbers WHERE id = $1 AND user_id = $2`, [settings.smsFromPhoneNumberId, userId]);
  if (!rows[0]) throw new SkipError("The SMS number is no longer in this account");
  const client = await getTwilioClientForPhoneNumberId(rows[0].id);
  if (!client) throw new SkipError("Twilio is not set up for the SMS number");
  const link = absolute(r.link);
  await client.messages.create({ from: rows[0].phone_number, to, body: `${r.title}: ${r.message}${link ? ` ${link}` : ""}`.slice(0, 600) });
}

async function sendPush(userId: string, r: Row) {
  const sent = await pushToAccount(userId, { title: r.title, body: r.message.slice(0, 300), url: r.link || "/app", tag: `n-${r.id}` });
  if (!sent) throw new SkipError("No browser has push notifications turned on");
}

async function finish(ids: string[], outcome: { ok: true } | { ok: false; error: string; skip: boolean }) {
  if (outcome.ok) {
    await utcQuery(pool, `UPDATE notification_deliveries SET status = 'sent', sent_at = (now() AT TIME ZONE 'UTC'), attempts = attempts + 1, error = NULL WHERE id = ANY($1::varchar[])`, [ids]);
    return;
  }
  // Skipped (nothing to send to) is final; other errors retry a little later, then fail.
  await utcQuery(pool,
    `UPDATE notification_deliveries SET attempts = attempts + 1, error = $2,
       status = CASE WHEN $3 OR attempts + 1 >= ${MAX_ATTEMPTS} THEN (CASE WHEN $3 THEN 'skipped' ELSE 'failed' END) ELSE 'pending' END,
       send_after = (now() AT TIME ZONE 'UTC') + make_interval(mins => 5 * (attempts + 1))
     WHERE id = ANY($1::varchar[])`,
    [ids, outcome.error.slice(0, 500), outcome.skip]);
}

const failure = (e: any) => ({ ok: false as const, error: String(e?.message ?? e), skip: e instanceof SkipError });

/** Sends what is due. Safe to run on several servers (rows are claimed with SKIP LOCKED). */
export async function runNotificationDeliveries(): Promise<{ sent: number; failed: number }> {
  let sent = 0;
  let failed = 0;
  const client = await pool.connect();
  let rows: Row[] = [];
  try {
    await client.query("BEGIN");
    // Claim: push the due rows' send_after forward so a second server does not pick them up meanwhile.
    const claimed = await client.query(
      `UPDATE notification_deliveries SET send_after = (now() AT TIME ZONE 'UTC') + interval '10 minutes'
       WHERE id IN (SELECT id FROM notification_deliveries WHERE status = 'pending' AND send_after <= (now() AT TIME ZONE 'UTC')
                    ORDER BY critical DESC, send_after LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
       RETURNING id, user_id, type, title, message, link, channel, digest, attempts`);
    await client.query("COMMIT");
    rows = claimed.rows;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }

  // Digest rows: one email per account.
  const digests = new Map<string, Row[]>();
  for (const r of rows as Array<Row & { digest: boolean }>) if (r.digest) digests.set(r.user_id, [...(digests.get(r.user_id) ?? []), r]);
  for (const [userId, items] of digests) {
    try {
      const to = (await recipients(userId)).email;
      await sendEmail(to, `Your notifications digest (${items.length})`, items);
      await finish(items.map((i) => i.id), { ok: true });
      sent += items.length;
    } catch (e) {
      await finish(items.map((i) => i.id), failure(e));
      failed += items.length;
    }
  }

  for (const r of rows as Array<Row & { digest: boolean }>) {
    if (r.digest) continue;
    try {
      const to = await recipients(r.user_id);
      if (r.channel === "email") await sendEmail(to.email, r.title.slice(0, 120), [r]);
      else if (r.channel === "whatsapp") await sendWhatsApp(r.user_id, to.phone, r);
      else if (r.channel === "sms") await sendSms(r.user_id, to.phone, r);
      else await sendPush(r.user_id, r);
      await finish([r.id], { ok: true });
      sent++;
    } catch (e) {
      await finish([r.id], failure(e));
      failed++;
    }
  }
  return { sent, failed };
}

/** Recent deliveries, for the settings page ("what was sent, and why not"). */
export async function recentDeliveries(userId: string, limit = 30) {
  const { rows } = await utcQuery(pool,
    `SELECT id, type, title, channel, digest, critical, status, error, send_after, sent_at, created_at
     FROM notification_deliveries WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`, [userId, Math.min(Math.max(limit, 1), 100)]);
  return rows.map((r) => ({
    id: r.id, type: r.type, typeLabel: notificationType(r.type).label, title: r.title, channel: r.channel, digest: r.digest, critical: r.critical,
    status: r.status, error: r.error, sendAfter: r.send_after, sentAt: r.sent_at, createdAt: r.created_at,
  }));
}

/** Dashboard browsers (owner or a team member) that turned push on. */
export async function savePushSubscription(userId: string, memberId: string | null, raw: any) {
  const endpoint = String(raw?.endpoint ?? "");
  const p256dh = String(raw?.keys?.p256dh ?? "");
  const auth = String(raw?.keys?.auth ?? "");
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth) throw Object.assign(new Error("Not a push subscription"), { status: 400 });
  await utcQuery(pool,
    `INSERT INTO user_push_subscriptions (user_id, member_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, member_id = EXCLUDED.member_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
    [userId, memberId, endpoint, p256dh, auth]);
}

export async function removePushSubscription(userId: string, endpoint: string) {
  await utcQuery(pool, `DELETE FROM user_push_subscriptions WHERE user_id = $1 AND endpoint = $2`, [userId, endpoint]);
}

export async function pushSubscriptionCount(userId: string) {
  const { rows } = await utcQuery(pool, `SELECT count(*)::int AS n FROM user_push_subscriptions WHERE user_id = $1`, [userId]);
  return rows[0]?.n ?? 0;
}
