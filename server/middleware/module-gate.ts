/**
 * PLT-04: answer 403 for the signed-in API of a module that is off for the account.
 *
 * Mounted on /api before the routes. Acts only on requests that carry a user JWT (owners, and
 * team members after the team plugin has swapped their session for the owner's JWT). Provider
 * webhooks, the public chat widget and API-key (MCP) traffic carry no user JWT here and are
 * never affected. Paths come from shared/modules.ts (apiPrefixes).
 */
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { JWT_SECRET } from "../utils/jwt-secret";
import { MODULE_BY_ID, moduleForApiPath } from "@shared/modules";
import { getModuleStates } from "../services/workspace";

export function moduleGate() {
  return async (req: Request, res: Response, next: NextFunction) => {
    const path = (req.originalUrl || req.url).split("?")[0];
    const module = moduleForApiPath(path);
    if (!module) return next();
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return next();
    let userId: string | undefined;
    try {
      userId = (jwt.verify(token, JWT_SECRET) as { userId?: string }).userId;
    } catch {
      return next(); // not a user JWT (admin team session, invalid): the route's own auth decides
    }
    if (!userId) return next();
    try {
      const state = (await getModuleStates(userId))[module];
      if (state.enabled) return next();
      const label = MODULE_BY_ID[module].label;
      return res.status(403).json({
        error:
          state.reason === "plan"
            ? `${label} is not included in your plan. Upgrade to use it.`
            : state.reason === "admin"
              ? `${label} was switched off by the platform admin.`
              : `${label} is switched off for this account. Turn it on in Settings → Business.`,
        code: state.reason === "plan" ? "MODULE_NOT_IN_PLAN" : "MODULE_DISABLED",
        module,
        reason: state.reason,
      });
    } catch (e) {
      // Never block the product because the module check itself failed.
      console.error("[ModuleGate] check failed, allowing request:", e);
      return next();
    }
  };
}
