/**
 * CHT-01: WhatsApp channel API (owner or team member with Messaging access).
 *
 *   GET    /api/whatsapp/embedded-config        { appId, configId, graphVersion } | null (signup not set up)
 *   POST   /api/whatsapp/embedded-signup        { code, phoneNumberId, wabaId } → connected
 *   GET    /api/whatsapp/ai   PUT /api/whatsapp/ai   { enabled, chatbotId }
 *   GET    /api/whatsapp/templates?all=1        all templates with review status (refreshes from Meta)
 *   POST   /api/whatsapp/templates              { name, category, language, body, examples[], header?, footer?, buttons[] } → submitted
 *   DELETE /api/whatsapp/templates/:name
 *   GET    /api/whatsapp/usage?month=YYYY-MM    messages and cost by category
 *   GET    /api/whatsapp/media/:messageId       a received image / voice note / document (private)
 * Webhooks stay in the plugin: /api/webhooks/messaging/meta (Embedded Signup) and /meta/:token (manual).
 */
import fs from "fs";
import path from "path";
import { Router, type Request, type Response } from "express";
import { pool } from "../db";
import { importPlugin } from "../utils/plugin-import";
import { embeddedSignupConfig } from "./config";
import { completeEmbeddedSignup, WhatsAppSetupError } from "./signup";
import { MEDIA_ROOT } from "./inbound";
import { usageSummary } from "./usage";

type AuthedRequest = Request & { userId?: string; isTeamMember?: boolean };
const meta = async () => (await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts")).metaWhatsAppService;

function userIdOf(req: AuthedRequest) {
  if (!req.userId) throw new WhatsAppSetupError(401, "Authentication required");
  return req.userId;
}

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req as AuthedRequest, res).catch((e: any) => {
    if (e instanceof WhatsAppSetupError) return res.status(e.status).json({ success: false, error: e.message });
    if (e?.constructor?.name === "MetaApiError") return res.status(e.status && e.status < 500 ? e.status : 502).json({ success: false, error: e.message, code: e.code });
    console.error("[WhatsApp]", e);
    res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
  });
};

export function createWhatsAppRoutes(): Router {
  const router = Router();

  router.get("/embedded-config", wrap(async (_req, res) => res.json({ success: true, data: embeddedSignupConfig() })));
  router.post("/embedded-signup", wrap(async (req, res) => {
    if (req.isTeamMember) throw new WhatsAppSetupError(403, "Only the account owner can connect WhatsApp");
    res.json({ success: true, data: await completeEmbeddedSignup(userIdOf(req), req.body ?? {}) });
  }));

  router.get("/ai", wrap(async (req, res) => {
    const s = await (await meta()).getSettings(userIdOf(req));
    res.json({ success: true, data: { enabled: Boolean(s?.aiEnabled), chatbotId: s?.aiChatbotId ?? null, connected: Boolean(s?.isActive) } });
  }));
  router.put("/ai", wrap(async (req, res) => {
    const userId = userIdOf(req);
    const enabled = req.body?.enabled === true;
    const chatbotId = typeof req.body?.chatbotId === "string" && req.body.chatbotId ? req.body.chatbotId : null;
    if (enabled && !chatbotId) throw new WhatsAppSetupError(400, "Choose the chatbot (knowledge base) that answers");
    if (chatbotId) {
      const { rows } = await pool.query(`SELECT 1 FROM chat_chatbots WHERE id = $1 AND user_id = $2`, [chatbotId, userId]);
      if (!rows[0]) throw new WhatsAppSetupError(400, "Chatbot not found");
    }
    const s = await (await meta()).setAiSettings(userId, { enabled, chatbotId });
    res.json({ success: true, data: { enabled: s.aiEnabled, chatbotId: s.aiChatbotId } });
  }));

  router.get("/templates", wrap(async (req, res) => {
    const svc = await meta();
    res.json({ success: true, data: await svc.getTemplates(userIdOf(req), { refresh: true, approvedOnly: req.query.all !== "1" }) });
  }));
  router.post("/templates", wrap(async (req, res) => res.status(201).json({ success: true, data: await (await meta()).createTemplate(userIdOf(req), req.body ?? {}) })));
  router.delete("/templates/:name", wrap(async (req, res) => {
    await (await meta()).deleteTemplate(userIdOf(req), req.params.name);
    res.json({ success: true });
  }));

  router.get("/usage", wrap(async (req, res) => res.json({ success: true, data: await usageSummary(userIdOf(req), typeof req.query.month === "string" ? req.query.month : undefined) })));

  router.get("/media/:messageId", wrap(async (req, res) => {
    const userId = userIdOf(req);
    if (!/^[0-9a-f-]{36}$/i.test(req.params.messageId)) return res.sendStatus(404);
    const { rows } = await pool.query(`SELECT metadata FROM messaging_messages WHERE id = $1 AND user_id = $2`, [req.params.messageId, userId]);
    const media = rows[0]?.metadata?.media;
    if (!media?.file || !/^[0-9a-f-]{36}\.[a-z0-9]{2,4}$/i.test(media.file)) return res.sendStatus(404);
    const file = path.join(MEDIA_ROOT, userId, media.file);
    if (!fs.existsSync(file)) return res.sendStatus(404);
    res.setHeader("Content-Type", media.mimeType || "application/octet-stream");
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!/^(image|audio|video)\//.test(media.mimeType || "")) res.setHeader("Content-Disposition", `attachment; filename="${String(media.filename || media.file).replace(/[^\w.\- ]/g, "_")}"`);
    fs.createReadStream(file).pipe(res);
  }));
  return router;
}
