/**
 * PLT-04: business profile and modules.
 *
 *   GET   /api/workspace                    profile + every module's state
 *   PATCH /api/workspace                    { legalName, industry, country, currency, defaultLanguage, timezone }
 *   PATCH /api/workspace/modules            { module, enabled }
 *   GET PUT /api/workspace/pronunciations   AGT-07: { entries: [{ term, sayAs }] } — applied to every agent's calls
 *   GET   /api/admin/workspaces/:userId     (admin) the account's workspace
 *   PATCH /api/admin/workspaces/:userId     (admin) { overrides: { module: "on" | "off" | null } }
 *   GET   /api/module-access                read-only module states for navigation (any signed-in
 *                                           person, incl. team members without Settings access)
 */
import { Router, type Request, type Response } from "express";
import { checkAdminOrTeamMember, requireAdminPermission } from "../middleware/admin-auth";
import { getModuleStates, getWorkspace, setAdminOverrides, setModule, updateProfile, WorkspaceError } from "../services/workspace";
import { pool } from "../db";

type AuthedRequest = Request & { userId?: string };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: unknown) => {
    if (e instanceof WorkspaceError) return res.status(e.status).json({ success: false, error: e.message, ...(e.code ? { code: e.code } : {}) });
    console.error("[Workspace]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new WorkspaceError(401, "Authentication required");
  return req.userId;
}

export function createWorkspaceRoutes(): Router {
  const router = Router();
  router.get("/", wrap(async (req, res) => res.json({ success: true, data: await getWorkspace(userIdOf(req)) })));
  router.patch("/", wrap(async (req, res) => res.json({ success: true, data: await updateProfile(userIdOf(req), req.body || {}) })));
  router.patch("/modules", wrap(async (req, res) => {
    res.json({ success: true, data: await setModule(userIdOf(req), req.body?.module, req.body?.enabled) });
  }));
  // AGT-07: how brand names and places are said on calls
  router.get("/pronunciations", wrap(async (req, res) => {
    const { getPronunciations } = await import("../voices/extras");
    res.json({ success: true, data: await getPronunciations(userIdOf(req)) });
  }));
  router.put("/pronunciations", wrap(async (req, res) => {
    const [{ savePronunciations }, { VoiceInputError }] = await Promise.all([import("../voices/extras"), import("@shared/voice")]);
    try {
      res.json({ success: true, data: await savePronunciations(userIdOf(req), req.body) });
    } catch (e) {
      if (e instanceof VoiceInputError) throw new WorkspaceError(400, e.message);
      throw e;
    }
  }));
  return router;
}

export function createModuleAccessRoute(): Router {
  const router = Router();
  router.get("/", wrap(async (req, res) => {
    const states = await getModuleStates(userIdOf(req));
    res.json({ success: true, data: Object.values(states) });
  }));
  return router;
}

export function createAdminWorkspaceRoutes(): Router {
  const router = Router();
  router.use(checkAdminOrTeamMember as any);
  const target = async (id: string) => {
    const { rows } = await pool.query(`SELECT id FROM users WHERE id = $1`, [id]);
    if (!rows[0]) throw new WorkspaceError(404, "User not found");
    return rows[0].id as string;
  };
  router.get("/:userId", requireAdminPermission("users", "view_users", "read") as any, wrap(async (req, res) => {
    res.json({ success: true, data: await getWorkspace(await target(req.params.userId)) });
  }));
  router.patch("/:userId", requireAdminPermission("users", "edit_users", "update") as any, wrap(async (req, res) => {
    res.json({ success: true, data: await setAdminOverrides(await target(req.params.userId), req.body?.overrides) });
  }));
  return router;
}
