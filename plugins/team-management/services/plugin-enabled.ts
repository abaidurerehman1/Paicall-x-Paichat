/**
 * Whether an admin has switched this plugin off (Admin → Plugins), read the same way as
 * server/plugins/loader.ts isPluginEnabled(). Core loads this plugin's services even when
 * it is disabled, so sessions check it too. Cached for a minute.
 */
import { queryOne } from "./db";

let cached: { value: boolean; at: number } | null = null;
const TTL_MS = 60_000;

export async function isTeamManagementEnabled(): Promise<boolean> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  let value = true;
  try {
    const row = await queryOne<any>("SELECT value FROM global_settings WHERE key = 'plugin_team-management_enabled'");
    const v = row?.value;
    if (v !== undefined && v !== null) {
      value = typeof v === "object" && "enabled" in v ? v.enabled === true : typeof v === "string" ? v === "true" : Boolean(v);
    }
  } catch {
    value = true; // same default as the loader
  }
  cached = { value, at: Date.now() };
  return value;
}
