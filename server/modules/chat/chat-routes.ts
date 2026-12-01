/**
 * Chat platform API (merged from PaiChat).
 *
 * Mounted at /api/chat-platform. Sign-in, sign-up, password reset and change
 * password are PaiCall's /api/auth/* endpoints; these routes use PaiCall's
 * hybrid auth, so team members act for their account owner.
 *
 * The routes in createChatPublicCompatRouter keep the original PaiChat paths
 * (/api/chat, /api/chatbots/:id, /api/v1/chat, ...) so existing website widget
 * embeds, public chatbot links and API integrations keep working unchanged.
 *
 * Changes from PaiChat:
 * - ownership is checked when writing messages, adding knowledge to a chatbot and
 *   linking knowledge (PaiChat accepted another user's chatbot/knowledge id)
 * - /send-email, /send-otp-email and /notify are not carried over: nothing used
 *   them and they let anyone send arbitrary email from the platform
 * - uploaded files are not served publicly (PaiChat exposed them at /uploads)
 */
import { normalizeWidget, widgetOf, type WidgetSettings } from "@shared/chat-widget";
import { filesFromTokens, uploadRoute } from "./visitor-files";
import { normalizeChatTools } from "@shared/chat-tools";
import { Router, type Request, type Response, type NextFunction, type RequestHandler } from "express";
import { chatState } from "../../handover/service";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import multer from "multer";
import { pool } from "../../db";
import { authenticateHybrid, optionalHybridAuth, type HybridAuthRequest } from "../../middleware/hybrid-auth";
import { runChat } from "./chat-engine";
import { CHAT_UPLOADS_DIR, processKnowledge } from "./chat-knowledge";
import { DOCS_ONLY_SYSTEM_PROMPT } from "./chat-text";
import { assertCanCreateChatbot, resolveChatEntitlements, chatLimitsFromPlanRow, chatUsageSummary } from "./chat-plans";
import { fetchAdminStripeAnalytics } from "./chat-admin-stripe";

import { openAiKey } from "../../services/platform-keys";
type Req = HybridAuthRequest & { chatUser?: ChatUser };
type ChatUser = { id: string; email: string; name: string; role: string };

fs.mkdirSync(CHAT_UPLOADS_DIR, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, CHAT_UPLOADS_DIR),
    filename: (req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
      cb(null, `${(req as Req).userId || "anon"}_${Date.now()}_${safe}`);
    },
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const TEXT_TYPES = ["TXT", "MD", "CSV", "JSON", "TEXT"];

function sendError(res: Response, e: any, fallback = "Server error") {
  if (res.headersSent) return;
  res.status(e?.status || 500).json({ error: e?.message || fallback, ...(e?.code ? { code: e.code } : {}) });
}

/** Wrap async handlers so a thrown error becomes a JSON error response. */
const handle = (fn: (req: Req, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res) => {
    fn(req as Req, res).catch((e) => {
      console.error(`[Chat] ${req.method} ${req.originalUrl}:`, e?.message || e);
      sendError(res, e);
    });
  };

async function loadActiveUser(userId: string): Promise<ChatUser | null> {
  const { rows } = await pool.query(
    `SELECT id, email, name, role, is_active, is_deleted FROM users WHERE id = $1`,
    [userId],
  );
  const u = rows[0];
  if (!u || u.is_active === false || u.is_deleted) return null;
  return { id: u.id, email: u.email, name: u.name, role: u.role };
}

/** Signed-in, active account required. */
const requireUser: RequestHandler[] = [
  authenticateHybrid as unknown as RequestHandler,
  (req: Request, res: Response, next: NextFunction) => {
    const r = req as Req;
    if (!r.userId) return res.status(401).json({ error: "Unauthorized" });
    // Team member sessions act within PaiCall's per-section permissions, which have
    // no chat section yet, so chat management is for the account owner only.
    if (r.isTeamMember) {
      return res.status(403).json({ error: "Chatbots are managed by the account owner", code: "CHAT_OWNER_ONLY" });
    }
    loadActiveUser(r.userId)
      .then((user) => {
        if (!user) return res.status(403).json({ error: "Account disabled", code: "ACCOUNT_SUSPENDED" });
        r.chatUser = user;
        next();
      })
      .catch((e) => sendError(res, e));
  },
];

/** Signed-in user if a valid token is sent; anonymous otherwise (widget, public link). */
const optionalUser: RequestHandler[] = [
  optionalHybridAuth as unknown as RequestHandler,
  (req: Request, _res: Response, next: NextFunction) => {
    const r = req as Req;
    if (!r.userId) return next();
    if (r.isTeamMember) {
      // Treated as a visitor (see requireUser).
      r.userId = undefined;
      return next();
    }
    loadActiveUser(r.userId)
      .then((user) => {
        if (user) r.chatUser = user;
        else r.userId = undefined;
        next();
      })
      .catch(() => next());
  },
];

const requireAdmin: RequestHandler[] = [
  ...requireUser,
  (req: Request, res: Response, next: NextFunction) => {
    if ((req as Req).chatUser?.role !== "admin") return res.status(403).json({ error: "Admin access required" });
    next();
  },
];

async function ownsChatbot(chatbotId: string | null | undefined, userId: string): Promise<boolean> {
  if (!chatbotId) return false;
  const { rows } = await pool.query(`SELECT 1 FROM chat_chatbots WHERE id = $1 AND user_id = $2`, [chatbotId, userId]);
  return rows.length > 0;
}

function notFound(message = "Not found") {
  return Object.assign(new Error(message), { status: 404 });
}

async function removeUploadFiles(files: Express.Multer.File[] | undefined) {
  for (const file of files || []) {
    if (!file?.path) continue;
    await fs.promises.unlink(file.path).catch(() => {});
  }
}

/**
 * Delete a chatbot and knowledge rows owned by it (chatbot_id = bot).
 * Used when create+train fails so we never leave an unusable orphan bot.
 * Does not delete library docs that are only linked via chat_chatbot_knowledge.
 */
const KNOWLEDGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A list of knowledge library ids from a form field (a JSON list, or one id); at most 50, each a uuid. */
function libraryIds(raw: unknown): string[] {
  if (raw === undefined || raw === null || raw === "") return [];
  let list: unknown = raw;
  if (typeof raw === "string") {
    try { list = raw.trim().startsWith("[") ? JSON.parse(raw) : [raw]; } catch { throw new Error("knowledge_ids: a list of document ids"); }
  }
  if (!Array.isArray(list) || list.length > 50) throw new Error("knowledge_ids: a list of at most 50 document ids");
  const ids = [...new Set(list.map((x) => String(x ?? "").trim()).filter(Boolean))];
  if (ids.some((id) => !KNOWLEDGE_ID.test(id))) throw new Error("knowledge_ids: not a document id");
  return ids;
}

async function purgeChatbotWithOwnedKnowledge(botId: string, userId: string) {
  const { rows } = await pool.query(
    `SELECT file_url, file_type FROM chat_knowledge_base WHERE chatbot_id = $1 AND user_id = $2`,
    [botId, userId],
  );
  await pool.query(`DELETE FROM chat_knowledge_base WHERE chatbot_id = $1 AND user_id = $2`, [botId, userId]);
  await pool.query(`DELETE FROM chat_chatbots WHERE id = $1 AND user_id = $2`, [botId, userId]);
  for (const row of rows) {
    const fileUrl = row.file_url;
    if (!fileUrl || row.file_type === "URL" || /^https?:\/\//i.test(fileUrl)) continue;
    await fs.promises.unlink(path.join(CHAT_UPLOADS_DIR, path.basename(fileUrl))).catch(() => {});
  }
}

async function addKnowledge(opts: {
  userId: string;
  chatbotId: string | null;
  fileName: string;
  fileType: string;
  fileUrl?: string | null;
  sourceContent?: string | null;
}) {
  const { rows } = await pool.query(
    `INSERT INTO chat_knowledge_base (user_id, chatbot_id, file_name, file_type, file_url, status, source_content)
     VALUES ($1,$2,$3,$4,$5,'pending',$6) RETURNING *`,
    [opts.userId, opts.chatbotId, opts.fileName, opts.fileType, opts.fileUrl ?? null, opts.sourceContent ?? null],
  );
  const kb = rows[0];
  if (opts.chatbotId) {
    await pool.query(
      `INSERT INTO chat_chatbot_knowledge (chatbot_id, knowledge_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [opts.chatbotId, kb.id],
    );
  }
  return kb;
}

async function trainFile(userId: string, chatbotId: string | null, file: Express.Multer.File) {
  const ext = path.extname(file.originalname).replace(".", "").toUpperCase() || "TXT";
  const kb = await addKnowledge({ userId, chatbotId, fileName: file.originalname, fileType: ext, fileUrl: file.filename });
  let type: "document" | "file" = "document";
  let content: string | undefined;
  if (TEXT_TYPES.includes(ext)) {
    type = "file";
    content = await fs.promises.readFile(file.path, "utf8");
  }
  const result = await processKnowledge({ knowledgeId: kb.id, userId, type, content });
  return { kb, result };
}

function normalizeUrl(url: string): { url: string; host: string } {
  const formatted = url.startsWith("http") ? url : `https://${url}`;
  let host: string;
  try {
    host = new URL(formatted).hostname;
  } catch {
    throw Object.assign(new Error("Enter a valid URL"), { status: 400 });
  }
  return { url: formatted, host };
}

function sha256(text: string) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

// ── Shared handlers (also used by the public compatibility router) ──────────

const getChatbot = handle(async (req, res) => {
  const { rows } = await pool.query(`SELECT * FROM chat_chatbots WHERE id = $1`, [req.params.id]);
  const bot = rows[0];
  if (!bot) return res.status(404).json({ error: "Not found" });
  const { rows: settingsRows } = await pool.query(`SELECT * FROM chat_chatbot_settings WHERE chatbot_id = $1`, [bot.id]);
  const settings = settingsRows[0] || null;
  const isOwner = req.chatUser?.id === bot.user_id;
  if (!isOwner) {
    if (!bot.status) return res.status(404).json({ error: "Not found" });
    if (settings && settings.is_public === false) {
      return res.status(403).json({ error: "This chatbot is private" });
    }
    // A public chatbot id sits in the widget snippet on every page that embeds it,
    // so only send what the widget renders — never the system prompt or owner id.
    return res.json({
      data: {
        id: bot.id,
        name: bot.name,
        description: bot.description,
        status: bot.status,
        chatbot_type: bot.chatbot_type,
      },
      settings: settings && {
        chatbot_id: settings.chatbot_id,
        welcome_message: settings.welcome_message,
        primary_color: settings.primary_color,
        avatar_url: settings.avatar_url,
        bubble_style: settings.bubble_style,
        appearance: settings.appearance,
        voice_enabled: settings.voice_enabled,
        lead_capture_enabled: settings.lead_capture_enabled,
        embed_enabled: settings.embed_enabled,
        is_public: settings.is_public,
        // CHT-08: proactive message, uploads, consent notice, language
        widget: widgetOf(settings.widget),
      },
    });
  }
  res.json({ data: bot, settings });
});

const getChatbotMessages = handle(async (req, res) => {
  const sessionId = req.query.session_id ? String(req.query.session_id) : "";
  const { rows: bots } = await pool.query(
    `SELECT c.id, c.user_id, s.is_public
     FROM chat_chatbots c
     LEFT JOIN chat_chatbot_settings s ON s.chatbot_id = c.id
     WHERE c.id = $1`,
    [req.params.id],
  );
  const bot = bots[0];
  if (!bot) return res.status(404).json({ error: "Chatbot not found" });

  const userId = req.chatUser?.id;
  const isOwner = Boolean(userId) && userId === bot.user_id;
  if (!isOwner) {
    if (bot.is_public === false) return res.status(403).json({ error: "This chatbot is private" });
    if (!sessionId) return res.status(400).json({ error: "session_id required" });
  }

  // Owner dashboard sessions are dash_user_<userId>_<botId>. Merge legacy per-browser
  // dash_<botId>_<random> threads into that stable id so history appears on every
  // device. Never touch pub_* (visitors) or api_* sessions.
  if (isOwner && sessionId && sessionId === `dash_user_${userId}_${req.params.id}`) {
    await pool.query(
      `UPDATE chat_messages
       SET session_id = $1
       WHERE chatbot_id = $2
         AND starts_with(session_id, 'dash_' || $2::text || '_')
         AND NOT starts_with(session_id, 'dash_user_')
         AND session_id <> $1`,
      [sessionId, req.params.id],
    );
  }

  const params: unknown[] = [req.params.id];
  let query = `SELECT m.id, m.role, m.content, m.session_id, m.created_at, m.sources
               FROM chat_messages m WHERE m.chatbot_id = $1`;
  if (sessionId) {
    query += ` AND m.session_id = $2`;
    params.push(sessionId);
  }
  query += ` ORDER BY m.created_at ASC LIMIT 500`;
  const { rows } = await pool.query(query, params);
  // CHT-04: visitors see whether a person is handling the chat, and the expected wait.
  const handover = !isOwner && sessionId ? await chatState(bot.user_id, req.params.id, sessionId) : undefined;
  res.json({ data: rows, ...(handover ? { handover } : {}) });
});

const postChat = handle(async (req, res) => {
  const { chatbot_id, messages, session_id, include_sources, stream = true, visitor_id, attachments, locale } = req.body || {};
  if (!chatbot_id || !messages?.length) {
    return res.status(400).json({ error: "chatbot_id and messages required" });
  }
  // public_access in the body is ignored on purpose: runChat decides dashboard vs
  // public from the authenticated requester, which cannot be spoofed.
  const result = await runChat({
    chatbotId: chatbot_id,
    messages,
    requesterId: req.chatUser?.id || null,
    sessionId: session_id || null,
    includeSources: include_sources !== false,
    stream: stream !== false,
    res: stream !== false ? res : null,
    visitorId: typeof visitor_id === "string" ? visitor_id : null,
    // CHT-08: files uploaded in this session (signed tokens) and the browser's language
    visitorAttachments: filesFromTokens(String(chatbot_id), typeof session_id === "string" ? session_id : null, attachments),
    locale: typeof locale === "string" ? locale.slice(0, 20) : null,
  });
  if (!("streamed" in result)) res.json(result);
});

const postLead = handle(async (req, res) => {
  const { chatbot_id, name, email, phone, session_id, fields } = req.body || {};
  if (!chatbot_id || !email) return res.status(400).json({ error: "chatbot_id and email required" });
  const { rows: bots } = await pool.query(`SELECT id, user_id, name FROM chat_chatbots WHERE id = $1 AND status = true`, [chatbot_id]);
  if (!bots[0]) return res.status(404).json({ error: "Chatbot not found" });
  // Optional (PLT-05): the phone lets a website chat and a later call land on one contact;
  // the session links the lead to its chat messages. The database links the global contact.
  const phoneValue = typeof phone === "string" && phone.replace(/\D/g, "").length >= 7 ? phone.trim().slice(0, 40) : null;
  const sessionValue = typeof session_id === "string" && /^[\w.:-]{1,200}$/.test(session_id) ? session_id : null;
  const { rows } = await pool.query(
    `INSERT INTO chat_leads (chatbot_id, name, email, phone, session_id) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [chatbot_id, name || null, String(email).toLowerCase().trim(), phoneValue, sessionValue],
  );
  // INB-02: the chat lead is also a CRM lead (source "Website chat"), linked to its transcript. Best effort:
  // the visitor's chat never fails because of it.
  if (bots[0].user_id) {
    captureChatLead(bots[0], rows[0], fields).catch((e) => console.error("[Chat] CRM lead not created:", e?.message ?? e));
  }
  res.json({ data: rows[0] });
});

async function captureChatLead(bot: { id: string; user_id: string; name: string }, lead: any, fields: unknown) {
  const { builtInSource } = await import("../../inbound/sources");
  const { ingestLead } = await import("../../inbound/intake");
  const source = await builtInSource(bot.user_id, "chat");
  if (!source.enabled) return;
  const conv = lead.session_id
    ? (await pool.query(`SELECT id FROM conversations WHERE user_id = $1 AND source_type = 'chat_session' AND source_id = $2`, [bot.user_id, `${bot.id}:${lead.session_id}`])).rows[0]
    : null;
  const extra = fields && typeof fields === "object" && !Array.isArray(fields) ? Object.fromEntries(Object.entries(fields as Record<string, unknown>).slice(0, 20)) : {};
  await ingestLead(bot.user_id, source, { ...extra, name: lead.name, email: lead.email, phone: lead.phone, form_name: bot.name }, {
    conversationId: conv?.id ?? null, externalRef: `chat_lead:${lead.id}`,
  });
}

function validateFeedbackRating(rating: unknown): string | null {
  return /^[1-5]$/.test(String(rating ?? "").trim()) ? null : "Rating must be a number from 1 to 5";
}

function validateFeedbackMessage(message: unknown): string | null {
  const value = String(message || "").trim();
  if (!value) return "Message is required";
  if (value.length > 2000) return "Message is too long";
  if (/^\d+$/.test(value.replace(/\s+/g, ""))) return "Message cannot be only numbers";
  if (!/\p{L}/u.test(value)) return "Message must include letters";
  return null;
}

const postFeedback = handle(async (req, res) => {
  const { message_id, feedback, message, rating } = req.body || {};
  if (message_id && (feedback === "up" || feedback === "down")) {
    await pool.query(`UPDATE chat_messages SET feedback = $1 WHERE id = $2`, [feedback, message_id]);
    return res.json({ success: true });
  }
  if (message) {
    const messageError = validateFeedbackMessage(message);
    if (messageError) return res.status(400).json({ error: messageError });
    const ratingError = validateFeedbackRating(rating);
    if (ratingError) return res.status(400).json({ error: ratingError });
    if (!req.chatUser) {
      // PaiCall's user_feedback needs an account; anonymous feedback keeps PaiChat's shape.
      const { rows } = await pool.query(
        `INSERT INTO chat_anonymous_feedback (email, message, rating) VALUES ($1, $2, $3) RETURNING id`,
        [req.body.email || null, String(message).trim(), Number(rating)],
      );
      return res.json({ success: true, id: rows[0].id });
    }
    const { rows } = await pool.query(
      `INSERT INTO user_feedback (user_id, type, subject, description, status, page_url, user_agent)
       VALUES ($1, 'other', $2, $3, 'open', $4, $5) RETURNING id`,
      [
        req.chatUser.id,
        `Chat feedback (rating ${Number(rating)}/5)`,
        String(message).trim(),
        req.get("referer") || null,
        req.get("user-agent") || null,
      ],
    );
    return res.json({ success: true, id: rows[0].id });
  }
  res.status(400).json({ error: "Provide message_id+feedback or message" });
});

async function resolveApiKey(req: Request) {
  const header = String(req.headers["x-api-key"] || "");
  const auth = req.headers.authorization || "";
  let raw = header;
  if (!raw && auth.startsWith("Bearer ") && auth.slice(7).startsWith("cbai_")) raw = auth.slice(7);
  if (!raw || !raw.startsWith("cbai_")) return null;
  const { rows } = await pool.query(`SELECT * FROM chat_api_keys WHERE key_hash = $1 AND revoked = false`, [sha256(raw)]);
  return rows[0] || null;
}

const postV1Chat = handle(async (req, res) => {
  const apiKey = await resolveApiKey(req);
  if (!apiKey) return res.status(401).json({ error: "Invalid API key" });
  if (!(await loadActiveUser(apiKey.user_id))) return res.status(403).json({ error: "Account disabled" });
  await pool.query(`UPDATE chat_api_keys SET last_used_at = now() WHERE id = $1`, [apiKey.id]);

  const { chatbot_id, message, messages, include_sources, stream } = req.body || {};
  if (!chatbot_id) return res.status(400).json({ error: "chatbot_id required" });
  if (!(await ownsChatbot(chatbot_id, apiKey.user_id))) return res.status(404).json({ error: "Chatbot not found" });

  const history = Array.isArray(messages) && messages.length ? messages : [{ role: "user", content: message || "" }];
  if (!history[history.length - 1]?.content) return res.status(400).json({ error: "message required" });

  const result = await runChat({
    chatbotId: chatbot_id,
    messages: history,
    stream: Boolean(stream),
    apiAccess: true,
    sessionId: `api_${apiKey.id}`,
    includeSources: include_sources !== false,
    res: stream ? res : null,
  });
  // runChat records usage itself; counting here would charge API calls twice.
  if ("streamed" in result) return;
  res.json({
    response: result.response,
    ...(include_sources !== false ? { sources: result.sources || [] } : {}),
  });
});

// ── Billing view (payments themselves go through PaiCall billing) ───────────

/** The platform's active plans (PaiCall pricing) with each plan's chat allowance. */
async function plansPayload() {
  const { rows } = await pool.query(`SELECT * FROM plans WHERE is_active = true ORDER BY monthly_price ASC, name ASC`);
  return rows.map((row: any) => {
    const limits = chatLimitsFromPlanRow(row);
    const price = Number(row.monthly_price ?? 0);
    return {
      key: row.name,
      name: row.display_name,
      description: row.description,
      price_usd: price,
      price_display: `$${price.toLocaleString("en-US")}`,
      period: price > 0 ? "/month" : "",
      highlighted: row.name === "pro",
      features: [
        `${limits.chatbots} chatbot${limits.chatbots === 1 ? "" : "s"}`,
        `${limits.messagesPerMonth.toLocaleString("en-US")} messages/mo`,
        "Document training & RAG",
        ...(limits.embed ? ["Publish to your website (embed widget)", "API access"] : ["Test it in your dashboard"]),
      ],
      limits,
    };
  });
}

// ── Routers ─────────────────────────────────────────────────────────────────

export function createChatPlatformRouter(): Router {
  const router = Router();

  router.get("/health", handle(async (_req, res) => {
    await pool.query("SELECT 1");
    res.json({ ok: true, db: true, openai: Boolean(openAiKey()) });
  }));

  // Profile bits PaiChat kept on its own users table; name/company live on PaiCall's user.
  router.get("/me", ...requireUser, handle(async (req, res) => {
    const userId = req.chatUser!.id;
    const { rows } = await pool.query(
      `SELECT id, email, name, company, chat_onboarding_completed, created_at FROM users WHERE id = $1`,
      [userId],
    );
    let user = rows[0];
    if (!user.chat_onboarding_completed) {
      const { rows: bots } = await pool.query(`SELECT COUNT(*)::int AS c FROM chat_chatbots WHERE user_id = $1`, [userId]);
      if (bots[0].c > 0) {
        await pool.query(`UPDATE users SET chat_onboarding_completed = true, updated_at = now() WHERE id = $1`, [userId]);
        user = { ...user, chat_onboarding_completed: true };
      }
    }
    res.json({
      user: {
        id: user.id,
        email: user.email,
        full_name: user.name,
        business_name: user.company,
        onboarding_completed: user.chat_onboarding_completed,
        created_at: user.created_at,
      },
      roles: req.chatUser!.role === "admin" ? ["admin", "user"] : ["user"],
    });
  }));

  router.patch("/profile", ...requireUser, handle(async (req, res) => {
    const { full_name, business_name, onboarding_completed } = req.body || {};
    if (full_name !== undefined && full_name !== null && !String(full_name).trim()) {
      return res.status(400).json({ error: "Full name is required" });
    }
    const { rows } = await pool.query(
      `UPDATE users SET
         name = COALESCE($1, name),
         company = COALESCE($2, company),
         chat_onboarding_completed = COALESCE($3, chat_onboarding_completed),
         updated_at = now()
       WHERE id = $4
       RETURNING id, email, name, company, chat_onboarding_completed, created_at`,
      [full_name ? String(full_name).trim() : null, business_name ?? null, onboarding_completed ?? null, req.chatUser!.id],
    );
    const u = rows[0];
    res.json({
      user: {
        id: u.id,
        email: u.email,
        full_name: u.name,
        business_name: u.company,
        onboarding_completed: u.chat_onboarding_completed,
        created_at: u.created_at,
      },
    });
  }));

  router.get("/roles", ...requireUser, handle(async (req, res) => {
    const isAdmin = req.chatUser!.role === "admin";
    res.json({ roles: isAdmin ? ["admin", "user"] : ["user"], isAdmin, isSuperAdmin: isAdmin, isModerator: false });
  }));

  // ── Chatbots ──
  router.get("/chatbots", ...requireUser, handle(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT * FROM chat_chatbots WHERE user_id = $1 ORDER BY created_at DESC`,
      [req.chatUser!.id],
    );
    res.json({ data: rows });
  }));

  router.get("/chatbots/:id", ...optionalUser, getChatbot);

  router.post("/chatbots", ...requireUser, handle(async (req, res) => {
    const body = req.body || {};
    if (!body.name || !String(body.name).trim()) return res.status(400).json({ error: "name required" });
    await assertCanCreateChatbot(req.chatUser!.id);
    const { rows } = await pool.query(
      `INSERT INTO chat_chatbots (user_id, name, description, system_prompt, model, temperature, max_tokens, chatbot_type, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9,true))
       RETURNING *`,
      [
        req.chatUser!.id,
        body.name,
        body.description || null,
        body.system_prompt || DOCS_ONLY_SYSTEM_PROMPT,
        body.model || "gpt-4o-mini",
        body.temperature ?? 0.2,
        body.max_tokens ?? 1024,
        body.chatbot_type || "knowledge",
        body.status ?? null,
      ],
    );
    const bot = rows[0];
    await pool.query(
      `INSERT INTO chat_chatbot_settings (chatbot_id, welcome_message, primary_color, is_public, embed_enabled)
       VALUES ($1,$2,$3,true,true)`,
      [bot.id, body.welcome_message || "Hi! How can I help?", body.primary_color || "#0f766e"],
    );
    res.json({ data: bot });
  }));

  router.patch("/chatbots/:id", ...requireUser, handle(async (req, res) => {
    const body = req.body || {};
    // AGT-01: a saved chatbot's instructions go to its AI employee and the employee's other channels.
    res.on("finish", () => {
      if (res.statusCode >= 300 || !req.chatUser) return;
      import("../../ai-employees/service").then((m) => m.syncFromChannel(req.chatUser!.id, "chatbot", req.params.id))
        .catch((e) => console.warn("[AI employees] chatbot edit not synced:", e?.message ?? e));
    });
    // CHT-06: the actions this chatbot may take (checked before anything is saved).
    let tools: string[] | null = null;
    if (body.tools != null) {
      try { tools = normalizeChatTools(body.tools); } catch (e: any) { return res.status(400).json({ error: e.message }); }
    }
    // CHT-08: the widget's behaviour (kept apart from the appearance, which this route replaces as a whole).
    let widget: WidgetSettings | null = null;
    if (body.widget != null) {
      try { widget = normalizeWidget(body.widget); } catch (e: any) { return res.status(400).json({ error: e.message }); }
    }
    const { rows } = await pool.query(
      `UPDATE chat_chatbots SET
        name = COALESCE($1, name),
        description = COALESCE($2, description),
        system_prompt = COALESCE($3, system_prompt),
        model = COALESCE($4, model),
        temperature = COALESCE($5, temperature),
        max_tokens = COALESCE($6, max_tokens),
        status = COALESCE($7, status),
        chatbot_type = COALESCE($8, chatbot_type)
       WHERE id = $9 AND user_id = $10
       RETURNING *`,
      [
        body.name ?? null,
        body.description ?? null,
        body.system_prompt ?? null,
        body.model ?? null,
        body.temperature ?? null,
        body.max_tokens ?? null,
        body.status ?? null,
        body.chatbot_type ?? null,
        req.params.id,
        req.chatUser!.id,
      ],
    );
    if (!rows[0]) return res.status(404).json({ error: "Not found" });
    const hasSettings =
      body.welcome_message != null ||
      body.primary_color != null ||
      body.is_public != null ||
      body.lead_capture_enabled != null ||
      body.bubble_style != null ||
      body.avatar_url != null ||
      body.appearance != null ||
      body.settings != null;
    if (hasSettings) {
      const appearance = body.appearance || body.settings || null;
      await pool.query(
        `INSERT INTO chat_chatbot_settings (
           chatbot_id, welcome_message, primary_color, is_public,
           lead_capture_enabled, bubble_style, avatar_url, appearance
         ) VALUES (
           $1,
           COALESCE($2,'Hi! How can I help?'),
           COALESCE($3,'#0f766e'),
           COALESCE($4,true),
           COALESCE($5,false),
           COALESCE($6,'rounded'),
           $7,
           COALESCE($8::jsonb, '{}'::jsonb)
         )
         ON CONFLICT (chatbot_id) DO UPDATE SET
           welcome_message = COALESCE($2, chat_chatbot_settings.welcome_message),
           primary_color = COALESCE($3, chat_chatbot_settings.primary_color),
           is_public = COALESCE($4, chat_chatbot_settings.is_public),
           lead_capture_enabled = COALESCE($5, chat_chatbot_settings.lead_capture_enabled),
           bubble_style = COALESCE($6, chat_chatbot_settings.bubble_style),
           avatar_url = COALESCE($7, chat_chatbot_settings.avatar_url),
           appearance = COALESCE($8::jsonb, chat_chatbot_settings.appearance)`,
        [
          req.params.id,
          body.welcome_message ?? null,
          body.primary_color ?? null,
          body.is_public ?? null,
          body.lead_capture_enabled ?? null,
          body.bubble_style ?? null,
          body.avatar_url ?? null,
          appearance ? JSON.stringify(appearance) : null,
        ],
      );
    }
    if (tools) {
      await pool.query(
        `INSERT INTO chat_chatbot_settings (chatbot_id, tools) VALUES ($1, $2::jsonb)
         ON CONFLICT (chatbot_id) DO UPDATE SET tools = EXCLUDED.tools`, [req.params.id, JSON.stringify(tools)]);
    }
    if (widget) {
      await pool.query(
        `INSERT INTO chat_chatbot_settings (chatbot_id, widget) VALUES ($1, $2::jsonb)
         ON CONFLICT (chatbot_id) DO UPDATE SET widget = EXCLUDED.widget`, [req.params.id, JSON.stringify(widget)]);
    }
    const { rows: settings } = await pool.query(`SELECT * FROM chat_chatbot_settings WHERE chatbot_id = $1`, [req.params.id]);
    res.json({ data: rows[0], settings: settings[0] || null });
  }));

  router.delete("/chatbots/:id", ...requireUser, handle(async (req, res) => {
    // purge_knowledge=1 also removes docs owned by this bot (chatbot_id set).
    // Default delete keeps the knowledge library (chatbot_id SET NULL via FK).
    const { rowCount } = await pool.query(`SELECT 1 FROM chat_chatbots WHERE id = $1 AND user_id = $2`, [req.params.id, req.chatUser!.id]);
    if (!rowCount) return res.status(404).json({ error: "Not found" });
    if (String(req.query.purge_knowledge || "") === "1") {
      await purgeChatbotWithOwnedKnowledge(req.params.id, req.chatUser!.id);
    } else {
      await pool.query(`DELETE FROM chat_chatbots WHERE id = $1 AND user_id = $2`, [req.params.id, req.chatUser!.id]);
    }
    res.json({ ok: true });
  }));

  // ── Knowledge ──
  router.get("/knowledge", ...requireUser, handle(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT * FROM chat_knowledge_base WHERE user_id = $1 ORDER BY created_at DESC`,
      [req.chatUser!.id],
    );
    res.json({ data: rows });
  }));

  router.post("/knowledge/text", ...requireUser, handle(async (req, res) => {
    const { file_name, content, chatbot_id } = req.body || {};
    if (!content?.trim()) return res.status(400).json({ error: "content required" });
    if (chatbot_id && !(await ownsChatbot(chatbot_id, req.chatUser!.id))) throw notFound("Chatbot not found");
    const kb = await addKnowledge({
      userId: req.chatUser!.id,
      chatbotId: chatbot_id || null,
      fileName: file_name || "Details",
      fileType: "TEXT",
      sourceContent: String(content).slice(0, 50000),
    });
    const result = await processKnowledge({ knowledgeId: kb.id, userId: req.chatUser!.id, type: "text", content });
    const { rows: updated } = await pool.query(`SELECT * FROM chat_knowledge_base WHERE id = $1`, [kb.id]);
    res.json({ data: updated[0], result });
  }));

  router.post("/knowledge/url", ...requireUser, handle(async (req, res) => {
    const { url: rawUrl, chatbot_id } = req.body || {};
    if (!rawUrl?.trim()) return res.status(400).json({ error: "url required" });
    if (chatbot_id && !(await ownsChatbot(chatbot_id, req.chatUser!.id))) throw notFound("Chatbot not found");
    const { url, host } = normalizeUrl(rawUrl.trim());
    const kb = await addKnowledge({ userId: req.chatUser!.id, chatbotId: chatbot_id || null, fileName: host, fileType: "URL", fileUrl: url });
    const result = await processKnowledge({ knowledgeId: kb.id, userId: req.chatUser!.id, type: "url", url });
    const { rows: updated } = await pool.query(`SELECT * FROM chat_knowledge_base WHERE id = $1`, [kb.id]);
    res.json({ data: updated[0], result });
  }));

  router.post("/knowledge/upload", ...requireUser, upload.single("file"), handle(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: "file required" });
    const chatbotId = req.body.chatbot_id || null;
    if (chatbotId && !(await ownsChatbot(chatbotId, req.chatUser!.id))) {
      await removeUploadFiles([req.file]);
      throw notFound("Chatbot not found");
    }
    const { kb, result } = await trainFile(req.chatUser!.id, chatbotId, req.file);
    const { rows: updated } = await pool.query(`SELECT * FROM chat_knowledge_base WHERE id = $1`, [kb.id]);
    res.json({ data: updated[0], result });
  }));

  router.delete("/knowledge/:id", ...requireUser, handle(async (req, res) => {
    await pool.query(`DELETE FROM chat_knowledge_chunks WHERE knowledge_id = $1 AND user_id = $2`, [req.params.id, req.chatUser!.id]);
    await pool.query(`DELETE FROM chat_knowledge_base WHERE id = $1 AND user_id = $2`, [req.params.id, req.chatUser!.id]);
    res.json({ ok: true });
  }));

  router.get("/chatbots/:id/knowledge", ...requireUser, handle(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT knowledge_id FROM chat_chatbot_knowledge ck
       JOIN chat_chatbots c ON c.id = ck.chatbot_id
       WHERE ck.chatbot_id = $1 AND c.user_id = $2`,
      [req.params.id, req.chatUser!.id],
    );
    res.json({ data: rows.map((r: any) => r.knowledge_id) });
  }));

  router.post("/chatbots/:id/knowledge/link", ...requireUser, handle(async (req, res) => {
    const { knowledge_id, linked } = req.body || {};
    // AGT-01: the AI employee's knowledge follows (and so does its phone agent).
    res.on("finish", () => {
      if (res.statusCode >= 300 || !req.chatUser) return;
      import("../../ai-employees/service").then((m) => m.syncFromChannel(req.chatUser!.id, "chatbot", req.params.id))
        .catch((e) => console.warn("[AI employees] knowledge change not synced:", e?.message ?? e));
    });
    if (!knowledge_id) return res.status(400).json({ error: "knowledge_id required" });
    if (!(await ownsChatbot(req.params.id, req.chatUser!.id))) return res.status(404).json({ error: "Not found" });
    if (linked === false) {
      await pool.query(`DELETE FROM chat_chatbot_knowledge WHERE chatbot_id = $1 AND knowledge_id = $2`, [req.params.id, knowledge_id]);
    } else {
      const { rows: ownedKb } = await pool.query(
        `SELECT 1 FROM chat_knowledge_base WHERE id = $1 AND user_id = $2`,
        [knowledge_id, req.chatUser!.id],
      );
      if (!ownedKb[0]) return res.status(404).json({ error: "Knowledge not found" });
      await pool.query(
        `INSERT INTO chat_chatbot_knowledge (chatbot_id, knowledge_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [req.params.id, knowledge_id],
      );
    }
    res.json({ ok: true });
  }));

  // ── Messages & chat ──
  router.get("/chatbots/:id/messages", ...optionalUser, getChatbotMessages);

  router.post("/chatbots/:id/messages", ...requireUser, handle(async (req, res) => {
    if (!(await ownsChatbot(req.params.id, req.chatUser!.id))) return res.status(404).json({ error: "Not found" });
    const { role, content, session_id, sources } = req.body || {};
    const { rows } = await pool.query(
      `INSERT INTO chat_messages (chatbot_id, user_id, session_id, role, content, sources)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb) RETURNING *`,
      [req.params.id, req.chatUser!.id, session_id || null, role, content, JSON.stringify(sources || [])],
    );
    res.json({ data: rows[0] });
  }));

  router.post("/chat", ...optionalUser, postChat);

  // Simple create+train — all-or-nothing: if any knowledge training fails, the bot is removed.
  router.post("/simple-bot", ...requireUser, upload.array("files", 10), handle(async (req, res) => {
    const userId = req.chatUser!.id;
    const files = (req.files as Express.Multer.File[]) || [];
    let bot: any = null;
    try {
      const name = req.body.name?.trim();
      const details = req.body.details?.trim();
      const url = req.body.url?.trim();
      const welcome = req.body.welcome?.trim();
      if (!name) {
        await removeUploadFiles(files);
        return res.status(400).json({ error: "name required" });
      }
      // Documents already in the knowledge library, ticked on the form (sent as a JSON list).
      let knowledgeIds: string[];
      try {
        knowledgeIds = libraryIds(req.body.knowledge_ids);
      } catch (e: any) {
        await removeUploadFiles(files);
        return res.status(400).json({ error: e.message });
      }
      if (!details && !url && !files.length && !knowledgeIds.length) {
        await removeUploadFiles(files);
        return res.status(400).json({ error: "Add details, URL, files, or choose documents from your knowledge" });
      }
      if (knowledgeIds.length) {
        const { rows: owned } = await pool.query(`SELECT id FROM chat_knowledge_base WHERE user_id = $1 AND id = ANY ($2)`, [userId, knowledgeIds]);
        if (owned.length !== knowledgeIds.length) {
          await removeUploadFiles(files);
          return res.status(404).json({ error: "Knowledge not found" });
        }
      }

      await assertCanCreateChatbot(userId);

      const { rows } = await pool.query(
        `INSERT INTO chat_chatbots (user_id, name, description, system_prompt, model, temperature, max_tokens, chatbot_type, status)
         VALUES ($1,$2,$3,$4,'gpt-4o-mini',0.2,1024,'knowledge',true) RETURNING *`,
        [userId, name, "Answers from your business details and documents", DOCS_ONLY_SYSTEM_PROMPT],
      );
      bot = rows[0];
      await pool.query(
        `INSERT INTO chat_chatbot_settings (chatbot_id, welcome_message, is_public, embed_enabled)
         VALUES ($1,$2,true,true)`,
        [bot.id, welcome || "Hi! Ask me anything about our business."],
      );

      // Linked, not copied: the library documents stay the account's (deleting this bot only removes the links).
      for (const id of knowledgeIds) {
        await pool.query(`INSERT INTO chat_chatbot_knowledge (chatbot_id, knowledge_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [bot.id, id]);
      }
      const trained: any[] = [];
      if (details) {
        const kb = await addKnowledge({ userId, chatbotId: bot.id, fileName: `${name} details`, fileType: "TEXT", sourceContent: details.slice(0, 50000) });
        await processKnowledge({ knowledgeId: kb.id, userId, type: "text", content: details });
        trained.push(kb);
      }
      if (url) {
        const normalized = normalizeUrl(url);
        const kb = await addKnowledge({ userId, chatbotId: bot.id, fileName: normalized.host, fileType: "URL", fileUrl: normalized.url });
        await processKnowledge({ knowledgeId: kb.id, userId, type: "url", url: normalized.url });
        trained.push(kb);
      }
      for (const file of files) {
        const { kb } = await trainFile(userId, bot.id, file);
        trained.push(kb);
      }
      res.json({ data: bot, trained });
    } catch (e: any) {
      try {
        if (bot?.id) await purgeChatbotWithOwnedKnowledge(bot.id, userId);
        else await removeUploadFiles(files);
      } catch (cleanupErr) {
        console.error("[Chat] simple-bot rollback failed:", cleanupErr);
      }
      throw e;
    }
  }));

  // ── API keys ──
  router.get("/api-keys", ...requireUser, handle(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT id, name, key_prefix, last_used_at, created_at, revoked
       FROM chat_api_keys WHERE user_id = $1 ORDER BY created_at DESC`,
      [req.chatUser!.id],
    );
    res.json({ data: rows });
  }));

  router.post("/api-keys", ...requireUser, handle(async (req, res) => {
    const name = String(req.body?.name || "Default").trim() || "Default";
    const rawKey = `cbai_${crypto.randomUUID().replace(/-/g, "")}`;
    const { rows } = await pool.query(
      `INSERT INTO chat_api_keys (user_id, name, key_prefix, key_hash)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, key_prefix, created_at, revoked`,
      [req.chatUser!.id, name, `${rawKey.slice(0, 12)}...`, sha256(rawKey)],
    );
    res.json({ data: rows[0], key: rawKey });
  }));

  router.delete("/api-keys/:id", ...requireUser, handle(async (req, res) => {
    await pool.query(`UPDATE chat_api_keys SET revoked = true WHERE id = $1 AND user_id = $2`, [req.params.id, req.chatUser!.id]);
    res.json({ ok: true });
  }));

  router.post("/v1/chat", postV1Chat);

  // ── Leads ──
  router.get("/leads", ...requireUser, handle(async (req, res) => {
    const chatbotId = req.query.chatbot_id;
    const params: unknown[] = [req.chatUser!.id];
    let query = `
      SELECT l.*, c.name AS chatbot_name
      FROM chat_leads l
      JOIN chat_chatbots c ON c.id = l.chatbot_id
      WHERE c.user_id = $1`;
    if (chatbotId && chatbotId !== "all") {
      params.push(chatbotId);
      query += ` AND l.chatbot_id = $2`;
    }
    query += ` ORDER BY l.created_at DESC LIMIT 1000`;
    const { rows } = await pool.query(query, params);
    res.json({ data: rows });
  }));

  router.post("/leads", ...optionalUser, postLead);

  // ── Analytics ──
  router.get("/analytics", ...requireUser, handle(async (req, res) => {
    const userId = req.chatUser!.id;
    const from = req.query.from ? String(req.query.from) : null;
    const to = req.query.to ? String(req.query.to) : null;

    const usageParams: unknown[] = [userId];
    let usageFilter = "";
    if (from) { usageParams.push(from); usageFilter += ` AND date >= $${usageParams.length}`; }
    if (to) { usageParams.push(to); usageFilter += ` AND date <= $${usageParams.length}`; }
    const usage = await pool.query(`SELECT * FROM chat_usage WHERE user_id = $1 ${usageFilter} ORDER BY date ASC`, usageParams);

    const bots = await pool.query(`SELECT id, name FROM chat_chatbots WHERE user_id = $1`, [userId]);

    const rangeFilter = (column: string, params: unknown[]) => {
      let filter = "";
      if (from) { params.push(from); filter += ` AND ${column} >= $${params.length}::date`; }
      if (to) { params.push(to); filter += ` AND ${column} < ($${params.length}::date + interval '1 day')`; }
      return filter;
    };
    const msgParams: unknown[] = [userId];
    const messages = await pool.query(
      `SELECT m.id, m.role, m.chatbot_id, m.created_at
       FROM chat_messages m JOIN chat_chatbots c ON c.id = m.chatbot_id
       WHERE c.user_id = $1 ${rangeFilter("m.created_at", msgParams)}`,
      msgParams,
    );
    const leadParams: unknown[] = [userId];
    const leads = await pool.query(
      `SELECT l.id, l.chatbot_id FROM chat_leads l
       JOIN chat_chatbots c ON c.id = l.chatbot_id
       WHERE c.user_id = $1 ${rangeFilter("l.created_at", leadParams)}`,
      leadParams,
    );

    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const monthly = await pool.query(
      `SELECT COALESCE(SUM(messages_used), 0)::int AS used FROM chat_usage WHERE user_id = $1 AND date >= $2::date`,
      [userId, monthStart.toISOString().slice(0, 10)],
    );

    res.json({
      usage: usage.rows,
      chatbots: bots.rows,
      messages: messages.rows,
      leads: leads.rows,
      monthly_messages: monthly.rows[0].used,
    });
  }));

  router.post("/feedback", ...optionalUser, postFeedback);

  // ── Chatbot products ──
  router.get("/chatbots/:id/products", ...requireUser, handle(async (req, res) => {
    if (!(await ownsChatbot(req.params.id, req.chatUser!.id))) return res.status(404).json({ error: "Not found" });
    const { rows } = await pool.query(
      `SELECT * FROM chat_chatbot_products WHERE chatbot_id = $1 ORDER BY created_at DESC`,
      [req.params.id],
    );
    res.json({ data: rows });
  }));

  router.post("/chatbots/:id/products", ...requireUser, handle(async (req, res) => {
    if (!(await ownsChatbot(req.params.id, req.chatUser!.id))) return res.status(404).json({ error: "Not found" });
    const { name, description, price, url, image_url } = req.body || {};
    if (!name) return res.status(400).json({ error: "name required" });
    const { rows } = await pool.query(
      `INSERT INTO chat_chatbot_products (chatbot_id, name, description, price, url, image_url)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.params.id, name, description || null, price || null, url || null, image_url || null],
    );
    res.json({ data: rows[0] });
  }));

  router.delete("/chatbots/:id/products/:productId", ...requireUser, handle(async (req, res) => {
    await pool.query(
      `DELETE FROM chat_chatbot_products p USING chat_chatbots c
       WHERE p.id = $1 AND p.chatbot_id = c.id AND c.user_id = $2 AND c.id = $3`,
      [req.params.productId, req.chatUser!.id, req.params.id],
    );
    res.json({ ok: true });
  }));

  // ── Plans & subscription (read-only; upgrades use PaiCall billing) ──
  router.get("/plans", handle(async (_req, res) => {
    res.json({ data: await plansPayload(), currency: "usd" });
  }));

  router.get("/subscription", ...requireUser, handle(async (req, res) => {
    const [ent, plans] = await Promise.all([resolveChatEntitlements(req.chatUser!.id), plansPayload()]);
    res.json({
      subscribed: ent.subscribed,
      plan: ent.plan,
      plan_name: ent.planName,
      subscription_end: ent.subscriptionEnd,
      billing_required: false,
      can_embed: ent.limits.embed,
      can_use_api: ent.limits.api,
      limits: ent.limits,
      plans,
    });
  }));

  // The chat allowance and this month's use, shown on the platform Billing page.
  router.get("/usage", ...requireUser, handle(async (req, res) => {
    res.json({ data: await chatUsageSummary(req.chatUser!.id) });
  }));

  // ── Admin (PaiCall admins) ──
  router.get("/admin/users", ...requireAdmin, handle(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT u.id, u.email, u.name AS full_name, u.created_at, NOT u.is_active AS is_banned, u.role, u.plan_type,
              COALESCE(p.display_name, initcap(u.plan_type)) AS plan_display_name,
              (SELECT COUNT(*)::int FROM chat_chatbots c WHERE c.user_id = u.id) AS chatbot_count
       FROM users u
       LEFT JOIN plans p ON p.name = u.plan_type
       WHERE u.is_deleted = false
       ORDER BY u.created_at DESC`,
    );
    res.json({
      data: rows.map((u: any) => ({
        ...u,
        roles: u.role === "admin" ? ["admin", "user"] : ["user"],
        plan: u.plan_display_name || "Free",
      })),
    });
  }));

  router.get("/admin/stats", ...requireAdmin, handle(async (_req, res) => {
    const count = async (table: string) => (await pool.query(`SELECT COUNT(*)::int AS n FROM ${table}`)).rows[0].n;
    const [users, chatbots, messages, leads, knowledge] = await Promise.all([
      count("users WHERE is_deleted = false"),
      count("chat_chatbots"),
      count("chat_messages"),
      count("chat_leads"),
      count("chat_knowledge_base"),
    ]);
    res.json({ users, chatbots, messages, leads, knowledge });
  }));

  router.get("/admin/activity", ...requireAdmin, handle(async (req, res) => {
    const days = Math.min(Number(req.query.days) || 30, 90);
    const { rows } = await pool.query(
      `SELECT date_trunc('day', created_at)::date AS day, COUNT(*)::int AS messages
       FROM chat_messages
       WHERE created_at >= CURRENT_DATE - ($1::int || ' days')::interval
       GROUP BY 1 ORDER BY 1`,
      [days],
    );
    res.json({ data: rows });
  }));

  router.get("/admin/chatbots", ...requireAdmin, handle(async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT c.id, c.name, c.created_at, c.status, u.email AS owner_email
       FROM chat_chatbots c JOIN users u ON u.id = c.user_id
       ORDER BY c.created_at DESC LIMIT 200`,
    );
    res.json({ data: rows });
  }));

  // Same actions as PaiChat's admin, applied to PaiCall accounts. "Delete" is PaiCall's
  // soft delete (account disabled and hidden) so voice data and invoices are kept.
  router.post("/admin/manage-user", ...requireAdmin, handle(async (req, res) => {
    const { user_id, action, role } = req.body || {};
    if (!user_id || !action) return res.status(400).json({ error: "user_id and action required" });
    if (user_id === req.chatUser!.id && ["disable", "delete", "remove_role"].includes(action)) {
      return res.status(400).json({ error: "Cannot disable/delete yourself" });
    }
    if (action === "disable") {
      await pool.query(`UPDATE users SET is_active = false, blocked_at = now(), blocked_by = $2, updated_at = now() WHERE id = $1`, [user_id, req.chatUser!.id]);
      return res.json({ success: true, message: "User disabled" });
    }
    if (action === "enable") {
      await pool.query(`UPDATE users SET is_active = true, blocked_at = NULL, blocked_by = NULL, blocked_reason = NULL, updated_at = now() WHERE id = $1`, [user_id]);
      return res.json({ success: true, message: "User enabled" });
    }
    if (action === "delete") {
      await pool.query(
        `UPDATE users SET is_deleted = true, deleted_at = now(), deleted_by = $2, is_active = false, updated_at = now() WHERE id = $1`,
        [user_id, req.chatUser!.id],
      );
      return res.json({ success: true, message: "User deleted" });
    }
    if (action === "assign_role" || action === "remove_role") {
      if (!role) return res.status(400).json({ error: "role required" });
      if (role !== "admin" && role !== "super_admin") {
        return res.status(400).json({ error: "Only the admin role is supported" });
      }
      await pool.query(`UPDATE users SET role = $2, updated_at = now() WHERE id = $1`, [user_id, action === "assign_role" ? "admin" : "user"]);
      return res.json({ success: true, message: action === "assign_role" ? `Assigned ${role}` : `Removed ${role}` });
    }
    res.status(400).json({ error: "Unknown action" });
  }));

  router.get("/admin/analytics-stripe", ...requireAdmin, handle(async (_req, res) => {
    res.json(await fetchAdminStripeAnalytics());
  }));

  return router;
}

/**
 * Original PaiChat paths used outside the dashboard: the website widget
 * (widget-chat.html), the public chatbot page and the external API.
 * Mounted at /api, before PaiCall's authenticated catch-all.
 */
export function createChatPublicCompatRouter(): Router {
  const router = Router();
  const paths = ["/chat", "/chat/uploads", "/chatbots/:id", "/chatbots/:id/messages", "/leads", "/feedback", "/v1/chat"];
  // PaiChat answered these from any origin. Scoped to these paths: this router sits
  // on /api, so a bare router.use() would add CORS to every PaiCall endpoint.
  router.all(paths, (req: Request, res: Response, next: NextFunction) => {
    res.header("Access-Control-Allow-Origin", "*");
    res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-API-Key");
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });
  router.post("/chat", ...optionalUser, postChat);
  router.post("/chat/uploads", ...uploadRoute()); // CHT-08: a visitor's photo / PDF
  router.get("/chatbots/:id", ...optionalUser, getChatbot);
  router.get("/chatbots/:id/messages", ...optionalUser, getChatbotMessages);
  router.post("/leads", ...optionalUser, postLead);
  router.post("/feedback", ...optionalUser, postFeedback);
  router.post("/v1/chat", postV1Chat);
  return router;
}
