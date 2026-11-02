/**
 * CHT-01: the platform's Meta app, used by WhatsApp Embedded Signup (workspaces connect their
 * own number with "Continue with Facebook", no developer needed). Set once by the platform:
 *
 *   META_APP_ID                     Meta app id (Facebook Login for Business + WhatsApp product)
 *   META_APP_SECRET                 its secret (code exchange, webhook signatures)
 *   META_ES_CONFIG_ID               Embedded Signup configuration id (Facebook Login for Business)
 *   META_WEBHOOK_VERIFY_TOKEN       any secret string; enter it with the callback URL
 *                                   <APP_URL>/api/webhooks/messaging/meta in the app's WhatsApp webhook settings
 *   META_GRAPH_VERSION              optional, default v21.0
 *   WHATSAPP_RATES                  optional JSON, USD per message by category, e.g.
 *                                   {"marketing":0.025,"utility":0.004,"authentication":0.0035,"service":0}
 */
export const GRAPH_BASE = process.env.NODE_ENV !== "production" && process.env.META_GRAPH_BASE_URL
  ? process.env.META_GRAPH_BASE_URL.replace(/\/+$/, "")
  : "https://graph.facebook.com";

export const graphVersion = () => process.env.META_GRAPH_VERSION || "v21.0";

export function embeddedSignupConfig(): { appId: string; configId: string; graphVersion: string } | null {
  const appId = process.env.META_APP_ID?.trim();
  const configId = process.env.META_ES_CONFIG_ID?.trim();
  if (!appId || !configId || !process.env.META_APP_SECRET) return null;
  return { appId, configId, graphVersion: graphVersion() };
}

export function metaPlatform() {
  return { appSecret: process.env.META_APP_SECRET?.trim() || null, verifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN?.trim() || null };
}

const DEFAULT_RATES: Record<string, number> = { marketing: 0.025, utility: 0.004, authentication: 0.0035, service: 0, referral_conversion: 0 };

/** USD per billable message by Meta pricing category (indicative defaults; override with WHATSAPP_RATES). */
export function whatsappRates(): Record<string, number> {
  try {
    const custom = process.env.WHATSAPP_RATES ? JSON.parse(process.env.WHATSAPP_RATES) : {};
    return { ...DEFAULT_RATES, ...custom };
  } catch {
    return DEFAULT_RATES;
  }
}
