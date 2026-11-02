/**
 * CAL-01 / CAL-02: a workspace's calling rules (workspaces.calling_rules). Missing keys fall back
 * to the defaults below, so older workspaces get sensible behaviour without a backfill.
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";

export const DEFAULT_DISCLOSURE = "This is an AI assistant calling on behalf of {business}.";
export const DEFAULT_RECORDING_NOTICE = "This call may be recorded for quality and training.";

export const callingRulesSchema = z.object({
  /** Apply calling hours in each contact's own local time (zone from the phone number). */
  localHours: z.boolean(),
  /** Apply the admin's country presets (allowed days, hours, holidays). */
  countryRules: z.boolean(),
  /** Contacts without a recorded consent basis: off = ignore, warn = launch with a warning, block = don't call them. */
  consentPolicy: z.enum(["off", "warn", "block"]),
  disclosure: z.object({ enabled: z.boolean(), text: z.string().trim().min(1).max(300) }),
  recordingNotice: z.object({ enabled: z.boolean(), text: z.string().trim().min(1).max(300) }),
  /** Max calls to one number across all campaigns. null = no cap. */
  frequencyCap: z.object({
    perDay: z.number().int().min(1).max(50).nullable(),
    perWeek: z.number().int().min(1).max(200).nullable(),
  }),
  /** Also honour the platform-wide DNC list kept by admins. */
  platformDnc: z.boolean(),
});

export type CallingRules = z.infer<typeof callingRulesSchema>;

export const DEFAULT_CALLING_RULES: CallingRules = {
  localHours: true,
  countryRules: true,
  consentPolicy: "warn",
  disclosure: { enabled: false, text: DEFAULT_DISCLOSURE },
  recordingNotice: { enabled: false, text: DEFAULT_RECORDING_NOTICE },
  frequencyCap: { perDay: 3, perWeek: 10 },
  platformDnc: true,
};

/** Stored (possibly partial or older) rules merged over the defaults. Invalid parts fall back. */
export function resolveCallingRules(stored: unknown): CallingRules {
  const s = (stored && typeof stored === "object" ? stored : {}) as Record<string, any>;
  const merged = {
    ...DEFAULT_CALLING_RULES,
    ...s,
    disclosure: { ...DEFAULT_CALLING_RULES.disclosure, ...(s.disclosure ?? {}) },
    recordingNotice: { ...DEFAULT_CALLING_RULES.recordingNotice, ...(s.recordingNotice ?? {}) },
    frequencyCap: { ...DEFAULT_CALLING_RULES.frequencyCap, ...(s.frequencyCap ?? {}) },
  };
  const parsed = callingRulesSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_CALLING_RULES;
}

export type WorkspaceCallingContext = { rules: CallingRules; country: string | null; businessName: string | null };

export async function getWorkspaceCallingContext(userId: string): Promise<WorkspaceCallingContext> {
  const { rows } = await utcQuery(pool,
    `SELECT w.calling_rules, w.country, coalesce(nullif(w.legal_name, ''), nullif(u.company, ''), u.name) AS business
     FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`,
    [userId],
  );
  const r = rows[0];
  return { rules: resolveCallingRules(r?.calling_rules), country: r?.country ?? null, businessName: r?.business ?? null };
}

export async function getCallingRules(userId: string): Promise<CallingRules> {
  return (await getWorkspaceCallingContext(userId)).rules;
}

export async function saveCallingRules(userId: string, rules: CallingRules): Promise<CallingRules> {
  const valid = callingRulesSchema.parse(rules);
  await utcQuery(pool,
    `INSERT INTO workspaces (user_id, calling_rules) VALUES ($1, $2::jsonb)
     ON CONFLICT (user_id) DO UPDATE SET calling_rules = EXCLUDED.calling_rules, updated_at = now()`,
    [userId, JSON.stringify(valid)],
  );
  return valid;
}
