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
