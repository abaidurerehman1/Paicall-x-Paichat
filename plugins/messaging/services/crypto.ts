/**
 * Encryption for stored provider secrets (WhatsApp access token, app secret): AES-256-GCM.
 *
 * Key: MESSAGING_ENCRYPTION_KEY, or JWT_SECRET when that is not set. Changing the key makes
 * stored secrets unreadable; users then re-enter them in Settings → Messaging.
 */
import crypto from "crypto";

function key(): Buffer {
  const base = process.env.MESSAGING_ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!base) {
    if (process.env.NODE_ENV === "production") throw new Error("MESSAGING_ENCRYPTION_KEY or JWT_SECRET must be set");
    return crypto.createHash("sha256").update("insecure-dev-secret-CHANGE-ME").digest();
  }
  return crypto.createHash("sha256").update(`messaging:${base}`).digest();
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

/** null when missing or unreadable (e.g. the key changed). */
export function decryptSecret(stored: string | null | undefined): string | null {
  if (!stored) return null;
  const [v, iv, tag, data] = stored.split(":");
  if (v !== "v1" || !iv || !tag || !data) return null;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function randomToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}
