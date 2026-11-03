/**
 * OPS-03 / OPS-04: how tasks are sent to field staff and followed up (acceptance time, reassigning,
 * reminders, overdue and deadline alerts) — workspaces.task_dispatch; missing keys fall back to
 * DEFAULT_DISPATCH_SETTINGS (shared/staff.ts).
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { DEFAULT_DISPATCH_SETTINGS, DISPATCH_CHANNELS, type DispatchSettings } from "@shared/staff";
import { StaffError, normalizePhone } from "./service";

const schema = z.object({
  enabled: z.boolean(),
  channel: z.enum(DISPATCH_CHANNELS),
  whatsappTemplate: z.object({ name: z.string().trim().min(1).max(512), language: z.string().trim().min(2).max(20) }).nullable(),
  smsFromPhoneNumberId: z.string().trim().min(1).max(100).nullable(),
  confirmWithinMinutes: z.number().int().min(0).max(24 * 60),
  autoReassign: z.boolean(),
  remindBeforeMinutes: z.array(z.number().int().min(5).max(7 * 24 * 60)).max(5).transform((a) => [...new Set(a)].sort((x, y) => y - x)),
  overdueGraceMinutes: z.number().int().min(0).max(24 * 60),
  deadlineAlertMinutes: z.number().int().min(0).max(24 * 60),
  coordinatorPhone: z.string().trim().max(30).nullable(),
});

export function resolveDispatchSettings(stored: unknown): DispatchSettings {
  const s = (stored && typeof stored === "object" ? stored : {}) as Record<string, unknown>;
  const parsed = schema.safeParse({ ...DEFAULT_DISPATCH_SETTINGS, ...s });
  return parsed.success ? parsed.data : DEFAULT_DISPATCH_SETTINGS;
}

export async function getDispatchSettings(userId: string): Promise<DispatchSettings> {
  const { rows } = await utcQuery(pool, `SELECT task_dispatch FROM workspaces WHERE user_id = $1`, [userId]);
  return resolveDispatchSettings(rows[0]?.task_dispatch);
}

export async function saveDispatchSettings(userId: string, raw: unknown): Promise<DispatchSettings> {
  const current = await getDispatchSettings(userId);
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const valid = schema.parse({ ...current, ...body });
  if (valid.coordinatorPhone) {
    const phone = normalizePhone(valid.coordinatorPhone);
    if (!phone) throw new StaffError(400, "Enter the coordinator's WhatsApp number with its country code");
    valid.coordinatorPhone = phone;
  }
  if (valid.smsFromPhoneNumberId) {
    const { rows } = await utcQuery(pool, `SELECT 1 FROM phone_numbers WHERE id = $1 AND user_id = $2`, [valid.smsFromPhoneNumberId, userId]);
    if (!rows[0]) throw new StaffError(400, "That sending number is not in this account");
  }
  if (valid.channel === "sms" && !valid.smsFromPhoneNumberId) throw new StaffError(400, "Choose the number SMS are sent from");
  await utcQuery(pool,
    `INSERT INTO workspaces (user_id, task_dispatch) VALUES ($1, $2::jsonb)
     ON CONFLICT (user_id) DO UPDATE SET task_dispatch = EXCLUDED.task_dispatch, updated_at = now()`,
    [userId, JSON.stringify(valid)]);
  return valid;
}
