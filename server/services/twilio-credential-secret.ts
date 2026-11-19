/**
 * Auth tokens of users' own Twilio accounts (user_twilio_credentials.auth_token) are stored
 * encrypted with the integrations key (AES-256-GCM, see server/integrations/crypto.ts).
 *
 * Rows saved before encryption hold the plain token; `openTwilioAuthToken` still reads them and
 * `encryptPlainTwilioAuthTokens` converts them once at startup. If the encryption key
 * (INTEGRATIONS_ENCRYPTION_KEY, else JWT_SECRET) changes, the stored tokens can no longer be
 * read and those Twilio accounts must be connected again.
 */
import { sql } from "drizzle-orm";
import { db } from "../db";
import { userTwilioCredentials } from "@shared/schema";
import { encrypt, decrypt } from "../integrations/crypto";

const ENCRYPTED_PREFIX = "v1:";

export function isEncryptedTwilioAuthToken(stored: string): boolean {
  return stored.startsWith(ENCRYPTED_PREFIX);
}

export function sealTwilioAuthToken(plain: string): string {
  return encrypt(plain);
}

/** The usable token, or null when an encrypted value cannot be read (key changed). */
export function openTwilioAuthToken(stored: string): string | null {
  return isEncryptedTwilioAuthToken(stored) ? decrypt(stored) : stored;
}

/** Encrypts every token still stored in plain text. Safe to run on every start. */
export async function encryptPlainTwilioAuthTokens(): Promise<number> {
  const rows = await db
    .select({ id: userTwilioCredentials.id, authToken: userTwilioCredentials.authToken })
    .from(userTwilioCredentials)
    .where(sql`${userTwilioCredentials.authToken} NOT LIKE ${ENCRYPTED_PREFIX + "%"}`);
  for (const row of rows) {
    await db
      .update(userTwilioCredentials)
      .set({ authToken: sealTwilioAuthToken(row.authToken) })
      // Only if it is still the same plain value, so a concurrent change is never overwritten.
      .where(sql`${userTwilioCredentials.id} = ${row.id} AND ${userTwilioCredentials.authToken} = ${row.authToken}`);
  }
  return rows.length;
}
