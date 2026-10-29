/**
 * Teams owned by account users: members, roles, permissions and the activity log.
 *
 * Core calls TeamService.logActivity() (server/routes/crm-routes.ts) through the
 * team-management adapter; everything else is used by this plugin's routes.
 */
import bcrypt from "bcrypt";
import type { PoolClient } from "pg";
import { query, queryOne, withTransaction } from "./db";
import { DEFAULT_ROLES, rowsToPermissionMap, sanitizePermissions, USER_SECTIONS, type PermissionMap } from "./permissions";
import { getTeamLimits } from "./plan-limits";
import { BCRYPT_ROUNDS, isStrongEnough, normalizeEmail } from "./tokens";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MEMBER_STATUSES = ["active", "suspended", "deactivated"] as const;

export class TeamError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

type Actor = { memberId?: string | null; ip?: string | null };

function memberRow(r: any) {
  return {
    id: r.id,
    email: r.email,
    firstName: r.first_name,
    lastName: r.last_name,
    name: [r.first_name, r.last_name].filter(Boolean).join(" ") || r.email,
    status: r.status,
    role: r.role_id ? { id: r.role_id, name: r.role_display_name ?? r.role_name, key: r.role_name } : undefined,
    lastLoginAt: r.last_login_at,
    invitedAt: r.invited_at,
    createdAt: r.created_at,
  };
}

async function writePermissions(client: PoolClient, roleId: string, permissions: PermissionMap) {
  await client.query("DELETE FROM team_permissions WHERE role_id = $1", [roleId]);
  for (const s of USER_SECTIONS) {
    for (const sub of s.subsections) {
      const f = permissions[s.id][sub.id];
      await client.query(
        `INSERT INTO team_permissions (role_id, section, subsection, can_create, can_read, can_update, can_delete)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [roleId, s.id, sub.id, f.canCreate, f.canRead, f.canUpdate, f.canDelete],
      );
    }
  }
}

export class TeamService {
  static async getTeamByOwner(userId: string) {
    return queryOne<any>("SELECT * FROM teams WHERE user_id = $1", [userId]);
  }

  /** The owner's team, created with the default roles the first time it is needed. */
  static async getOrCreateTeam(userId: string) {
    const existing = await this.getTeamByOwner(userId);
    if (existing) return existing;
    return withTransaction(async (client) => {
      const owner = (await client.query("SELECT name, email FROM users WHERE id = $1", [userId])).rows[0];
      if (!owner) throw new TeamError(404, "User not found");
      const inserted = await client.query(
        `INSERT INTO teams (user_id, name) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING RETURNING *`,
        [userId, `${owner.name || owner.email}'s Team`.slice(0, 255)],
      );
      if (!inserted.rows[0]) {
        // Created by a parallel request.
        return (await client.query("SELECT * FROM teams WHERE user_id = $1", [userId])).rows[0];
      }
      const team = inserted.rows[0];
      for (const role of DEFAULT_ROLES) {
        const r = await client.query(
          `INSERT INTO team_roles (team_id, name, display_name, description, is_system, is_default)
           VALUES ($1, $2, $3, $4, true, $5) RETURNING id`,
          [team.id, role.name, role.displayName, role.description, role.isDefault],
        );
        await writePermissions(client, r.rows[0].id, role.permissions);
      }
      return team;
    });
  }

  static async getTeamSummary(userId: string) {
    const team = await this.getOrCreateTeam(userId);
    const limits = await getTeamLimits(userId);
    const counts = await queryOne<any>(
      `SELECT
         (SELECT count(*)::int FROM team_members WHERE team_id = $1 AND status <> 'deactivated') AS members,
         (SELECT count(*)::int FROM team_roles WHERE team_id = $1 AND is_system = false) AS custom_roles`,
      [team.id],
    );
    return {
      team: { id: team.id, name: team.name, description: team.description, createdAt: team.created_at },
      limits: {
        ...limits,
        enabled: limits.enabled && limits.maxMembers > 0,
        usedMembers: counts?.members ?? 0,
        usedCustomRoles: counts?.custom_roles ?? 0,
      },
      catalog: USER_SECTIONS,
    };
  }

  static async updateTeam(userId: string, input: { name?: unknown; description?: unknown }) {
    const team = await this.getOrCreateTeam(userId);
    const name = typeof input.name === "string" && input.name.trim() ? input.name.trim().slice(0, 255) : team.name;
    const description = typeof input.description === "string" ? input.description.slice(0, 2000) : team.description;
    await query("UPDATE teams SET name = $2, description = $3 WHERE id = $1", [team.id, name, description]);
    return { id: team.id, name, description };
  }

  // ── Members ────────────────────────────────────────────────────────────────

  static async listMembers(teamId: string) {
    const rows = await query<any>(
      `SELECT m.*, r.name AS role_name, r.display_name AS role_display_name
       FROM team_members m JOIN team_roles r ON r.id = m.role_id
       WHERE m.team_id = $1 ORDER BY m.created_at`,
      [teamId],
    );
    return rows.map(memberRow);
  }

  private static async getMember(teamId: string, memberId: string) {
    if (!UUID.test(memberId)) throw new TeamError(404, "Team member not found");
    const m = await queryOne<any>("SELECT * FROM team_members WHERE id = $1 AND team_id = $2", [memberId, teamId]);
    if (!m) throw new TeamError(404, "Team member not found");
    return m;
  }

  private static async getRoleInTeam(teamId: string, roleId: unknown) {
    if (typeof roleId !== "string" || !UUID.test(roleId)) throw new TeamError(400, "Choose a role");
    const role = await queryOne<any>("SELECT * FROM team_roles WHERE id = $1 AND team_id = $2", [roleId, teamId]);
    if (!role) throw new TeamError(400, "Role not found in this team");
    return role;
  }

  static async createMember(ownerUserId: string, input: any, actor: Actor = {}) {
    const team = await this.getOrCreateTeam(ownerUserId);
    const limits = await getTeamLimits(ownerUserId);
    if (!limits.enabled || limits.maxMembers <= 0) {
      throw new TeamError(403, `Your ${limits.planDisplayName} plan does not include team members. Upgrade to add your team.`, "PLAN_LIMIT");
    }
    const used = await queryOne<any>(
      "SELECT count(*)::int AS n FROM team_members WHERE team_id = $1 AND status <> 'deactivated'",
      [team.id],
    );
    if ((used?.n ?? 0) >= limits.maxMembers) {
      throw new TeamError(403, `Your plan allows ${limits.maxMembers} team member(s). Remove one or upgrade to add more.`, "PLAN_LIMIT");
    }

    const email = normalizeEmail(input?.email);
    if (!email) throw new TeamError(400, "Enter a valid email address");
    if (!isStrongEnough(input?.password)) throw new TeamError(400, "Password must be 8 to 128 characters");
    const role = input?.roleId
      ? await this.getRoleInTeam(team.id, input.roleId)
      : await queryOne<any>("SELECT * FROM team_roles WHERE team_id = $1 AND is_default = true ORDER BY created_at LIMIT 1", [team.id]);
    if (!role) throw new TeamError(400, "Choose a role");
    if (role.name === "team_admin" && actor.memberId) {
      throw new TeamError(403, "Only the account owner can add Team Admins");
    }

    // Team member login is by email alone, so an email can belong to one team only.
    const taken = await queryOne("SELECT 1 FROM team_members WHERE lower(email) = $1", [email]);
    if (taken) throw new TeamError(409, "This email is already a member of a team");

    const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
    const row = await queryOne<any>(
      `INSERT INTO team_members (team_id, email, password_hash, first_name, last_name, role_id, status, invited_by, invited_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, now()) RETURNING *`,
      [
        team.id,
        email,
        passwordHash,
        typeof input.firstName === "string" ? input.firstName.trim().slice(0, 100) || null : null,
        typeof input.lastName === "string" ? input.lastName.trim().slice(0, 100) || null : null,
        role.id,
        actor.memberId ?? null,
      ],
    );
    await this.logActivity(team.id, actor.memberId ?? null, "member.created", "team_member", row.id, { email, role: role.name, byOwner: !actor.memberId }, actor.ip);
    return memberRow({ ...row, role_name: role.name, role_display_name: role.display_name });
  }

  static async updateMember(ownerUserId: string, memberId: string, input: any, actor: Actor = {}) {
    const team = await this.getOrCreateTeam(ownerUserId);
    const member = await this.getMember(team.id, memberId);
    if (actor.memberId && actor.memberId === memberId && (input?.roleId || input?.status)) {
      throw new TeamError(403, "You cannot change your own role or status");
    }
    const currentRole = await queryOne<any>("SELECT name FROM team_roles WHERE id = $1", [member.role_id]);
    if (actor.memberId && currentRole?.name === "team_admin") {
      throw new TeamError(403, "Only the account owner can change a Team Admin");
    }

    const sets: string[] = [];
    const params: unknown[] = [member.id];
    const changed: Record<string, unknown> = {};
    const set = (col: string, val: unknown) => {
      params.push(val);
      sets.push(`${col} = $${params.length}`);
    };

    if (typeof input?.firstName === "string") { set("first_name", input.firstName.trim().slice(0, 100) || null); changed.firstName = true; }
    if (typeof input?.lastName === "string") { set("last_name", input.lastName.trim().slice(0, 100) || null); changed.lastName = true; }
    if (input?.roleId && input.roleId !== member.role_id) {
      const role = await this.getRoleInTeam(team.id, input.roleId);
      if (role.name === "team_admin" && actor.memberId) throw new TeamError(403, "Only the account owner can make someone a Team Admin");
      set("role_id", role.id);
      changed.role = role.name;
    }
    if (input?.status !== undefined && input.status !== member.status) {
      if (!MEMBER_STATUSES.includes(input.status)) throw new TeamError(400, "Status must be active, suspended or deactivated");
      if (input.status === "active" && member.status !== "active") {
        const limits = await getTeamLimits(ownerUserId);
        const used = await queryOne<any>(
          "SELECT count(*)::int AS n FROM team_members WHERE team_id = $1 AND status <> 'deactivated' AND id <> $2",
          [team.id, member.id],
        );
        if (member.status === "deactivated" && (!limits.enabled || (used?.n ?? 0) >= limits.maxMembers)) {
          throw new TeamError(403, "Your plan's team member limit is reached", "PLAN_LIMIT");
        }
      }
      set("status", input.status);
      changed.status = input.status;
    }
    if (input?.password !== undefined && input.password !== "") {
      if (!isStrongEnough(input.password)) throw new TeamError(400, "Password must be 8 to 128 characters");
      set("password_hash", await bcrypt.hash(input.password, BCRYPT_ROUNDS));
      changed.password = true;
    }
    if (!sets.length) return (await this.listMembers(team.id)).find((m) => m.id === member.id);

    await withTransaction(async (client) => {
      await client.query(`UPDATE team_members SET ${sets.join(", ")} WHERE id = $1`, params);
      // A new role, status or password takes effect now: sign the member out everywhere.
      if (changed.role || changed.status || changed.password) {
        await client.query("DELETE FROM team_member_sessions WHERE member_id = $1", [member.id]);
      }
    });
    await this.logActivity(team.id, actor.memberId ?? null, "member.updated", "team_member", member.id, { email: member.email, ...changed }, actor.ip);
    return (await this.listMembers(team.id)).find((m) => m.id === member.id);
  }

  static async deleteMember(ownerUserId: string, memberId: string, actor: Actor = {}) {
    const team = await this.getOrCreateTeam(ownerUserId);
    const member = await this.getMember(team.id, memberId);
    if (actor.memberId === memberId) throw new TeamError(403, "You cannot remove yourself");
    const role = await queryOne<any>("SELECT name FROM team_roles WHERE id = $1", [member.role_id]);
    if (actor.memberId && role?.name === "team_admin") throw new TeamError(403, "Only the account owner can remove a Team Admin");
    await query("DELETE FROM team_members WHERE id = $1", [member.id]); // sessions cascade
    await this.logActivity(team.id, actor.memberId ?? null, "member.removed", "team_member", null, { email: member.email, memberId: member.id }, actor.ip);
  }

  // ── Roles ──────────────────────────────────────────────────────────────────

  static async listRoles(teamId: string) {
    const roles = await query<any>(
      `SELECT r.*, (SELECT count(*)::int FROM team_members m WHERE m.role_id = r.id) AS member_count
       FROM team_roles r WHERE r.team_id = $1 ORDER BY r.is_system DESC, r.created_at`,
      [teamId],
    );
    const perms = await query<any>(
      `SELECT p.* FROM team_permissions p JOIN team_roles r ON r.id = p.role_id WHERE r.team_id = $1`,
      [teamId],
    );
    return roles.map((r) => ({
      id: r.id,
      key: r.name,
      name: r.display_name,
      description: r.description,
      isSystem: r.is_system,
      isDefault: r.is_default,
      memberCount: r.member_count,
      editable: r.name !== "team_admin",
      permissions: rowsToPermissionMap(perms.filter((p) => p.role_id === r.id)),
    }));
  }

  static async createRole(ownerUserId: string, input: any, actor: Actor = {}) {
    const team = await this.getOrCreateTeam(ownerUserId);
    const limits = await getTeamLimits(ownerUserId);
    const used = await queryOne<any>("SELECT count(*)::int AS n FROM team_roles WHERE team_id = $1 AND is_system = false", [team.id]);
    if (!limits.enabled || limits.maxCustomRoles <= 0) {
      throw new TeamError(403, `Your ${limits.planDisplayName} plan does not include custom roles. Use the built-in roles or upgrade.`, "PLAN_LIMIT");
    }
    if ((used?.n ?? 0) >= limits.maxCustomRoles) {
      throw new TeamError(403, `Your plan allows ${limits.maxCustomRoles} custom role(s)`, "PLAN_LIMIT");
    }
    const displayName = typeof input?.name === "string" ? input.name.trim().slice(0, 255) : "";
    if (!displayName) throw new TeamError(400, "Enter a role name");
    const key = `custom_${displayName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60) || "role"}`;
    const permissions = sanitizePermissions(input?.permissions);
    // Only the owner can hand out team management rights.
    if (actor.memberId) permissions.team.members = { canCreate: false, canRead: permissions.team.members.canRead, canUpdate: false, canDelete: false };

    const roleId = await withTransaction(async (client) => {
      const dup = await client.query("SELECT 1 FROM team_roles WHERE team_id = $1 AND (name = $2 OR lower(display_name) = lower($3))", [team.id, key, displayName]);
      if (dup.rows.length) throw new TeamError(409, "A role with this name already exists");
      const r = await client.query(
        `INSERT INTO team_roles (team_id, name, display_name, description, is_system, is_default)
         VALUES ($1, $2, $3, $4, false, false) RETURNING id`,
        [team.id, key, displayName, typeof input?.description === "string" ? input.description.slice(0, 2000) : null],
      );
      await writePermissions(client, r.rows[0].id, permissions);
      return r.rows[0].id as string;
    });
    await this.logActivity(team.id, actor.memberId ?? null, "role.created", "team_role", roleId, { name: displayName }, actor.ip);
    return (await this.listRoles(team.id)).find((r) => r.id === roleId);
  }

  static async updateRole(ownerUserId: string, roleId: string, input: any, actor: Actor = {}) {
    const team = await this.getOrCreateTeam(ownerUserId);
    const role = await this.getRoleInTeam(team.id, roleId);
    if (role.name === "team_admin") throw new TeamError(403, "The Team Admin role always has full access");
    if (actor.memberId) {
      const own = await queryOne<any>("SELECT role_id FROM team_members WHERE id = $1", [actor.memberId]);
      if (own?.role_id === role.id) throw new TeamError(403, "You cannot change your own role's permissions");
    }

    await withTransaction(async (client) => {
      if (!role.is_system) {
        const displayName = typeof input?.name === "string" && input.name.trim() ? input.name.trim().slice(0, 255) : role.display_name;
        const description = typeof input?.description === "string" ? input.description.slice(0, 2000) : role.description;
        const dup = await client.query("SELECT 1 FROM team_roles WHERE team_id = $1 AND lower(display_name) = lower($2) AND id <> $3", [team.id, displayName, role.id]);
        if (dup.rows.length) throw new TeamError(409, "A role with this name already exists");
        await client.query("UPDATE team_roles SET display_name = $2, description = $3 WHERE id = $1", [role.id, displayName, description]);
      }
      if (input?.permissions) {
        const permissions = sanitizePermissions(input.permissions);
        if (actor.memberId) {
          // Members with team access cannot grant team management to anyone.
          const current = await client.query("SELECT * FROM team_permissions WHERE role_id = $1 AND section = 'team'", [role.id]);
          const cur = current.rows[0];
          permissions.team.members = {
            canCreate: cur?.can_create ?? false,
            canRead: cur?.can_read ?? false,
            canUpdate: cur?.can_update ?? false,
            canDelete: cur?.can_delete ?? false,
          };
        }
        await writePermissions(client, role.id, permissions);
      }
    });
    await this.logActivity(team.id, actor.memberId ?? null, "role.updated", "team_role", role.id, { name: role.display_name, permissions: Boolean(input?.permissions) }, actor.ip);
    return (await this.listRoles(team.id)).find((r) => r.id === role.id);
  }

  static async deleteRole(ownerUserId: string, roleId: string, actor: Actor = {}) {
    const team = await this.getOrCreateTeam(ownerUserId);
    const role = await this.getRoleInTeam(team.id, roleId);
    if (role.is_system) throw new TeamError(403, "Built-in roles cannot be deleted");
    const inUse = await queryOne<any>("SELECT count(*)::int AS n FROM team_members WHERE role_id = $1", [role.id]);
    if ((inUse?.n ?? 0) > 0) throw new TeamError(409, "Move the members in this role to another role first");
    await query("DELETE FROM team_roles WHERE id = $1", [role.id]); // permissions cascade
    await this.logActivity(team.id, actor.memberId ?? null, "role.deleted", "team_role", null, { name: role.display_name, roleId: role.id }, actor.ip);
  }

  // ── Activity ───────────────────────────────────────────────────────────────

  /** Signature used by core (crm-routes.ts). Never throws: logging must not break the request. */
  static async logActivity(
    teamId: string,
    memberId: string | null,
    action: string,
    targetType?: string | null,
    targetId?: string | null,
    metadata?: Record<string, any> | null,
    ip?: string | null,
  ) {
    try {
      const uuidTarget = targetId && UUID.test(String(targetId)) ? String(targetId) : null;
      const meta = { ...(metadata || {}), ...(targetId && !uuidTarget ? { targetId: String(targetId) } : {}) };
      await query(
        `INSERT INTO team_activity_logs (team_id, member_id, action, target_type, target_id, metadata, ip_address)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [teamId, memberId && UUID.test(memberId) ? memberId : null, String(action).slice(0, 100), targetType ? String(targetType).slice(0, 100) : null, uuidTarget, JSON.stringify(meta), ip ? String(ip).slice(0, 45) : null],
      );
    } catch (e) {
      console.error("[TeamManagement] Failed to write activity log:", e);
    }
  }

  static async listActivity(teamId: string, limit = 50, offset = 0) {
    const rows = await query<any>(
      `SELECT l.*, m.email AS member_email, m.first_name, m.last_name
       FROM team_activity_logs l LEFT JOIN team_members m ON m.id = l.member_id
       WHERE l.team_id = $1 ORDER BY l.created_at DESC LIMIT $2 OFFSET $3`,
      [teamId, Math.min(Math.max(limit, 1), 200), Math.max(offset, 0)],
    );
    return rows.map((r) => ({
      id: r.id,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      metadata: r.metadata,
      ipAddress: r.ip_address,
      createdAt: r.created_at,
      actor: r.member_id
        ? { type: "member", id: r.member_id, email: r.member_email, name: [r.first_name, r.last_name].filter(Boolean).join(" ") || r.member_email }
        : { type: "owner" },
    }));
  }
}
