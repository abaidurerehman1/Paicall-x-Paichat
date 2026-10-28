"use strict";
import { Router, Response } from "express";
import { storage } from "../../storage";
import { AdminRequest, requireAdminPermission } from "../../middleware/admin-auth";
import { db } from "../../db";
import { eq } from "drizzle-orm";
import { openaiCredentials } from "@shared/schema";
import { ElevenLabsPoolService } from "../../services/elevenlabs-pool";
import { getResourceStatus, clearSettingsCache } from "../../services/resource-watchdog";
import {
  resetRazorpayClient,
} from "../../services/razorpay-service";
import {
  resetStripeClient,
  getStripeCurrency,
  getSupportedCurrencies,
} from "../../services/stripe-service";
import {
  resetPayPalClient,
} from "../../services/paypal-service";
import {
  resetPaystackClient,
} from "../../services/paystack-service";
import {
  resetMercadoPagoClient,
} from "../../services/mercadopago-service";

// Credentials stored in global_settings must never leave the server in plaintext: a settings
// "read" permission is meant to show whether a provider is configured, not to hand out the live
// Stripe/Twilio/ElevenLabs/SMTP keys. Shared by both read paths so the per-key lookup can't be
// used to walk around the masking the bulk endpoint applies.
const SECRET_SETTING_KEYS = [
  "stripe_secret_key", "stripe_webhook_secret", "twilio_auth_token", "plivo_auth_token",
  "openai_api_key", "elevenlabs_api_key", "elevenlabs_hmac_secret", "smtp_password",
  "razorpay_key_secret", "razorpay_webhook_secret", "paypal_client_secret",
  "paystack_secret_key", "paystack_webhook_secret", "mercadopago_access_token",
  "mercadopago_webhook_secret", "elevenlabs_webhook_secret"
];

// GET /settings/:key is a wildcard read over the whole global_settings table, so an explicit
// list can only ever cover the credentials that exist today - it already missed
// elevenlabs_webhook_secret (webhookValidation.ts:308), and any credential a future module
// stores would leak the same way. Anything whose key names it as a credential is masked too,
// mirroring the guard the PATCH handler below already applies to the same key space.
const SECRET_KEY_PATTERN = /(secret|password|api_key|auth_token|access_token|private_key)/;

function isSecretSettingKey(key: string): boolean {
  const normalized = key.toLowerCase();
  return SECRET_SETTING_KEYS.includes(normalized) || SECRET_KEY_PATTERN.test(normalized);
}

export function registerSettingsRoutes(router: Router) {
  router.get("/settings", requireAdminPermission("settings", "system_settings", "read"), async (req: AdminRequest, res: Response) => {
    try {
      const settingKeys = [
        "default_llm_free", "default_tts_model", "pro_plan_bonus_credits", "credit_price_per_minute",
        "phone_number_monthly_credits", "min_credit_purchase", "system_phone_pool_size", "llm_margin_percentage",
        "twilio_account_sid", "twilio_auth_token", "plivo_auth_id", "plivo_auth_token",
        "elevenlabs_api_key", "openai_api_key",
        "stripe_secret_key", "stripe_publishable_key", "stripe_currency", "stripe_currency_locked", "stripe_mode",
        "razorpay_key_id", "razorpay_key_secret", "razorpay_webhook_secret", "razorpay_mode",
        "paypal_client_id", "paypal_client_secret", "paypal_mode", "paypal_webhook_id", "paypal_currency",
        "paystack_public_key", "paystack_secret_key", "paystack_webhook_secret",
        "mercadopago_access_token", "mercadopago_public_key", "mercadopago_webhook_secret", "mercadopago_webhook_id", "mercadopago_currency",
        "payment_gateway", "stripe_enabled", "razorpay_enabled", "paypal_enabled", "paystack_enabled", "mercadopago_enabled",
        "auto_restart_enabled", "auto_restart_ram_percent", "auto_restart_cpu_percent"
      ];
      
      const settings: Record<string, any> = await storage.getGlobalSettingsByKeys(settingKeys);
      
      const dbTwilioSid = settings.twilio_account_sid;
      const dbTwilioToken = settings.twilio_auth_token;
      const dbTwilioConfigured = !!(dbTwilioSid && String(dbTwilioSid).trim() && dbTwilioToken && String(dbTwilioToken).trim());
      const envTwilioSid = process.env.TWILIO_ACCOUNT_SID?.trim();
      const envTwilioToken = process.env.TWILIO_AUTH_TOKEN?.trim();
      const envTwilioConfigured = !!(envTwilioSid && envTwilioToken);
      settings.twilio_configured = dbTwilioConfigured || envTwilioConfigured;
      
      const dbPlivoAuthId = settings.plivo_auth_id;
      const dbPlivoAuthToken = settings.plivo_auth_token;
      const dbPlivoConfigured = !!(dbPlivoAuthId && dbPlivoAuthId.trim() && dbPlivoAuthToken && dbPlivoAuthToken.trim());
      settings.plivo_configured = dbPlivoConfigured;
      
      const poolStats = await ElevenLabsPoolService.getPoolStats();
      const envElevenKey = process.env.ELEVENLABS_API_KEY?.trim();
      const dbElevenKey = settings.elevenlabs_api_key;
      settings.elevenlabs_configured =
        poolStats.totalKeys > 0 ||
        !!envElevenKey ||
        !!(dbElevenKey && String(dbElevenKey).trim());
      
      const dbOpenAIKey = settings.openai_api_key;
      const envOpenAIKey = process.env.OPENAI_API_KEY?.trim();
      settings.openai_configured = !!(dbOpenAIKey && String(dbOpenAIKey).trim()) || !!envOpenAIKey;
      
      const openaiRealtimeCredentials = await db.select().from(openaiCredentials).where(eq(openaiCredentials.isActive, true));
      settings.openai_realtime_configured =
        openaiRealtimeCredentials.length > 0 ||
        !!envOpenAIKey ||
        !!(dbOpenAIKey && String(dbOpenAIKey).trim());
      
      const dbStripeSecretKey = settings.stripe_secret_key;
      const dbStripePublishableKey = settings.stripe_publishable_key;
      const envStripeSecretKey = process.env.STRIPE_SECRET_KEY;
      const envStripePublishableKey = process.env.VITE_STRIPE_PUBLIC_KEY;
      settings.stripe_configured = !!((dbStripeSecretKey && dbStripePublishableKey) || (envStripeSecretKey && envStripePublishableKey));
      
      settings.razorpay_configured = !!(settings.razorpay_key_id && settings.razorpay_key_secret);
      settings.paypal_configured = !!(settings.paypal_client_id && settings.paypal_client_secret);
      settings.paystack_configured = !!(settings.paystack_public_key && settings.paystack_secret_key);
      settings.mercadopago_configured = !!settings.mercadopago_access_token;
      
      if (!settings.payment_gateway) {
        settings.payment_gateway = "stripe";
      }
      
      for (const key of SECRET_SETTING_KEYS) {
        if (settings[key]) {
          settings[key] = true;
        }
      }
      
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
      
      res.json(settings);
    } catch (error) {
      console.error("Error fetching settings:", error);
      res.status(500).json({ error: "Failed to fetch settings" });
    }
  });

  router.get("/system-settings", requireAdminPermission("settings", "system_settings", "read"), async (req: AdminRequest, res: Response) => {
    try {
      const systemSettingKeys = [
        "jwt_expiry_days", "otp_expiry_minutes", "password_reset_expiry_minutes", "phone_number_monthly_credits",
        "low_credits_threshold", "webhook_retry_max_attempts", "webhook_retry_intervals_minutes", "webhook_expiry_hours",
        "system_phone_pool_size", "max_ws_connections_per_process", "max_ws_connections_per_user", "max_ws_connections_per_ip",
        "max_openai_connections_per_credential", "openai_connection_timeout_ms", "openai_idle_timeout_ms",
        "db_pool_min_connections", "db_pool_max_connections", "db_pool_idle_timeout_ms", "campaign_batch_concurrency",
      ];
      
      const systemSettings: Record<string, any> = {};
      for (const key of systemSettingKeys) {
        const setting = await storage.getGlobalSetting(key);
        if (setting) {
          systemSettings[key] = setting.value;
        }
      }
      
      const defaults: Record<string, any> = {
        jwt_expiry_days: 7, otp_expiry_minutes: 5, password_reset_expiry_minutes: 5, phone_number_monthly_credits: 50,
        low_credits_threshold: 50, webhook_retry_max_attempts: 5, webhook_retry_intervals_minutes: [1, 5, 15, 30, 60],
        webhook_expiry_hours: 24, system_phone_pool_size: 5, max_ws_connections_per_process: 1000,
        max_ws_connections_per_user: 5, max_ws_connections_per_ip: 10, max_openai_connections_per_credential: 50,
        openai_connection_timeout_ms: 3600000, openai_idle_timeout_ms: 300000, db_pool_min_connections: 2,
        db_pool_max_connections: 20, db_pool_idle_timeout_ms: 30000, campaign_batch_concurrency: 10,
      };
      
      for (const key of systemSettingKeys) {
        if (systemSettings[key] === undefined) {
          systemSettings[key] = defaults[key];
        }
      }
      
      res.json(systemSettings);
    } catch (error) {
      console.error("Error fetching system settings:", error);
      res.status(500).json({ error: "Failed to fetch system settings" });
    }
  });

  router.get("/settings/:key", requireAdminPermission("settings", "system_settings", "read"), async (req: AdminRequest, res: Response) => {
    try {
      const { key } = req.params;
      const setting = await storage.getGlobalSetting(key);

      // Same masking as the bulk /settings read — otherwise anyone with settings read access
      // could fetch each credential one key at a time and get it back in plaintext.
      if (isSecretSettingKey(key)) {
        return res.json({ [key]: setting?.value ? true : null });
      }

      if (!setting) {
        const defaults: Record<string, any> = {
          "default_tts_model": "eleven_turbo_v2", "default_llm_free": null, "pro_plan_bonus_credits": 0,
          "credit_price_per_minute": 0.1, "phone_number_monthly_credits": 50, "min_credit_purchase": 10,
          "system_phone_pool_size": 5, "llm_margin_percentage": 15, "stripe_currency": "USD",
          "stripe_currency_locked": false, "stripe_mode": "test", "auto_restart_enabled": false,
          "auto_restart_ram_percent": 75, "auto_restart_cpu_percent": 85,
        };
        
        return res.json({ [key]: defaults[key] ?? null });
      }
      
      res.json({ [key]: setting.value });
    } catch (error) {
      console.error("Error fetching setting:", error);
      res.status(500).json({ error: "Failed to fetch setting" });
    }
  });

  router.patch("/settings/:key", requireAdminPermission("settings", "system_settings", "update"), async (req: AdminRequest, res: Response) => {
    try {
      const { key } = req.params;
      const { value } = req.body;
      
      const allowedCredentials = [
        "twilio_account_sid", "twilio_auth_token", "openai_api_key", "elevenlabs_hmac_secret",
        "smtp_host", "smtp_port", "smtp_username", "smtp_password", "smtp_from_email", "smtp_from_name",
        "app_name", "app_tagline", "logo_url", "favicon_url", "branding_updated_at",
        "stripe_secret_key", "stripe_publishable_key", "stripe_webhook_secret", "stripe_currency", "stripe_currency_locked", "stripe_mode",
        "razorpay_key_id", "razorpay_key_secret", "razorpay_webhook_secret", "razorpay_mode",
        "paypal_client_id", "paypal_client_secret", "paypal_mode", "paypal_webhook_id", "paypal_currency",
        "paystack_public_key", "paystack_secret_key", "paystack_webhook_secret",
        "mercadopago_access_token", "mercadopago_public_key", "mercadopago_webhook_secret", "mercadopago_webhook_id", "mercadopago_currency",
        "payment_gateway", "paypal_enabled", "paystack_enabled", "mercadopago_enabled", "password_reset_expiry_minutes"
      ];
      if (!allowedCredentials.includes(key) && (key.includes("api_key") || key.includes("secret") || key.includes("password"))) {
        return res.status(400).json({ error: "API keys must be configured as environment variables" });
      }
      
      if (key === "stripe_currency") {
        const currencyConfig = await getStripeCurrency();
        if (currencyConfig.currencyLocked) {
          return res.status(400).json({ error: "Stripe currency is locked and cannot be changed." });
        }
        const validCurrencies = getSupportedCurrencies().map(c => c.code);
        if (!validCurrencies.includes((value as string).toUpperCase())) {
          return res.status(400).json({ error: `Invalid currency. Supported: ${validCurrencies.join(", ")}` });
        }
      }
      
      let finalValue = value;
      
      if (key === "auto_restart_enabled") {
        finalValue = value === true || value === "true";
      } else if (key === "auto_restart_ram_percent") {
        const ramPercent = Number(value);
        if (isNaN(ramPercent)) return res.status(400).json({ error: "RAM percentage must be a number" });
        finalValue = Math.max(50, Math.min(95, ramPercent));
      } else if (key === "auto_restart_cpu_percent") {
        const cpuPercent = Number(value);
        if (isNaN(cpuPercent)) return res.status(400).json({ error: "CPU percentage must be a number" });
        finalValue = Math.max(20, Math.min(95, cpuPercent));
      }
      
      await storage.updateGlobalSetting(key, finalValue);
      
      if (key === "razorpay_key_id" || key === "razorpay_key_secret") {
        resetRazorpayClient();
      }
      if (key === "stripe_secret_key" || key === "stripe_publishable_key") {
        resetStripeClient();
      }
      if (key === "paypal_client_id" || key === "paypal_client_secret" || key === "paypal_mode") {
        resetPayPalClient();
      }
      if (key === "paystack_secret_key" || key === "paystack_public_key") {
        resetPaystackClient();
      }
      if (key === "mercadopago_access_token" || key === "mercadopago_public_key") {
        resetMercadoPagoClient();
      }
      if (key.startsWith("auto_restart_")) {
        clearSettingsCache();
      }
      
      const currencyKeys = ["paypal_currency", "paystack_currency", "mercadopago_currency", "stripe_currency", "razorpay_currency"];
      if (currencyKeys.includes(key)) {
        return res.json({ success: true, warning: `Currency changed to ${finalValue}. Please update prices for all Plans and Credit Packages.` });
      }
      
      res.json({ success: true, key, value: finalValue });
    } catch (error: any) {
      console.error(`Error updating setting '${req.params.key}':`, error);
      res.status(500).json({ error: "Failed to update setting" });
    }
  });

  router.get("/resource-status", requireAdminPermission("settings", "system_settings", "read"), async (req: AdminRequest, res: Response) => {
    try {
      const status = await getResourceStatus();
      res.json(status);
    } catch (error) {
      console.error("Error getting resource status:", error);
      res.status(500).json({ error: "Failed to get resource status" });
    }
  });

  router.get("/analytics", requireAdminPermission("settings", "analytics_settings", "read"), async (req: AdminRequest, res: Response) => {
    try {
      const timeRange = (req.query.timeRange as string) || "30days";
      const analytics = await storage.getGlobalAnalytics(timeRange);
      res.json(analytics || {});
    } catch (error) {
      console.error("Error fetching analytics:", error);
      res.status(500).json({ error: "Failed to fetch analytics" });
    }
  });
}
