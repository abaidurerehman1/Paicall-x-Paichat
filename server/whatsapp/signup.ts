/**
 * CHT-01: WhatsApp Embedded Signup. The browser runs Meta's popup ("Continue with Facebook"),
 * the customer picks or creates their WhatsApp Business account and number, and we receive a
 * one-time code plus the number and account ids. Here we:
 *   1. exchange the code for a business access token (platform app id + secret),
 *   2. read the number's display name and quality,
 *   3. subscribe our app to the account's webhooks (messages arrive at /api/webhooks/messaging/meta),
 *   4. register the number for the Cloud API (two-step PIN we generate and keep encrypted),
 *   5. save the connection in the messaging plugin, switched on.
 */
import crypto from "crypto";
import { importPlugin } from "../utils/plugin-import";
import { GRAPH_BASE, embeddedSignupConfig, graphVersion } from "./config";

export class WhatsAppSetupError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function graph(path: string, init: { method?: string; token?: string; body?: unknown } = {}) {
  const res = await fetch(`${GRAPH_BASE}/${path}`, {
    method: init.method ?? "GET",
    headers: { ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}), ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) throw new WhatsAppSetupError(502, data?.error?.error_user_msg || data?.error?.message || `Meta answered ${res.status}`);
  return data;
}

export async function completeEmbeddedSignup(userId: string, input: { code?: unknown; phoneNumberId?: unknown; wabaId?: unknown }) {
  const cfg = embeddedSignupConfig();
  if (!cfg) throw new WhatsAppSetupError(503, "WhatsApp signup is not set up on this platform yet");
  const code = typeof input.code === "string" ? input.code.trim() : "";
  const phoneNumberId = String(input.phoneNumberId ?? "").trim();
  const wabaId = String(input.wabaId ?? "").trim();
  if (!code || code.length > 2048) throw new WhatsAppSetupError(400, "Missing signup code");
  if (!/^\d{5,30}$/.test(phoneNumberId) || !/^\d{5,30}$/.test(wabaId)) throw new WhatsAppSetupError(400, "Missing WhatsApp number or account");
  const v = graphVersion();

  const tokenRes = await graph(`${v}/oauth/access_token?${new URLSearchParams({ client_id: cfg.appId, client_secret: process.env.META_APP_SECRET!, code })}`);
  const token: string | undefined = tokenRes.access_token;
  if (!token) throw new WhatsAppSetupError(502, "Meta returned no access token");

  const info = await graph(`${v}/${phoneNumberId}?fields=display_phone_number,verified_name,quality_rating`, { token });
  await graph(`${v}/${wabaId}/subscribed_apps`, { method: "POST", token });

  // Registration may already be done (number moved from another provider): keep going on "already registered".
  const pin = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  let registered = true;
  try {
    await graph(`${v}/${phoneNumberId}/register`, { method: "POST", token, body: { messaging_product: "whatsapp", pin } });
  } catch (e) {
    registered = false;
    console.warn("[WhatsApp] number registration:", e instanceof Error ? e.message : e);
  }

  const { metaWhatsAppService } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts");
  const { encryptSecret } = await importPlugin("plugins/messaging/services/crypto.ts");
  const settings = await metaWhatsAppService.saveEmbeddedConnection(userId, {
    accessToken: token, phoneNumberId, businessAccountId: wabaId,
    display: info.display_phone_number ?? null, name: info.verified_name ?? null, quality: info.quality_rating ?? null,
    pinEnc: registered ? encryptSecret(pin) : null,
  });
  return { settings, registered };
}
