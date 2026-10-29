/**
 * Team member login and sessions (/team/login).
 *
 * Core calls TeamAuthService.validateSession(token) from authenticateHybrid
 * (server/middleware/hybrid-auth.ts) through the team-management adapter and treats
 * the result's userId as the request's user: a member works on the owner's account.
 */
import bcrypt from "bcrypt";
import { query, queryOne } from "./db";
import { rowsToPermissionMap, type PermissionMap } from "./permissions";
import { getTeamLimits } from "./plan-limits";
import { isTeamManagementEnabled } from "./plugin-enabled";
import { hashToken, newSessionToken, normalizeEmail, sessionHours, TOKEN_PATTERN } from "./tokens";

export type TeamSession = {
  memberId: string;
  teamId: string;
  userId: string;
  roleId: string;
  roleName: string;
  permissions: PermissionMap;
};

export class TeamAuthError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// A downgraded or suspended owner locks the team out; checked at most once a minute per owner.
const ownerCheckCache = new Map<string, { ok: boolean; at: number }>();
const OWNER_CHECK_TTL_MS = 60_000;

async function ownerAllowsTeam(userId: string): Promise<boolean> {
  const hit = ownerCheckCache.get(userId);
  if (hit && Date.now() - hit.at < OWNER_CHECK_TTL_MS) return hit.ok;
  const owner = await queryOne<any>("SELECT is_active, is_deleted FROM users WHERE id = $1", [userId]);
  let ok = Boolean(owner && owner.is_active !== false && owner.is_deleted !== true);
  if (ok) {
    const limits = await getTeamLimits(userId);
    ok = limits.enabled && limits.maxMembers > 0;
  }
  ownerCheckCache.set(userId, { ok, at: Date.now() });
  return ok;
}

export function clearOwnerCheck(userId?: string) {
  if (userId) ownerCheckCache.delete(userId);
  else ownerCheckCache.clear();
}

async function permissionsForRole(roleId: string): Promise<PermissionMap> {
  const rows = await query<any>("SELECT * FROM team_permissions WHERE role_id = $1", [roleId]);
  return rowsToPermissionMap(rows);
}

// Same response time whether or not the email exists.
const DUMMY_HASH = bcrypt.hashSync("team-management-timing-guard", 10);

export class TeamAuthService {
  static async login(emailInput: unknown, password: unknown, meta: { userAgent?: string; ip?: string } = {}) {
    const email = normalizeEmail(emailInput);
    if (!email || typeof password !== "string" || !password) throw new TeamAuthError(400, "Email and password are required");

    const row = await queryOne<any>(
      `SELECT m.*, t.user_id, t.name AS team_name, t.settings AS team_settings,
              r.name AS role_name, r.display_name AS role_display_name
       FROM team_members m
       JOIN teams t ON t.id = m.team_id
       JOIN team_roles r ON r.id = m.role_id
       WHERE lower(m.email) = $1
       ORDER BY m.created_at LIMIT 1`,
      [email],
    );
    const valid = await bcrypt.compare(password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !valid) throw new TeamAuthError(401, "Invalid email or password");
    if (row.status !== "active") throw new TeamAuthError(403, "Your team account is not active. Contact your account owner.");
    clearOwnerCheck(row.user_id);
    if (!(await ownerAllowsTeam(row.user_id))) {
      throw new TeamAuthError(403, "Team access is not available on this account's plan. Contact your account owner.");
    }

    const token = newSessionToken();
    const hours = sessionHours(row.team_settings);
    await query(
      `INSERT INTO team_member_sessions (member_id, team_id, token, expires_at, user_agent, ip_address)
       VALUES ($1, $2, $3, now() + make_interval(hours => $4), $5, $6)`,
      [row.id, row.team_id, hashToken(token), hours, meta.userAgent?.slice(0, 1000) ?? null, meta.ip?.slice(0, 45) ?? null],
    );
    await query("UPDATE team_members SET last_login_at = now() WHERE id = $1", [row.id]);
    // Keep the table small: drop this member's expired sessions.
    await query("DELETE FROM team_member_sessions WHERE member_id = $1 AND expires_at < now()", [row.id]);

    const permissions = await permissionsForRole(row.role_id);
    return {
      token,
      expiresInHours: hours,
      member: {
        id: row.id,
        email: row.email,
        firstName: row.first_name,
        lastName: row.last_name,
        name: [row.first_name, row.last_name].filter(Boolean).join(" ") || row.email,
        status: row.status,
        role: { id: row.role_id, name: row.role_display_name, key: row.role_name },
      },
      team: { id: row.team_id, name: row.team_name, type: "user" as const, parentUserId: row.user_id },
      permissions,
    };
  }

  /** null when the token is not a live user-team session. Never throws. */
  static async validateSession(token: string): Promise<TeamSession | null> {
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return null;
    try {
      if (!(await isTeamManagementEnabled())) return null;
      const row = await queryOne<any>(
        `SELECT s.id AS session_id, s.last_activity_at, m.id AS member_id, m.team_id, m.role_id, m.status,
                r.display_name AS role_name, t.user_id
         FROM team_member_sessions s
         JOIN team_members m ON m.id = s.member_id
         JOIN team_roles r ON r.id = m.role_id
         JOIN teams t ON t.id = m.team_id
         WHERE s.token = $1 AND s.expires_at > now()`,
        [hashToken(token)],
      );
      if (!row || row.status !== "active") return null;
      if (!(await ownerAllowsTeam(row.user_id))) return null;
      // Touch at most once a minute.
      if (!row.last_activity_at || Date.now() - new Date(row.last_activity_at).getTime() > 60_000) {
        await query("UPDATE team_member_sessions SET last_activity_at = now() WHERE id = $1", [row.session_id]);
      }
      return {
        memberId: row.member_id,
        teamId: row.team_id,
        userId: row.user_id,
        roleId: row.role_id,
        roleName: row.role_name,
        permissions: await permissionsForRole(row.role_id),
      };
    } catch (e) {
      console.error("[TeamManagement] Session validation failed:", e);
      return null;
    }
  }

  static async me(token: string) {
    const session = await this.validateSession(token);
    if (!session) return null;
    const row = await queryOne<any>(
      `SELECT m.*, r.name AS role_key, r.display_name AS role_name, t.name AS team_name, t.user_id
       FROM team_members m JOIN team_roles r ON r.id = m.role_id JOIN teams t ON t.id = m.team_id
       WHERE m.id = $1`,
      [session.memberId],
    );
    if (!row) return null;
    return {
      member: {
        id: row.id,
        email: row.email,
        firstName: row.first_name,
        lastName: row.last_name,
        name: [row.first_name, row.last_name].filter(Boolean).join(" ") || row.email,
        status: row.status,
        lastLoginAt: row.last_login_at,
        role: { id: row.role_id, name: row.role_name, key: row.role_key },
      },
      team: { id: row.team_id, name: row.team_name, type: "user" as const, parentUserId: row.user_id },
      permissions: session.permissions,
    };
  }

  static async logout(token: string) {
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return;
    await query("DELETE FROM team_member_sessions WHERE token = $1", [hashToken(token)]);
  }

  static async changeOwnPassword(token: string, currentPassword: unknown, newPassword: unknown) {
    const session = await this.validateSession(token);
    if (!session) throw new TeamAuthError(401, "Session expired");
    if (typeof newPassword !== "string" || newPassword.length < 8 || newPassword.length > 128) {
      throw new TeamAuthError(400, "New password must be 8 to 128 characters");
    }
    const row = await queryOne<any>("SELECT password_hash FROM team_members WHERE id = $1", [session.memberId]);
    if (!row || typeof currentPassword !== "string" || !(await bcrypt.compare(currentPassword, row.password_hash))) {
      throw new TeamAuthError(400, "Current password is incorrect");
    }
    await query("UPDATE team_members SET password_hash = $2 WHERE id = $1", [session.memberId, await bcrypt.hash(newPassword, 10)]);
    // Sign out other devices, keep this one.
    await query("DELETE FROM team_member_sessions WHERE member_id = $1 AND token <> $2", [session.memberId, hashToken(token)]);
  }
}
