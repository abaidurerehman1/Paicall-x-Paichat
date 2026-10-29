/**
 * Session tokens for team logins: 64 hex characters, the format core's
 * isValidSessionTokenFormat() (server/middleware/admin-auth.ts) accepts.
 *
 * User-team tokens are stored as a SHA-256 hash. Admin-team tokens are stored as is,
 * because core's tryAdminTeamToken() looks them up by the raw value.
 */
import crypto from "crypto";

export const TOKEN_PATTERN = /^[a-f0-9]{64}$/i;

export function newSessionToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, value] = header.split(" ");
  if (!value || scheme.toLowerCase() !== "bearer") return null;
  return value.trim();
}

export function sessionHours(settings: any, fallback = 24): number {
  const h = Number(settings?.sessionExpiryHours);
  return Number.isFinite(h) && h > 0 && h <= 24 * 30 ? h : fallback;
}

/** Same bcrypt cost core uses for user passwords. */
export const BCRYPT_ROUNDS = 10;

export function isStrongEnough(password: unknown): password is string {
  return typeof password === "string" && password.length >= 8 && password.length <= 128;
}

export function normalizeEmail(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const e = email.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 255 ? e : null;
}
