/**
 * WhatsApp through Meta's Cloud API (graph.facebook.com), one connection per account owner.
 *
 * Core uses (both audio bridges, agent-routes):
 *   metaWhatsAppService.getSettings(userId)          → { isActive, ... } | null
 *   metaWhatsAppService.getTemplates(userId)         → [{ name, language, status, components }]
 *   metaWhatsAppService.getTemplateByName(userId, n) → template | null
 *   metaWhatsAppService.sendTemplate(userId, to, name, language, components, meta) → { messageId, status }
 *   MetaWhatsAppService.buildButtonComponents(templateComponents, fixedButtonVariables)
 */
import crypto from "crypto";
import { query, queryOne } from "./db";
import { decryptSecret, encryptSecret, randomToken, safeEqual } from "./crypto";
import { appBaseUrl, getCoreServices } from "./core-bridge";
import { normalizePhone } from "./phone";
import { whatsAppConversationService } from "./whatsapp-conversation.service";

const GRAPH = "https://graph.facebook.com";
const TEMPLATE_CACHE_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;

export type MetaTemplate = {
  id?: string;
  name: string;
  language: string;
  status: string;
  category?: string;
  components: any[];
};

export class MetaApiError extends Error {
  constructor(message: string, public status?: number, public code?: number) {
    super(message);
  }
}

type SettingsRow = {
  id: string;
  user_id: string;
  phone_number_id: string | null;
  business_account_id: string | null;
  access_token_enc: string | null;
  app_secret_enc: string | null;
  verify_token: string;
  webhook_token: string;
  display_phone_number: string | null;
  verified_name: string | null;
  api_version: string;
  is_active: boolean;
  last_verified_at: string | null;
  last_error: string | null;
};

const templateCache = new Map<string, { at: number; templates: MetaTemplate[] }>();

function publicSettings(r: SettingsRow) {
  return {
    provider: "meta" as const,
    isActive: r.is_active,
    phoneNumberId: r.phone_number_id,
    businessAccountId: r.business_account_id,
    hasAccessToken: Boolean(r.access_token_enc),
    hasAppSecret: Boolean(r.app_secret_enc),
    displayPhoneNumber: r.display_phone_number,
    verifiedName: r.verified_name,
    apiVersion: r.api_version,
    webhookUrl: `${appBaseUrl()}/api/webhooks/messaging/meta/${r.webhook_token}`,
    verifyToken: r.verify_token,
    lastVerifiedAt: r.last_verified_at,
    lastError: r.last_error,
  };
}

async function graph(path: string, token: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${GRAPH}/${path}`, {
      method: init.method || "GET",
      headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || data?.error) {
      const err = data?.error || {};
      const detail = err.error_data?.details || err.error_user_msg;
      throw new MetaApiError(`${err.message || `Meta API error ${res.status}`}${detail ? ` (${detail})` : ""}`, res.status, err.code);
    }
    return data;
  } catch (e: any) {
    if (e?.name === "AbortError") throw new MetaApiError("Meta API did not respond in time");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export class MetaWhatsAppService {
  /**
   * Button components for a template send. Meta needs a parameter for every URL button whose
   * URL contains a {{n}} placeholder; the value comes from the agent's fixed button variables.
   */
  static buildButtonComponents(templateComponents: any[], fixedButtonVariables?: Record<number, string>): any[] {
    const buttons = (templateComponents || []).find((c: any) => String(c?.type).toUpperCase() === "BUTTONS")?.buttons;
    if (!Array.isArray(buttons)) return [];
    const out: any[] = [];
    buttons.forEach((btn: any, index: number) => {
      if (String(btn?.type).toUpperCase() !== "URL" || typeof btn.url !== "string" || !btn.url.includes("{{")) return;
      const value = fixedButtonVariables?.[index];
      if (value === undefined || value === "") return;
      out.push({ type: "button", sub_type: "url", index: String(index), parameters: [{ type: "text", text: String(value) }] });
    });
    return out;
  }

  private async row(userId: string): Promise<SettingsRow | null> {
    return queryOne<SettingsRow>("SELECT * FROM messaging_whatsapp_settings WHERE user_id = $1 AND provider = 'meta'", [userId]);
  }

  private async credentials(userId: string) {
    const r = await this.row(userId);
    if (!r || !r.is_active) throw new MetaApiError("WhatsApp is not connected. Connect it in Settings → Messaging.", 400);
    const token = decryptSecret(r.access_token_enc);
    if (!token || !r.phone_number_id) throw new MetaApiError("WhatsApp access token is missing. Re-enter it in Settings → Messaging.", 400);
    return { row: r, token };
  }

  /** null when the user never set up WhatsApp. */
  async getSettings(userId: string) {
    const r = await this.row(userId);
    return r ? publicSettings(r) : null;
  }

  /**
   * Save connection details. Secrets are only replaced when a new value is given, so the
   * settings form can be saved without re-typing the token. The connection is checked with
   * Meta before it is switched on.
   */
  async saveSettings(userId: string, input: { phoneNumberId?: unknown; businessAccountId?: unknown; accessToken?: unknown; appSecret?: unknown; isActive?: unknown }) {
    const existing = await this.row(userId);
    const clean = (v: unknown, max = 64) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);
    const phoneNumberId = clean(input.phoneNumberId) ?? existing?.phone_number_id ?? null;
    const businessAccountId = clean(input.businessAccountId) ?? existing?.business_account_id ?? null;
    const accessToken = clean(input.accessToken, 1024);
    const appSecret = clean(input.appSecret, 256);
    if (phoneNumberId && !/^\d{5,30}$/.test(phoneNumberId)) throw new MetaApiError("Phone number ID should be digits only (from Meta → WhatsApp → API Setup)", 400);
    if (businessAccountId && !/^\d{5,30}$/.test(businessAccountId)) throw new MetaApiError("WhatsApp Business account ID should be digits only", 400);

    const accessTokenEnc = accessToken ? encryptSecret(accessToken) : existing?.access_token_enc ?? null;
    const appSecretEnc = appSecret === "" ? null : appSecret ? encryptSecret(appSecret) : existing?.app_secret_enc ?? null;
    const wantActive = input.isActive === undefined ? existing?.is_active ?? true : input.isActive === true;

    let verified: { display: string | null; name: string | null } | null = null;
    let lastError: string | null = null;
    if (wantActive) {
      const token = accessToken || decryptSecret(existing?.access_token_enc);
      if (!phoneNumberId || !token) throw new MetaApiError("Enter the phone number ID and access token", 400);
      try {
        verified = await this.verify(token, phoneNumberId, existing?.api_version || "v21.0");
      } catch (e: any) {
        throw new MetaApiError(`Meta rejected these details: ${e.message}`, 400);
      }
    }

    const row = await queryOne<SettingsRow>(
      `INSERT INTO messaging_whatsapp_settings
         (user_id, provider, phone_number_id, business_account_id, access_token_enc, app_secret_enc, verify_token, webhook_token,
          display_phone_number, verified_name, is_active, last_verified_at, last_error)
       VALUES ($1, 'meta', $2, $3, $4, $5, $6, $7, $8, $9, $10, CASE WHEN $10 THEN now() ELSE NULL END, $11)
       ON CONFLICT (user_id, provider) DO UPDATE SET
         phone_number_id = EXCLUDED.phone_number_id, business_account_id = EXCLUDED.business_account_id,
         access_token_enc = EXCLUDED.access_token_enc, app_secret_enc = EXCLUDED.app_secret_enc,
         display_phone_number = COALESCE(EXCLUDED.display_phone_number, messaging_whatsapp_settings.display_phone_number),
         verified_name = COALESCE(EXCLUDED.verified_name, messaging_whatsapp_settings.verified_name),
         is_active = EXCLUDED.is_active,
         last_verified_at = COALESCE(EXCLUDED.last_verified_at, messaging_whatsapp_settings.last_verified_at),
         last_error = EXCLUDED.last_error, updated_at = now()
       RETURNING *`,
      [
        userId, phoneNumberId, businessAccountId, accessTokenEnc, appSecretEnc,
        existing?.verify_token ?? randomToken(16), existing?.webhook_token ?? randomToken(24),
        verified?.display ?? null, verified?.name ?? null, wantActive, lastError,
      ],
    );
    templateCache.delete(userId);
    return publicSettings(row!);
  }

  async deleteSettings(userId: string) {
    await query("DELETE FROM messaging_whatsapp_settings WHERE user_id = $1 AND provider = 'meta'", [userId]);
    templateCache.delete(userId);
  }

  private async verify(token: string, phoneNumberId: string, version: string) {
    const data = await graph(`${version}/${phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`, token);
    return { display: data.display_phone_number ?? null, name: data.verified_name ?? null, quality: data.quality_rating ?? null };
  }

  async testConnection(userId: string) {
    const r = await this.row(userId);
    const token = decryptSecret(r?.access_token_enc);
    if (!r || !token || !r.phone_number_id) throw new MetaApiError("Save the phone number ID and access token first", 400);
    try {
      const info = await this.verify(token, r.phone_number_id, r.api_version);
      await query(
        "UPDATE messaging_whatsapp_settings SET display_phone_number = $2, verified_name = $3, last_verified_at = now(), last_error = NULL WHERE id = $1",
        [r.id, info.display, info.name],
      );
      return { ok: true, displayPhoneNumber: info.display, verifiedName: info.name, qualityRating: info.quality };
    } catch (e: any) {
      await query("UPDATE messaging_whatsapp_settings SET last_error = $2 WHERE id = $1", [r.id, String(e.message).slice(0, 1000)]);
      throw e;
    }
  }

  /** Approved and pending templates, newest data at most a minute old. */
  async getTemplates(userId: string, opts: { refresh?: boolean; approvedOnly?: boolean } = {}): Promise<MetaTemplate[]> {
    const hit = templateCache.get(userId);
    let templates: MetaTemplate[];
    if (!opts.refresh && hit && Date.now() - hit.at < TEMPLATE_CACHE_MS) {
      templates = hit.templates;
    } else {
      const { row, token } = await this.credentials(userId);
      if (!row.business_account_id) throw new MetaApiError("Add the WhatsApp Business account ID to list templates", 400);
      templates = [];
      let path: string | null = `${row.api_version}/${row.business_account_id}/message_templates?fields=id,name,status,language,category,components&limit=100`;
      for (let page = 0; path && page < 10; page++) {
        const data: any = await graph(path, token);
        for (const t of data.data || []) {
          templates.push({ id: t.id, name: t.name, language: t.language, status: t.status, category: t.category, components: t.components || [] });
        }
        const next: string | undefined = data.paging?.next;
        path = next && next.startsWith(`${GRAPH}/`) ? next.slice(GRAPH.length + 1) : null;
      }
      templateCache.set(userId, { at: Date.now(), templates });
    }
    return opts.approvedOnly === false ? templates : templates.filter((t) => t.status === "APPROVED");
  }

  async getTemplateByName(userId: string, name: string, language?: string): Promise<MetaTemplate | null> {
    const all = await this.getTemplates(userId);
    return all.find((t) => t.name === name && (!language || t.language === language)) ?? all.find((t) => t.name === name) ?? null;
  }

  /** Language actually used: the requested one if the template has it, else the template's own. */
  private async resolveLanguage(userId: string, name: string, language: string) {
    try {
      const all = await this.getTemplates(userId);
      const same = all.filter((t) => t.name === name);
      if (same.length && !same.some((t) => t.language === language)) return same[0].language;
    } catch {
      // Listing templates needs the business account ID; sending does not.
    }
    return language;
  }

  async sendTemplate(
    userId: string,
    to: string,
    templateName: string,
    language = "en_US",
    components: any[] = [],
    meta: { callId?: string; agentId?: string } = {},
  ): Promise<{ messageId: string; status: string }> {
    const recipient = normalizePhone(to);
    if (!recipient) throw new MetaApiError("Invalid recipient phone number", 400);
    if (!templateName) throw new MetaApiError("Template name is required", 400);
    const { row, token } = await this.credentials(userId);
    const lang = await this.resolveLanguage(userId, templateName, language || "en_US");
    const data = await graph(`${row.api_version}/${row.phone_number_id}/messages`, token, {
      method: "POST",
      body: {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: recipient,
        type: "template",
        template: { name: templateName, language: { code: lang }, ...(components?.length ? { components } : {}) },
      },
    });
    const messageId = data?.messages?.[0]?.id;
    if (!messageId) throw new MetaApiError("Meta accepted the request but returned no message ID");
    console.log(`[Messaging] WhatsApp template "${templateName}" sent to ${recipient}${meta.callId ? ` (call ${meta.callId})` : ""}`);
    return { messageId, status: data?.messages?.[0]?.message_status || "sent" };
  }

  /** Free-text reply. Only allowed by Meta within 24 hours of the contact's last message. */
  async sendText(userId: string, to: string, text: string): Promise<{ messageId: string; status: string }> {
    const recipient = normalizePhone(to);
    if (!recipient) throw new MetaApiError("Invalid recipient phone number", 400);
    const body = String(text || "").trim();
    if (!body) throw new MetaApiError("Message is empty", 400);
    if (body.length > 4096) throw new MetaApiError("Message is too long (max 4096 characters)", 400);
    const { row, token } = await this.credentials(userId);
    const data = await graph(`${row.api_version}/${row.phone_number_id}/messages`, token, {
      method: "POST",
      body: { messaging_product: "whatsapp", recipient_type: "individual", to: recipient, type: "text", text: { preview_url: true, body } },
    });
    const messageId = data?.messages?.[0]?.id;
    if (!messageId) throw new MetaApiError("Meta accepted the request but returned no message ID");
    return { messageId, status: "sent" };
  }

  /**
   * Up to 3 reply buttons (PLT-07 approvals). Same 24-hour rule as sendText. Replies come back
   * as interactive.button_reply with the button id.
   */
  async sendButtons(userId: string, to: string, text: string, buttons: Array<{ id: string; title: string }>): Promise<{ messageId: string; status: string }> {
    const recipient = normalizePhone(to);
    if (!recipient) throw new MetaApiError("Invalid recipient phone number", 400);
    const body = String(text || "").trim().slice(0, 1024);
    if (!body) throw new MetaApiError("Message is empty", 400);
    if (!buttons.length || buttons.length > 3) throw new MetaApiError("Between 1 and 3 buttons are allowed", 400);
    const { row, token } = await this.credentials(userId);
    const data = await graph(`${row.api_version}/${row.phone_number_id}/messages`, token, {
      method: "POST",
      body: {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: recipient,
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: body },
          action: { buttons: buttons.map((b) => ({ type: "reply", reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) } })) },
        },
      },
    });
    const messageId = data?.messages?.[0]?.id;
    if (!messageId) throw new MetaApiError("Meta accepted the request but returned no message ID");
    return { messageId, status: "sent" };
  }

  // ── Webhook (Meta → us) ─────────────────────────────────────────────────────

  async findByWebhookToken(webhookToken: string): Promise<SettingsRow | null> {
    if (!/^[a-f0-9]{48}$/.test(webhookToken)) return null;
    return queryOne<SettingsRow>("SELECT * FROM messaging_whatsapp_settings WHERE webhook_token = $1 AND provider = 'meta'", [webhookToken]);
  }

  /** GET verification handshake when the user saves the callback URL in Meta. */
  verifyWebhookHandshake(row: SettingsRow, mode: unknown, token: unknown): boolean {
    return mode === "subscribe" && typeof token === "string" && safeEqual(token, row.verify_token);
  }

  /** X-Hub-Signature-256 check. Skipped (allowed) only when the user has not saved an app secret. */
  verifySignature(row: SettingsRow, rawBody: Buffer | undefined, header: unknown): boolean {
    const secret = decryptSecret(row.app_secret_enc);
    if (!secret) return true;
    if (!rawBody || typeof header !== "string" || !header.startsWith("sha256=")) return false;
    const expected = `sha256=${crypto.createHmac("sha256", secret).update(rawBody).digest("hex")}`;
    return safeEqual(header, expected);
  }

  /** Incoming messages and delivery receipts. Never throws: Meta retries on errors. */
  async handleWebhookPayload(row: SettingsRow, payload: any) {
    for (const entry of payload?.entry || []) {
      for (const change of entry?.changes || []) {
        const value = change?.value || {};
        if (value.metadata?.phone_number_id && row.phone_number_id && String(value.metadata.phone_number_id) !== row.phone_number_id) continue;
        const names = new Map<string, string>();
        for (const c of value.contacts || []) if (c?.wa_id) names.set(String(c.wa_id), c.profile?.name || null);

        for (const m of value.messages || []) {
          try {
            if (m?.id && (await whatsAppConversationService.hasMessageWithMetaId(m.id))) continue; // Meta retry
            const from = normalizePhone(m.from);
            if (!from) continue;
            const conv = await whatsAppConversationService.getOrCreateConversation(row.user_id, from, names.get(String(m.from)) ?? null);
            await whatsAppConversationService.addMessage({
              conversationId: conv.id,
              userId: row.user_id,
              direction: "inbound",
              senderType: "contact",
              messageType: m.type || "text",
              content: describeInbound(m),
              metaMessageId: m.id,
              status: "received",
              metadata: { raw: m },
            });
            // PLT-07: a tap on an approval button ("apr:...") decides the approval request.
            const buttonId = m.interactive?.button_reply?.id;
            if (typeof buttonId === "string" && buttonId.startsWith("apr:")) {
              await getCoreServices().onApprovalButton?.(row.user_id, from, buttonId);
            }
          } catch (e) {
            console.error("[Messaging] Failed to store inbound WhatsApp message:", e);
          }
        }

        for (const s of value.statuses || []) {
          try {
            const err = Array.isArray(s.errors) && s.errors[0] ? `${s.errors[0].title || ""} ${s.errors[0].error_data?.details || ""}`.trim() : null;
            if (s?.id && s?.status) await whatsAppConversationService.updateStatusByMetaId(s.id, s.status, err);
          } catch (e) {
            console.error("[Messaging] Failed to update WhatsApp status:", e);
          }
        }
      }
    }
  }
}

function describeInbound(m: any): string {
  switch (m?.type) {
    case "text":
      return m.text?.body ?? "";
    case "button":
      return m.button?.text ?? "[Button]";
    case "interactive":
      return m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || "[Interactive reply]";
    case "image":
    case "video":
    case "audio":
    case "document":
    case "sticker":
      return `[${m.type}]${m[m.type]?.caption ? ` ${m[m.type].caption}` : ""}`;
    case "location":
      return `[Location] ${m.location?.name || ""} ${m.location?.latitude ?? ""},${m.location?.longitude ?? ""}`.trim();
    case "reaction":
      return `[Reaction] ${m.reaction?.emoji ?? ""}`;
    default:
      return `[${m?.type || "message"}]`;
  }
}

export const metaWhatsAppService = new MetaWhatsAppService();
