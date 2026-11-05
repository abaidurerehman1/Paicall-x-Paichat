/**
 * Messaging plugin: WhatsApp (Meta Cloud API) + email templates for AI agents, and a
 * WhatsApp conversations inbox.
 *
 * Signed-in routes (account owner, or a team member whose role allows Messaging):
 *   GET  /api/messaging/status
 *   GET/PUT/DELETE /api/messaging/meta-whatsapp/settings · POST /api/messaging/meta-whatsapp/test
 *   GET  /api/messaging/meta-whatsapp/templates[?refresh=1&all=1] · POST /api/messaging/meta-whatsapp/send-test
 *   GET  /api/messaging/whatsway/settings · GET /api/messaging/whatsway/templates   (not connected yet)
 *   GET/POST /api/messaging/email-templates · PATCH/DELETE /api/messaging/email-templates/:id
 *   POST /api/messaging/email-templates/:id/test · GET /api/messaging/email-logs
 *   GET  /api/messaging/conversations · POST /api/messaging/conversations (start with a template)
 *   GET/POST /api/messaging/conversations/:id/messages · POST /api/messaging/conversations/:id/read
 *
 * Public webhooks:
 *   GET/POST /api/webhooks/messaging/meta/:webhookToken            (Meta → incoming messages, receipts)
 *   POST /api/webhooks/messaging/send-email/:secret/:elevenLabsAgentId
 *   POST /api/webhooks/messaging/send-whatsapp/:secret/:elevenLabsAgentId
 *
 * Core also imports metaWhatsAppService / whatswayService from this file (server/routes/agent-routes.ts).
 */
import crypto from "crypto";
import express, { type Express, type Request, type RequestHandler, type Response } from "express";
import { setCoreServices, type CoreServices } from "./services/core-bridge";
import { safeEqual } from "./services/crypto";
import { emailTemplateService, EmailTemplateError } from "./services/email-template.service";
import { elevenLabsSendEmail, elevenLabsSendWhatsApp, findAgentByElevenLabsId } from "./services/elevenlabs-tools";
import { MetaApiError, metaWhatsAppService } from "./services/meta-whatsapp.service";
import { normalizePhone } from "./services/phone";
import { whatsAppConversationService } from "./services/whatsapp-conversation.service";
import { whatswayService } from "./services/whatsway.service";

export { metaWhatsAppService, MetaWhatsAppService } from "./services/meta-whatsapp.service";
export { whatswayService } from "./services/whatsway.service";
export { whatsAppConversationService } from "./services/whatsapp-conversation.service";
export { emailTemplateService } from "./services/email-template.service";

type Options = {
  sessionAuthMiddleware: RequestHandler;
  adminAuthMiddleware: RequestHandler;
  messagingServices?: CoreServices;
};

function sendError(res: Response, e: unknown) {
  if (e instanceof EmailTemplateError) return res.status(e.status).json({ success: false, error: e.message });
  if (e instanceof MetaApiError) {
    const status = e.status && e.status >= 400 && e.status < 500 ? 400 : 502;
    return res.status(status).json({ success: false, error: e.message });
  }
  console.error("[Messaging]", e);
  return res.status(500).json({ success: false, error: "Something went wrong. Please try again." });
}

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response) => {
  fn(req, res).catch((e) => sendError(res, e));
};

function userId(req: Request): string {
  const id = (req as any).userId;
  if (!id) throw new EmailTemplateError(401, "Authentication required");
  return String(id);
}

function webhookTokenOk(token: string | undefined, core: CoreServices) {
  if (!core.validateWebhookToken) return false;
  try {
    return core.validateWebhookToken(token);
  } catch {
    return false;
  }
}

export function registerMessagingRoutes(app: Express, options: Options) {
  const core = options.messagingServices || {};
  setCoreServices(core);
  if (!core.sendEmail) console.warn("[Messaging] Core email service not provided: email templates cannot be sent");

  // ── Signed-in API ──
  const api = express.Router();
  api.use(options.sessionAuthMiddleware);

  api.get("/status", wrap(async (req, res) => {
    const uid = userId(req);
    const meta = await metaWhatsAppService.getSettings(uid);
    res.json({
      success: true,
      data: {
        whatsapp: { provider: meta?.isActive ? "meta" : null, connected: Boolean(meta?.isActive), whatswayAvailable: whatswayService.available },
        email: { available: Boolean(core.sendEmail) },
        unread: await whatsAppConversationService.unreadTotal(uid),
      },
    });
  }));

  // Meta WhatsApp
  api.get("/meta-whatsapp/settings", wrap(async (req, res) => {
    res.json({ success: true, data: await metaWhatsAppService.getSettings(userId(req)) });
  }));
  api.put("/meta-whatsapp/settings", wrap(async (req, res) => {
    res.json({ success: true, data: await metaWhatsAppService.saveSettings(userId(req), req.body || {}) });
  }));
  api.delete("/meta-whatsapp/settings", wrap(async (req, res) => {
    await metaWhatsAppService.deleteSettings(userId(req));
    res.json({ success: true });
  }));
  api.post("/meta-whatsapp/test", wrap(async (req, res) => {
    res.json({ success: true, data: await metaWhatsAppService.testConnection(userId(req)) });
  }));
  api.get("/meta-whatsapp/templates", wrap(async (req, res) => {
    const uid = userId(req);
    const settings = await metaWhatsAppService.getSettings(uid);
    if (!settings?.isActive) return res.json({ success: true, data: [] });
    const data = await metaWhatsAppService.getTemplates(uid, { refresh: req.query.refresh === "1", approvedOnly: req.query.all !== "1" });
    res.json({ success: true, data });
  }));
  api.post("/meta-whatsapp/send-test", wrap(async (req, res) => {
    const uid = userId(req);
    const { to, templateName, language } = req.body || {};
    const phone = normalizePhone(to);
    if (!phone) return res.status(400).json({ success: false, error: "Enter the phone number with country code, e.g. +92 300 1234567" });
    const sent = await metaWhatsAppService.sendTemplate(uid, phone, String(templateName || ""), String(language || "en_US"), []);
    const conv = await whatsAppConversationService.getOrCreateConversation(uid, phone);
    await whatsAppConversationService.addMessage({
      conversationId: conv.id, userId: uid, direction: "outbound", senderType: "user", messageType: "template",
      content: `[Template: ${templateName}]`, templateName: String(templateName), metaMessageId: sent.messageId, status: "sent",
      metadata: { source: "test" },
    });
    res.json({ success: true, data: { messageId: sent.messageId, conversationId: conv.id } });
  }));

  // WhatsWay: not connected yet (see services/whatsway.service.ts)
  api.get("/whatsway/settings", wrap(async (req, res) => {
    res.json({ success: true, data: await whatswayService.getSettings(userId(req)) });
  }));
  api.get("/whatsway/templates", wrap(async (req, res) => {
    res.json({ success: true, data: await whatswayService.getTemplates(userId(req)) });
  }));

  // Email templates
  api.get("/email-templates", wrap(async (req, res) => {
    res.json({ success: true, data: await emailTemplateService.list(userId(req)), emailAvailable: Boolean(core.sendEmail) });
  }));
  api.post("/email-templates", wrap(async (req, res) => {
    res.status(201).json({ success: true, data: await emailTemplateService.create(userId(req), req.body || {}) });
  }));
  api.patch("/email-templates/:id", wrap(async (req, res) => {
    res.json({ success: true, data: await emailTemplateService.update(userId(req), req.params.id, req.body || {}) });
  }));
  api.delete("/email-templates/:id", wrap(async (req, res) => {
    await emailTemplateService.remove(userId(req), req.params.id);
    res.json({ success: true });
  }));
  api.post("/email-templates/:id/test", wrap(async (req, res) => {
    const uid = userId(req);
    const template = await emailTemplateService.get(uid, req.params.id);
    if (!template) return res.status(404).json({ success: false, error: "Template not found" });
    const vars = req.body?.variables && typeof req.body.variables === "object" ? req.body.variables : {};
    const result = await emailTemplateService.sendTemplate(uid, template, String(req.body?.to || ""), vars);
    if (!result.success) return res.status(400).json({ success: false, error: result.error || "Email failed" });
    res.json({ success: true });
  }));
  api.get("/email-logs", wrap(async (req, res) => {
    res.json({ success: true, data: await emailTemplateService.recentLogs(userId(req), Number(req.query.limit) || 50) });
  }));

  // Conversations
  api.get("/conversations", wrap(async (req, res) => {
    const data = await whatsAppConversationService.listConversations(userId(req), {
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      limit: Number(req.query.limit) || 50,
      offset: Number(req.query.offset) || 0,
    });
    res.json({ success: true, data });
  }));
  api.post("/conversations", wrap(async (req, res) => {
    // Starting a chat must use an approved template (Meta rule).
    const uid = userId(req);
    const phone = normalizePhone(req.body?.phone);
    const templateName = typeof req.body?.templateName === "string" ? req.body.templateName : "";
    if (!phone) return res.status(400).json({ success: false, error: "Enter the phone number with country code" });
    if (!templateName) return res.status(400).json({ success: false, error: "Choose an approved template to start the chat" });
    const sent = await metaWhatsAppService.sendTemplate(uid, phone, templateName, String(req.body?.language || "en_US"), []);
    const conv = await whatsAppConversationService.getOrCreateConversation(uid, phone, typeof req.body?.contactName === "string" ? req.body.contactName.slice(0, 255) : null);
    await whatsAppConversationService.addMessage({
      conversationId: conv.id, userId: uid, direction: "outbound", senderType: "user", messageType: "template",
      content: `[Template: ${templateName}]`, templateName, metaMessageId: sent.messageId, status: "sent",
    });
    res.status(201).json({ success: true, data: await whatsAppConversationService.getConversation(uid, conv.id) });
  }));
  api.get("/conversations/:id/messages", wrap(async (req, res) => {
    const uid = userId(req);
    const conv = await whatsAppConversationService.getConversation(uid, req.params.id);
    if (!conv) return res.status(404).json({ success: false, error: "Conversation not found" });
    const messages = await whatsAppConversationService.getMessages(uid, conv.id, {
      limit: Number(req.query.limit) || 100,
      before: typeof req.query.before === "string" ? req.query.before : undefined,
    });
    res.json({ success: true, data: { conversation: conv, messages } });
  }));
  api.post("/conversations/:id/messages", wrap(async (req, res) => {
    const uid = userId(req);
    const conv = await whatsAppConversationService.getConversation(uid, req.params.id);
    if (!conv) return res.status(404).json({ success: false, error: "Conversation not found" });
    if (!conv.canReplyFreely) {
      return res.status(400).json({ success: false, error: "WhatsApp only allows free text within 24 hours of the customer's last message. Send an approved template instead.", code: "WINDOW_CLOSED" });
    }
    const text = String(req.body?.text || "");
    const sent = await metaWhatsAppService.sendText(uid, conv.contactPhone, text);
    const tm = (req as any).teamMember;
    const message = await whatsAppConversationService.addMessage({
      conversationId: conv.id, userId: uid, direction: "outbound", senderType: "user", messageType: "text",
      content: text.trim(), metaMessageId: sent.messageId, status: "sent",
      metadata: tm?.memberId ? { teamMemberId: tm.memberId } : null,
    });
    res.status(201).json({ success: true, data: message });
  }));
  api.post("/conversations/:id/read", wrap(async (req, res) => {
    await whatsAppConversationService.markRead(userId(req), req.params.id);
    res.json({ success: true });
  }));

  app.use("/api/messaging", api);

  // ── Public webhooks ──
  const hooks = express.Router();

  // CHT-01: one webhook for every number connected through Embedded Signup (the platform's Meta
  // app). Signed with the platform app secret; each change is routed to the account that owns
  // the receiving number (or the WhatsApp Business account for account-level events).
  hooks.get("/meta", wrap(async (req, res) => {
    const platform = core.metaPlatform?.();
    const token = req.query["hub.verify_token"];
    if (!platform?.verifyToken || req.query["hub.mode"] !== "subscribe" || typeof token !== "string" || !safeEqual(token, platform.verifyToken)) {
      return res.sendStatus(403);
    }
    res.type("text/plain").send(String(req.query["hub.challenge"] ?? ""));
  }));

  hooks.post("/meta", wrap(async (req, res) => {
    const platform = core.metaPlatform?.();
    if (!platform?.appSecret) return res.sendStatus(404);
    const raw = (req as any).rawBody as Buffer | undefined;
    const header = req.get("x-hub-signature-256");
    const expected = raw ? `sha256=${crypto.createHmac("sha256", platform.appSecret).update(raw).digest("hex")}` : "";
    if (!raw || typeof header !== "string" || !safeEqual(header, expected)) return res.sendStatus(401);
    res.sendStatus(200);
    for (const entry of req.body?.entry || []) {
      for (const change of entry?.changes || []) {
        const phoneId = change?.value?.metadata?.phone_number_id;
        const row = phoneId ? await metaWhatsAppService.findByPhoneNumberId(String(phoneId)) : await metaWhatsAppService.findByBusinessAccountId(String(entry?.id ?? ""));
        if (!row) continue;
        metaWhatsAppService.handleWebhookPayload(row as any, { entry: [{ id: entry.id, changes: [change] }] })
          .catch((e) => console.error("[Messaging] Webhook processing failed:", e));
      }
    }
  }));

  hooks.get("/meta/:webhookToken", wrap(async (req, res) => {
    const row = await metaWhatsAppService.findByWebhookToken(req.params.webhookToken);
    if (!row || !metaWhatsAppService.verifyWebhookHandshake(row, req.query["hub.mode"], req.query["hub.verify_token"])) {
      return res.sendStatus(403);
    }
    res.type("text/plain").send(String(req.query["hub.challenge"] ?? ""));
  }));

  hooks.post("/meta/:webhookToken", wrap(async (req, res) => {
    const row = await metaWhatsAppService.findByWebhookToken(req.params.webhookToken);
    if (!row) return res.sendStatus(404);
    const raw = (req as any).rawBody as Buffer | undefined;
    if (!metaWhatsAppService.verifySignature(row, raw, req.get("x-hub-signature-256"))) return res.sendStatus(401);
    // Answer at once; Meta retries slow or failed deliveries.
    res.sendStatus(200);
    metaWhatsAppService.handleWebhookPayload(row, req.body).catch((e) => console.error("[Messaging] Webhook processing failed:", e));
  }));

  hooks.post("/send-email/:secret/:agentId", wrap(async (req, res) => {
    if (!webhookTokenOk(req.params.secret, core)) return res.status(401).json({ success: false, message: "Unauthorized" });
    const agent = await findAgentByElevenLabsId(req.params.agentId);
    if (!agent) return res.status(404).json({ success: false, message: "Agent not found" });
    const blocked = await agentGate(agent, "agent.send_email", `Send email to ${String(req.body?.recipient_email ?? "").slice(0, 120)}`, req.body);
    if (blocked) return res.json(blocked);
    res.json(await elevenLabsSendEmail(agent, req.body || {}));
  }));

  hooks.post("/send-whatsapp/:secret/:agentId", wrap(async (req, res) => {
    if (!webhookTokenOk(req.params.secret, core)) return res.status(401).json({ success: false, message: "Unauthorized" });
    const agent = await findAgentByElevenLabsId(req.params.agentId);
    if (!agent) return res.status(404).json({ success: false, message: "Agent not found" });
    const blocked = await agentGate(agent, "agent.send_whatsapp", `Send WhatsApp to ${String(req.body?.phone_number ?? "").slice(0, 40)}`, req.body);
    if (blocked) return res.json(blocked);
    res.json(await elevenLabsSendWhatsApp(agent, req.body || {}));
  }));

  app.use("/api/webhooks/messaging", hooks);

  /** AGT-03 (host's permission check, when the host provides it): null = go ahead, else the answer for the agent. */
  async function agentGate(agent: { id: string; user_id: string }, actionKey: string, title: string, body: any) {
    if (typeof core.gateAgentAction !== "function") return null;
    const g = await core.gateAgentAction({
      userId: agent.user_id, agentId: agent.id, actionKey, title, channel: "voice",
      payload: { kind: "voice_follow_up", toolName: actionKey.replace("agent.", ""), params: body ?? {} },
    });
    return g.allowed ? null : { success: false, message: g.message };
  }

  console.log("[Messaging] Routes registered: /api/messaging, /api/webhooks/messaging");
}

export default registerMessagingRoutes;
