/**
 * CAL-11: the campaign report by email — daily (yesterday) or weekly (last Monday to Sunday), from 08:00 in the
 * account's time zone, once per period (campaign_report_sends; caught up later if the server was down). Every
 * campaign with calls in the period: dialed, connected, interested, appointments, credits and cost per appointment.
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { emailService } from "../services/email-service";
import { getOrCreateWorkspace, getWorkspaceSettings } from "../services/workspace";
import { button, dataTable, getEmailBrand, heading, html, htmlToText, muted, paragraph, renderEmail, stats, type EmailBrand } from "../services/email-layout";
import { costs, funnel } from "@shared/campaign-analytics";
import { callFacts } from "./service";
import { costOfCampaign } from "../campaign-costs/service";
import { duePeriod } from "./period";

export { duePeriod };

export const scheduleInput = z.object({
  enabled: z.boolean(),
  recipients: z.array(z.string().trim().email().max(200)).max(10),
  frequency: z.enum(["daily", "weekly"]).default("weekly"),
}).refine((s) => !s.enabled || s.recipients.length > 0, { message: "Add at least one email address", path: ["recipients"] });
export type CampaignReportSchedule = z.infer<typeof scheduleInput>;
const DEFAULT_SCHEDULE: CampaignReportSchedule = { enabled: false, recipients: [], frequency: "weekly" };

export async function getCampaignReportSchedule(userId: string): Promise<CampaignReportSchedule> {
  const { rows } = await utcQuery(pool, `SELECT campaign_report_schedule FROM workspaces WHERE user_id = $1`, [userId]);
  const parsed = scheduleInput.safeParse({ ...DEFAULT_SCHEDULE, ...(rows[0]?.campaign_report_schedule ?? {}) });
  return parsed.success ? parsed.data : DEFAULT_SCHEDULE;
}

export async function saveCampaignReportSchedule(userId: string, raw: unknown) {
  const s = scheduleInput.parse(raw);
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET campaign_report_schedule = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(s)]);
  return s;
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
const money = (n: number | null | undefined, currency: string | undefined) =>
  n === null || n === undefined || !currency ? "–" : new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(n);

/** The report for a period: one row per campaign with calls in it. */
export async function buildReport(userId: string, from: Date, to: Date, zone: string) {
  const { rows: cs } = await utcQuery(pool,
    `SELECT c.id, c.name FROM campaigns c WHERE c.user_id = $1 AND c.deleted_at IS NULL AND EXISTS (
       SELECT 1 FROM (SELECT campaign_id, coalesce(started_at, created_at) AS at FROM calls WHERE user_id = $1
                      UNION ALL SELECT campaign_id, coalesce(started_at, created_at) FROM plivo_calls WHERE user_id = $1
                      UNION ALL SELECT campaign_id, coalesce(started_at, created_at) FROM twilio_openai_calls WHERE user_id = $1) k
       WHERE k.campaign_id = c.id AND k.at >= $2 AND k.at < $3)
     ORDER BY c.name`, [userId, from, to]);
  const rows = [];
  for (const c of cs) {
    const facts = await callFacts(userId, [c.id], { from, to }, zone);
    const fn = funnel(facts);
    // FIN-07: total cost and cost per appointment in the account's currency.
    const money = await costOfCampaign(userId, c.id, { from, to }).catch(() => null);
    rows.push({ id: c.id as string, name: c.name as string, funnel: fn, costs: costs(facts, fn), money });
  }
  return rows;
}

export function reportHtml(rows: Awaited<ReturnType<typeof buildReport>>, label: string, brand: EmailBrand) {
  const total = (k: "dialed" | "connected" | "interested" | "appointments") => rows.reduce((a, r) => a + r.funnel[k], 0);
  const dialed = total("dialed");
  const connected = total("connected");
  return renderEmail(brand, {
    preheader: `${label}: ${dialed} dialed, ${connected} connected, ${total("appointments")} appointments.`,
    reason: "your address is on this account's campaign report schedule.",
    body: [
      heading("Campaign report"),
      paragraph(label, { muted: true }),
      stats([
        { label: "Dialed", value: dialed },
        { label: "Connected", value: connected, hint: pct(connected, dialed) },
        { label: "Interested", value: total("interested") },
        { label: "Appointments", value: total("appointments"), tone: "success" },
      ]),
      dataTable(["Campaign", "Dialed", "Connected", "Interested", "Appts", "Cost", "Credits"],
        rows.map((r) => [
          r.name, r.funnel.dialed, html`${r.funnel.connected} ${muted(pct(r.funnel.connected, r.funnel.dialed))}`, r.funnel.interested, r.funnel.appointments,
          html`${money(r.money?.total, r.money?.currency)}<br>${muted(`${money(r.money?.perAppointment, r.money?.currency)} / appt`)}`, r.costs.credits,
        ]),
        { empty: "No campaign calls in this period." }),
      button("Open the campaigns", `${brand.baseUrl ?? ""}/app/campaigns`),
    ],
  });
}

export async function sendReport(userId: string, s: CampaignReportSchedule, period: { from: Date; to: Date; label: string }, zone: string) {
  const rows = await buildReport(userId, period.from, period.to, zone);
  const subject = `Campaign report: ${period.label}`;
  const body = reportHtml(rows, period.label, await getEmailBrand());
  const text = htmlToText(body);
  let ok = 0;
  for (const to of s.recipients) {
    const r = await emailService.sendEmail(to, subject, body, undefined, { text }).catch((e: any) => ({ success: false, error: String(e?.message ?? e) }));
    if (r.success) ok++;
  }
  return `${ok}/${s.recipients.length} sent, ${rows.length} campaign(s)`;
}

export async function runCampaignReports(now = new Date()) {
  let sent = 0;
  const { rows } = await utcQuery(pool, `SELECT user_id FROM workspaces WHERE coalesce((campaign_report_schedule ->> 'enabled')::boolean, false)`);
  for (const { user_id: userId } of rows) {
    try {
      const s = await getCampaignReportSchedule(userId);
      if (!s.enabled) continue;
      const zone = (await getWorkspaceSettings(userId)).timezone || "UTC";
      const p = duePeriod(s.frequency, zone, now);
      if (!p) continue;
      const claimed = await utcQuery(pool, `INSERT INTO campaign_report_sends (user_id, period) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userId, p.key]);
      if (!claimed.rowCount) continue;
      const result = await sendReport(userId, s, p, zone);
      await utcQuery(pool, `UPDATE campaign_report_sends SET result = $3 WHERE user_id = $1 AND period = $2`, [userId, p.key, result]);
      sent++;
    } catch (e: any) {
      console.error("[Campaign report]", e?.message ?? e);
    }
  }
  return sent;
}

let timer: NodeJS.Timeout | null = null;
export function startCampaignReportJob() {
  if (timer) return;
  const every = Number(process.env.CAMPAIGN_REPORT_JOB_MS) || 900_000;
  const run = () => runCampaignReports().catch((e) => console.error("[Campaign report]", e?.message ?? e));
  setTimeout(run, Math.min(60_000, every)).unref?.();
  timer = setInterval(run, every);
  timer.unref?.();
}
