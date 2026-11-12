/**
 * IND-01 / AGT-08 API.
 *   /api/onboarding     GET /   ·  POST /step { step, data }  ·  POST /finish { skipped? }  ·  POST /test-chat { employeeId, history }
 *   /api/industry-packs GET /?lang   ·  POST /:key/install { language? }   ·  POST /:key/test
 */
import { Router, type Request, type Response } from "express";
import { finish, getOnboarding, OnboardingError, saveStep, testChat } from "./onboarding";
import { installPack, listPacks, PackError, testPack } from "./packs";

const userIdOf = (req: Request) => (req as Request & { userId?: string }).userId!;
const wrap = (fn: (req: Request) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req).then((data) => res.json({ success: true, data })).catch((e: any) => {
    const status = e instanceof OnboardingError || e instanceof PackError ? e.status : typeof e?.status === "number" && e.status < 500 ? e.status : 500;
    if (status >= 500) console.error("[Onboarding]", e);
    res.status(status).json({ success: false, error: status >= 500 ? "Something went wrong. Please try again." : e.message, code: e?.code });
  });
};

export function createOnboardingRoutes(): Router {
  const r = Router();
  r.get("/", wrap((req) => getOnboarding(userIdOf(req))));
  r.post("/step", wrap((req) => saveStep(userIdOf(req), req.body?.step, req.body?.data ?? {})));
  r.post("/finish", wrap((req) => finish(userIdOf(req), req.body?.skipped === true)));
  r.post("/test-chat", wrap((req) => testChat(userIdOf(req), req.body?.employeeId, req.body?.history)));
  return r;
}

export function createIndustryPackRoutes(): Router {
  const r = Router();
  r.get("/", wrap((req) => listPacks(userIdOf(req), req.query.lang)));
  r.post("/:key/install", wrap((req) => installPack(userIdOf(req), req.params.key, { language: req.body?.language })));
  r.post("/:key/test", wrap((req) => testPack(userIdOf(req), req.params.key)));
  return r;
}
