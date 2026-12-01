/**
 * The platform's own API keys: OpenAI, ElevenLabs and Twilio.
 *
 * A key saved in Admin → Settings wins; the server's .env is the fallback when Admin has none. Saving a key in
 * Admin takes effect at once, with no restart: storage.updateGlobalSetting reports every save here, and the
 * values are re-read every minute in case they were changed some other way (a seed script, a second process).
 *
 * Reads are synchronous (from the copy kept here) so every caller, sync or async, follows the same rule.
 * Until the first load finishes, only .env is used. Keys saved in Admin are stored encrypted (secret-settings.ts).
 */
import { openSettingValue } from "./secret-settings";

export const PLATFORM_KEY_SETTINGS = {
  openai: { setting: "openai_api_key", env: "OPENAI_API_KEY" },
  elevenlabs: { setting: "elevenlabs_api_key", env: "ELEVENLABS_API_KEY" },
  twilioAccountSid: { setting: "twilio_account_sid", env: "TWILIO_ACCOUNT_SID" },
  twilioAuthToken: { setting: "twilio_auth_token", env: "TWILIO_AUTH_TOKEN" },
} as const;

export type PlatformKey = keyof typeof PLATFORM_KEY_SETTINGS;
export type KeySource = "admin" | "env";

const REFRESH_MS = 60_000;
const SETTING_TO_KEY = new Map(
  (Object.entries(PLATFORM_KEY_SETTINGS) as Array<[PlatformKey, { setting: string }]>).map(([k, v]) => [v.setting, k]),
);

const saved = new Map<PlatformKey, string>();
let refreshTimer: ReturnType<typeof setInterval> | null = null;

/** A stored value as a usable key: trimmed text (also from a legacy double-encoded string or `{ apiKey }`), or null. */
export function normalizeKeyValue(value: unknown): string | null {
  if (value && typeof value === "object" && "apiKey" in value) value = (value as { apiKey?: unknown }).apiKey;
  if (typeof value !== "string") return null;
  let v = value.trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    try { v = String(JSON.parse(v)).trim(); } catch { /* keep as is */ }
  }
  return v && v !== "[object Object]" ? v : null;
}

function envValue(key: PlatformKey): string | null {
  return normalizeKeyValue(process.env[PLATFORM_KEY_SETTINGS[key].env]);
}

/** The key to use and where it came from, or null when neither Admin nor .env has one. */
export function resolvePlatformKey(key: PlatformKey): { value: string; source: KeySource } | null {
  const admin = saved.get(key);
  if (admin) return { value: admin, source: "admin" };
  const env = envValue(key);
  return env ? { value: env, source: "env" } : null;
}

export function platformKey(key: PlatformKey): string | null {
  return resolvePlatformKey(key)?.value ?? null;
}

export const openAiKey = () => platformKey("openai");
export const elevenLabsKey = () => platformKey("elevenlabs");

/**
 * Twilio's Account SID and Auth Token, always as a pair from one place (an Admin SID never goes with a .env token):
 * Admin when both are saved there, else .env when both are set there.
 */
export function twilioKeys(): { accountSid: string; authToken: string; source: KeySource } | null {
  const sid = saved.get("twilioAccountSid");
  const token = saved.get("twilioAuthToken");
  if (sid && token) return { accountSid: sid, authToken: token, source: "admin" };
  const envSid = envValue("twilioAccountSid");
  const envToken = envValue("twilioAuthToken");
  return envSid && envToken ? { accountSid: envSid, authToken: envToken, source: "env" } : null;
}

/** Called for every saved global setting; keeps the copy here current when it is one of the keys above. */
export function notePlatformSettingSaved(setting: string, value: unknown) {
  const key = SETTING_TO_KEY.get(setting);
  if (!key) return;
  const v = normalizeKeyValue(value);
  if (v) saved.set(key, v);
  else saved.delete(key);
}

/** Re-reads the keys saved in Admin. On a database error the last values read are kept. */
export async function refreshPlatformKeys(): Promise<void> {
  try {
    const { pool } = await import("../db");
    const { rows } = await pool.query<{ key: string; value: unknown }>(
      `SELECT key, value FROM global_settings WHERE key = ANY($1)`,
      [[...SETTING_TO_KEY.keys()]],
    );
    const found = new Map(rows.map((r) => [r.key, openSettingValue(r.key, r.value)]));
    for (const setting of SETTING_TO_KEY.keys()) notePlatformSettingSaved(setting, found.get(setting));
  } catch (e) {
    console.warn("[PlatformKeys] Could not read the keys saved in Admin; keeping the last ones read:", (e as Error).message);
  }
}

/** First load (awaited at startup), then a refresh every minute. */
export async function startPlatformKeys(): Promise<void> {
  await refreshPlatformKeys();
  if (!refreshTimer) {
    refreshTimer = setInterval(() => void refreshPlatformKeys(), REFRESH_MS);
    refreshTimer.unref?.();
  }
}

/** Tests only: forget what was read from Admin. */
export function resetPlatformKeysForTests() {
  saved.clear();
}
