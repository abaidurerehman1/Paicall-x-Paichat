"use strict";
import { Router, Response } from "express";
import { storage } from "../../storage";
import { AdminRequest, requireAdminPermission } from "../../middleware/admin-auth";
import { db } from "../../db";
import { eq } from "drizzle-orm";
import { openaiCredentials, elevenLabsCredentials } from "@shared/schema";
import { resolveTwilioCredentials } from "../../services/twilio-connector";
async function safeParseResponse(response: globalThis.Response): Promise<{ data: any; isJson: boolean; rawText?: string }> {
  const text = await response.text();
  try {
    const data = JSON.parse(text);
    return { data, isJson: true };
  } catch {
    return { data: null, isJson: false, rawText: text };
  }
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs: number = 8000): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    return response;
  } finally {
    clearTimeout(timeoutId);
  }
}

/** Single ElevenLabs REST check: list voices (same key as dashboard / TTS). */
async function testElevenLabsKey(apiKey: string): Promise<{
  ok: boolean;
  voiceCount: number;
  httpStatus: number;
  detail?: string;
}> {
  const res = await fetchWithTimeout("https://api.elevenlabs.io/v1/voices", {
    headers: { "xi-api-key": apiKey },
  });
  const parsed = await safeParseResponse(res);
  if (res.ok && parsed.isJson && parsed.data) {
    const list = parsed.data.voices;
    const voiceCount = Array.isArray(list) ? list.length : 0;
    return { ok: true, voiceCount, httpStatus: res.status };
  }
  const detail =
    parsed.isJson && parsed.data?.detail
      ? (typeof parsed.data.detail === "string"
          ? parsed.data.detail
          : parsed.data.detail?.message || JSON.stringify(parsed.data.detail))
      : parsed.rawText?.slice(0, 200);
  return { ok: false, voiceCount: 0, httpStatus: res.status, detail };
}

const REALTIME_SESSION_MODEL_CANDIDATES = [
  "gpt-4o-realtime-preview",
  "gpt-4o-mini-realtime-preview",
  "gpt-4o-realtime-preview-2024-12-17",
] as const;

export function registerConnectionsRoutes(router: Router) {
  router.post("/test-connection/twilio", requireAdminPermission("settings", "system_settings", "update"), async (req: AdminRequest, res: Response) => {
    try {
      const resolved = await resolveTwilioCredentials();
      if (!resolved) {
        return res.json({ connected: false, error: "Twilio credentials not configured" });
      }

      const { accountSid, authToken } = resolved;
      const auth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
      const response = await fetchWithTimeout(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}.json`, {
        headers: { "Authorization": `Basic ${auth}` }
      });
      
      const { data, isJson, rawText } = await safeParseResponse(response);
      
      if (response.ok && isJson && data) {
        res.json({ connected: true, accountName: data.friendly_name, accountStatus: data.status });
      } else {
        res.json({ connected: false, error: `Twilio API error: ${response.status} ${response.statusText}`, details: isJson ? JSON.stringify(data) : (rawText?.substring(0, 200) || "Unknown error") });
      }
    } catch (error: any) {
      const isTimeout = error.name === "AbortError";
      res.json({ connected: false, error: isTimeout ? "Connection timed out. Twilio API may be unreachable." : (error.message || "Failed to test Twilio connection") });
    }
  });

  router.post("/test-connection/elevenlabs", requireAdminPermission("settings", "system_settings", "update"), async (req: AdminRequest, res: Response) => {
    try {
      const envApiKey = process.env.ELEVENLABS_API_KEY?.trim();
      const dbEl = await storage.getGlobalSetting("elevenlabs_api_key");
      const dbKey =
        typeof dbEl?.value === "string" && dbEl.value.trim() ? dbEl.value.trim() : "";

      // Same order the app uses: the key saved in Admin wins over .env.
      const tryOrder: { label: string; key: string }[] = [];
      if (dbKey) tryOrder.push({ label: "Database (global settings)", key: dbKey });
      if (envApiKey) tryOrder.push({ label: "Environment variable", key: envApiKey });

      const poolRows = await db.select().from(elevenLabsCredentials).where(eq(elevenLabsCredentials.isActive, true));
      for (const row of poolRows) {
        tryOrder.push({ label: `Pool: ${row.name}`, key: row.apiKey });
      }

      const seen = new Set<string>();
      let lastFail: { httpStatus: number; detail?: string } = { httpStatus: 0 };

      for (const item of tryOrder) {
        if (!item.key || seen.has(item.key)) continue;
        seen.add(item.key);
        const check = await testElevenLabsKey(item.key);
        if (check.ok) {
          return res.json({
            connected: true,
            voiceCount: check.voiceCount,
            source: item.label,
          });
        }
        lastFail = { httpStatus: check.httpStatus, detail: check.detail };
      }

      if (tryOrder.length === 0) {
        return res.json({
          connected: false,
          error: "ElevenLabs API key not configured (set ELEVENLABS_API_KEY, admin settings, or pool)",
        });
      }

      const hint = lastFail.detail ? ` — ${lastFail.detail}` : "";
      return res.json({
        connected: false,
        error: `ElevenLabs API error: HTTP ${lastFail.httpStatus} (GET /v1/voices)${hint}`,
      });
    } catch (error: any) {
      const isTimeout = error.name === "AbortError";
      res.json({ connected: false, error: isTimeout ? "Connection timed out." : (error.message || "Failed to test ElevenLabs connection") });
    }
  });

  router.post("/test-connection/openai", requireAdminPermission("settings", "system_settings", "update"), async (req: AdminRequest, res: Response) => {
    try {
      const dbApiKey = await storage.getGlobalSetting("openai_api_key");
      const apiKey = (dbApiKey?.value as string) || process.env.OPENAI_API_KEY;
      
      if (!apiKey) {
        return res.json({ connected: false, error: "OpenAI API key not configured" });
      }
      
      const response = await fetchWithTimeout("https://api.openai.com/v1/models", { headers: { "Authorization": `Bearer ${apiKey}` } });
      const { data, isJson, rawText } = await safeParseResponse(response);
      
      if (response.ok && isJson && data) {
        res.json({ 
          connected: true,
          modelCount: data.data?.length || 0,
          hasEmbeddings: data.data?.some((m: any) => m.id.includes("embedding")) || false,
          source: dbApiKey?.value ? "Database" : "Environment variable"
        });
      } else {
        res.json({ connected: false, error: `OpenAI API error: ${response.status} ${response.statusText}` });
      }
    } catch (error: any) {
      const isTimeout = error.name === "AbortError";
      res.json({ connected: false, error: isTimeout ? "Connection timed out." : (error.message || "Failed to test OpenAI connection") });
    }
  });

  router.post("/test-connection/openai-realtime", requireAdminPermission("settings", "system_settings", "update"), async (req: AdminRequest, res: Response) => {
    try {
      const dbOpenai = await storage.getGlobalSetting("openai_api_key");
      const envKey = process.env.OPENAI_API_KEY?.trim();
      const dbKey =
        typeof dbOpenai?.value === "string" && dbOpenai.value.trim() ? dbOpenai.value.trim() : "";

      type KeySource = { apiKey: string; source: string; modelTier?: string };
      const candidates: KeySource[] = [];
      if (dbKey) candidates.push({ apiKey: dbKey, source: "Database (global settings)" });
      if (envKey) candidates.push({ apiKey: envKey, source: "Environment variable (OPENAI_API_KEY)" });

      const poolRows = await db.select().from(openaiCredentials).where(eq(openaiCredentials.isActive, true));
      for (const row of poolRows) {
        candidates.push({
          apiKey: row.apiKey,
          source: `Credential pool (${row.name})`,
          modelTier: row.modelTier,
        });
      }

      const seen = new Set<string>();
      const ordered: KeySource[] = [];
      for (const c of candidates) {
        if (!c.apiKey || seen.has(c.apiKey)) continue;
        seen.add(c.apiKey);
        ordered.push(c);
      }

      if (ordered.length === 0) {
        return res.json({
          connected: false,
          error: "No OpenAI key configured (set openai_api_key in settings, OPENAI_API_KEY, or pool)",
          keyCount: 0,
        });
      }

      const first = ordered[0];
      const modelsResponse = await fetchWithTimeout("https://api.openai.com/v1/models", {
        headers: { Authorization: `Bearer ${first.apiKey}` },
      });

      if (!modelsResponse.ok) {
        const { data, isJson, rawText } = await safeParseResponse(modelsResponse);
        return res.json({
          connected: false,
          error: `OpenAI API error: ${modelsResponse.status}`,
          keyCount: ordered.length,
          details: isJson ? JSON.stringify(data) : rawText?.substring(0, 200),
        });
      }

      const modelsData = await modelsResponse.json();
      const hasRealtimeModels =
        modelsData.data?.some((m: any) => typeof m.id === "string" && m.id.includes("realtime")) || false;

      let realtimeSessionsWorking = false;
      let sessionModelUsed: string | undefined;
      const sessionErrors: string[] = [];

      for (const model of REALTIME_SESSION_MODEL_CANDIDATES) {
        try {
          // GA endpoint. /v1/realtime/sessions was retired and now answers "Invalid URL", so
          // this health check reported Realtime as broken for every key, however valid.
          const realtimeResponse = await fetchWithTimeout("https://api.openai.com/v1/realtime/client_secrets", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${first.apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ session: { type: "realtime", model } }),
          });
          if (realtimeResponse.ok) {
            realtimeSessionsWorking = true;
            sessionModelUsed = model;
            break;
          }
          const errorText = await realtimeResponse.text();
          try {
            const parsed = JSON.parse(errorText);
            sessionErrors.push(`${model}: ${parsed.error?.message || realtimeResponse.status}`);
          } catch {
            sessionErrors.push(`${model}: HTTP ${realtimeResponse.status}`);
          }
        } catch (e: any) {
          sessionErrors.push(`${model}: ${e.message || "request failed"}`);
        }
      }

      const realtimeError = realtimeSessionsWorking ? "" : sessionErrors.join(" | ") || "Realtime session creation failed";

      res.json({
        connected: realtimeSessionsWorking,
        keyCount: ordered.length,
        freeKeys: poolRows.filter(c => c.modelTier === "free").length,
        proKeys: poolRows.filter(c => c.modelTier === "pro").length,
        hasRealtimeModels,
        realtimeSessionsWorking,
        sessionModelUsed: sessionModelUsed || undefined,
        realtimeError: realtimeError || undefined,
        source: first.source,
      });
    } catch (error: any) {
      const isTimeout = error.name === "AbortError";
      res.json({ connected: false, error: isTimeout ? "Connection timed out." : (error.message || "Failed to test OpenAI Realtime connection") });
    }
  });

  router.post("/test-connection/stripe", requireAdminPermission("settings", "system_settings", "update"), async (req: AdminRequest, res: Response) => {
    try {
      const dbSecretKey = await storage.getGlobalSetting("stripe_secret_key");
      const secretKey = (dbSecretKey?.value as string) || process.env.STRIPE_SECRET_KEY;
      
      if (!secretKey) {
        return res.json({ connected: false, error: "Stripe secret key not configured" });
      }
      
      const response = await fetchWithTimeout("https://api.stripe.com/v1/balance", { headers: { "Authorization": `Bearer ${secretKey}` } });
      const { data, isJson, rawText } = await safeParseResponse(response);
      
      if (response.ok && isJson && data) {
        res.json({ 
          connected: true,
          mode: !secretKey.includes("_test_") ? "live" : "test",
          currency: (data.available?.[0]?.currency || "usd").toUpperCase(),
          availableBalance: ((data.available?.[0]?.amount || 0) / 100).toFixed(2),
          source: dbSecretKey?.value ? "Database" : "Environment variable"
        });
      } else {
        res.json({ connected: false, error: `Stripe API error: ${isJson && data?.error?.message ? data.error.message : response.statusText}` });
      }
    } catch (error: any) {
      const isTimeout = error.name === "AbortError";
      res.json({ connected: false, error: isTimeout ? "Connection timed out." : (error.message || "Failed to test Stripe connection") });
    }
  });

  router.post("/test-connection/paypal", requireAdminPermission("settings", "system_settings", "update"), async (req: AdminRequest, res: Response) => {
    try {
      const dbClientId = await storage.getGlobalSetting("paypal_client_id");
      const dbClientSecret = await storage.getGlobalSetting("paypal_client_secret");
      const dbMode = await storage.getGlobalSetting("paypal_mode");
      
      const clientId = dbClientId?.value as string;
      const clientSecret = dbClientSecret?.value as string;
      const mode = (dbMode?.value as string) || "sandbox";
      
      if (!clientId || !clientSecret) {
        return res.json({ connected: false, error: "PayPal credentials not configured" });
      }
      
      const baseUrl = mode === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
      const auth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
      
      const tokenResponse = await fetchWithTimeout(`${baseUrl}/v1/oauth2/token`, {
        method: "POST",
        headers: { "Authorization": `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
        body: "grant_type=client_credentials"
      });
      
      const { data: tokenData, isJson, rawText } = await safeParseResponse(tokenResponse);
      
      if (tokenResponse.ok && isJson && tokenData) {
        res.json({ connected: true, mode, tokenType: tokenData.token_type, source: "Database" });
      } else {
        res.json({ connected: false, error: `PayPal API error (${mode} mode): ${isJson ? (tokenData?.error_description || tokenData?.error) : tokenResponse.statusText}` });
      }
    } catch (error: any) {
      const isTimeout = error.name === "AbortError";
      res.json({ connected: false, error: isTimeout ? "Connection timed out." : `Connection failed: ${error.message}` });
    }
  });

  router.post("/test-connection/paystack", requireAdminPermission("settings", "system_settings", "update"), async (req: AdminRequest, res: Response) => {
    try {
      const dbSecretKey = await storage.getGlobalSetting("paystack_secret_key");
      const secretKey = dbSecretKey?.value as string;
      
      if (!secretKey) {
        return res.json({ connected: false, error: "Paystack secret key not configured" });
      }
      
      const response = await fetchWithTimeout("https://api.paystack.co/balance", { headers: { "Authorization": `Bearer ${secretKey}` } });
      const { data, isJson, rawText } = await safeParseResponse(response);
      
      if (response.ok && isJson && data) {
        const balance = data.data?.[0];
        res.json({ connected: true, currency: balance?.currency || "NGN", balance: balance?.balance ? (balance.balance / 100).toFixed(2) : "0.00", source: "Database" });
      } else {
        res.json({ connected: false, error: `Paystack API error: ${isJson && data?.message ? data.message : response.statusText}` });
      }
    } catch (error: any) {
      const isTimeout = error.name === "AbortError";
      res.json({ connected: false, error: isTimeout ? "Connection timed out." : (error.message || "Failed to test Paystack connection") });
    }
  });

  router.post("/test-connection/mercadopago", requireAdminPermission("settings", "system_settings", "update"), async (req: AdminRequest, res: Response) => {
    try {
      const dbAccessToken = await storage.getGlobalSetting("mercadopago_access_token");
      const accessToken = dbAccessToken?.value as string;
      
      if (!accessToken) {
        return res.json({ connected: false, error: "MercadoPago access token not configured" });
      }
      
      const response = await fetchWithTimeout("https://api.mercadopago.com/users/me", { headers: { "Authorization": `Bearer ${accessToken}` } });
      const { data, isJson, rawText } = await safeParseResponse(response);
      
      if (response.ok && isJson && data) {
        res.json({ connected: true, countryId: data.country_id, email: data.email, source: "Database" });
      } else {
        res.json({ connected: false, error: `MercadoPago API error: ${isJson && data?.message ? data.message : response.statusText}` });
      }
    } catch (error: any) {
      const isTimeout = error.name === "AbortError";
      res.json({ connected: false, error: isTimeout ? "Connection timed out." : (error.message || "Failed to test MercadoPago connection") });
    }
  });

  router.post("/test-connection/razorpay", requireAdminPermission("settings", "system_settings", "update"), async (req: AdminRequest, res: Response) => {
    try {
      const dbKeyId = await storage.getGlobalSetting("razorpay_key_id");
      const dbKeySecret = await storage.getGlobalSetting("razorpay_key_secret");
      
      const keyId = (dbKeyId?.value as string) || process.env.RAZORPAY_KEY_ID;
      const keySecret = (dbKeySecret?.value as string) || process.env.RAZORPAY_KEY_SECRET;
      
      if (!keyId || !keySecret) {
        return res.json({ connected: false, error: "Razorpay credentials not configured" });
      }
      
      const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
      const response = await fetchWithTimeout("https://api.razorpay.com/v1/payments?count=1", { headers: { "Authorization": `Basic ${auth}` } });
      
      if (response.ok) {
        res.json({ connected: true, mode: !keyId.includes("test") ? "live" : "test", source: dbKeyId?.value ? "Database" : "Environment variable" });
      } else {
        const { data, isJson, rawText } = await safeParseResponse(response);
        res.json({ connected: false, error: `Razorpay API error: ${isJson && data?.error?.description ? data.error.description : response.statusText}` });
      }
    } catch (error: any) {
      const isTimeout = error.name === "AbortError";
      res.json({ connected: false, error: isTimeout ? "Connection timed out." : (error.message || "Failed to test Razorpay connection") });
    }
  });
}
