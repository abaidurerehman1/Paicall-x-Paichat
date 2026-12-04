"use strict";

import { noteProviderError } from "./provider-health";
import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { Resend } from "resend";
import { storage } from "../storage";
import { logger } from "../utils/logger";
import type { EmailTemplate } from "@shared/schema";
import { isSendOnlyResendKeyError } from "./resend-key";
import { button, callout, code, escapeHtml, heading, html, htmlToText, keyValues, label, list, paragraph, renderEmail, stats } from "./email-layout";

const SOURCE = "EmailService";
const DEFAULT_COMPANY_NAME = "";
const DEFAULT_TAGLINE = "AI-Powered Calling Platform";

/** Local dev only: skip Resend/SMTP and print OTP to the server terminal (never enable in production). */
function isDevOtpLogOnly(): boolean {
  return (
    process.env.NODE_ENV === "development" &&
    process.env.DEV_OTP_LOG_ONLY?.trim() === "true"
  );
}

/** Map Resend API errors to actionable messages for admins and API responses */
function formatResendErrorForUser(resendError: { message: string; name: string }): string {
  const { message, name } = resendError;
  const hints: Record<string, string> = {
    invalid_from_address:
      "Sender address is not allowed. In the Resend dashboard, verify DNS for the domain used in SMTP_FROM_EMAIL (e.g. paisoltechnology.com) and use an address on that domain.",
    missing_api_key: "Email API key is missing or invalid. Set RESEND_API_KEY in your server environment.",
    invalid_api_Key: "Email API key is invalid or revoked. Create a new API key in Resend and update RESEND_API_KEY.",
    validation_error: message,
    invalid_parameter: message,
    missing_required_field: message,
    rate_limit_exceeded: "Too many emails sent. Wait a few minutes or upgrade your Resend plan.",
    application_error: message,
  };
  return hints[name] || `${message} (Resend: ${name})`;
}

interface BrandingSettings {
  appName: string;
  tagline: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  baseUrl: string;
  dashboardUrl: string;
  loginUrl: string;
  billingUrl: string;
  supportUrl: string;
  privacyUrl: string;
  termsUrl: string;
  fromEmail: string;
  fromName: string;
}

async function getBrandingSettings(): Promise<BrandingSettings> {
  try {
    const [
      appNameSetting,
      taglineSetting,
      logoSetting,
      faviconSetting,
      fromEmailSetting,
      fromNameSetting
    ] = await Promise.all([
      storage.getGlobalSetting("app_name"),
      storage.getGlobalSetting("app_tagline"),
      storage.getGlobalSetting("logo_url"),
      storage.getGlobalSetting("favicon_url"),
      storage.getGlobalSetting("smtp_from_email"),
      storage.getGlobalSetting("smtp_from_name"),
    ]);

    const baseUrl = process.env.APP_URL || "";
    const envBrand = process.env.SMTP_FROM_NAME?.trim() || "";
    const appName =
      (appNameSetting?.value as string)?.trim() ||
      envBrand ||
      DEFAULT_COMPANY_NAME;

    return {
      appName,
      tagline: (taglineSetting?.value as string) || DEFAULT_TAGLINE,
      logoUrl: (logoSetting?.value as string) || null,
      faviconUrl: (faviconSetting?.value as string) || null,
      baseUrl,
      dashboardUrl: baseUrl ? `${baseUrl}/app` : "/app",
      loginUrl: baseUrl ? `${baseUrl}/login` : "/login",
      billingUrl: baseUrl ? `${baseUrl}/app/billing` : "/app/billing",
      supportUrl: baseUrl ? `${baseUrl}/contact` : "/contact",
      privacyUrl: baseUrl ? `${baseUrl}/privacy` : "/privacy",
      termsUrl: baseUrl ? `${baseUrl}/terms` : "/terms",
      fromEmail: (fromEmailSetting?.value as string) || process.env.SMTP_FROM_EMAIL || "",
      fromName: (fromNameSetting?.value as string) || appName,
    };
  } catch (error) {
    logger.error("Failed to fetch branding settings", error, SOURCE);
    const baseUrl = process.env.APP_URL || "";
    const envBrand = process.env.SMTP_FROM_NAME?.trim() || "";
    return {
      appName: envBrand || DEFAULT_COMPANY_NAME,
      tagline: DEFAULT_TAGLINE,
      logoUrl: null,
      faviconUrl: null,
      baseUrl,
      dashboardUrl: baseUrl ? `${baseUrl}/app` : "/app",
      loginUrl: baseUrl ? `${baseUrl}/login` : "/login",
      billingUrl: baseUrl ? `${baseUrl}/app/billing` : "/app/billing",
      supportUrl: baseUrl ? `${baseUrl}/contact` : "/contact",
      privacyUrl: baseUrl ? `${baseUrl}/privacy` : "/privacy",
      termsUrl: baseUrl ? `${baseUrl}/terms` : "/terms",
      fromEmail: process.env.SMTP_FROM_EMAIL || "",
      fromName: envBrand || DEFAULT_COMPANY_NAME,
    };
  }
}

interface EmailAttachment {
  filename: string;
  content: Buffer | string;
}

interface PurchaseConfirmationData {
  userName: string;
  amount: string;
  currency: string;
  description: string;
  invoiceNumber: string;
  transactionId: string;
}

interface SubscriptionRenewalReminderData {
  userName: string;
  planName: string;
  renewalDate: string;
  amount: string;
}

interface PaymentFailedData {
  userName: string;
  amount: string;
  reason: string;
}

interface LowCreditsData {
  userName: string;
  currentCredits: number;
  threshold: number;
}

interface CampaignCompletedData {
  userName: string;
  campaignName: string;
  callsCompleted: number;
  callsSuccessful: number;
}

interface AccountSuspendedData {
  userName: string;
  reason: string;
}

interface AccountReactivatedData {
  userName: string;
  dashboardUrl: string;
}

interface MembershipUpgradeData {
  userName: string;
  newPlanName: string;
  features: string[];
}

const NOTIFICATION_TYPE_MAP: Record<string, string> = {
  welcome: "welcomeEmail",
  purchase_confirmation: "purchaseConfirmation",
  low_credits: "lowCredits",
  campaign_completed: "campaignCompleted",
  renewal_reminder: "renewalReminder",
  payment_failed: "paymentFailed",
  account_suspended: "accountSuspended",
  account_reactivated: "accountReactivated",
  membership_upgrade: "membershipUpgrade",
  kyc_approved: "kycApproved",
  kyc_rejected: "kycRejected",
};

// ── Templates (built with the shared layout in ./email-layout) ────────────────────────

const greeting = (name?: string) => paragraph(name ? html`Hi ${name},` : "Hello,");
const product = (branding: BrandingSettings) => branding.appName || "the platform";
const aboutAccount = (branding: BrandingSettings) => html`it is about your ${product(branding)} account.`;
const helpLine = (text: string) => paragraph(text, { muted: true, small: true });

export function welcomeEmail(userName: string, branding: BrandingSettings): string {
  const app = product(branding);
  return renderEmail(branding, {
    preheader: `Welcome to ${app}! Here's how to get started.`,
    reason: html`you created an account on ${app}.`,
    body: [
      heading(`Welcome to ${app}!`),
      greeting(userName),
      paragraph(`Thank you for joining ${app}! We're excited to have you on board. Our AI-powered bulk calling platform is designed to help you automate your outreach and engage with your contacts more effectively.`),
      label(`Here's what you can do with ${app}`),
      list([
        "Create AI-powered voice agents for automated calling",
        "Launch bulk calling campaigns with intelligent scheduling",
        "Track call analytics and performance metrics",
        "Integrate with your existing workflows",
      ]),
      paragraph("Ready to get started? Log in to your dashboard and create your first AI agent."),
      button("Go to Dashboard", branding.dashboardUrl),
      helpLine("If you have any questions, our support team is here to help."),
    ],
  });
}

export function purchaseConfirmationEmail(data: PurchaseConfirmationData, branding: BrandingSettings): string {
  return renderEmail(branding, {
    preheader: `Payment of ${data.currency} ${data.amount} received. Invoice ${data.invoiceNumber}.`,
    reason: aboutAccount(branding),
    body: [
      heading("Payment Confirmed"),
      greeting(data.userName),
      paragraph("Thank you for your purchase! Your payment has been successfully processed."),
      keyValues([
        ["Description", data.description],
        ["Invoice Number", data.invoiceNumber],
        ["Transaction ID", data.transactionId],
        ["Amount Paid", `${data.currency} ${data.amount}`],
      ]),
      callout(html`<strong>Your payment was successful!</strong> Your credits or subscription have been added to your account.`, "success"),
      paragraph("You can view your transaction history and download invoices from your billing dashboard."),
      button("View Transaction History", branding.billingUrl),
    ],
  });
}

export function subscriptionRenewalReminderEmail(data: SubscriptionRenewalReminderData, branding: BrandingSettings): string {
  return renderEmail(branding, {
    preheader: `Your ${data.planName} subscription renews on ${data.renewalDate}.`,
    reason: aboutAccount(branding),
    body: [
      heading("Subscription Renewal Reminder"),
      greeting(data.userName),
      paragraph(html`This is a friendly reminder that your <strong>${data.planName}</strong> subscription will renew soon.`),
      keyValues([
        ["Plan", data.planName],
        ["Renewal Date", data.renewalDate],
        ["Amount", data.amount],
      ]),
      callout(html`<strong>No action required.</strong> Your subscription will automatically renew on the date shown above.`, "info"),
      paragraph("If you'd like to make changes to your subscription or update your payment method, please visit your billing settings."),
      button("Manage Subscription", branding.billingUrl),
    ],
  });
}

export function paymentFailedEmail(data: PaymentFailedData, branding: BrandingSettings): string {
  return renderEmail(branding, {
    preheader: `We couldn't process your payment of ${data.amount}. Please update your payment method.`,
    reason: aboutAccount(branding),
    body: [
      heading("Payment Failed"),
      greeting(data.userName),
      paragraph(`We were unable to process your payment. Please update your payment method to continue using ${product(branding)}.`),
      callout(html`<strong>Payment declined:</strong> ${data.reason}`, "danger"),
      stats([{ label: "Amount Due", value: data.amount, tone: "danger" }]),
      paragraph("Please update your payment method as soon as possible to avoid any service interruptions."),
      button("Update Payment Method", branding.billingUrl),
      helpLine("If you believe this is an error or need assistance, please contact our support team."),
    ],
  });
}

export function lowCreditsEmail(data: LowCreditsData, branding: BrandingSettings): string {
  const credits = data.currentCredits.toLocaleString();
  return renderEmail(branding, {
    preheader: `You have ${credits} credits left. Top up to keep your campaigns running.`,
    reason: aboutAccount(branding),
    body: [
      heading("Low Credits Alert"),
      greeting(data.userName),
      paragraph("Your account credits are running low. To ensure uninterrupted service, consider purchasing more credits."),
      stats([{ label: "Credits Remaining", value: credits, tone: "warning" }]),
      callout(html`<strong>Warning:</strong> Your credit balance is below ${data.threshold.toLocaleString()} credits. Your campaigns may be paused if you run out of credits.`, "warning"),
      paragraph("Top up your credits now to keep your campaigns running smoothly."),
      button("Purchase Credits", branding.billingUrl),
    ],
  });
}

export function campaignCompletedEmail(data: CampaignCompletedData & { campaignId?: string }, branding: BrandingSettings): string {
  const successRate = data.callsCompleted > 0 ? Math.round((data.callsSuccessful / data.callsCompleted) * 100) : 0;
  const campaignUrl = data.campaignId ? `${branding.baseUrl}/app/campaigns/${encodeURIComponent(data.campaignId)}` : branding.dashboardUrl;
  return renderEmail(branding, {
    preheader: `"${data.campaignName}" finished: ${data.callsCompleted.toLocaleString()} calls, ${successRate}% successful.`,
    reason: aboutAccount(branding),
    body: [
      heading("Campaign Completed"),
      greeting(data.userName),
      paragraph(html`Great news! Your campaign "<strong>${data.campaignName}</strong>" has finished running.`),
      stats([
        { label: "Calls Completed", value: data.callsCompleted.toLocaleString() },
        { label: "Successful Calls", value: data.callsSuccessful.toLocaleString() },
        { label: "Success Rate", value: `${successRate}%`, tone: "success" },
      ]),
      callout(html`<strong>Campaign completed successfully!</strong> View detailed analytics and transcripts in your dashboard.`, "success"),
      button("View Campaign Results", campaignUrl),
    ],
  });
}

export function accountSuspendedEmail(data: AccountSuspendedData, branding: BrandingSettings): string {
  return renderEmail(branding, {
    preheader: `Your ${product(branding)} account has been suspended. Please contact support.`,
    reason: aboutAccount(branding),
    body: [
      heading("Account Suspended"),
      greeting(data.userName),
      paragraph(`Your ${product(branding)} account has been suspended.`),
      callout(html`<strong>Reason for suspension:</strong> ${data.reason}`, "danger"),
      paragraph("While your account is suspended, you will not be able to:"),
      list(["Run or create new campaigns", "Make outbound calls", "Access certain features"]),
      paragraph("If you believe this suspension is in error, or if you would like to resolve the issue, please contact our support team immediately."),
      button("Contact Support", branding.supportUrl),
      helpLine("Please respond to this notice within 7 days to avoid permanent account termination."),
    ],
  });
}

export function accountReactivatedEmail(data: AccountReactivatedData, branding: BrandingSettings): string {
  return renderEmail(branding, {
    preheader: `Your ${product(branding)} account is active again.`,
    reason: aboutAccount(branding),
    body: [
      heading("Account Reactivated"),
      greeting(data.userName),
      paragraph(`Great news! Your ${product(branding)} account has been reactivated.`),
      callout(html`<strong>Your account is now active!</strong> You have full access to all features.`, "success"),
      paragraph("You can now:"),
      list(["Run and create new campaigns", "Make outbound calls", "Access all platform features"]),
      paragraph("Log in to your dashboard to continue where you left off."),
      button("Go to Dashboard", branding.dashboardUrl),
      helpLine(`Thank you for being a valued member of ${product(branding)}!`),
    ],
  });
}

export function membershipUpgradeEmail(data: MembershipUpgradeData, branding: BrandingSettings): string {
  return renderEmail(branding, {
    preheader: `You're now on the ${data.newPlanName} plan.`,
    reason: aboutAccount(branding),
    body: [
      heading(`Welcome to ${data.newPlanName}!`),
      greeting(data.userName),
      paragraph(html`Great news! Your account has been upgraded to the <strong>${data.newPlanName}</strong> plan.`),
      callout(html`<strong>Upgrade successful!</strong> You now have access to all premium features.`, "success"),
      data.features.length ? [label(`Your new ${data.newPlanName} benefits include`), list(data.features)] : null,
      paragraph("Start using your new features right away by visiting your dashboard."),
      button("Go to Dashboard", branding.dashboardUrl),
      helpLine("Thank you for upgrading! If you have any questions, our support team is here to help."),
    ],
  });
}

export function kycApprovedEmail(userName: string, branding: BrandingSettings): string {
  const app = product(branding);
  return renderEmail(branding, {
    preheader: `Your KYC verification is approved. You can now buy phone numbers on ${app}.`,
    reason: aboutAccount(branding),
    body: [
      heading("KYC Verification Approved"),
      greeting(userName),
      paragraph("Congratulations! Your KYC verification has been successfully approved."),
      callout(html`<strong>Verification Complete!</strong> You can now purchase phone numbers on ${app}.`, "success"),
      paragraph("With your verified account, you now have access to:"),
      list(["Purchase phone numbers for your campaigns", "Full access to all platform features", "Priority support for verified users"]),
      paragraph(`Head to your dashboard to start exploring the full capabilities of ${app}.`),
      button("Go to Dashboard", branding.dashboardUrl),
      helpLine("Thank you for completing your verification!"),
    ],
  });
}

export function kycRejectedEmail(userName: string, reason: string, branding: BrandingSettings): string {
  return renderEmail(branding, {
    preheader: "Your KYC verification needs attention. See what to fix and resubmit.",
    reason: aboutAccount(branding),
    body: [
      heading("KYC Verification Requires Attention"),
      greeting(userName),
      paragraph("Unfortunately, your KYC verification could not be approved at this time."),
      callout(html`<strong>Reason for rejection:</strong> ${reason}`, "danger"),
      paragraph("Please review the reason above and take the necessary steps to resolve the issue. You can resubmit your documents after addressing the concerns."),
      label("Next steps"),
      list([
        "Review the rejection reason carefully",
        "Ensure your documents are clear and legible",
        "Upload updated documents if necessary",
        "Resubmit your KYC verification",
      ]),
      paragraph("Visit your settings page to update and resubmit your KYC documents."),
      button("Go to Settings", `${branding.baseUrl}/app/settings`),
      helpLine("If you have any questions, please contact our support team for assistance."),
    ],
  });
}

export function otpEmail(otpCode: string, branding: BrandingSettings, name?: string, expiryMinutes: number = 5): string {
  return renderEmail(branding, {
    preheader: `Your verification code is ${otpCode}. It expires in ${expiryMinutes} minutes.`,
    reason: "a verification code was requested for this address.",
    body: [
      heading("Verify Your Email"),
      greeting(name),
      paragraph("Thank you for signing up! Please use the verification code below to complete your registration:"),
      code(otpCode, "Your Verification Code", `Valid for ${expiryMinutes} minutes`),
      callout(html`<strong>Security Notice:</strong> Never share this code with anyone. ${product(branding)} will never ask for your verification code.`, "warning"),
      paragraph("If you didn't request this code, please ignore this email or contact our support team."),
      button("Contact Support", branding.supportUrl, { secondary: true }),
    ],
  });
}

export function passwordResetEmail(otpCode: string, branding: BrandingSettings, name?: string, expiryMinutes: number = 5): string {
  return renderEmail(branding, {
    preheader: `Your password reset code is ${otpCode}. It expires in ${expiryMinutes} minutes.`,
    reason: "a password reset was requested for this address.",
    body: [
      heading("Reset Your Password"),
      greeting(name),
      paragraph("We received a request to reset your password. Use the verification code below to proceed:"),
      code(otpCode, "Password Reset Code", `Valid for ${expiryMinutes} minutes`),
      callout(html`<strong>Did not request this?</strong> If you didn't request a password reset, please ignore this email. Your password will remain unchanged.`, "danger"),
      paragraph(`For security reasons, this code will expire in ${expiryMinutes} minutes.`),
    ],
  });
}

export class EmailService {
  private transporter: Transporter | null = null;
  private resendClient: Resend | null = null;
  /** When true, mail is sent via Resend HTTP API (not SMTP). */
  private useResendApi: boolean = false;
  private smtpConfigured: boolean = false;
  private fromAddress: string = "";
  private fromName: string = "";

  constructor() {
    this.initialize();
  }

  /**
   * Helper to clean database values that may have extra quotes
   * e.g., """value""" -> value, "value" -> value
   */
  private cleanDbValue(value: string | undefined | null): string {
    if (!value) return "";
    // Remove leading/trailing whitespace first
    let cleaned = value.trim();
    // Remove multiple layers of quotes (handles """value""" case)
    while (
      (cleaned.startsWith('"""') && cleaned.endsWith('"""')) ||
      (cleaned.startsWith('"') && cleaned.endsWith('"') && cleaned.length > 2)
    ) {
      if (cleaned.startsWith('"""') && cleaned.endsWith('"""')) {
        cleaned = cleaned.slice(3, -3);
      } else if (cleaned.startsWith('"') && cleaned.endsWith('"')) {
        cleaned = cleaned.slice(1, -1);
      }
      cleaned = cleaned.trim();
    }
    return cleaned;
  }

  /**
   * Extract raw email from a potentially formatted address
   * e.g., "Name" <email@domain.com> -> email@domain.com
   */
  private extractRawEmail(address: string): string {
    if (!address) return "";
    const cleaned = this.cleanDbValue(address);
    // Check if it's in "Name" <email> format
    const match = cleaned.match(/<([^>]+)>/);
    if (match) {
      return match[1].trim();
    }
    return cleaned;
  }

  private initialize(): void {
    const resendKey = process.env.RESEND_API_KEY?.trim();
    if (resendKey) {
      try {
        this.resendClient = new Resend(resendKey);
        this.useResendApi = true;
        this.transporter = null;
        this.smtpConfigured = true;
        this.fromAddress =
          process.env.SMTP_FROM?.trim() ||
          process.env.SMTP_FROM_EMAIL?.trim() ||
          "";
        this.fromName = process.env.SMTP_FROM_NAME?.trim() || "";
        logger.info("Email service initialized with Resend API", undefined, SOURCE);
        return;
      } catch (error) {
        logger.error("Failed to initialize Resend client", error, SOURCE);
        this.resendClient = null;
        this.useResendApi = false;
        this.smtpConfigured = false;
      }
    }

    const host = process.env.SMTP_HOST;
    const port = process.env.SMTP_PORT;
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    const from = process.env.SMTP_FROM || process.env.SMTP_FROM_EMAIL || user;

    if (host && port && user && pass) {
      try {
        const portNum = parseInt(port, 10);
        this.transporter = nodemailer.createTransport({
          host,
          port: portNum,
          secure: portNum === 465,
          requireTLS: portNum === 587,
          pool: true,
          maxConnections: 5,
          auth: {
            user,
            pass,
          },
          tls: {
            rejectUnauthorized: false,
          },
          connectionTimeout: 15000,
          greetingTimeout: 15000,
          socketTimeout: 15000,
        });
        this.smtpConfigured = true;
        this.fromAddress = from || "";
        this.fromName = process.env.SMTP_FROM_NAME?.trim() || "";
        logger.info("Email service initialized with SMTP configuration", undefined, SOURCE);
      } catch (error) {
        logger.error("Failed to initialize SMTP transporter", error, SOURCE);
        this.smtpConfigured = false;
      }
    } else {
      logger.warn("Email not configured via env (set RESEND_API_KEY or SMTP_*) — will try database settings", undefined, SOURCE);
      this.smtpConfigured = false;
    }
  }

  /**
   * Reinitialize SMTP transporter with settings from database
   * Called when admin updates SMTP settings in Communications page
   */
  async reinitializeFromDatabase(): Promise<boolean> {
    const resendKey = process.env.RESEND_API_KEY?.trim();
    if (resendKey && this.useResendApi && this.resendClient) {
      try {
        const fromEmailSetting = await storage.getGlobalSetting("smtp_from_email");
        const fromNameSetting = await storage.getGlobalSetting("smtp_from_name");
        const fromEmail = this.cleanDbValue(fromEmailSetting?.value as string);
        const fromName = this.cleanDbValue(fromNameSetting?.value as string);
        const envFrom =
          process.env.SMTP_FROM_EMAIL?.trim() ||
          process.env.SMTP_FROM?.trim() ||
          "";
        // Prefer .env sender so a stale DB placeholder cannot override production Resend config
        if (envFrom) {
          this.fromAddress = this.extractRawEmail(envFrom) || envFrom;
        } else if (fromEmail) {
          this.fromAddress = this.extractRawEmail(fromEmail) || fromEmail;
        }
        const envName = process.env.SMTP_FROM_NAME?.trim() || "";
        if (envName) {
          this.fromName = envName;
        } else if (fromName) {
          this.fromName = fromName;
        }
        return true;
      } catch (error) {
        logger.error("Failed to sync Resend sender from database", error, SOURCE);
        return false;
      }
    }

    try {
      const hostSetting = await storage.getGlobalSetting("smtp_host");
      const portSetting = await storage.getGlobalSetting("smtp_port");
      const userSetting = await storage.getGlobalSetting("smtp_username");
      const passSetting = await storage.getGlobalSetting("smtp_password");
      const fromEmailSetting = await storage.getGlobalSetting("smtp_from_email");
      const fromNameSetting = await storage.getGlobalSetting("smtp_from_name");

      // Clean database values to remove extra quotes
      const host = this.cleanDbValue(hostSetting?.value as string);
      const port = portSetting?.value as number | string;
      const user = this.cleanDbValue(userSetting?.value as string);
      const pass = this.cleanDbValue(passSetting?.value as string);
      const fromEmail = this.cleanDbValue(fromEmailSetting?.value as string);
      const fromName = this.cleanDbValue(fromNameSetting?.value as string);

      if (host && port && user && pass) {
        const portNum = typeof port === "string" ? parseInt(port, 10) : port;

        this.useResendApi = false;
        this.resendClient = null;
        this.transporter = nodemailer.createTransport({
          host,
          port: portNum,
          secure: portNum === 465,
          requireTLS: portNum === 587,
          pool: true,
          maxConnections: 5,
          auth: {
            user,
            pass,
          },
          tls: {
            rejectUnauthorized: false,
          },
          connectionTimeout: 15000,
          greetingTimeout: 15000,
          socketTimeout: 15000,
        });
        this.smtpConfigured = true;
        // Store only raw email address (not formatted string)
        // Extract raw email in case fromEmail is formatted like "Name" <email>
        this.fromAddress = this.extractRawEmail(fromEmail) || user || "";
        this.fromName =
          process.env.SMTP_FROM_NAME?.trim() || fromName || "";
        logger.info("Email service reinitialized from database settings", { fromAddress: this.fromAddress, fromName: this.fromName }, SOURCE);
        return true;
      }
      return false;
    } catch (error) {
      logger.error("Failed to reinitialize SMTP from database", error, SOURCE);
      return false;
    }
  }

  /**
   * Test SMTP connection with provided settings (without saving)
   */
  async testConnection(config: {
    host: string;
    port: number;
    username: string;
    password: string;
  }): Promise<{ success: boolean; error?: string }> {
    try {
      const testTransporter = nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.port === 465,
        requireTLS: config.port === 587,
        auth: {
          user: config.username,
          pass: config.password,
        },
        tls: {
          rejectUnauthorized: false,
        },
        connectionTimeout: 15000,
        greetingTimeout: 15000,
        socketTimeout: 15000,
      });

      await testTransporter.verify();
      return { success: true };
    } catch (error: any) {
      logger.error("SMTP connection test failed", error, SOURCE);
      return { 
        success: false, 
        error: error.message || "Connection test failed" 
      };
    }
  }

  isEnabled(): boolean {
    if (!this.smtpConfigured) return false;
    if (this.useResendApi) {
      return this.resendClient !== null;
    }
    return this.transporter !== null;
  }

  private async isNotificationTypeEnabled(eventType: string): Promise<boolean> {
    try {
      const setting = await storage.getEmailNotificationSetting(eventType);
      return setting?.isEnabled ?? true;
    } catch {
      return true;
    }
  }

  /**
   * Load an email template from the database and perform variable substitution
   * Falls back to null if template not found or not active (caller should use hardcoded fallback)
   */
  private async getTemplateFromDatabase(
    templateType: string,
    variables: Record<string, string | number>
  ): Promise<{ subject: string; htmlBody: string; textBody: string } | null> {
    try {
      const template = await storage.getEmailTemplate(templateType);
      
      if (!template || !template.isActive) {
        logger.debug(`Template ${templateType} not found or inactive, using fallback`, undefined, SOURCE);
        return null;
      }

      // Perform variable substitution in a single pass per field so a
      // substituted value can never be re-matched by a later replacement
      // (which repeated `.replace()` calls would otherwise allow if a value
      // itself contained a literal `{{someKey}}`).
      const placeholderRegex = /\{\{(\w+)\}\}/g;
      const stringValues: Record<string, string> = {};
      for (const [key, value] of Object.entries(variables)) {
        stringValues[key] = String(value);
      }

      const substitute = (text: string, escape: boolean): string =>
        text.replace(placeholderRegex, (match, key) => {
          if (!(key in stringValues)) return match;
          const strValue = stringValues[key];
          return escape ? escapeHtml(strValue) : strValue;
        });

      // Subjects are rendered as plain text by mail clients, so they don't
      // need HTML-escaping. htmlBody is rendered as HTML, so it does.
      // textBody is plain text and must not be escaped either.
      const subject = substitute(template.subject, false);
      const htmlBody = substitute(template.htmlBody, true);
      const textBody = substitute(template.textBody || "", false);

      return { subject, htmlBody, textBody };
    } catch (error) {
      logger.error(`Failed to load template ${templateType} from database`, error, SOURCE);
      return null;
    }
  }

  async sendEmail(
    to: string,
    subject: string,
    html: string,
    attachments?: EmailAttachment[],
    options?: {
      replyTo?: string;
      text?: string;
      /** Resend-only: appears in Resend dashboard for filtering */
      tags?: { name: string; value: string }[];
    }
  ): Promise<{ success: boolean; error?: string; messageId?: string; providerCode?: string }> {
    if (!this.isEnabled()) {
      const reason = !this.smtpConfigured
        ? "Email not configured (set RESEND_API_KEY or full SMTP_* / admin SMTP)"
        : "Email client not initialized";
      logger.warn(`[EMAIL DISABLED] Cannot send to: ${to} - ${reason}`, { subject }, SOURCE);
      console.log(`⚠️ [Email] Email not enabled - email to ${to} not sent. Subject: "${subject}"`);
      return { success: false, error: reason };
    }

    const branding = await getBrandingSettings();

    const rawFromAddress = this.extractRawEmail(this.fromAddress) || this.fromAddress;
    const fromAddress =
      rawFromAddress ||
      branding.fromEmail ||
      process.env.SMTP_FROM_EMAIL ||
      process.env.SMTP_USER ||
      "";
    if (!fromAddress) {
      const error =
        "No from address configured (set SMTP_FROM_EMAIL / admin From email, or SMTP_FROM / SMTP_USER for SMTP)";
      logger.error(`[EMAIL ERROR] ${error}`, undefined, SOURCE);
      console.log(`❌ [Email] ${error}`);
      return { success: false, error };
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(fromAddress)) {
      const error = `Invalid from address format: ${fromAddress}. Must be a valid email address.`;
      logger.error(`[EMAIL ERROR] ${error}`, undefined, SOURCE);
      console.log(`❌ [Email] ${error}`);
      return { success: false, error };
    }

    const displayName = (this.fromName || branding.fromName || branding.appName || "").trim();

    try {
      // Empty display name must not produce `"" <email>` — some providers drop or reject that
      const fromHeader = displayName
        ? `"${displayName}" <${fromAddress}>`
        : fromAddress;
      console.log(
        `📧 [Email] Sending to: ${to}, Subject: "${subject}", From: ${fromAddress}${options?.replyTo ? `, Reply-To: ${options.replyTo}` : ""}${this.useResendApi ? " (Resend)" : ""}`
      );

      const retryableCodes = new Set(["ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "ESOCKET", "EAI_AGAIN"]);
      // Resend returns (does not throw) these for a failed request: application_error is a network failure (e.g. a
      // DNS lookup that failed: "Unable to fetch data") or a Resend server error; both are worth another try.
      const retryableResend = new Set(["application_error", "rate_limit_exceeded"]);
      const maxRetries = 2;
      let lastError: any = null;

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
          if (attempt > 0) {
            const delay = attempt * 1000;
            console.log(`🔄 [Email] Retry ${attempt}/${maxRetries} to ${to} after ${delay}ms...`);
            await new Promise(resolve => setTimeout(resolve, delay));
          }

          if (this.useResendApi && this.resendClient) {
            const { data, error } = await this.resendClient.emails.send({
              from: fromHeader,
              to: Array.isArray(to) ? to : [to],
              subject,
              html,
              ...(options?.replyTo ? { replyTo: options.replyTo } : {}),
              ...(options?.text ? { text: options.text } : {}),
              ...(options?.tags?.length ? { tags: options.tags } : {}),
              ...(attachments?.length
                ? {
                    attachments: attachments.map(att => ({
                      filename: att.filename,
                      content:
                        att.content instanceof Buffer
                          ? att.content
                          : Buffer.from(String(att.content)),
                    })),
                  }
                : {}),
            });
            if (error) {
              if (retryableResend.has(error.name) && attempt < maxRetries) {
                lastError = error;
                console.log(`⚠️ [Email] Transient Resend error sending to ${to}: ${error.name} — ${error.message}`);
                continue;
              }
              logger.error(
                "Resend emails.send returned error",
                { to, subject, resendName: error.name, resendMessage: error.message },
                SOURCE
              );
              console.log(
                `❌ [Email] Resend error: ${error.name} — ${error.message} (to: ${to})`
              );
              noteProviderError("resend", { code: error.name, message: error.message });
              return {
                success: false,
                error: formatResendErrorForUser(error),
                providerCode: error.name,
              };
            }
            const messageId = data?.id;
            logger.info(`Email sent successfully to: ${to}`, { messageId, attempts: attempt + 1 }, SOURCE);
            console.log(
              `✅ [Email] Sent successfully to: ${to}, MessageId: ${messageId ?? "n/a"}${attempt > 0 ? ` (after ${attempt} retries)` : ""}`
            );
            return { success: true, messageId };
          }

          const mailOptions: nodemailer.SendMailOptions = {
            from: fromHeader,
            to,
            subject,
            html,
            attachments: attachments?.map(att => ({
              filename: att.filename,
              content: att.content,
            })),
          };
          if (options?.replyTo) {
            mailOptions.replyTo = options.replyTo;
          }
          if (options?.text) {
            mailOptions.text = options.text;
          }

          const info = await this.transporter!.sendMail(mailOptions);
          logger.info(`Email sent successfully to: ${to}`, { messageId: info.messageId, attempts: attempt + 1 }, SOURCE);
          console.log(
            `✅ [Email] Sent successfully to: ${to}, MessageId: ${info.messageId}${attempt > 0 ? ` (after ${attempt} retries)` : ""}`
          );
          return { success: true, messageId: info.messageId };
        } catch (error: any) {
          lastError = error;
          if (!retryableCodes.has(error?.code) || attempt === maxRetries) {
            break;
          }
          console.log(`⚠️ [Email] Transient error sending to ${to}: ${error.code || error.message}`);
        }
      }

      const errorMsg = lastError?.message || "Unknown error";
      logger.error(`Failed to send email to: ${to}`, lastError, SOURCE);
      console.log(`❌ [Email] Failed to send to: ${to} - Error: ${errorMsg}`);
      return { success: false, error: errorMsg };
    } catch (error: any) {
      const errorMsg = error?.message || "Unknown error";
      logger.error(`Failed to send email to: ${to}`, error, SOURCE);
      console.log(`❌ [Email] Failed to send to: ${to} - Error: ${errorMsg}`);
      return { success: false, error: errorMsg };
    }
  }

  async sendWelcomeEmail(userId: string): Promise<{ success: boolean; error?: string }> {
    console.log(`📧 [Email] Preparing welcome email for user: ${userId}`);
    
    const eventType = NOTIFICATION_TYPE_MAP.welcome;
    if (!(await this.isNotificationTypeEnabled(eventType))) {
      const msg = `Welcome email disabled in settings (event type: ${eventType})`;
      logger.info(msg, undefined, SOURCE);
      console.log(`⚠️ [Email] ${msg}`);
      return { success: false, error: msg };
    }

    try {
      const user = await storage.getUser(userId);
      if (!user) {
        const error = `User not found for welcome email: ${userId}`;
        logger.error(error, undefined, SOURCE);
        console.log(`❌ [Email] ${error}`);
        return { success: false, error };
      }

      const branding = await getBrandingSettings();
      
      // Try database template first
      const dbTemplate = await this.getTemplateFromDatabase("welcome", {
        userName: user.name,
        companyName: branding.appName,
        dashboardUrl: branding.dashboardUrl,
      });

      let result;
      if (dbTemplate) {
        console.log(`📧 [Email] Using database template for welcome email`);
        result = await this.sendEmail(user.email, dbTemplate.subject, dbTemplate.htmlBody);
      } else {
        console.log(`📧 [Email] Using fallback template for welcome email`);
        const html = welcomeEmail(user.name, branding);
        const subject = `Welcome to ${branding.appName}!`;
        result = await this.sendEmail(user.email, subject, html, undefined, { text: htmlToText(html) });
      }

      if (result.success) {
        console.log(`✅ [Email] Welcome email sent to ${user.email}`);
      } else {
        console.log(`❌ [Email] Welcome email failed for ${user.email}: ${result.error}`);
      }
      
      return result;
    } catch (error: any) {
      const errorMsg = error?.message || "Unknown error";
      logger.error(`Failed to send welcome email for user: ${userId}`, error, SOURCE);
      console.log(`❌ [Email] Exception sending welcome email: ${errorMsg}`);
      return { success: false, error: errorMsg };
    }
  }

  async sendPurchaseConfirmation(transactionId: string, invoicePDF?: Buffer): Promise<boolean> {
    const eventType = NOTIFICATION_TYPE_MAP.purchase_confirmation;
    if (!(await this.isNotificationTypeEnabled(eventType))) {
      logger.info(`Purchase confirmation email disabled for event type: ${eventType}`, undefined, SOURCE);
      return false;
    }

    try {
      const transaction = await storage.getPaymentTransaction(transactionId);
      if (!transaction) {
        logger.error(`Transaction not found for purchase confirmation: ${transactionId}`, undefined, SOURCE);
        return false;
      }

      const user = await storage.getUser(transaction.userId);
      if (!user) {
        logger.error(`User not found for purchase confirmation: ${transaction.userId}`, undefined, SOURCE);
        return false;
      }

      const invoice = await storage.getTransactionInvoice(transactionId);
      const invoiceNumber = invoice?.invoiceNumber || "N/A";

      const branding = await getBrandingSettings();
      
      // Try database template first
      const dbTemplate = await this.getTemplateFromDatabase("purchase_confirmation", {
        userName: user.name,
        amount: String(transaction.amount),
        currency: transaction.currency,
        description: transaction.description,
        invoiceNumber,
        transactionId: transaction.id,
        billingUrl: branding.billingUrl,
        companyName: branding.appName,
      });

      const attachments: EmailAttachment[] = [];
      if (invoicePDF) {
        attachments.push({
          filename: `invoice-${invoiceNumber}.pdf`,
          content: invoicePDF,
        });
      }

      if (dbTemplate) {
        const result = await this.sendEmail(user.email, dbTemplate.subject, dbTemplate.htmlBody, attachments.length > 0 ? attachments : undefined);
        return result.success;
      }

      // Fallback to hardcoded template
      const data: PurchaseConfirmationData = {
        userName: user.name,
        amount: String(transaction.amount),
        currency: transaction.currency,
        description: transaction.description,
        invoiceNumber,
        transactionId: transaction.id,
      };

      const html = purchaseConfirmationEmail(data, branding);
      const subject = `Payment Confirmed - ${branding.appName}`;

      const result = await this.sendEmail(user.email, subject, html, attachments.length > 0 ? attachments : undefined, { text: htmlToText(html) });
      return result.success;
    } catch (error) {
      logger.error(`Failed to send purchase confirmation for transaction: ${transactionId}`, error, SOURCE);
      return false;
    }
  }

  async sendLowCreditsAlert(userId: string, currentCredits: number): Promise<boolean> {
    const eventType = NOTIFICATION_TYPE_MAP.low_credits;
    if (!(await this.isNotificationTypeEnabled(eventType))) {
      logger.info(`Low credits email disabled for event type: ${eventType}`, undefined, SOURCE);
      return false;
    }

    try {
      const user = await storage.getUser(userId);
      if (!user) {
        logger.error(`User not found for low credits alert: ${userId}`, undefined, SOURCE);
        return false;
      }

      const setting = await storage.getEmailNotificationSetting(eventType);
      const threshold = setting?.thresholdValue || 100;

      const branding = await getBrandingSettings();
      
      // Try database template first
      const dbTemplate = await this.getTemplateFromDatabase("low_credits", {
        userName: user.name,
        currentCredits,
        threshold,
        creditsUrl: branding.billingUrl,
        companyName: branding.appName,
      });

      if (dbTemplate) {
        const result = await this.sendEmail(user.email, dbTemplate.subject, dbTemplate.htmlBody);
        return result.success;
      }

      // Fallback to hardcoded template
      const data: LowCreditsData = {
        userName: user.name,
        currentCredits,
        threshold,
      };

      const html = lowCreditsEmail(data, branding);
      const subject = `Low Credits Alert - ${branding.appName}`;

      const result = await this.sendEmail(user.email, subject, html, undefined, { text: htmlToText(html) });
      return result.success;
    } catch (error) {
      logger.error(`Failed to send low credits alert for user: ${userId}`, error, SOURCE);
      return false;
    }
  }

  async sendCampaignCompleted(campaignId: string): Promise<boolean> {
    const eventType = NOTIFICATION_TYPE_MAP.campaign_completed;
    if (!(await this.isNotificationTypeEnabled(eventType))) {
      logger.info(`Campaign completed email disabled for event type: ${eventType}`, undefined, SOURCE);
      return false;
    }

    try {
      const campaign = await storage.getCampaign(campaignId);
      if (!campaign) {
        logger.error(`Campaign not found for completion email: ${campaignId}`, undefined, SOURCE);
        return false;
      }

      const user = await storage.getUser(campaign.userId);
      if (!user) {
        logger.error(`User not found for campaign completion email: ${campaign.userId}`, undefined, SOURCE);
        return false;
      }

      const calls = await storage.getCampaignCalls(campaignId);
      const callsCompleted = calls.length;
      const callsSuccessful = calls.filter(c => c.status === "completed").length;
      const successRate = callsCompleted > 0 ? Math.round((callsSuccessful / callsCompleted) * 100) : 0;

      const branding = await getBrandingSettings();
      
      // Try database template first
      const dbTemplate = await this.getTemplateFromDatabase("campaign_completed", {
        userName: user.name,
        campaignName: campaign.name,
        callsCompleted,
        callsSuccessful,
        successRate: `${successRate}%`,
        campaignUrl: `${branding.baseUrl}/app/campaigns/${campaignId}`,
        companyName: branding.appName,
      });

      if (dbTemplate) {
        const result = await this.sendEmail(user.email, dbTemplate.subject, dbTemplate.htmlBody);
        return result.success;
      }

      // Fallback to hardcoded template
      const data: CampaignCompletedData & { campaignId?: string } = {
        userName: user.name,
        campaignName: campaign.name,
        callsCompleted,
        callsSuccessful,
        campaignId,
      };

      const html = campaignCompletedEmail(data, branding);
      const subject = `Campaign Completed: ${campaign.name} - ${branding.appName}`;

      const result = await this.sendEmail(user.email, subject, html, undefined, { text: htmlToText(html) });
      return result.success;
    } catch (error) {
      logger.error(`Failed to send campaign completed email for campaign: ${campaignId}`, error, SOURCE);
      return false;
    }
  }

  async sendPaymentFailed(userId: string, amount: string, reason: string): Promise<boolean> {
    const eventType = NOTIFICATION_TYPE_MAP.payment_failed;
    if (!(await this.isNotificationTypeEnabled(eventType))) {
      logger.info(`Payment failed email disabled for event type: ${eventType}`, undefined, SOURCE);
      return false;
    }

    try {
      const user = await storage.getUser(userId);
      if (!user) {
        logger.error(`User not found for payment failed email: ${userId}`, undefined, SOURCE);
        return false;
      }

      const branding = await getBrandingSettings();
      
      // Try database template first
      const dbTemplate = await this.getTemplateFromDatabase("payment_failed", {
        userName: user.name,
        amount,
        reason,
        billingUrl: branding.billingUrl,
        companyName: branding.appName,
      });

      if (dbTemplate) {
        const result = await this.sendEmail(user.email, dbTemplate.subject, dbTemplate.htmlBody);
        return result.success;
      }

      // Fallback to hardcoded template
      const data: PaymentFailedData = {
        userName: user.name,
        amount,
        reason,
      };

      const html = paymentFailedEmail(data, branding);
      const subject = `Payment Failed - ${branding.appName}`;

      const result = await this.sendEmail(user.email, subject, html, undefined, { text: htmlToText(html) });
      return result.success;
    } catch (error) {
      logger.error(`Failed to send payment failed email for user: ${userId}`, error, SOURCE);
      return false;
    }
  }

  async sendAccountSuspended(userId: string, reason: string): Promise<boolean> {
    const eventType = NOTIFICATION_TYPE_MAP.account_suspended;
    if (!(await this.isNotificationTypeEnabled(eventType))) {
      logger.info(`Account suspended email disabled for event type: ${eventType}`, undefined, SOURCE);
      return false;
    }

    try {
      const user = await storage.getUser(userId);
      if (!user) {
        logger.error(`User not found for account suspended email: ${userId}`, undefined, SOURCE);
        return false;
      }

      const branding = await getBrandingSettings();
      
      // Try database template first
      const dbTemplate = await this.getTemplateFromDatabase("account_suspended", {
        userName: user.name,
        reason,
        supportUrl: branding.supportUrl,
        companyName: branding.appName,
      });

      if (dbTemplate) {
        const result = await this.sendEmail(user.email, dbTemplate.subject, dbTemplate.htmlBody);
        return result.success;
      }

      // Fallback to hardcoded template
      const data: AccountSuspendedData = {
        userName: user.name,
        reason,
      };

      const html = accountSuspendedEmail(data, branding);
      const subject = `Account Suspended - ${branding.appName}`;

      const result = await this.sendEmail(user.email, subject, html, undefined, { text: htmlToText(html) });
      return result.success;
    } catch (error) {
      logger.error(`Failed to send account suspended email for user: ${userId}`, error, SOURCE);
      return false;
    }
  }

  async sendAccountReactivated(userId: string): Promise<boolean> {
    const eventType = NOTIFICATION_TYPE_MAP.account_reactivated;
    if (!(await this.isNotificationTypeEnabled(eventType))) {
      logger.info(`Account reactivated email disabled for event type: ${eventType}`, undefined, SOURCE);
      return false;
    }

    try {
      const user = await storage.getUser(userId);
      if (!user) {
        logger.error(`User not found for account reactivated email: ${userId}`, undefined, SOURCE);
        return false;
      }

      const branding = await getBrandingSettings();
      
      // Try database template first
      const dbTemplate = await this.getTemplateFromDatabase("account_reactivated", {
        userName: user.name,
        dashboardUrl: branding.dashboardUrl,
        companyName: branding.appName,
      });

      if (dbTemplate) {
        const result = await this.sendEmail(user.email, dbTemplate.subject, dbTemplate.htmlBody);
        return result.success;
      }

      // Fallback to hardcoded template
      const data: AccountReactivatedData = {
        userName: user.name,
        dashboardUrl: branding.dashboardUrl,
      };

      const html = accountReactivatedEmail(data, branding);
      const subject = `Account Reactivated - ${branding.appName}`;

      const result = await this.sendEmail(user.email, subject, html, undefined, { text: htmlToText(html) });
      return result.success;
    } catch (error) {
      logger.error(`Failed to send account reactivated email for user: ${userId}`, error, SOURCE);
      return false;
    }
  }

  async sendMembershipUpgrade(userId: string, newPlanName: string): Promise<boolean> {
    const eventType = NOTIFICATION_TYPE_MAP.membership_upgrade;
    if (!(await this.isNotificationTypeEnabled(eventType))) {
      logger.info(`Membership upgrade email disabled for event type: ${eventType}`, undefined, SOURCE);
      return false;
    }

    try {
      const user = await storage.getUser(userId);
      if (!user) {
        logger.error(`User not found for membership upgrade email: ${userId}`, undefined, SOURCE);
        return false;
      }

      const branding = await getBrandingSettings();
      
      // Default Pro plan features
      const proFeatures = [
        "Unlimited AI agents",
        "Priority support",
        "Advanced analytics",
        "Custom integrations",
        "Increased API limits"
      ];
      
      // Try database template first
      const dbTemplate = await this.getTemplateFromDatabase("membership_upgrade", {
        userName: user.name,
        newPlanName,
        features: proFeatures.join(", "),
        dashboardUrl: branding.dashboardUrl,
        companyName: branding.appName,
      });

      if (dbTemplate) {
        const result = await this.sendEmail(user.email, dbTemplate.subject, dbTemplate.htmlBody);
        return result.success;
      }

      // Fallback to hardcoded template
      const data: MembershipUpgradeData = {
        userName: user.name,
        newPlanName,
        features: proFeatures,
      };

      const html = membershipUpgradeEmail(data, branding);
      const subject = `Welcome to ${newPlanName} - ${branding.appName}`;

      const result = await this.sendEmail(user.email, subject, html, undefined, { text: htmlToText(html) });
      return result.success;
    } catch (error) {
      logger.error(`Failed to send membership upgrade email for user: ${userId}`, error, SOURCE);
      return false;
    }
  }

  async sendRenewalReminder(subscriptionId: string): Promise<boolean> {
    const eventType = NOTIFICATION_TYPE_MAP.renewal_reminder;
    if (!(await this.isNotificationTypeEnabled(eventType))) {
      logger.info(`Renewal reminder email disabled for event type: ${eventType}`, undefined, SOURCE);
      return false;
    }

    try {
      const allSubscriptions = await storage.getAllUserSubscriptions();
      const subscription = allSubscriptions.find(s => s.id === subscriptionId);
      
      if (!subscription) {
        logger.error(`Subscription not found for renewal reminder: ${subscriptionId}`, undefined, SOURCE);
        return false;
      }

      const user = await storage.getUser(subscription.userId);
      if (!user) {
        logger.error(`User not found for renewal reminder: ${subscription.userId}`, undefined, SOURCE);
        return false;
      }

      const userSubscription = await storage.getUserSubscription(subscription.userId);
      if (!userSubscription || !userSubscription.plan) {
        logger.error(`Plan not found for subscription: ${subscriptionId}`, undefined, SOURCE);
        return false;
      }

      const renewalDate = subscription.currentPeriodEnd 
        ? new Date(subscription.currentPeriodEnd).toLocaleDateString("en-US", {
            year: "numeric",
            month: "long",
            day: "numeric",
          })
        : "N/A";

      const plan = userSubscription.plan;
      const amount = subscription.billingPeriod === "yearly"
        ? `${plan.priceYearly || plan.price} ${plan.currency}`
        : `${plan.price} ${plan.currency}`;

      const branding = await getBrandingSettings();
      
      // Try database template first
      const dbTemplate = await this.getTemplateFromDatabase("renewal_reminder", {
        userName: user.name,
        planName: plan.displayName || plan.name,
        renewalDate,
        amount,
        billingUrl: branding.billingUrl,
        companyName: branding.appName,
      });

      if (dbTemplate) {
        const result = await this.sendEmail(user.email, dbTemplate.subject, dbTemplate.htmlBody);
        return result.success;
      }

      // Fallback to hardcoded template
      const data: SubscriptionRenewalReminderData = {
        userName: user.name,
        planName: plan.displayName || plan.name,
        renewalDate,
        amount,
      };

      const html = subscriptionRenewalReminderEmail(data, branding);
      const subject = `Subscription Renewal Reminder - ${branding.appName}`;

      const result = await this.sendEmail(user.email, subject, html, undefined, { text: htmlToText(html) });
      return result.success;
    } catch (error) {
      logger.error(`Failed to send renewal reminder for subscription: ${subscriptionId}`, error, SOURCE);
      return false;
    }
  }

  async sendOTPEmail(
    email: string,
    code: string,
    name?: string,
    expiryMinutes: number = 5
  ): Promise<{ success: boolean; messageId?: string; error?: string; providerCode?: string }> {
    try {
      if (isDevOtpLogOnly()) {
        console.log(
          `\n${"=".repeat(56)}\n📧 DEV_OTP_LOG_ONLY — signup / registration\n   Email: ${email}\n   Code:  ${code}\n   Expires in ${expiryMinutes} min (no email sent)\n${"=".repeat(56)}\n`
        );
        logger.warn(
          `[DEV_OTP_LOG_ONLY] OTP logged to terminal for ${email} — disable in production`,
          undefined,
          SOURCE
        );
        return { success: true, messageId: "dev-otp-console" };
      }

      const branding = await getBrandingSettings();
      const plainOtpBody = [
        name ? `Hi ${name},` : "Hello,",
        "",
        `Your verification code is: ${code}`,
        "",
        `This code expires in ${expiryMinutes} minutes.`,
        "",
        `If you did not request this, you can ignore this email.`,
      ].join("\n");

      // Try database template first
      const dbTemplate = await this.getTemplateFromDatabase("otp", {
        userName: name || "",
        name: name || "",
        email,
        otpCode: code,
        code,
        expiryMinutes: expiryMinutes.toString(),
        companyName: branding.appName,
        year: new Date().getFullYear().toString(),
      });

      const otpTags = [{ name: "email_type", value: "signup_otp" }];

      if (dbTemplate) {
        const result = await this.sendEmail(email, dbTemplate.subject, dbTemplate.htmlBody, undefined, {
          text: plainOtpBody,
          tags: otpTags,
        });
        if (result.success) {
          logger.info(`OTP email sent to: ${email}`, undefined, SOURCE);
        } else {
          logger.error(`OTP email failed for: ${email}`, { error: result.error }, SOURCE);
        }
        return result;
      }

      // Fallback to hardcoded template
      const html = otpEmail(code, branding, name, expiryMinutes);
      const app = branding.appName?.trim();
      const subject = app ? `Your ${app} verification code` : "Your verification code";

      const result = await this.sendEmail(email, subject, html, undefined, {
        text: plainOtpBody,
        tags: otpTags,
      });
      if (result.success) {
        logger.info(`OTP email sent to: ${email}`, undefined, SOURCE);
      } else {
        logger.error(`OTP email failed for: ${email}`, { error: result.error }, SOURCE);
      }
      return result;
    } catch (error) {
      logger.error(`Failed to send OTP email to: ${email}`, error, SOURCE);
      throw new Error("Failed to send verification email");
    }
  }

  async sendPasswordResetEmail(
    email: string,
    code: string,
    name?: string,
    expiryMinutes: number = 5
  ): Promise<{ success: boolean; messageId?: string; error?: string; providerCode?: string }> {
    try {
      if (isDevOtpLogOnly()) {
        console.log(
          `\n${"=".repeat(56)}\n📧 DEV_OTP_LOG_ONLY — password reset\n   Email: ${email}\n   Code:  ${code}\n   Expires in ${expiryMinutes} min (no email sent)\n${"=".repeat(56)}\n`
        );
        logger.warn(
          `[DEV_OTP_LOG_ONLY] Password reset OTP logged for ${email} — disable in production`,
          undefined,
          SOURCE
        );
        return { success: true, messageId: "dev-otp-console" };
      }

      const branding = await getBrandingSettings();

      // Try database template first
      const dbTemplate = await this.getTemplateFromDatabase("password_reset", {
        userName: name || "",
        name: name || "",
        email,
        otpCode: code,
        code,
        expiryMinutes: expiryMinutes.toString(),
        companyName: branding.appName,
        year: new Date().getFullYear().toString(),
      });

      if (dbTemplate) {
        const result = await this.sendEmail(email, dbTemplate.subject, dbTemplate.htmlBody);
        if (result.success) {
          logger.info(`Password reset email sent to: ${email}`, undefined, SOURCE);
        } else {
          logger.error(`Password reset email failed for: ${email}`, { error: result.error }, SOURCE);
        }
        return result;
      }

      // Fallback to hardcoded template
      const html = passwordResetEmail(code, branding, name, expiryMinutes);
      const subject = `Reset Your ${branding.appName} Password`;

      const result = await this.sendEmail(email, subject, html, undefined, { text: htmlToText(html) });
      if (result.success) {
        logger.info(`Password reset email sent to: ${email}`, undefined, SOURCE);
      } else {
        logger.error(`Password reset email failed for: ${email}`, { error: result.error }, SOURCE);
      }
      return result;
    } catch (error) {
      logger.error(`Failed to send password reset email to: ${email}`, error, SOURCE);
      throw new Error("Failed to send password reset email");
    }
  }

  async verifyConnection(): Promise<boolean> {
    if (!this.isEnabled()) {
      logger.warn("Cannot verify connection - email not configured", undefined, SOURCE);
      return false;
    }

    if (this.useResendApi && this.resendClient) {
      try {
        const { error } = await this.resendClient.domains.list();
        if (error && isSendOnlyResendKeyError(error)) {
          // A "Sending access" key may not list domains, but it is valid and can send.
          logger.info("Resend API key verified (sending-only key)", undefined, SOURCE);
          return true;
        }
        if (error) {
          logger.error("Resend API verification failed", error, SOURCE);
          return false;
        }
        logger.info("Resend API verified successfully", undefined, SOURCE);
        return true;
      } catch (error) {
        logger.error("Resend API verification failed", error, SOURCE);
        return false;
      }
    }

    try {
      await this.transporter!.verify();
      logger.info("SMTP connection verified successfully", undefined, SOURCE);
      return true;
    } catch (error) {
      logger.error("SMTP connection verification failed", error, SOURCE);
      return false;
    }
  }

  async sendKycApproved(userId: string): Promise<boolean> {
    const eventType = NOTIFICATION_TYPE_MAP.kyc_approved;
    if (!(await this.isNotificationTypeEnabled(eventType))) {
      logger.info(`KYC approved email disabled for event type: ${eventType}`, undefined, SOURCE);
      return false;
    }

    try {
      const user = await storage.getUser(userId);
      if (!user) {
        logger.error(`User not found for KYC approved email: ${userId}`, undefined, SOURCE);
        return false;
      }

      const branding = await getBrandingSettings();
      
      const html = kycApprovedEmail(user.name, branding);
      const subject = `KYC Verification Approved - ${branding.appName}`;

      const result = await this.sendEmail(user.email, subject, html, undefined, { text: htmlToText(html) });
      return result.success;
    } catch (error) {
      logger.error(`Failed to send KYC approved email for user: ${userId}`, error, SOURCE);
      return false;
    }
  }

  async sendKycRejected(userId: string, reason: string): Promise<boolean> {
    const eventType = NOTIFICATION_TYPE_MAP.kyc_rejected;
    if (!(await this.isNotificationTypeEnabled(eventType))) {
      logger.info(`KYC rejected email disabled for event type: ${eventType}`, undefined, SOURCE);
      return false;
    }

    try {
      const user = await storage.getUser(userId);
      if (!user) {
        logger.error(`User not found for KYC rejected email: ${userId}`, undefined, SOURCE);
        return false;
      }

      const branding = await getBrandingSettings();
      
      const html = kycRejectedEmail(user.name, reason, branding);
      const subject = `KYC Verification Requires Attention - ${branding.appName}`;

      const result = await this.sendEmail(user.email, subject, html, undefined, { text: htmlToText(html) });
      return result.success;
    } catch (error) {
      logger.error(`Failed to send KYC rejected email for user: ${userId}`, error, SOURCE);
      return false;
    }
  }
}

export const emailService = new EmailService();
