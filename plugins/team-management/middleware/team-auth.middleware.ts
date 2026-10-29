/**
 * Team context for every /api request (mounted by core in server/routes.ts via
 * getTeamContextMiddleware()).
 *
 * Requests with a user-team session token:
 *   1. the member's role must allow the section and action (permissions.decideAccess);
 *   2. the token is swapped for a 5-minute JWT of the account owner, so every existing
 *      route (including the many that accept only owner JWTs) works unchanged on the
 *      owner's data. req.teamMember / req.isTeamMember carry who really made the call.
 *
 * Requests with an admin-team token: core checks those on /api/admin routes; elsewhere
 * they may only read.
 *
 * Owner JWTs, API keys and anonymous requests pass through untouched.
 */
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { AdminTeamService } from "../services/admin-team.service";
import { decideAccess } from "../services/permissions";
import { TeamAuthService } from "../services/team-auth.service";
import { bearerToken, TOKEN_PATTERN } from "../services/tokens";

// Must match server/utils/jwt-secret.ts (core cannot be imported from a plugin).
function jwtSecret(): string {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (process.env.NODE_ENV === "production") throw new Error("JWT_SECRET environment variable must be set in production");
  return "insecure-dev-secret-CHANGE-ME";
}

const OWNER_JWT_TTL = "5m";

export function applyTeamContext() {
  return async function teamContext(req: Request, res: Response, next: NextFunction) {
    const token = bearerToken(req.headers.authorization);
    if (!token || !TOKEN_PATTERN.test(token)) return next();

    const path = (req.originalUrl || req.url).split("?")[0];
    // The member's own session routes read the session token itself.
    if (path.startsWith("/api/team/auth/") || path.startsWith("/api/admin/team/auth/")) return next();
    try {
      const session = await TeamAuthService.validateSession(token);
      if (session) {
        const decision = decideAccess(req.method, path, session.permissions);
        if (!decision.allowed) {
          return res.status(403).json({
            error: decision.reason || "Your team role does not allow this",
            code: "TEAM_PERMISSION_DENIED",
            section: decision.section,
            subsection: decision.subsection,
            action: decision.action,
          });
        }
        req.headers.authorization = `Bearer ${jwt.sign(
          { userId: session.userId, role: "user", teamMemberId: session.memberId },
          jwtSecret(),
          { expiresIn: OWNER_JWT_TTL },
        )}`;
        const r = req as any;
        r.isTeamMember = true;
        r.teamMember = {
          memberId: session.memberId,
          teamId: session.teamId,
          userId: session.userId,
          roleId: session.roleId,
          roleName: session.roleName,
          permissions: session.permissions,
          isAdminTeam: false,
        };
        return next();
      }

      const admin = await AdminTeamService.validateSession(token);
      if (admin) {
        const isAdminApi = path === "/api/admin" || path.startsWith("/api/admin/");
        const isRead = ["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase());
        if (!isAdminApi && !isRead) {
          return res.status(403).json({ error: "Admin team members can only make changes in the admin panel", code: "TEAM_PERMISSION_DENIED" });
        }
      }
    } catch (e) {
      console.error("[TeamManagement] Team context error:", e);
      return res.status(500).json({ error: "Team session check failed" });
    }
    return next();
  };
}
