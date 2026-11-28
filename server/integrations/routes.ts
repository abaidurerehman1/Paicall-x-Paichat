/**
 * PLT-08: integrations API.
 *
 * Signed in (owner, or team member with Settings access):
 *   GET    /api/integrations                         catalogue + this account's connections
 *   POST   /api/integrations/:provider/connect        → { authorizeUrl } (browser goes there)
 *   POST   /api/integrations/:provider/connect-credentials  { <field>: value } for API-key providers
 *   POST   /api/integrations/:provider/live-login     → { sessionId } live sign-in window (browser-session providers;
 *                                                     frames and input on ws /ws/integrations/live-login)
 *   POST   /api/integrations/live-login/:id/finish    signed in? → the connection, or { connected: false, message }
 *   DELETE /api/integrations/live-login/:id           close the window, store nothing
 *   POST   /api/integrations/connections/:id/sync     { mode?: "full" | "incremental" }
 *   DELETE /api/integrations/connections/:id          revoke + stop syncing
 *   GET    /api/integrations/connections/:id/logs
 * Public:
 *   GET    /api/integrations/oauth/callback           provider redirect (state is single use)
 *   POST   /api/integrations/webhooks/:provider       provider webhooks (adapter verifies them)
 * Admin:
 *   GET    /api/admin/integrations                    providers + OAuth app settings
 *   PATCH  /api/admin/integrations/:provider          { enabled, clientId, clientSecret }
 *   GET    /api/admin/integrations/proxies            the proxy pool for browser-session providers (no passwords)
 *   POST   /api/admin/integrations/proxies            { address: "host:port:user:pass", label?, country? }
 *   PATCH  /api/admin/integrations/proxies/:id        { label?, country? }
 *   DELETE /api/admin/integrations/proxies/:id        a free proxy only
 *   POST   /api/admin/integrations/proxies/:id/assign   { email, provider }   (unassign: …/unassign)
 *   POST   /api/admin/integrations/proxies/:id/check    the public address seen through it
 */
import { Router, type Request, type RequestHandler, type Response } from "express";
import { checkAdminOrTeamMember, requireAdminPermission } from "../middleware/admin-auth";
import { strictRateLimiter } from "../middleware/rateLimiter";
import { getProvider } from "./registry";
import {
  adminListProviders, adminUpdateProvider, callbackUrl, connectWithCredentials, contextForConnection, disconnect, getLogs, handleCallback,
  IntegrationError, listForUser, requestSync, startConnect,
} from "./service";
import { cancelSyncJobs } from "./sync";
import { cancelLiveLogin, finishLiveLogin, startLiveLogin } from "./browser/live-login";
import {
  ProxyPoolError, addPoolProxy, assignPoolProxy, checkPoolProxy, listPoolProxies, removePoolProxy, unassignPoolProxy, updatePoolProxy,
} from "./browser/proxy-pool";

type AuthedRequest = Request & { userId?: string };

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: unknown) => {
    if (e instanceof IntegrationError) return res.status(e.status).json({ success: false, error: e.message, ...(e.code ? { code: e.code } : {}) });
    if (e instanceof ProxyPoolError) return res.status(e.status).json({ success: false, error: e.message });
    console.error("[Integrations]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

function uid(req: AuthedRequest) {
  if (!req.userId) throw new IntegrationError(401, "Authentication required");
  return req.userId;
}

export function createIntegrationRoutes(auth: RequestHandler): Router {
  const router = Router();

  // ── public ──
  router.get("/oauth/callback", wrap(async (req, res) => {
    const r = await handleCallback(req.query as any);
    const q = new URLSearchParams();
    if (r.provider) q.set("provider", r.provider);
    q.set("result", r.ok ? "connected" : "error");
    if (!r.ok && r.message) q.set("message", r.message.slice(0, 300));
    const back = (r.provider && getProvider(r.provider)?.returnPath) || "/app/integrations";
    res.redirect(302, `${back}${back.includes("?") ? "&" : "?"}${q.toString()}`);
  }));

  router.post("/webhooks/:provider", wrap(async (req, res) => {
    const p = getProvider(req.params.provider);
    if (!p?.webhook) return res.sendStatus(404);
    const connectionId = await p.webhook.verify(req as any);
    if (!connectionId) return res.sendStatus(401);
    const ctx = await contextForConnection(connectionId);
    if (!ctx) return res.sendStatus(410); // disconnected or broken: tell the provider to stop
    res.sendStatus(200); // answer fast; handle after
    p.webhook.handle(ctx, req).catch((e) => console.error(`[Integrations] ${p.id} webhook failed:`, e));
  }));

  // ── signed in ──
  router.get("/", auth, wrap(async (req, res) => {
    res.json({ success: true, data: { providers: await listForUser(uid(req)), redirectUri: callbackUrl() } });
  }));
  router.post("/:provider/connect", auth, wrap(async (req, res) => {
    res.json({ success: true, data: await startConnect(uid(req), req.params.provider) });
  }));
  router.post("/:provider/connect-credentials", auth, strictRateLimiter, wrap(async (req, res) => {
    res.status(201).json({ success: true, data: await connectWithCredentials(uid(req), req.params.provider, req.body) });
  }));
  router.post("/:provider/live-login", auth, strictRateLimiter, wrap(async (req, res) => {
    res.status(201).json({ success: true, data: await startLiveLogin(uid(req), req.params.provider) });
  }));
  router.post("/live-login/:id/finish", auth, wrap(async (req, res) => {
    const r = await finishLiveLogin(req.params.id, uid(req));
    res.status(r.connected ? 201 : 200).json({ success: true, data: r });
  }));
  router.delete("/live-login/:id", auth, wrap(async (req, res) => {
    await cancelLiveLogin(req.params.id, uid(req));
    res.json({ success: true });
  }));
  router.post("/connections/:id/sync", auth, wrap(async (req, res) => {
    const mode = req.body?.mode === "full" || req.body?.mode === "incremental" ? req.body.mode : undefined;
    const r = await requestSync(uid(req), req.params.id, mode);
    res.status(r.ok ? 200 : 502).json({ success: r.ok, data: r, ...(r.ok ? {} : { error: r.message }) });
  }));
  router.delete("/connections/:id", auth, wrap(async (req, res) => {
    const r = await disconnect(uid(req), req.params.id);
    await cancelSyncJobs(req.params.id);
    res.json({ success: true, data: r });
  }));
  router.get("/connections/:id/logs", auth, wrap(async (req, res) => {
    res.json({ success: true, data: await getLogs(uid(req), req.params.id, Number(req.query.limit) || 50) });
  }));

  return router;
}

export function createAdminIntegrationRoutes(): Router {
  const router = Router();
  router.use(checkAdminOrTeamMember as any);
  router.get("/", requireAdminPermission("settings", "system_settings", "read") as any, wrap(async (_req, res) => {
    res.json({ success: true, data: await adminListProviders() });
  }));
  router.patch("/:provider", requireAdminPermission("settings", "system_settings", "update") as any, wrap(async (req, res) => {
    res.json({ success: true, data: await adminUpdateProvider(req.params.provider, req.body || {}) });
  }));

  // ── The proxy pool for browser-session providers (browser/proxy-pool.ts) ──
  const read = requireAdminPermission("settings", "system_settings", "read") as any;
  const update = requireAdminPermission("settings", "system_settings", "update") as any;
  router.get("/proxies", read, wrap(async (_req, res) => {
    res.json({ success: true, data: await listPoolProxies() });
  }));
  router.post("/proxies", update, wrap(async (req, res) => {
    res.status(201).json({ success: true, data: await addPoolProxy(req.body || {}) });
  }));
  router.patch("/proxies/:id", update, wrap(async (req, res) => {
    res.json({ success: true, data: await updatePoolProxy(req.params.id, req.body || {}) });
  }));
  router.delete("/proxies/:id", update, wrap(async (req, res) => {
    await removePoolProxy(req.params.id);
    res.json({ success: true });
  }));
  router.post("/proxies/:id/assign", update, wrap(async (req, res) => {
    const provider = getProvider(String(req.body?.provider ?? ""));
    if (!provider?.browserSession) throw new IntegrationError(400, "Proxies are for integrations that sign in through a browser (Airbnb)");
    res.json({ success: true, data: await assignPoolProxy(req.params.id, { email: req.body?.email, provider: provider.id }) });
  }));
  router.post("/proxies/:id/unassign", update, wrap(async (req, res) => {
    res.json({ success: true, data: await unassignPoolProxy(req.params.id) });
  }));
  router.post("/proxies/:id/check", update, wrap(async (req, res) => {
    res.json({ success: true, data: await checkPoolProxy(req.params.id) });
  }));
  return router;
}
