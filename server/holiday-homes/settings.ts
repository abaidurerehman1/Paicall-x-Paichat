/**
 * HHO-03: holiday-home settings (workspaces.holiday_homes). Missing keys fall back to defaults.
 *   aiGuestReplies   the chatbot that answers booking guests' messages (from the PMS inbox)
 *   shareAccessDays  how many days before check-in the AI may give door / lockbox codes
 *   issueTriage      HHO-07: spot problems in guest messages and open tickets (enabled); answer the
 *                    guest automatically with troubleshooting steps / "reported" / status updates (replyToGuest)
 *   turnoverTasks    OPS-01: a turnover-clean task for every checkout (enabled), given to `assignee`
 *                    — or, with autoAssign (OPS-02), the best available cleaner — with this checklist
 *                    (server/holiday-homes/turnovers.ts). HHO-15 / HHO-06 (server/holiday-homes/cleaning.ts):
 *                      photosRequired            photos staff must send before "Done" counts
 *                      inspection                after the clean, an inspection task (by `assignee`, else the
 *                                                best inspector, else the owner); the property is ready only then
 *                      alertBeforeCheckInMinutes the host is alerted, with a backup cleaner, if the clean is not
 *                                                done this long before the next guests arrive
 *   maintenanceSla   HHO-08: response-time limits per urgency (fix arranged / resolved, visit grace);
 *                    overdue tickets are escalated (server/holiday-homes/maintenance/sla.ts)
 *   supplierQuotes   HHO-10 / HHO-13 (server/holiday-homes/maintenance/quotes.ts, job.ts):
 *                      auto            ask the best-matching suppliers for quotes as soon as a ticket opens
 *                      suppliers       how many to ask (1–3)
 *                      replyMinutes    per urgency: when the quote round closes (one reminder half-way, if remind)
 *                      shareAccess     give the booked supplier the property's access details when nobody is staying
 *                      closeAfterHours a resolved ticket closes by itself when nobody says it is still broken
 *   concierge        HHO-05 (server/holiday-homes/concierge.ts): scheduled guest messages (each on / off,
 *                    template, local time, days), approvalMode (AI messages wait for the host's OK),
 *                    escalate (early check-in, discounts … go to the host, never promised)
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { HolidayHomesError } from "./properties";
import { DEFAULT_TURNOVER_CHECKLIST, MAX_CHECKLIST_ITEMS } from "@shared/tasks";
import { DEFAULT_MAINTENANCE_SLA, SLA_URGENCIES, type SlaUrgency } from "@shared/maintenance-sla";
import { DEFAULT_REPLY_MINUTES } from "@shared/maintenance-quotes";
import { CONCIERGE_MESSAGES, DEFAULT_CONCIERGE, type ConciergeMessage } from "@shared/concierge";

const assigneeSchema = z.object({ type: z.enum(["user", "team_member", "staff"]), id: z.string().min(1).max(64) });
const slaLimits = z.object({ scheduleMinutes: z.number().int().min(5).max(30 * 24 * 60), resolveMinutes: z.number().int().min(5).max(90 * 24 * 60) })
  .refine((l) => l.resolveMinutes >= l.scheduleMinutes, { message: "The time to resolve must be at least the time to arrange the fix" });
const replyMinutes = z.number().int().min(10).max(7 * 24 * 60);
const messageConfig = z.object({
  enabled: z.boolean(),
  template: z.string().trim().min(1).max(2000),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Times are HH:MM"),
  days: z.number().int().min(0).max(30),
});

export const holidayHomesSettingsSchema = z.object({
  aiGuestReplies: z.object({ enabled: z.boolean(), chatbotId: z.string().nullable() }),
  shareAccessDays: z.number().int().min(0).max(14),
  issueTriage: z.object({ enabled: z.boolean(), replyToGuest: z.boolean() }),
  turnoverTasks: z.object({
    enabled: z.boolean(),
    assignee: assigneeSchema.nullable(),
    autoAssign: z.boolean(),
    checklist: z.array(z.string().trim().min(1).max(300)).max(MAX_CHECKLIST_ITEMS),
    photosRequired: z.number().int().min(0).max(10),
    inspection: z.object({ required: z.boolean(), assignee: assigneeSchema.nullable() }),
    alertBeforeCheckInMinutes: z.number().int().min(0).max(24 * 60),
  }),
  maintenanceSla: z.object({
    enabled: z.boolean(),
    visitGraceMinutes: z.number().int().min(0).max(24 * 60),
    limits: z.object(Object.fromEntries(SLA_URGENCIES.map((u) => [u, slaLimits])) as Record<SlaUrgency, typeof slaLimits>),
  }),
  supplierQuotes: z.object({
    auto: z.boolean(),
    suppliers: z.number().int().min(1).max(3),
    replyMinutes: z.object(Object.fromEntries(SLA_URGENCIES.map((u) => [u, replyMinutes])) as Record<SlaUrgency, typeof replyMinutes>),
    remind: z.boolean(),
    shareAccess: z.boolean(),
    closeAfterHours: z.number().int().min(1).max(14 * 24),
  }),
  concierge: z.object({
    enabled: z.boolean(),
    approvalMode: z.boolean(),
    escalate: z.boolean(),
    enabledAt: z.string().nullable(),
    messages: z.object(Object.fromEntries(CONCIERGE_MESSAGES.map((k) => [k, messageConfig])) as Record<ConciergeMessage, typeof messageConfig>),
  }),
});
export type HolidayHomesSettings = z.infer<typeof holidayHomesSettingsSchema>;

export const DEFAULT_HOLIDAY_HOMES_SETTINGS: HolidayHomesSettings = {
  aiGuestReplies: { enabled: false, chatbotId: null },
  shareAccessDays: 1,
  issueTriage: { enabled: true, replyToGuest: true },
  turnoverTasks: {
    enabled: true, assignee: null, autoAssign: true, checklist: [...DEFAULT_TURNOVER_CHECKLIST],
    photosRequired: 2, inspection: { required: true, assignee: null }, alertBeforeCheckInMinutes: 180,
  },
  maintenanceSla: DEFAULT_MAINTENANCE_SLA,
  supplierQuotes: { auto: false, suppliers: 3, replyMinutes: { ...DEFAULT_REPLY_MINUTES }, remind: true, shareAccess: false, closeAfterHours: 24 },
  concierge: DEFAULT_CONCIERGE,
};

export function resolveHolidayHomesSettings(stored: unknown): HolidayHomesSettings {
  const s = (stored && typeof stored === "object" ? stored : {}) as Record<string, any>;
  const parsed = holidayHomesSettingsSchema.safeParse({
    ...DEFAULT_HOLIDAY_HOMES_SETTINGS, ...s,
    aiGuestReplies: { ...DEFAULT_HOLIDAY_HOMES_SETTINGS.aiGuestReplies, ...(s.aiGuestReplies ?? {}) },
    issueTriage: { ...DEFAULT_HOLIDAY_HOMES_SETTINGS.issueTriage, ...(s.issueTriage ?? {}) },
    turnoverTasks: {
      ...DEFAULT_HOLIDAY_HOMES_SETTINGS.turnoverTasks, ...(s.turnoverTasks ?? {}),
      inspection: { ...DEFAULT_HOLIDAY_HOMES_SETTINGS.turnoverTasks.inspection, ...(s.turnoverTasks?.inspection ?? {}) },
    },
    maintenanceSla: {
      ...DEFAULT_MAINTENANCE_SLA, ...(s.maintenanceSla ?? {}),
      limits: Object.fromEntries(SLA_URGENCIES.map((u) => [u, { ...DEFAULT_MAINTENANCE_SLA.limits[u], ...(s.maintenanceSla?.limits?.[u] ?? {}) }])),
    },
    supplierQuotes: {
      ...DEFAULT_HOLIDAY_HOMES_SETTINGS.supplierQuotes, ...(s.supplierQuotes ?? {}),
      replyMinutes: { ...DEFAULT_REPLY_MINUTES, ...(s.supplierQuotes?.replyMinutes ?? {}) },
    },
    concierge: {
      ...DEFAULT_CONCIERGE, ...(s.concierge ?? {}),
      messages: Object.fromEntries(CONCIERGE_MESSAGES.map((k) => [k, { ...DEFAULT_CONCIERGE.messages[k], ...(s.concierge?.messages?.[k] ?? {}) }])),
    },
  });
  return parsed.success ? parsed.data : DEFAULT_HOLIDAY_HOMES_SETTINGS;
}

export async function getHolidayHomesSettings(userId: string): Promise<HolidayHomesSettings> {
  const { rows } = await utcQuery(pool, `SELECT holiday_homes FROM workspaces WHERE user_id = $1`, [userId]);
  return resolveHolidayHomesSettings(rows[0]?.holiday_homes);
}

export async function saveHolidayHomesSettings(userId: string, raw: unknown): Promise<HolidayHomesSettings> {
  // Older clients send only part of the settings: missing parts — and fields added later inside a
  // part (e.g. turnoverTasks.autoAssign) — keep their saved value.
  const current = await getHolidayHomesSettings(userId);
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(body)) {
    const was = (current as Record<string, unknown>)[k];
    merged[k] = v && typeof v === "object" && !Array.isArray(v) && was && typeof was === "object" ? { ...was, ...v } : v;
  }
  // HHO-05: remember when the concierge was switched on (only bookings made after that get a confirmation).
  const conc = merged.concierge as { enabled?: boolean; enabledAt?: string | null } | undefined;
  if (conc?.enabled && !current.concierge.enabled) merged.concierge = { ...conc, enabledAt: new Date().toISOString() };
  const valid = holidayHomesSettingsSchema.parse(merged);
  if (valid.aiGuestReplies.enabled && !valid.aiGuestReplies.chatbotId) throw new HolidayHomesError(400, "Choose the chatbot that answers guests");
  if (valid.aiGuestReplies.chatbotId) {
    const { rows } = await utcQuery(pool, `SELECT 1 FROM chat_chatbots WHERE id = $1 AND user_id = $2`, [valid.aiGuestReplies.chatbotId, userId]);
    if (!rows[0]) throw new HolidayHomesError(400, "That chatbot is not in this account");
  }
  for (const person of [valid.turnoverTasks.assignee, valid.turnoverTasks.inspection.assignee]) {
    if (!person) continue;
    const { listAssignees } = await import("../tasks/service");
    if (!(await listAssignees(userId)).some((a) => a.type === person.type && a.id === person.id)) throw new HolidayHomesError(400, "That person is not in this account's team");
  }
  await utcQuery(pool,
    `INSERT INTO workspaces (user_id, holiday_homes) VALUES ($1, $2::jsonb)
     ON CONFLICT (user_id) DO UPDATE SET holiday_homes = EXCLUDED.holiday_homes, updated_at = now()`,
    [userId, JSON.stringify(valid)]);
  return valid;
}
