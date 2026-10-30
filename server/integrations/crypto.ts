/**
 * Encryption for integration secrets (OAuth tokens, client secrets): AES-256-GCM.
 * Key: INTEGRATIONS_ENCRYPTION_KEY, or JWT_SECRET when not set. If the key changes, stored
 * tokens can no longer be read: those connections show "error" and must be reconnected.
 */
import crypto from "crypto";
import { JWT_SECRET } from "../utils/jwt-secret";

function key(): Buffer {
  return crypto.createHash("sha256").update(`integrations:${process.env.INTEGRATIONS_ENCRYPTION_KEY || JWT_SECRET}`).digest();
}

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

/** null when missing or unreadable. */
export function decrypt(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const [v, iv, tag, data] = stored.split(":");
  if (v !== "v1" || !iv || !tag || !data) return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

/** PKCE S256 challenge for a verifier. */
export function pkceChallenge(verifier: string): string {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}
