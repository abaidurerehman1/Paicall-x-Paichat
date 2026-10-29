/**
 * Admin team: staff who sign in at /admin/team/login and work in the admin panel
 * with the permissions of their role.
 *
 * Core already enforces these permissions (requireAdminPermission in
 * server/middleware/admin-auth.ts) and validates the session token itself
 * (tryAdminTeamToken looks the raw token up in admin_team_sessions). This service
 * issues those sessions and manages members and roles.
 */
import bcrypt from "bcrypt";
import type { PoolClient } from "pg";
import { query, queryOne, withTransaction } from "./db";
import { adminSidebarPermissions, rowsToPermissionMap, type PermissionFlags, type PermissionMap } from "./permissions";
import { BCRYPT_ROUNDS, isStrongEnough, newSessionToken, normalizeEmail, sessionHours, TOKEN_PATTERN } from "./tokens";
import { TeamError } from "./team.service";
import { isTeamManagementEnabled } from "./plugin-enabled";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every section.subsection core checks with requireAdminPermission, grouped for the role editor. */
export const ADMIN_SECTIONS: { id: string; label: string; subsections: { id: string; label: string }[] }[] = [
  { id: "users", label: "Users", subsections: [
    { id: "view_users", label: "View users" }, { id: "edit_users", label: "Edit users" }, { id: "suspend_users", label: "Suspend users" },
    { id: "delete_users", label: "Delete users" }, { id: "manage_credits", label: "Manage credits" }, { id: "manage_plans", label: "Manage user plans" },
  ] },
  { id: "contacts", label: "Contacts", subsections: [
    { id: "view_contacts", label: "View contacts" }, { id: "edit_contacts", label: "Edit contacts" },
    { id: "delete_contacts", label: "Delete contacts" }, { id: "export_contacts", label: "Export contacts" },
  ] },
  { id: "billing", label: "Billing", subsections: [
    { id: "plans", label: "Plans" }, { id: "credits", label: "Credit packages" }, { id: "transactions", label: "Transactions" }, { id: "payments", label: "Payment gateways" },
  ] },
  { id: "phones", label: "Phone numbers", subsections: [{ id: "phone_numbers", label: "Phone numbers" }] },
  { id: "batch_jobs", label: "Batch jobs", subsections: [
    { id: "view_batch_jobs", label: "View batch jobs" }, { id: "manage_batch_jobs", label: "Manage batch jobs" }, { id: "cancel_batch_jobs", label: "Cancel batch jobs" },
  ] },
  { id: "campaigns", label: "Campaigns", subsections: [{ id: "batch_jobs", label: "Campaign batch jobs" }] },
  { id: "call_monitoring", label: "Call monitoring", subsections: [{ id: "all_calls", label: "All calls" }, { id: "banned_words", label: "Banned words" }] },
  { id: "communications", label: "Communications", subsections: [{ id: "email_settings", label: "Email settings" }, { id: "notifications", label: "Notifications" }] },
  { id: "voice_ai", label: "Voice AI", subsections: [
    { id: "twilio_openai_engine", label: "Twilio + OpenAI engine" }, { id: "plivo_openai_engine", label: "Plivo + OpenAI engine" },
    { id: "openai_pool", label: "OpenAI key pool" }, { id: "plivo_settings", label: "Plivo settings" },
  ] },
  { id: "integrations", label: "Integrations", subsections: [{ id: "plivo_settings", label: "Plivo credentials" }] },
  { id: "settings", label: "Settings", subsections: [
    { id: "master_settings", label: "Master settings" }, { id: "edit_settings", label: "Edit settings" }, { id: "system_settings", label: "System settings" },
    { id: "elevenlabs_settings", label: "ElevenLabs" }, { id: "llm_models", label: "LLM models" }, { id: "plugins", label: "Plugins" },
    { id: "seo_settings", label: "SEO" }, { id: "analytics_settings", label: "Analytics" }, { id: "languages_settings", label: "Languages" },
  ] },
];

const SYSTEM_ROLE_LEVEL: Record<string, PermissionFlags> = {
  super_admin: { canCreate: true, canRead: true, canUpdate: true, canDelete: true },
  admin: { canCreate: true, canRead: true, canUpdate: true, canDelete: false },
  support: { canCreate: false, canRead: true, canUpdate: false, canDelete: false },
  viewer: { canCreate: false, canRead: true, canUpdate: false, canDelete: false },
};

function emptyAdminPermissions(): PermissionMap {
  const map: PermissionMap = {};
  for (const s of ADMIN_SECTIONS) {
    map[s.id] = {};
    for (const sub of s.subsections) map[s.id][sub.id] = { canCreate: false, canRead: false, canUpdate: false, canDelete: false };
  }
  return map;
}

function sanitizeAdminPermissions(input: any): PermissionMap {
  const map = emptyAdminPermissions();
  for (const s of ADMIN_SECTIONS) {
    for (const sub of s.subsections) {
      const v = input?.[s.id]?.[sub.id];
      if (!v) continue;
      const any = v.canCreate === true || v.canUpdate === true || v.canDelete === true;
      map[s.id][sub.id] = { canCreate: v.canCreate === true, canRead: v.canRead === true || any, canUpdate: v.canUpdate === true, canDelete: v.canDelete === true };
    }
  }
  return map;
}

async function writeAdminPermissions(client: PoolClient, roleId: string, permissions: PermissionMap) {
  await client.query("DELETE FROM admin_team_permissions WHERE role_id = $1", [roleId]);
  for (const s of ADMIN_SECTIONS) {
    for (const sub of s.subsections) {
      const f = permissions[s.id][sub.id];
      await client.query(
        `INSERT INTO admin_team_permissions (role_id, section, subsection, can_create, can_read, can_update, can_delete)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [roleId, s.id, sub.id, f.canCreate, f.canRead, f.canUpdate, f.canDelete],
      );
    }
  }
}

function memberRow(r: any) {
  return {
    id: r.id,
    email: r.email,
    firstName: r.first_name,
    lastName: r.last_name,
    name: [r.first_name, r.last_name].filter(Boolean).join(" ") || r.email,
    status: r.status,
    role: r.role_id ? { id: r.role_id, name: r.role_display_name, key: r.role_name } : undefined,
    lastLoginAt: r.last_login_at,
    createdAt: r.created_at,
  };
}

const DUMMY_HASH = bcrypt.hashSync("admin-team-timing-guard", 10);

export type AdminActor = { isMainAdmin: boolean; memberId?: string | null; ip?: string | null };

export class AdminTeamService {
  /** The platform admin account that admin team members act as (oldest admin user). */
  static async getAdminUserId(): Promise<string | null> {
    const row = await queryOne<any>(
      "SELECT id FROM users WHERE role = 'admin' AND coalesce(is_deleted, false) = false AND coalesce(is_active, true) ORDER BY created_at LIMIT 1",
    );
    return row?.id ?? null;
  }

  static async getAdminTeam() {
    const team = await queryOne<any>("SELECT * FROM admin_teams ORDER BY created_at LIMIT 1");
    if (team) return team;
    return queryOne<any>("INSERT INTO admin_teams (name) VALUES ('Admin Team') RETURNING *");
  }

  /**
   * Adds permission rows that core enforces but the original seed never created
   * (e.g. settings.plugins), so built-in roles work on every admin page. Existing
   * rows and custom roles are left alone. Safe to run on every start.
   */
  static async ensureCatalog() {
    const team = await this.getAdminTeam();
    const roles = await query<any>("SELECT id, name FROM admin_team_roles WHERE admin_team_id = $1 AND is_system = true", [team.id]);
    let added = 0;
    for (const role of roles) {
      const level = SYSTEM_ROLE_LEVEL[role.name];
      if (!level) continue;
      for (const s of ADMIN_SECTIONS) {
        for (const sub of s.subsections) {
          const r = await query(
            `INSERT INTO admin_team_permissions (role_id, section, subsection, can_create, can_read, can_update, can_delete)
             VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (role_id, section, subsection) DO NOTHING RETURNING id`,
            [role.id, s.id, sub.id, level.canCreate, level.canRead, level.canUpdate, level.canDelete],
          );
          added += r.length;
        }
      }
    }
    if (added) console.log(`[TeamManagement] Added ${added} missing admin permission rows to built-in admin roles`);
  }

  private static async corePermissions(roleId: string): Promise<PermissionMap> {
    return rowsToPermissionMap(await query<any>("SELECT * FROM admin_team_permissions WHERE role_id = $1", [roleId]));
  }

  static async login(emailInput: unknown, password: unknown, meta: { userAgent?: string; ip?: string } = {}) {
    const email = normalizeEmail(emailInput);
    if (!email || typeof password !== "string" || !password) throw new TeamError(400, "Email and password are required");
    const row = await queryOne<any>(
      `SELECT m.*, t.name AS team_name, t.settings AS team_settings, r.name AS role_name, r.display_name AS role_display_name
       FROM admin_team_members m JOIN admin_teams t ON t.id = m.admin_team_id JOIN admin_team_roles r ON r.id = m.role_id
       WHERE lower(m.email) = $1 ORDER BY m.created_at LIMIT 1`,
      [email],
    );
    const valid = await bcrypt.compare(password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !valid) throw new TeamError(401, "Invalid email or password");
    if (row.status !== "active") throw new TeamError(403, "Your admin team account is not active");
    if (!(await this.getAdminUserId())) throw new TeamError(503, "No platform admin account exists");

    const token = newSessionToken();
    const hours = sessionHours(row.team_settings);
    await query(
      `INSERT INTO admin_team_sessions (member_id, admin_team_id, token, expires_at, user_agent, ip_address)
       VALUES ($1, $2, $3, now() + make_interval(hours => $4), $5, $6)`,
      [row.id, row.admin_team_id, token, hours, meta.userAgent?.slice(0, 1000) ?? null, meta.ip?.slice(0, 45) ?? null],
    );
    await query("UPDATE admin_team_members SET last_login_at = now() WHERE id = $1", [row.id]);
    await query("DELETE FROM admin_team_sessions WHERE member_id = $1 AND expires_at < now()", [row.id]);
    await this.logActivity(row.admin_team_id, row.id, "auth.login", "admin_team_member", row.id, {}, meta.ip);

    const core = await this.corePermissions(row.role_id);
    return {
      token,
      expiresInHours: hours,
      member: memberRow(row),
      team: { id: row.admin_team_id, name: row.team_name, type: "admin" as const },
      permissions: adminSidebarPermissions(core, row.role_name === "super_admin"),
    };
  }

  /** Shape the adapter expects: { memberId, teamId, adminId, roleId, roleName, permissions }. Never throws. */
  static async validateSession(token: string) {
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return null;
    try {
      if (!(await isTeamManagementEnabled())) return null;
      const row = await queryOne<any>(
        `SELECT s.member_id, s.admin_team_id, m.role_id, m.status, r.name AS role_key, r.display_name AS role_name
         FROM admin_team_sessions s JOIN admin_team_members m ON m.id = s.member_id JOIN admin_team_roles r ON r.id = m.role_id
         WHERE s.token = $1 AND s.expires_at > now()`,
        [token],
      );
      if (!row || row.status !== "active") return null;
      const adminId = await this.getAdminUserId();
      if (!adminId) return null;
      return {
        memberId: row.member_id,
        teamId: row.admin_team_id,
        adminId,
        roleId: row.role_id,
        roleName: row.role_name,
        roleKey: row.role_key,
        permissions: await this.corePermissions(row.role_id),
      };
    } catch (e) {
      console.error("[TeamManagement] Admin session validation failed:", e);
      return null;
    }
  }

  static async me(token: string) {
    const session = await this.validateSession(token);
    if (!session) return null;
    const row = await queryOne<any>(
      `SELECT m.*, r.name AS role_name, r.display_name AS role_display_name, t.name AS team_name
       FROM admin_team_members m JOIN admin_team_roles r ON r.id = m.role_id JOIN admin_teams t ON t.id = m.admin_team_id
       WHERE m.id = $1`,
      [session.memberId],
    );
    if (!row) return null;
    return {
      member: memberRow(row),
      team: { id: row.admin_team_id, name: row.team_name, type: "admin" as const },
      permissions: adminSidebarPermissions(session.permissions, session.roleKey === "super_admin"),
    };
  }

  static async logout(token: string) {
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return;
    await query("DELETE FROM admin_team_sessions WHERE token = $1", [token]);
  }

  // ── Management (main admin, or an admin team member with the super_admin role) ──

  static async isSuperAdminMember(memberId: string): Promise<boolean> {
    if (!UUID.test(memberId)) return false;
    const row = await queryOne<any>(
      `SELECT r.name FROM admin_team_members m JOIN admin_team_roles r ON r.id = m.role_id WHERE m.id = $1 AND m.status = 'active'`,
      [memberId],
    );
    return row?.name === "super_admin";
  }

  static async overview() {
    const team = await this.getAdminTeam();
    return { team: { id: team.id, name: team.name }, catalog: ADMIN_SECTIONS };
  }

  static async listMembers() {
    const team = await this.getAdminTeam();
    const rows = await query<any>(
      `SELECT m.*, r.name AS role_name, r.display_name AS role_display_name
       FROM admin_team_members m JOIN admin_team_roles r ON r.id = m.role_id
       WHERE m.admin_team_id = $1 ORDER BY m.created_at`,
      [team.id],
    );
    return rows.map(memberRow);
  }

  private static async roleInTeam(teamId: string, roleId: unknown) {
    if (typeof roleId !== "string" || !UUID.test(roleId)) throw new TeamError(400, "Choose a role");
    const role = await queryOne<any>("SELECT * FROM admin_team_roles WHERE id = $1 AND admin_team_id = $2", [roleId, teamId]);
    if (!role) throw new TeamError(400, "Role not found");
    return role;
  }

  private static async memberInTeam(teamId: string, memberId: string) {
    if (!UUID.test(memberId)) throw new TeamError(404, "Admin team member not found");
    const m = await queryOne<any>("SELECT * FROM admin_team_members WHERE id = $1 AND admin_team_id = $2", [memberId, teamId]);
    if (!m) throw new TeamError(404, "Admin team member not found");
    return m;
  }

  static async createMember(input: any, actor: AdminActor) {
    const team = await this.getAdminTeam();
    const email = normalizeEmail(input?.email);
    if (!email) throw new TeamError(400, "Enter a valid email address");
    if (!isStrongEnough(input?.password)) throw new TeamError(400, "Password must be 8 to 128 characters");
    const role = await this.roleInTeam(team.id, input?.roleId);
    if (role.name === "super_admin" && !actor.isMainAdmin) throw new TeamError(403, "Only the platform admin can add Super Admins");
    const max = Number(team.settings?.maxMembers ?? 50);
    const used = await queryOne<any>("SELECT count(*)::int AS n FROM admin_team_members WHERE admin_team_id = $1 AND status <> 'deactivated'", [team.id]);
    if ((used?.n ?? 0) >= max) throw new TeamError(403, `The admin team is limited to ${max} members`);
    if (await queryOne("SELECT 1 FROM admin_team_members WHERE lower(email) = $1", [email])) {
      throw new TeamError(409, "This email is already on the admin team");
    }
    const row = await queryOne<any>(
      `INSERT INTO admin_team_members (admin_team_id, email, password_hash, first_name, last_name, role_id, status, invited_by, invited_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, now()) RETURNING *`,
      [
        team.id, email, await bcrypt.hash(input.password, BCRYPT_ROUNDS),
        typeof input.firstName === "string" ? input.firstName.trim().slice(0, 100) || null : null,
        typeof input.lastName === "string" ? input.lastName.trim().slice(0, 100) || null : null,
        role.id, actor.memberId ?? null,
      ],
    );
    await this.logActivity(team.id, actor.memberId ?? null, "member.created", "admin_team_member", row.id, { email, role: role.name }, actor.ip);
    return memberRow({ ...row, role_name: role.name, role_display_name: role.display_name });
  }

  static async updateMember(memberId: string, input: any, actor: AdminActor) {
    const team = await this.getAdminTeam();
    const member = await this.memberInTeam(team.id, memberId);
    const currentRole = await queryOne<any>("SELECT name FROM admin_team_roles WHERE id = $1", [member.role_id]);
    if (!actor.isMainAdmin && currentRole?.name === "super_admin" && actor.memberId !== memberId) {
      throw new TeamError(403, "Only the platform admin can change a Super Admin");
    }
    if (actor.memberId === memberId && (input?.roleId || input?.status)) throw new TeamError(403, "You cannot change your own role or status");

    const sets: string[] = [];
    const params: unknown[] = [member.id];
    const changed: Record<string, unknown> = {};
    const set = (col: string, val: unknown) => { params.push(val); sets.push(`${col} = $${params.length}`); };

    if (typeof input?.firstName === "string") set("first_name", input.firstName.trim().slice(0, 100) || null);
    if (typeof input?.lastName === "string") set("last_name", input.lastName.trim().slice(0, 100) || null);
    if (input?.roleId && input.roleId !== member.role_id) {
      const role = await this.roleInTeam(team.id, input.roleId);
      if (role.name === "super_admin" && !actor.isMainAdmin) throw new TeamError(403, "Only the platform admin can make someone a Super Admin");
      set("role_id", role.id);
      changed.role = role.name;
    }
    if (input?.status !== undefined && input.status !== member.status) {
      if (!["active", "suspended", "deactivated"].includes(input.status)) throw new TeamError(400, "Status must be active, suspended or deactivated");
      set("status", input.status);
      changed.status = input.status;
    }
    if (input?.password) {
      if (!isStrongEnough(input.password)) throw new TeamError(400, "Password must be 8 to 128 characters");
      set("password_hash", await bcrypt.hash(input.password, BCRYPT_ROUNDS));
      changed.password = true;
    }
    if (sets.length) {
      await withTransaction(async (client) => {
        await client.query(`UPDATE admin_team_members SET ${sets.join(", ")} WHERE id = $1`, params);
        if (changed.role || changed.status || changed.password) {
          await client.query("DELETE FROM admin_team_sessions WHERE member_id = $1", [member.id]);
        }
      });
      await this.logActivity(team.id, actor.memberId ?? null, "member.updated", "admin_team_member", member.id, { email: member.email, ...changed }, actor.ip);
    }
    return (await this.listMembers()).find((m) => m.id === member.id);
  }

  static async deleteMember(memberId: string, actor: AdminActor) {
    const team = await this.getAdminTeam();
    const member = await this.memberInTeam(team.id, memberId);
    if (actor.memberId === memberId) throw new TeamError(403, "You cannot remove yourself");
    const role = await queryOne<any>("SELECT name FROM admin_team_roles WHERE id = $1", [member.role_id]);
    if (role?.name === "super_admin" && !actor.isMainAdmin) throw new TeamError(403, "Only the platform admin can remove a Super Admin");
    await query("DELETE FROM admin_team_members WHERE id = $1", [member.id]);
    await this.logActivity(team.id, actor.memberId ?? null, "member.removed", "admin_team_member", null, { email: member.email, memberId: member.id }, actor.ip);
  }

  static async listRoles() {
    const team = await this.getAdminTeam();
    const roles = await query<any>(
      `SELECT r.*, (SELECT count(*)::int FROM admin_team_members m WHERE m.role_id = r.id) AS member_count
       FROM admin_team_roles r WHERE r.admin_team_id = $1 ORDER BY r.is_system DESC, r.created_at`,
      [team.id],
    );
    const perms = await query<any>(
      "SELECT p.* FROM admin_team_permissions p JOIN admin_team_roles r ON r.id = p.role_id WHERE r.admin_team_id = $1",
      [team.id],
    );
    return roles.map((r) => ({
      id: r.id,
      key: r.name,
      name: r.display_name,
      description: r.description,
      isSystem: r.is_system,
      isDefault: r.is_default,
      memberCount: r.member_count,
      editable: r.name !== "super_admin",
      permissions: { ...emptyAdminPermissions(), ...rowsToPermissionMap(perms.filter((p) => p.role_id === r.id)) },
    }));
  }

  static async createRole(input: any, actor: AdminActor) {
    const team = await this.getAdminTeam();
    const displayName = typeof input?.name === "string" ? input.name.trim().slice(0, 255) : "";
    if (!displayName) throw new TeamError(400, "Enter a role name");
    const key = `custom_${displayName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60) || "role"}`;
    const roleId = await withTransaction(async (client) => {
      const dup = await client.query("SELECT 1 FROM admin_team_roles WHERE admin_team_id = $1 AND (name = $2 OR lower(display_name) = lower($3))", [team.id, key, displayName]);
      if (dup.rows.length) throw new TeamError(409, "A role with this name already exists");
      const r = await client.query(
        `INSERT INTO admin_team_roles (admin_team_id, name, display_name, description, is_system, is_default) VALUES ($1, $2, $3, $4, false, false) RETURNING id`,
        [team.id, key, displayName, typeof input?.description === "string" ? input.description.slice(0, 2000) : null],
      );
      await writeAdminPermissions(client, r.rows[0].id, sanitizeAdminPermissions(input?.permissions));
      return r.rows[0].id as string;
    });
    await this.logActivity(team.id, actor.memberId ?? null, "role.created", "admin_team_role", roleId, { name: displayName }, actor.ip);
    return (await this.listRoles()).find((r) => r.id === roleId);
  }

  static async updateRole(roleId: string, input: any, actor: AdminActor) {
    const team = await this.getAdminTeam();
    const role = await this.roleInTeam(team.id, roleId);
    if (role.name === "super_admin") throw new TeamError(403, "The Super Admin role always has full access");
    await withTransaction(async (client) => {
      if (!role.is_system) {
        const displayName = typeof input?.name === "string" && input.name.trim() ? input.name.trim().slice(0, 255) : role.display_name;
        const description = typeof input?.description === "string" ? input.description.slice(0, 2000) : role.description;
        await client.query("UPDATE admin_team_roles SET display_name = $2, description = $3 WHERE id = $1", [role.id, displayName, description]);
      }
      if (input?.permissions) await writeAdminPermissions(client, role.id, sanitizeAdminPermissions(input.permissions));
    });
    await this.logActivity(team.id, actor.memberId ?? null, "role.updated", "admin_team_role", role.id, { name: role.display_name }, actor.ip);
    return (await this.listRoles()).find((r) => r.id === role.id);
  }

  static async deleteRole(roleId: string, actor: AdminActor) {
    const team = await this.getAdminTeam();
    const role = await this.roleInTeam(team.id, roleId);
    if (role.is_system) throw new TeamError(403, "Built-in roles cannot be deleted");
    const inUse = await queryOne<any>("SELECT count(*)::int AS n FROM admin_team_members WHERE role_id = $1", [role.id]);
    if ((inUse?.n ?? 0) > 0) throw new TeamError(409, "Move the members in this role to another role first");
    await query("DELETE FROM admin_team_roles WHERE id = $1", [role.id]);
    await this.logActivity(team.id, actor.memberId ?? null, "role.deleted", "admin_team_role", null, { name: role.display_name }, actor.ip);
  }

  /** Read-only overview of every account owner's team (admin "User Teams" tab). */
  static async listUserTeams() {
    const rows = await query<any>(
      `SELECT t.id, t.name, t.created_at, u.id AS owner_id, u.email AS owner_email, u.name AS owner_name, u.plan_type,
              count(m.id) FILTER (WHERE m.status <> 'deactivated')::int AS members,
              count(m.id) FILTER (WHERE m.status = 'active')::int AS active_members,
              max(m.last_login_at) AS last_member_login
       FROM teams t JOIN users u ON u.id = t.user_id LEFT JOIN team_members m ON m.team_id = t.id
       GROUP BY t.id, u.id ORDER BY t.created_at DESC LIMIT 500`,
    );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      createdAt: r.created_at,
      owner: { id: r.owner_id, email: r.owner_email, name: r.owner_name, planType: r.plan_type },
      members: r.members,
      activeMembers: r.active_members,
      lastMemberLogin: r.last_member_login,
    }));
  }

  static async logActivity(teamId: string, memberId: string | null, action: string, targetType?: string | null, targetId?: string | null, metadata?: Record<string, any> | null, ip?: string | null) {
    try {
      await query(
        `INSERT INTO admin_team_activity_logs (admin_team_id, member_id, action, target_type, target_id, metadata, ip_address)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [teamId, memberId && UUID.test(memberId) ? memberId : null, action.slice(0, 100), targetType ?? null, targetId && UUID.test(targetId) ? targetId : null, JSON.stringify(metadata || {}), ip ? String(ip).slice(0, 45) : null],
      );
    } catch (e) {
      console.error("[TeamManagement] Failed to write admin activity log:", e);
    }
  }

  static async listActivity(limit = 50, offset = 0) {
    const team = await this.getAdminTeam();
    const rows = await query<any>(
      `SELECT l.*, m.email AS member_email FROM admin_team_activity_logs l LEFT JOIN admin_team_members m ON m.id = l.member_id
       WHERE l.admin_team_id = $1 ORDER BY l.created_at DESC LIMIT $2 OFFSET $3`,
      [team.id, Math.min(Math.max(limit, 1), 200), Math.max(offset, 0)],
    );
    return rows.map((r) => ({
      id: r.id, action: r.action, targetType: r.target_type, metadata: r.metadata, createdAt: r.created_at,
      actor: r.member_id ? { type: "member", id: r.member_id, email: r.member_email } : { type: "admin" },
    }));
  }
}
