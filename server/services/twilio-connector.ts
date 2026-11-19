"use strict";
import twilio from "twilio";
import { storage } from "../storage";
import { ExternalServiceError } from "../utils/errors";
import { db } from "../db";
import { phoneNumbers, userTwilioCredentials } from "@shared/schema";
import { eq, and } from "drizzle-orm";
import { openTwilioAuthToken } from "./twilio-credential-secret";

/**
 * Resolve Twilio Account SID + Auth Token.
 * When both `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` are set in the environment, they win
 * over Admin → global settings so `.env` is not overridden by stale DB rows.
 */
export async function resolveTwilioCredentials(): Promise<{
  accountSid: string;
  authToken: string;
  source: "env" | "database";
} | null> {
  const envSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const envTok = process.env.TWILIO_AUTH_TOKEN?.trim();
  if (envSid && envTok) {
    return { accountSid: envSid, authToken: envTok, source: "env" };
  }

  const dbAccountSid = await storage.getGlobalSetting("twilio_account_sid");
  const dbAuthToken = await storage.getGlobalSetting("twilio_auth_token");
  if (dbAccountSid?.value && dbAuthToken?.value) {
    return {
      accountSid: String(dbAccountSid.value),
      authToken: String(dbAuthToken.value),
      source: "database",
    };
  }

  return null;
}

/**
 * Get Twilio credentials from environment variables or Admin Panel (database).
 * See {@link resolveTwilioCredentials} for precedence.
 */
async function getCredentials() {
  const resolved = await resolveTwilioCredentials();
  if (!resolved) {
    throw new ExternalServiceError(
      "Twilio",
      "No Twilio credentials found. Please configure TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in your .env file or via Admin Panel > Settings.",
      undefined,
      { operation: "getCredentials" },
    );
  }

  if (resolved.source === "env") {
    console.log("📞 Using Twilio credentials from environment variables");
  } else {
    console.log("📞 Using Twilio credentials from database");
  }

  return {
    accountSid: resolved.accountSid,
    apiKey: resolved.accountSid,
    apiKeySecret: resolved.authToken,
    phoneNumber: null,
  };
}

export async function getTwilioClient() {
  const credentials = await getCredentials();
  return twilio(credentials.apiKey as string, credentials.apiKeySecret as string, {
    accountSid: credentials.accountSid as string
  });
}

export async function getTwilioFromPhoneNumber() {
  const { phoneNumber } = await getCredentials();
  return phoneNumber;
}

export async function getTwilioAccountSid(): Promise<string> {
  const credentials = await getCredentials();
  return credentials.accountSid as string;
}

export async function getTwilioAuthToken(): Promise<string> {
  const credentials = await getCredentials();
  return credentials.apiKeySecret as string;
}

/** Build a Twilio client from a specific Account SID + Auth Token — for a user's own
 * connected (BYO) Twilio account, rather than the platform's global credential. */
export function getTwilioClientFromCredentials(accountSid: string, authToken: string) {
  return twilio(accountSid, authToken, { accountSid });
}

/**
 * Twilio client for the account that actually owns a given phone number.
 *
 * `getTwilioClient()` resolves env-first and is therefore always the platform's own account.
 * That is wrong for outbound dialing: a number imported under a customer's own Twilio
 * credentials must be dialed with *those* credentials, or Twilio rejects the request as
 * belonging to a different account. Falls back to the global credential when the number has
 * no linked credential, which is the behaviour numbers bought on the platform account expect.
 */
export async function getTwilioClientForPhoneNumberId(phoneNumberId: string) {
  const creds = await resolveTwilioCredentialsForPhoneNumberId(phoneNumberId);
  if (!creds) return null;
  return getTwilioClientFromCredentials(creds.accountSid, creds.authToken);
}

export interface ResolvedTwilioCredentials {
  accountSid: string;
  authToken: string;
}

/**
 * Resolve which Twilio account owns a given `phone_numbers` row: its own connected
 * (BYO) credential if `twilioCredentialId` is set, otherwise the platform's global
 * credential. This is the one place that should decide "whose Twilio account is this
 * number in" — anything that mutates or verifies a specific number (webhook setup,
 * inbound signature verification) should go through this instead of always assuming
 * the global credential.
 */
export async function resolveTwilioCredentialsForPhoneNumberId(phoneNumberId: string): Promise<ResolvedTwilioCredentials | null> {
  const [row] = await db
    .select({ twilioCredentialId: phoneNumbers.twilioCredentialId })
    .from(phoneNumbers)
    .where(eq(phoneNumbers.id, phoneNumberId))
    .limit(1);

  if (row?.twilioCredentialId) {
    const [cred] = await db
      .select({ accountSid: userTwilioCredentials.accountSid, authToken: userTwilioCredentials.authToken })
      .from(userTwilioCredentials)
      .where(and(eq(userTwilioCredentials.id, row.twilioCredentialId), eq(userTwilioCredentials.isActive, true)))
      .limit(1);
    if (cred) {
      const authToken = openTwilioAuthToken(cred.authToken);
      if (authToken) return { accountSid: cred.accountSid, authToken };
      console.error(`[Twilio] Connected account ${row.twilioCredentialId} has an unreadable auth token (encryption key changed?); reconnect it.`);
    }
  }

  return resolveTwilioCredentials();
}

/** Same as {@link resolveTwilioCredentialsForPhoneNumberId} but looked up by the E.164
 * number itself — used by inbound-webhook signature verification, which only has the
 * called (`To`) number, not a phone_numbers row id, to work with. */
export async function resolveTwilioCredentialsForE164(phoneNumberE164: string): Promise<ResolvedTwilioCredentials | null> {
  const [row] = await db
    .select({ id: phoneNumbers.id, twilioCredentialId: phoneNumbers.twilioCredentialId })
    .from(phoneNumbers)
    .where(eq(phoneNumbers.phoneNumber, phoneNumberE164))
    .limit(1);

  if (!row) {
    return resolveTwilioCredentials();
  }

  return resolveTwilioCredentialsForPhoneNumberId(row.id);
}