/**
 * DSH-03 / DSH-05 background work, every minute (DASHBOARD_JOB_MS):
 *   - notification deliveries that are due (email / WhatsApp / SMS / push, digests)
 *   - scheduled briefings: each account whose briefing time has come today gets it once
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { emailService } from "../services/email-service";
import { getOrCreateWorkspace, getWorkspaceSettings } from "../services/workspace";
import { importPlugin } from "../utils/plugin-import";
import { storage } from "../storage";
import { runNotificationDeliveries, getNotificationSettings } from "../notifications/delivery";
import { briefing } from "./briefing";
import { briefingText, isBriefingDue, normalizeBriefingSchedule, DEFAULT_BRIEFING_SCHEDULE, type BriefingSchedule } from "@shared/briefing";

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

async function appName() {
  try {
    return String((await storage.getGlobalSetting("app_name"))?.value ?? "") || "Your business";
  } catch {
    return "Your business";
  }
}

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

/** Sends the briefing on the schedule's channels. Returns the channels it reached. */
export async function sendBriefing(userId: string, schedule?: BriefingSchedule) {
  const s = schedule ?? (await getBriefingSchedule(userId));
  const [b, name, alerts, user] = await Promise.all([
    briefing(userId), appName(), getNotificationSettings(userId),
    utcQuery(pool, `SELECT u.email, w.approval_whatsapp FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]).then((r) => r.rows[0]),
  ]);
  const text = briefingText(b, name);
  const reached: string[] = [];
  const errors: string[] = [];
  if (s.channels.email) {
    const to = alerts.alertEmail || user?.email;
    if (!to) errors.push("Email: no address (add one in Settings → Notifications)");
    else {
      const res = await emailService.sendEmail(to, `Your briefing for ${b.date}`,
        `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto"><pre style="font-family:inherit;white-space:pre-wrap;line-height:1.5">${esc(text)}</pre></div>`,
        undefined, { text });
      if (res.success) reached.push("email"); else errors.push(`Email: ${res.error ?? "not sent"}`);
    }
  }
  if (s.channels.whatsapp) {
    const to = alerts.alertPhone || user?.approval_whatsapp;
    if (!to) errors.push("WhatsApp: no number (add one in Settings → Notifications)");
    else {
      try {
        const { metaWhatsAppService } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts");
        await metaWhatsAppService.sendText(userId, to, text.slice(0, 4000));
        reached.push("whatsapp");
      } catch (e: any) {
        errors.push(`WhatsApp: ${e?.message ?? e}`);
      }
    }
  }
  return { reached, errors, date: b.date };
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
