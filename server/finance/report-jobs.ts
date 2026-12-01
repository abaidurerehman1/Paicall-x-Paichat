/**
 * FIN-04 / HHO-17: monthly emails, once per month each (finance_scheduled_sends), for the month
 * that just ended in the account's time zone — caught up later in the month if the server was down:
 *   report            the report (grouped as chosen) as an Excel file, to the recipients set on the
 *                     Reports page (workspaces.finance_report_schedule)
 *   owner_statement   each owner who asked for it (statement_email) gets their statement PDF
 * Checked every hour, with the FIN-05 anomaly checks (server/finance/checks.ts).
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { emailService } from "../services/email-service";
import { getEmailBrand, heading, keyValues, paragraph, renderEmail } from "../services/email-layout";
import { getOrCreateWorkspace, getWorkspaceSettings, isModuleEnabled } from "../services/workspace";
import { REPORT_DIMENSIONS, aggregate, categoryLabel, monthRange } from "@shared/finance-reports";
import { reportEntries } from "./reports";
import { reportSheets, toXlsx } from "./export";
import { ownerStatement, statementPdf } from "../holiday-homes/owner-statements";
import { runAllChecks } from "./checks";

export const scheduleInput = z.object({
  enabled: z.boolean(),
  recipients: z.array(z.string().trim().email().max(200)).max(10),
  groupBy: z.array(z.enum(REPORT_DIMENSIONS)).min(1).max(3).default(["property", "month"]),
}).refine((s) => !s.enabled || s.recipients.length > 0, { message: "Add at least one email address", path: ["recipients"] });
export type ReportSchedule = z.infer<typeof scheduleInput>;
const DEFAULT_SCHEDULE: ReportSchedule = { enabled: false, recipients: [], groupBy: ["property", "month"] };

export async function getReportSchedule(userId: string): Promise<ReportSchedule> {
  const { rows } = await utcQuery(pool, `SELECT finance_report_schedule FROM workspaces WHERE user_id = $1`, [userId]);
  const parsed = scheduleInput.safeParse({ ...DEFAULT_SCHEDULE, ...(rows[0]?.finance_report_schedule ?? {}) });
  return parsed.success ? parsed.data : DEFAULT_SCHEDULE;
}

export async function saveReportSchedule(userId: string, raw: unknown) {
  const s = scheduleInput.parse(raw);
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET finance_report_schedule = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(s)]);
  return s;
}

/** The month before this one in the zone, "YYYY-MM". */
export function lastMonth(zone: string, now = new Date()) {
  const [y, m] = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit" }).format(now).split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** Claims the send (once per kind / ref / month); false if it was already made. */
async function claim(userId: string, kind: string, ref: string, period: string) {
  const { rowCount } = await utcQuery(pool,
    `INSERT INTO finance_scheduled_sends (user_id, kind, ref, period) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [userId, kind, ref, period]);
  return rowCount === 1;
}
const done = (userId: string, kind: string, ref: string, period: string, result: string) =>
  utcQuery(pool, `UPDATE finance_scheduled_sends SET result = $5 WHERE user_id = $1 AND kind = $2 AND ref = $3 AND period = $4`, [userId, kind, ref, period, result.slice(0, 500)]);

export async function sendMonthlyReport(userId: string, month: string, s: ReportSchedule) {
  const { from, to } = monthRange(month);
  const entries = await reportEntries(userId, { from, to });
  const r = { from, to, groupBy: s.groupBy, ...aggregate(entries, s.groupBy, categoryLabel) };
  const file = await toXlsx(reportSheets(r, entries));
  const summary = r.totals.map((t) => `${t.currency}: revenue ${t.revenue}, costs ${t.cost}, profit ${t.profit}`).join("; ") || "No revenue or costs recorded.";
  const body = renderEmail(await getEmailBrand(), {
    preheader: `Your finance report for ${month} is attached.`,
    reason: "your address is on this account's monthly finance report schedule.",
    body: [
      heading(`Finance report ${month}`),
      paragraph(`Your finance report for ${month} is attached (Excel).`),
      r.totals.length
        ? keyValues(r.totals.flatMap((t): Array<[string, string]> => [
            [`Revenue (${t.currency})`, String(t.revenue)], [`Costs (${t.currency})`, String(t.cost)], [`Profit (${t.currency})`, String(t.profit)],
          ]))
        : paragraph("No revenue or costs recorded.", { muted: true }),
    ],
  });
  const results: string[] = [];
  for (const to of s.recipients) {
    const sent = await emailService.sendEmail(to, `Finance report ${month}`, body,
      [{ filename: `finance-report-${month}.xlsx`, content: file }], { text: `Your finance report for ${month} is attached. ${summary}` });
    results.push(`${to}: ${sent.success ? "sent" : sent.error}`);
  }
  return results.join("; ");
}

export async function sendOwnerStatement(userId: string, ownerId: string, month: string) {
  const s = await ownerStatement(userId, ownerId, month);
  if (!s.owner.email) return "no email";
  if (!s.sections.length) return "nothing this month";
  const pdf = await statementPdf(s);
  const lines = s.sections.map((x) => `${x.currency}: revenue ${x.revenue}, fee ${x.fee}, expenses ${x.expenseTotal}, net payout ${x.net}`).join("; ");
  const r = await emailService.sendEmail(s.owner.email, `Owner statement ${month} — ${s.business}`,
    `<p>Hi ${s.owner.name.split(" ")[0]}, your statement for ${month} is attached.</p><p>${lines}</p>`,
    [{ filename: `statement-${month}.pdf`, content: pdf }], { text: `Your statement for ${month} is attached. ${lines}` });
  return r.success ? "sent" : r.error ?? "not sent";
}

/** The hourly check. */
export async function runMonthlySends() {
  let sent = 0;
  const { rows: accounts } = await utcQuery(pool,
    `SELECT w.user_id FROM workspaces w WHERE coalesce((w.finance_report_schedule ->> 'enabled')::boolean, false)
     UNION SELECT DISTINCT o.user_id FROM property_owners o WHERE o.statement_email AND o.email IS NOT NULL`);
  for (const { user_id: userId } of accounts) {
    try {
      if (!(await isModuleEnabled(userId, "finance"))) continue;
      const month = lastMonth((await getWorkspaceSettings(userId)).timezone || "UTC");
      const schedule = await getReportSchedule(userId);
      if (schedule.enabled && (await claim(userId, "report", "", month))) {
        await done(userId, "report", "", month, await sendMonthlyReport(userId, month, schedule));
        sent++;
      }
      const { rows: owners } = await utcQuery(pool, `SELECT id FROM property_owners WHERE user_id = $1 AND statement_email AND email IS NOT NULL`, [userId]);
      for (const o of owners) {
        if (!(await claim(userId, "owner_statement", o.id, month))) continue;
        await done(userId, "owner_statement", o.id, month, await sendOwnerStatement(userId, o.id, month));
        sent++;
      }
    } catch (e: any) {
      console.error("[Finance] monthly send failed:", e?.message ?? e);
    }
  }
  return sent;
}

let timer: NodeJS.Timeout | null = null;
export function startFinanceJobs() {
  if (timer) return;
  const run = async () => {
    await runMonthlySends().then((n) => { if (n) console.log(`[Finance] ${n} monthly email(s)`); }).catch((e) => console.error("[Finance] monthly sends failed:", e?.message ?? e));
    // FIN-05: anomaly checks every hour (and the daily digest).
    await runAllChecks().then((n) => { if (n) console.log(`[Finance] ${n} new finance flag(s)`); }).catch((e) => console.error("[Finance] checks failed:", e?.message ?? e));
  };
  const every = Number(process.env.FINANCE_JOB_MS) || 3_600_000;
  setTimeout(run, Math.min(60_000, every)).unref?.();
  timer = setInterval(run, every);
  timer.unref?.();
}
