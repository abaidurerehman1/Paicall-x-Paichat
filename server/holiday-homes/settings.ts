/**
 * HHO-03: holiday-home settings (workspaces.holiday_homes). Missing keys fall back to defaults.
 *   aiGuestReplies   the chatbot that answers booking guests' messages (from the PMS inbox)
 *   shareAccessDays  how many days before check-in the AI may give door / lockbox codes
 *   issueTriage      HHO-07: spot problems in guest messages and open tickets (enabled); answer the
 *                    guest automatically with troubleshooting steps / "reported" / status updates (replyToGuest)
 *   turnoverTasks    OPS-01: a turnover-clean task for every checkout (enabled), given to `assignee`
 *                    — or, with autoAssign (OPS-02), the best available cleaner — with this checklist
 *                    (server/holiday-homes/turnovers.ts)
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { HolidayHomesError } from "./properties";
import { DEFAULT_TURNOVER_CHECKLIST, MAX_CHECKLIST_ITEMS } from "@shared/tasks";

export const holidayHomesSettingsSchema = z.object({
  aiGuestReplies: z.object({ enabled: z.boolean(), chatbotId: z.string().nullable() }),
  shareAccessDays: z.number().int().min(0).max(14),
  issueTriage: z.object({ enabled: z.boolean(), replyToGuest: z.boolean() }),
  turnoverTasks: z.object({
    enabled: z.boolean(),
    assignee: z.object({ type: z.enum(["user", "team_member", "staff"]), id: z.string().min(1).max(64) }).nullable(),
    autoAssign: z.boolean(),
    checklist: z.array(z.string().trim().min(1).max(300)).max(MAX_CHECKLIST_ITEMS),
  }),
});
export type HolidayHomesSettings = z.infer<typeof holidayHomesSettingsSchema>;

export const DEFAULT_HOLIDAY_HOMES_SETTINGS: HolidayHomesSettings = {
  aiGuestReplies: { enabled: false, chatbotId: null },
  shareAccessDays: 1,
  issueTriage: { enabled: true, replyToGuest: true },
  turnoverTasks: { enabled: true, assignee: null, autoAssign: false, checklist: [...DEFAULT_TURNOVER_CHECKLIST] },
};

export function resolveHolidayHomesSettings(stored: unknown): HolidayHomesSettings {
  const s = (stored && typeof stored === "object" ? stored : {}) as Record<string, any>;
  const parsed = holidayHomesSettingsSchema.safeParse({
    ...DEFAULT_HOLIDAY_HOMES_SETTINGS, ...s,
    aiGuestReplies: { ...DEFAULT_HOLIDAY_HOMES_SETTINGS.aiGuestReplies, ...(s.aiGuestReplies ?? {}) },
    issueTriage: { ...DEFAULT_HOLIDAY_HOMES_SETTINGS.issueTriage, ...(s.issueTriage ?? {}) },
    turnoverTasks: { ...DEFAULT_HOLIDAY_HOMES_SETTINGS.turnoverTasks, ...(s.turnoverTasks ?? {}) },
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
  const valid = holidayHomesSettingsSchema.parse(merged);
  if (valid.aiGuestReplies.enabled && !valid.aiGuestReplies.chatbotId) throw new HolidayHomesError(400, "Choose the chatbot that answers guests");
  if (valid.aiGuestReplies.chatbotId) {
    const { rows } = await utcQuery(pool, `SELECT 1 FROM chat_chatbots WHERE id = $1 AND user_id = $2`, [valid.aiGuestReplies.chatbotId, userId]);
    if (!rows[0]) throw new HolidayHomesError(400, "That chatbot is not in this account");
  }
  const cleaner = valid.turnoverTasks.assignee;
  if (cleaner) {
    const { listAssignees } = await import("../tasks/service");
    if (!(await listAssignees(userId)).some((a) => a.type === cleaner.type && a.id === cleaner.id)) throw new HolidayHomesError(400, "That person is not in this account's team");
  }
  await utcQuery(pool,
    `INSERT INTO workspaces (user_id, holiday_homes) VALUES ($1, $2::jsonb)
     ON CONFLICT (user_id) DO UPDATE SET holiday_homes = EXCLUDED.holiday_homes, updated_at = now()`,
    [userId, JSON.stringify(valid)]);
  return valid;
}
