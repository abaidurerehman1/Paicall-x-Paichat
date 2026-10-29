/**
 * Team Management plugin: routes.
 *
 * User teams (account owner + invited members, /team/login):
 *   POST /api/team/auth/login · GET /api/team/auth/me · POST /api/team/auth/logout
 *   POST /api/team/auth/change-password
 *   GET/PATCH /api/team · /api/team/members · /api/team/roles · GET /api/team/activity
 *     (owner, or a member whose role has team access; checked by the team context middleware)
 *
 * Admin team (platform staff, /admin/team/login):
 *   POST /api/admin/team/auth/login · GET /api/admin/team/auth/me · POST /api/admin/team/auth/logout
 *   /api/admin/team/members · /api/admin/team/roles · GET /api/admin/team/activity
 *     (platform admin, or an admin team member with the Super Admin role)
 */
import express, { type Express, type NextFunction, type Request, type RequestHandler, type Response } from "express";
import { AdminTeamService, type AdminActor } from "./services/admin-team.service";
import { TeamAuthError, TeamAuthService, clearOwnerCheck } from "./services/team-auth.service";
import { TeamError, TeamService } from "./services/team.service";
import { bearerToken } from "./services/tokens";

type Options = { sessionAuthMiddleware: RequestHandler; adminAuthMiddleware: RequestHandler };

// ── helpers ──────────────────────────────────────────────────────────────────

function sendError(res: Response, e: unknown) {
  if (e instanceof TeamError || e instanceof TeamAuthError) {
    return res.status(e.status).json({ error: e.message, ...(e instanceof TeamError && e.code ? { code: e.code } : {}) });
  }
  console.error("[TeamManagement]", e);
  return res.status(500).json({ error: "Something went wrong. Please try again." });
}

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e) => sendError(res, e));
};

/** 10 failed logins per 15 minutes per IP+email. */
const failedLogins = new Map<string, { count: number; first: number }>();
const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_MAX = 10;

function loginKey(req: Request) {
  return `${req.ip}|${String(req.body?.email || "").trim().toLowerCase()}`;
}
function loginBlocked(req: Request) {
  const e = failedLogins.get(loginKey(req));
  if (!e) return false;
  if (Date.now() - e.first > LOGIN_WINDOW_MS) {
    failedLogins.delete(loginKey(req));
    return false;
  }
  return e.count >= LOGIN_MAX;
}
function loginFailed(req: Request) {
  const k = loginKey(req);
  const e = failedLogins.get(k);
  if (!e || Date.now() - e.first > LOGIN_WINDOW_MS) failedLogins.set(k, { count: 1, first: Date.now() });
  else e.count++;
  if (failedLogins.size > 10_000) failedLogins.clear();
}

function ownerId(req: Request): string {
  const id = (req as any).userId;
  if (!id) throw new TeamError(401, "Authentication required");
  return String(id);
}

function teamActor(req: Request) {
  const tm = (req as any).teamMember;
  return { memberId: tm && !tm.isAdminTeam ? (tm.memberId as string) : null, ip: req.ip ?? null };
}

async function adminActor(req: Request): Promise<AdminActor | null> {
  const r = req as any;
  if (r.isAdmin) return { isMainAdmin: true, memberId: null, ip: req.ip ?? null };
  if (r.adminTeamMember?.memberId && (await AdminTeamService.isSuperAdminMember(r.adminTeamMember.memberId))) {
    return { isMainAdmin: false, memberId: r.adminTeamMember.memberId, ip: req.ip ?? null };
  }
  return null;
}

function requireAdminTeamManager(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    adminActor(req)
      .then((actor) => {
        if (!actor) return res.status(403).json({ error: "Only the platform admin or a Super Admin can manage the admin team" });
        (req as any).adminActor = actor;
        next();
      })
      .catch((e) => sendError(res, e));
  };
}

// ── registration ─────────────────────────────────────────────────────────────

export function registerTeamManagementRoutes(app: Express, options: Options) {
  const json = express.json({ limit: "100kb" });

  // Built-in admin roles get any permission rows core checks but the seed never created.
  // Retried because the database is busiest while the app is still starting.
  const ensureCatalog = (attempt: number) => {
    AdminTeamService.ensureCatalog().catch((e) => {
      if (attempt < 3) setTimeout(() => ensureCatalog(attempt + 1), 15_000 * attempt);
      else console.error("[TeamManagement] Admin permission catalog check failed:", e);
    });
  };
  ensureCatalog(1);

  // ── user team: member auth ──
  const teamAuth = express.Router();
  teamAuth.use(json);

  teamAuth.post("/login", wrap(async (req, res) => {
    if (loginBlocked(req)) return res.status(429).json({ error: "Too many login attempts. Try again in 15 minutes." });
    try {
      const result = await TeamAuthService.login(req.body?.email, req.body?.password, { userAgent: req.get("user-agent"), ip: req.ip });
      await TeamService.logActivity(result.team.id, result.member.id, "auth.login", "team_member", result.member.id, {}, req.ip);
      res.json(result);
    } catch (e) {
      if (e instanceof TeamAuthError && e.status === 401) loginFailed(req);
      throw e;
    }
  }));

  teamAuth.get("/me", wrap(async (req, res) => {
    const token = bearerToken(req.headers.authorization);
    const me = token ? await TeamAuthService.me(token) : null;
    if (!me) return res.status(401).json({ error: "Session expired. Please sign in again." });
    res.json(me);
  }));

  teamAuth.post("/logout", wrap(async (req, res) => {
    const token = bearerToken(req.headers.authorization);
    if (token) await TeamAuthService.logout(token);
    res.json({ success: true });
  }));

  teamAuth.post("/change-password", wrap(async (req, res) => {
    const token = bearerToken(req.headers.authorization);
    if (!token) return res.status(401).json({ error: "Authentication required" });
    await TeamAuthService.changeOwnPassword(token, req.body?.currentPassword, req.body?.newPassword);
    res.json({ success: true });
  }));

  app.use("/api/team/auth", teamAuth);

  // ── user team: management (owner JWT; members arrive here with a swapped owner JWT) ──
  const team = express.Router();
  team.use(json, options.sessionAuthMiddleware);

  team.get("/", wrap(async (req, res) => {
    res.json(await TeamService.getTeamSummary(ownerId(req)));
  }));
  team.patch("/", wrap(async (req, res) => {
    res.json(await TeamService.updateTeam(ownerId(req), req.body || {}));
  }));

  team.get("/members", wrap(async (req, res) => {
    const t = await TeamService.getOrCreateTeam(ownerId(req));
    res.json(await TeamService.listMembers(t.id));
  }));
  team.post("/members", wrap(async (req, res) => {
    res.status(201).json(await TeamService.createMember(ownerId(req), req.body || {}, teamActor(req)));
  }));
  team.patch("/members/:id", wrap(async (req, res) => {
    res.json(await TeamService.updateMember(ownerId(req), req.params.id, req.body || {}, teamActor(req)));
  }));
  team.delete("/members/:id", wrap(async (req, res) => {
    await TeamService.deleteMember(ownerId(req), req.params.id, teamActor(req));
    res.json({ success: true });
  }));

  team.get("/roles", wrap(async (req, res) => {
    const t = await TeamService.getOrCreateTeam(ownerId(req));
    res.json(await TeamService.listRoles(t.id));
  }));
  team.post("/roles", wrap(async (req, res) => {
    res.status(201).json(await TeamService.createRole(ownerId(req), req.body || {}, teamActor(req)));
  }));
  team.patch("/roles/:id", wrap(async (req, res) => {
    res.json(await TeamService.updateRole(ownerId(req), req.params.id, req.body || {}, teamActor(req)));
  }));
  team.delete("/roles/:id", wrap(async (req, res) => {
    await TeamService.deleteRole(ownerId(req), req.params.id, teamActor(req));
    res.json({ success: true });
  }));

  team.get("/activity", wrap(async (req, res) => {
    const t = await TeamService.getOrCreateTeam(ownerId(req));
    res.json(await TeamService.listActivity(t.id, Number(req.query.limit) || 50, Number(req.query.offset) || 0));
  }));

  // Lets the owner's UI pick up a plan change at once instead of after the 1-minute cache.
  team.post("/refresh-plan", wrap(async (req, res) => {
    clearOwnerCheck(ownerId(req));
    res.json(await TeamService.getTeamSummary(ownerId(req)));
  }));

  app.use("/api/team", team);

  // ── admin team: auth ──
  const adminAuth = express.Router();
  adminAuth.use(json);

  adminAuth.post("/login", wrap(async (req, res) => {
    if (loginBlocked(req)) return res.status(429).json({ error: "Too many login attempts. Try again in 15 minutes." });
    try {
      res.json(await AdminTeamService.login(req.body?.email, req.body?.password, { userAgent: req.get("user-agent"), ip: req.ip }));
    } catch (e) {
      if (e instanceof TeamError && e.status === 401) loginFailed(req);
      throw e;
    }
  }));

  adminAuth.get("/me", wrap(async (req, res) => {
    const token = bearerToken(req.headers.authorization);
    const me = token ? await AdminTeamService.me(token) : null;
    if (!me) return res.status(401).json({ error: "Session expired. Please sign in again." });
    res.json(me);
  }));

  adminAuth.post("/logout", wrap(async (req, res) => {
    const token = bearerToken(req.headers.authorization);
    if (token) await AdminTeamService.logout(token);
    res.json({ success: true });
  }));

  app.use("/api/admin/team/auth", adminAuth);

  // ── admin team: management ──
  const adminTeam = express.Router();
  adminTeam.use(json, options.adminAuthMiddleware, requireAdminTeamManager());
  const actorOf = (req: Request) => (req as any).adminActor as AdminActor;

  adminTeam.get("/", wrap(async (_req, res) => res.json(await AdminTeamService.overview())));
  adminTeam.get("/members", wrap(async (_req, res) => res.json(await AdminTeamService.listMembers())));
  adminTeam.post("/members", wrap(async (req, res) => res.status(201).json(await AdminTeamService.createMember(req.body || {}, actorOf(req)))));
  adminTeam.patch("/members/:id", wrap(async (req, res) => res.json(await AdminTeamService.updateMember(req.params.id, req.body || {}, actorOf(req)))));
  adminTeam.delete("/members/:id", wrap(async (req, res) => {
    await AdminTeamService.deleteMember(req.params.id, actorOf(req));
    res.json({ success: true });
  }));
  adminTeam.get("/roles", wrap(async (_req, res) => res.json(await AdminTeamService.listRoles())));
  adminTeam.post("/roles", wrap(async (req, res) => res.status(201).json(await AdminTeamService.createRole(req.body || {}, actorOf(req)))));
  adminTeam.patch("/roles/:id", wrap(async (req, res) => res.json(await AdminTeamService.updateRole(req.params.id, req.body || {}, actorOf(req)))));
  adminTeam.delete("/roles/:id", wrap(async (req, res) => {
    await AdminTeamService.deleteRole(req.params.id, actorOf(req));
    res.json({ success: true });
  }));
  adminTeam.get("/activity", wrap(async (req, res) => {
    res.json(await AdminTeamService.listActivity(Number(req.query.limit) || 50, Number(req.query.offset) || 0));
  }));

  adminTeam.get("/user-teams", wrap(async (_req, res) => res.json(await AdminTeamService.listUserTeams())));

  app.use("/api/admin/team", adminTeam);

  console.log("[TeamManagement] Routes registered: /api/team, /api/admin/team");
}

export default registerTeamManagementRoutes;
