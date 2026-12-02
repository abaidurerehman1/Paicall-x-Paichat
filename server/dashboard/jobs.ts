/**
 * DSH-03 / DSH-05 background work, every minute (DASHBOARD_JOB_MS):
 *   - notification deliveries that are due (email / WhatsApp / SMS / push, digests)
 *   - scheduled briefings: each account whose briefing time has come today gets it once
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { emailService } from "../services/email-service";
import { getOrCreateWorkspace, getWorkspaceSettings } from "../services/workspace";
import { runNotificationDeliveries, getNotificationSettings, sendWhatsApp } from "../notifications/delivery";
import { importPlugin } from "../utils/plugin-import";
import { getEmailBrand } from "../services/email-layout";
import { briefing } from "./briefing";
import { briefingEmail } from "./briefing-email";
import {
  isBriefingDue, normalizeBriefingSchedule, DEFAULT_BRIEFING_SCHEDULE, type BriefingSchedule, type BriefingChannel, type BriefingChannelResult, type BriefingSendResult,
  type BriefingReadiness,
} from "@shared/briefing";

export async function getBriefingSchedule(userId: string): Promise<BriefingSchedule> {
  const { rows } = await utcQuery(pool, `SELECT briefing_settings FROM workspaces WHERE user_id = $1`, [userId]);
  try {
    return normalizeBriefingSchedule(rows[0]?.briefing_settings ?? {});
  } catch {
    return DEFAULT_BRIEFING_SCHEDULE;
  }
}

export async function saveBriefingSchedule(userId: string, raw: unknown) {
  const next = normalizeBriefingSchedule(raw, await getBriefingSchedule(userId));
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET briefing_settings = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(next)]);
  return next;
}

const CHANNEL_LABEL: Record<BriefingChannel, string> = { email: "Email", whatsapp: "WhatsApp" };
const NO_EMAIL_ADDRESS = "no email address on your profile (add one in Settings → Notifications)";
const NO_WHATSAPP_NUMBER = "no WhatsApp number on your profile (add one in Settings → Notifications)";

/** Where the briefing goes on each channel: the alert email / phone, else the account email / approvals WhatsApp. */
async function briefingRecipients(userId: string) {
  const [alerts, user] = await Promise.all([
    getNotificationSettings(userId),
    utcQuery(pool, `SELECT u.email, w.approval_whatsapp FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]).then((r) => r.rows[0]),
  ]);
  return { email: alerts.alertEmail || user?.email || null, whatsapp: alerts.alertPhone || user?.approval_whatsapp || null };
}

/**
 * Whether each channel can send now, checked before sending so the screen can ask "continue with email only?"
 * instead of reporting a failure afterwards. WhatsApp needs a number and a connected WhatsApp Business account.
 */
export async function briefingReadiness(userId: string): Promise<BriefingReadiness> {
  const to = await briefingRecipients(userId);
  let whatsappReason: string | null = to.whatsapp ? null : NO_WHATSAPP_NUMBER;
  if (!whatsappReason) {
    const { metaWhatsAppService } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts").catch(() => ({ metaWhatsAppService: null }));
    const wa = typeof metaWhatsAppService?.getSettings === "function" ? await metaWhatsAppService.getSettings(userId) : null;
    if (!wa?.isActive || !wa.phoneNumberId || !wa.hasAccessToken) whatsappReason = "WhatsApp is not connected (Settings → Messaging)";
  }
  return {
    email: { ready: Boolean(to.email), reason: to.email ? null : NO_EMAIL_ADDRESS },
    whatsapp: { ready: !whatsappReason, reason: whatsappReason },
  };
}

/** Runs one channel's send; whatever goes wrong becomes that channel's reason (never the other channel's). */
async function sendOn(channel: BriefingChannel, to: string | null | undefined, missing: string, send: (to: string) => Promise<void>): Promise<BriefingChannelResult> {
  const label = CHANNEL_LABEL[channel];
  if (!to) return { sent: false, to: null, message: `${label}: not sent — ${missing}` };
  try {
    await send(to);
    return { sent: true, to, message: `${label}: sent to ${to}` };
  } catch (e: any) {
    const reason = String(e?.message ?? e ?? "not sent").replace(new RegExp(`^${label}:\\s*`, "i"), "");
    return { sent: false, to, message: `${label}: not sent — ${reason}` };
  }
}

/**
 * Sends the briefing on the schedule's channels. `channels` says per chosen channel what happened;
 * `reached` (channels sent) and `errors` (the failed channels' messages) are kept for older callers.
 */
export async function sendBriefing(userId: string, schedule?: BriefingSchedule): Promise<BriefingSendResult> {
  const s = schedule ?? (await getBriefingSchedule(userId));
  const [b, brand, to] = await Promise.all([briefing(userId), getEmailBrand(), briefingRecipients(userId)]);
  const { html, text } = briefingEmail(b, brand);
  const channels: BriefingSendResult["channels"] = {};
  if (s.channels.email) {
    channels.email = await sendOn("email", to.email, NO_EMAIL_ADDRESS, async (address) => {
      const res = await emailService.sendEmail(address, `Your briefing for ${b.date}`, html, undefined, { text });
      if (!res.success) throw new Error(res.error ?? "the email service did not accept it");
    });
  }
  if (s.channels.whatsapp) {
    channels.whatsapp = await sendOn("whatsapp", to.whatsapp, NO_WHATSAPP_NUMBER,
      (number) => sendWhatsApp(userId, number, { title: `Your briefing for ${b.date}`, message: text, link: "/app/briefing" }, 4000));
  }
  const results = Object.entries(channels) as Array<[BriefingChannel, BriefingChannelResult]>;
  return {
    reached: results.filter(([, r]) => r.sent).map(([c]) => c),
    errors: results.filter(([, r]) => !r.sent).map(([, r]) => r.message),
    channels,
    date: b.date,
  };
}

/** Accounts whose briefing is due now get it (once per local day, marked before sending so it never repeats). */
export async function runScheduledBriefings(now = new Date()) {
  const { rows } = await utcQuery(pool,
    `SELECT user_id, briefing_settings, briefing_last_sent_on FROM workspaces WHERE (briefing_settings->>'enabled')::boolean IS TRUE`);
  let sent = 0;
  for (const r of rows) {
    try {
      const s = normalizeBriefingSchedule(r.briefing_settings);
      const tz = (await getWorkspaceSettings(r.user_id)).timezone || "UTC";
      const due = isBriefingDue(now, tz, s, r.briefing_last_sent_on);
      if (!due.due) continue;
      const claimed = await utcQuery(pool,
        `UPDATE workspaces SET briefing_last_sent_on = $2 WHERE user_id = $1 AND briefing_last_sent_on IS DISTINCT FROM $2 RETURNING 1`, [r.user_id, due.date]);
      if (!claimed.rowCount) continue; // another server took it
      const out = await sendBriefing(r.user_id, s);
      if (out.errors.length) console.warn(`[Briefing] ${r.user_id}: ${out.errors.join("; ")}`);
      if (out.reached.length) sent++;
    } catch (e) {
      console.error("[Briefing] scheduled briefing failed:", e);
    }
  }
  return { sent };
}

let started = false;
export function startDashboardJobs() {
  if (started) return;
  started = true;
  const every = Math.max(Number(process.env.DASHBOARD_JOB_MS) || 60_000, 1000);
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runNotificationDeliveries();
      await runScheduledBriefings();
    } catch (e) {
      console.error("[Dashboard jobs]", e);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, Math.min(every, 15_000)).unref?.();
  setInterval(tick, every).unref?.();
}
