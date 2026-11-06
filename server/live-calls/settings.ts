/** CAL-10: the workspace's live-call settings (workspaces.live_call_settings, shared/live-calls.ts). */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOrCreateWorkspace } from "../services/workspace";
import { DEFAULT_LIVE_SETTINGS, normalizeLiveSettings, type LiveCallSettings } from "@shared/live-calls";

export async function getLiveSettings(userId: string): Promise<LiveCallSettings> {
  const { rows } = await utcQuery(pool, `SELECT live_call_settings FROM workspaces WHERE user_id = $1`, [userId]);
  try {
    return normalizeLiveSettings(rows[0]?.live_call_settings ?? {});
  } catch {
    return DEFAULT_LIVE_SETTINGS;
  }
}

export async function saveLiveSettings(userId: string, raw: unknown): Promise<LiveCallSettings> {
  const s = normalizeLiveSettings(raw, await getLiveSettings(userId));
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET live_call_settings = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(s)]);
  return s;
}
