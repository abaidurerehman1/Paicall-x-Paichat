/**
 * Secrets at rest: the platform's API keys, tokens and passwords are stored encrypted (AES-256-GCM, see
 * server/integrations/crypto.ts; key INTEGRATIONS_ENCRYPTION_KEY, else JWT_SECRET):
 *  - secret global settings (Admin → Settings: OpenAI, ElevenLabs, Twilio token, Stripe, SMTP password, …), sealed
 *    and opened by storage.getGlobalSetting / getGlobalSettingsByKeys / updateGlobalSetting;
 *  - the API keys of the ElevenLabs and OpenAI pools, through their `secretText` columns (shared/secret-column.ts).
 *
 * Values saved before encryption are still read, and `encryptStoredSecrets` converts them at startup. If the
 * encryption key changes, the stored secrets can no longer be read: they count as not set and must be saved again.
 */
import { isSealed, openSecret, sealSecret } from "../integrations/crypto";

// Credentials stored in global_settings must never leave the server in plaintext: a settings "read" permission is
// meant to show whether a provider is configured, not to hand out the live keys.
export const SECRET_SETTING_KEYS = [
  "stripe_secret_key", "stripe_webhook_secret", "twilio_auth_token", "plivo_auth_token",
  "openai_api_key", "elevenlabs_api_key", "elevenlabs_hmac_secret", "smtp_password",
  "razorpay_key_secret", "razorpay_webhook_secret", "paypal_client_secret",
  "paystack_secret_key", "paystack_webhook_secret", "mercadopago_access_token",
  "mercadopago_webhook_secret", "elevenlabs_webhook_secret",
];

// An explicit list only covers the credentials that exist today; anything whose key names it as a credential is
// treated as one too, so a credential a future module stores is protected the same way.
const SECRET_KEY_PATTERN = /(secret|password|api_key|auth_token|access_token|private_key)/;

export function isSecretSettingKey(key: string): boolean {
  const normalized = key.toLowerCase();
  return SECRET_SETTING_KEYS.includes(normalized) || SECRET_KEY_PATTERN.test(normalized);
}

/** The value to store: a secret setting's text encrypted; anything else as it is. */
export function sealSettingValue(key: string, value: unknown): unknown {
  return typeof value === "string" && isSecretSettingKey(key) ? sealSecret(value) : value;
}

const unreadable = new Set<string>();

/** The usable value of a stored setting: a secret decrypted (null when it cannot be); anything else as it is. */
export function openSettingValue(key: string, value: unknown): unknown {
  if (typeof value !== "string" || !isSealed(value)) return value;
  const plain = openSecret(value);
  if (plain === null && !unreadable.has(key)) {
    unreadable.add(key);
    console.warn(`[Secrets] The saved "${key}" cannot be decrypted (the encryption key changed?); save it again in Admin.`);
  }
  return plain;
}

/** A legacy double-encoded string ("\"sk-…\"") as its text. */
function unquoted(value: string): string {
  if (value.length < 2 || !value.startsWith('"') || !value.endsWith('"')) return value;
  try { return String(JSON.parse(value)); } catch { return value; }
}

/** Encrypts every secret still stored in plain text. Safe to run on every start; returns how many were converted. */
export async function encryptStoredSecrets(): Promise<number> {
  const { pool } = await import("../db");
  let converted = 0;

  const { rows: settings } = await pool.query<{ key: string; value: string }>(
    `SELECT key, value #>> '{}' AS value FROM global_settings WHERE jsonb_typeof(value) = 'string' AND value #>> '{}' NOT LIKE 'v1:%'`,
  );
  for (const { key, value } of settings) {
    if (!value || !isSecretSettingKey(key)) continue;
    // Only if it is still the same plain value, so a concurrent change is never overwritten.
    const res = await pool.query(
      `UPDATE global_settings SET value = to_jsonb($2::text), updated_at = NOW() WHERE key = $1 AND value #>> '{}' = $3`,
      [key, sealSecret(unquoted(value)), value],
    );
    converted += res.rowCount ?? 0;
  }

  for (const table of ["eleven_labs_credentials", "openai_credentials"]) {
    const { rows } = await pool.query<{ id: string; api_key: string }>(
      `SELECT id, api_key FROM ${table} WHERE api_key <> '' AND api_key NOT LIKE 'v1:%'`,
    );
    for (const { id, api_key } of rows) {
      const res = await pool.query(`UPDATE ${table} SET api_key = $2 WHERE id = $1 AND api_key = $3`, [id, sealSecret(api_key), api_key]);
      converted += res.rowCount ?? 0;
    }
  }
  return converted;
}
