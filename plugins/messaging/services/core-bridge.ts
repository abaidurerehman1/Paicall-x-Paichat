/**
 * Core services handed to this plugin at registration (server/plugins/loader.ts injects
 * `messagingServices`). The plugin cannot import core modules itself, see db.ts.
 */
export type SendEmailFn = (
  to: string,
  subject: string,
  html: string,
  attachments?: unknown[],
  options?: { replyTo?: string; text?: string; tags?: { name: string; value: string }[] },
) => Promise<{ success: boolean; error?: string; messageId?: string }>;

export type CoreServices = {
  sendEmail?: SendEmailFn;
  /** Checks the secret in ElevenLabs tool webhook URLs (same secret as the appointment tool). */
  validateWebhookToken?: (token: string | undefined) => boolean;
  /** Public base URL of this app (APP_URL / BASE_URL), used for webhook URLs shown to users. */
  appUrl?: string;
  /** PLT-07: a WhatsApp approval button was tapped (button id "apr:<requestId>:<choice>"). */
  onApprovalButton?: (userId: string, fromPhone: string, buttonId: string) => Promise<unknown>;
  /** CHT-01: a customer message was stored (opt-in/STOP, media, transcription, AI reply). */
  onWhatsAppInbound?: (e: { userId: string; messagingConversationId: string; messageId: string; from: string; message: any }) => Promise<unknown>;
  /** CHT-01: a delivery status with pricing (cost metering). */
  onWhatsAppStatus?: (userId: string, status: any) => Promise<unknown>;
  /** CHT-01: the number's quality rating / messaging limit changed. */
  onWhatsAppQuality?: (userId: string, e: { event: string | null; currentLimit: string | null; display: string | null }) => Promise<unknown>;
  /** CHT-01: Meta approved or rejected a template. */
  onWhatsAppTemplateStatus?: (userId: string, e: { name: string | null; status: string | null; reason: string | null }) => Promise<unknown>;
  /** CHT-01: the platform's Meta app (Embedded Signup): one webhook URL for every connected number. */
  metaPlatform?: () => { appSecret: string | null; verifyToken: string | null };
  /** AGT-03: may this agent do this now (off / needs approval / autonomous, daily limit)? */
  gateAgentAction?: (i: {
    userId: string; agentId: string | null; actionKey: string; title: string; channel: string; payload?: Record<string, unknown>;
  }) => Promise<{ allowed: true } | { allowed: false; outcome: string; message: string }>;
};

let services: CoreServices = {};

export function setCoreServices(s: CoreServices) {
  services = { ...services, ...s };
}

export function getCoreServices(): CoreServices {
  return services;
}

export function appBaseUrl(): string {
  return (services.appUrl || process.env.APP_URL || process.env.BASE_URL || "http://localhost:5000").replace(/\/+$/, "");
}
