/**
 * OPS-05: push notifications to the staff app (Web Push, VAPID). The server's key pair comes from
 * WEB_PUSH_PUBLIC_KEY / WEB_PUSH_PRIVATE_KEY, else it is made once and kept in global_settings
 * (key "web_push_vapid"), so subscriptions survive restarts. Notifications are best effort: a
 * staff member always gets the task on WhatsApp / SMS as well.
 */
import webpush from "web-push";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getDomain } from "../utils/domain";

type Keys = { publicKey: string; privateKey: string };
let keys: Promise<Keys> | null = null;

async function loadKeys(): Promise<Keys> {
  if (process.env.WEB_PUSH_PUBLIC_KEY && process.env.WEB_PUSH_PRIVATE_KEY) {
    return { publicKey: process.env.WEB_PUSH_PUBLIC_KEY, privateKey: process.env.WEB_PUSH_PRIVATE_KEY };
  }
  const { rows } = await utcQuery(pool, `SELECT value FROM global_settings WHERE key = 'web_push_vapid'`);
  if (rows[0]?.value?.publicKey) return rows[0].value as Keys;
  const fresh = webpush.generateVAPIDKeys();
  // Two servers starting together: the first insert wins and both use it.
  await utcQuery(pool, `INSERT INTO global_settings (key, value) VALUES ('web_push_vapid', $1::jsonb) ON CONFLICT (key) DO NOTHING`, [JSON.stringify(fresh)]);
  const { rows: again } = await utcQuery(pool, `SELECT value FROM global_settings WHERE key = 'web_push_vapid'`);
  return again[0].value as Keys;
}

export async function vapidPublicKey() {
  keys ??= loadKeys();
  return (await keys).publicKey;
}

export async function saveSubscription(userId: string, staffId: string, raw: any) {
  const endpoint = String(raw?.endpoint ?? "");
  const p256dh = String(raw?.keys?.p256dh ?? "");
  const auth = String(raw?.keys?.auth ?? "");
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth) throw Object.assign(new Error("Not a push subscription"), { status: 400 });
  await utcQuery(pool,
    `INSERT INTO staff_push_subscriptions (user_id, staff_id, endpoint, p256dh, auth) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, staff_id = EXCLUDED.staff_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
    [userId, staffId, endpoint, p256dh, auth]);
}

export async function removeSubscription(staffId: string, endpoint: string) {
  await utcQuery(pool, `DELETE FROM staff_push_subscriptions WHERE staff_id = $1 AND endpoint = $2`, [staffId, endpoint]);
}

type PushMessage = { title: string; body: string; url: string; tag?: string };

/**
 * Sends to each subscription in `table` (staff_push_subscriptions, or DSH-05's user_push_subscriptions);
 * drops subscriptions the push service says are gone.
 */
async function sendToSubscriptions(table: "staff_push_subscriptions" | "user_push_subscriptions", rows: Array<{ id: string; endpoint: string; p256dh: string; auth: string }>, message: PushMessage) {
  if (!rows.length) return 0;
  const k = await (keys ??= loadKeys());
  const subject = getDomain().startsWith("https://") ? getDomain() : "mailto:support@paicall.local";
  let sent = 0;
  for (const s of rows) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(message),
        { vapidDetails: { subject, publicKey: k.publicKey, privateKey: k.privateKey }, TTL: 6 * 3600, urgency: "high" });
      await utcQuery(pool, `UPDATE ${table} SET last_success_at = now() WHERE id = $1`, [s.id]);
      sent++;
    } catch (e: any) {
      if (e?.statusCode === 404 || e?.statusCode === 410) await utcQuery(pool, `DELETE FROM ${table} WHERE id = $1`, [s.id]);
      else console.warn("[Push] not sent:", e?.statusCode ?? "", e?.message ?? e);
    }
  }
  return sent;
}

/** Sends to every phone / browser the staff member subscribed. */
export async function pushToStaff(staffId: string, message: PushMessage) {
  const { rows } = await utcQuery(pool, `SELECT id, endpoint, p256dh, auth FROM staff_push_subscriptions WHERE staff_id = $1`, [staffId]);
  return sendToSubscriptions("staff_push_subscriptions", rows, message);
}

/** INB-08: to one person's dashboard browsers ("" = the owner, else the team member id). */
export async function pushToPerson(userId: string, memberKey: string, message: PushMessage) {
  const { rows } = await utcQuery(pool, `SELECT id, endpoint, p256dh, auth FROM user_push_subscriptions WHERE user_id = $1 AND coalesce(member_id, '') = $2`, [userId, memberKey]);
  return sendToSubscriptions("user_push_subscriptions", rows, message);
}

/** DSH-05: to every dashboard browser of the account (owner and team members) that turned push on. */
export async function pushToAccount(userId: string, message: PushMessage) {
  const { rows } = await utcQuery(pool, `SELECT id, endpoint, p256dh, auth FROM user_push_subscriptions WHERE user_id = $1`, [userId]);
  return sendToSubscriptions("user_push_subscriptions", rows, message);
}
