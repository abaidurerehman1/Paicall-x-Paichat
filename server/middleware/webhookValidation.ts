"use strict";

import { Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { WebhookValidationError } from "../utils/errors";
import { getStripeClient } from "../services/stripe-service";
import { storage } from "../storage";

/**
 * Type for raw body request with buffer.
 */
export type RawBodyRequest = Request & {
  rawBody?: Buffer;
};

/**
 * Middleware to capture raw body for webhook signature verification.
 * Must be applied before body parsers for webhook routes.
 * 
 * @param {RawBodyRequest} req - Express request with rawBody property
 * @param {Response} _res - Express response object
 * @param {NextFunction} next - Express next function
 */
const MAX_WEBHOOK_BODY_BYTES = 1 * 1024 * 1024; // 1MB

export function captureRawBody(
  req: RawBodyRequest,
  res: Response,
  next: NextFunction
): void {
  if (req.headers["content-type"] === "application/json") {
    let data = "";
    let size = 0;
    let tooLarge = false;
    req.setEncoding("utf8");

    req.on("data", (chunk: string) => {
      if (tooLarge) return;
      size += Buffer.byteLength(chunk, "utf8");
      if (size > MAX_WEBHOOK_BODY_BYTES) {
        tooLarge = true;
        res.status(413).json({ error: "Payload too large" });
        req.destroy();
        return;
      }
      data += chunk;
    });

    req.on("end", () => {
      if (tooLarge) return;
      req.rawBody = Buffer.from(data, "utf8");
      try {
        req.body = JSON.parse(data);
      } catch {
        req.body = {};
      }
      next();
    });
  } else {
    next();
  }
}

/**
 * Constant-time signature comparison to avoid timing side-channels.
 * Accepts hex-encoded signatures of potentially different lengths.
 */
function timingSafeEqualHex(expectedHex: string, actualHex: string): boolean {
  try {
    const a = Buffer.from(expectedHex, "hex");
    const b = Buffer.from(actualHex, "hex");
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Validates Stripe webhook signatures.
 * 
 * @param {RawBodyRequest} req - Express request with rawBody
 * @param {Response} res - Express response object
 * @param {NextFunction} next - Express next function
 */
export async function validateStripeWebhook(
  req: RawBodyRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const stripe = await getStripeClient();
    if (!stripe) {
      console.warn("[Stripe Webhook] Stripe not configured, skipping validation");
      return next();
    }

    const sig = req.headers["stripe-signature"];
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

    if (!sig) {
      throw new WebhookValidationError("stripe", "Missing Stripe signature header");
    }

    if (!webhookSecret) {
      throw new WebhookValidationError("stripe", "Webhook secret not configured; refusing unverified webhook");
    }

    const rawBody = req.rawBody?.toString() || JSON.stringify(req.body);

    try {
      const event = stripe.webhooks.constructEvent(rawBody, sig as string, webhookSecret);
      (req as any).stripeEvent = event;
      next();
    } catch (err: any) {
      throw new WebhookValidationError("stripe", `Signature verification failed: ${err.message}`);
    }
  } catch (error) {
    if (error instanceof WebhookValidationError) {
      console.error(`[Stripe Webhook] Validation failed: ${error.message}`);
      res.status(401).json(error.toJSON());
    } else {
      next(error);
    }
  }
}

/**
 * Validates Razorpay webhook signatures using HMAC-SHA256.
 * 
 * @param {Request} req - Express request object
 * @param {Response} res - Express response object
 * @param {NextFunction} next - Express next function
 */
export async function validateRazorpayWebhook(
  req: RawBodyRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const signature = req.headers["x-razorpay-signature"] as string;
    
    if (!signature) {
      throw new WebhookValidationError("razorpay", "Missing Razorpay signature header");
    }

    const webhookSecretSetting = await storage.getGlobalSetting("razorpay_webhook_secret");
    const webhookSecret = webhookSecretSetting?.value;

    if (!webhookSecret || typeof webhookSecret !== "string") {
      throw new WebhookValidationError("razorpay", "Webhook secret not configured; refusing unverified webhook");
    }

    const rawBody = req.rawBody?.toString() || JSON.stringify(req.body);

    const expectedSignature = crypto
      .createHmac("sha256", webhookSecret as string)
      .update(rawBody)
      .digest("hex");

    if (!timingSafeEqualHex(expectedSignature, signature)) {
      throw new WebhookValidationError("razorpay", "Invalid webhook signature");
    }

    console.log("[Razorpay Webhook] Signature verified successfully");
    next();
  } catch (error) {
    if (error instanceof WebhookValidationError) {
      console.error(`[Razorpay Webhook] Validation failed: ${error.message}`);
      res.status(401).json(error.toJSON());
    } else {
      next(error);
    }
  }
}

/**
 * Validates Twilio webhook signatures.
 * Uses Twilio's built-in request validation.
 * 
 * Handles proxy environments (reverse proxies, load balancers) by:
 * 1. Using X-Forwarded-Proto header for correct protocol detection
 * 2. Using X-Forwarded-Host or configured domain for correct host
 * 
 * @param {Request} req - Express request object
 * @param {Response} res - Express response object
 * @param {NextFunction} next - Express next function
 */
/** True when the number exists in phone_numbers, i.e. it is one of ours rather than the far end. */
async function isKnownPlatformNumber(e164: string): Promise<boolean> {
  try {
    const { db } = await import("../db");
    const { phoneNumbers } = await import("@shared/schema");
    const { eq } = await import("drizzle-orm");
    const [row] = await db
      .select({ id: phoneNumbers.id })
      .from(phoneNumbers)
      .where(eq(phoneNumbers.phoneNumber, e164))
      .limit(1);
    return !!row;
  } catch {
    // A lookup failure must not decide authenticity either way; the caller still falls back.
    return false;
  }
}

export async function validateTwilioWebhook(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const twilioSignature = req.headers["x-twilio-signature"] as string;

    // A number imported from a user's own (BYO) Twilio account is signed with THAT
    // account's Auth Token, not the platform's global one — validating a BYO number's
    // webhook against the global token would always fail. Resolve by the called number
    // (`To`, present on every Twilio voice webhook) so each request is checked against
    // whichever Twilio account actually owns it; falls back to the global credential for
    // every non-BYO number, unchanged from before.
    // Which field holds *our* number depends on direction, and assuming `To` broke outbound:
    //   inbound  - the caller dials us, so our number is `To`
    //   outbound - we dial the customer, so our number is `From` and `To` is THEIR phone
    // Looking up only `To` meant outbound answer/status callbacks resolved nothing, fell back
    // to the global token, and every signature failed 401. Twilio then had no TwiML, so the
    // call connected and hung up in silence - while still being billed.
    const toNumber = typeof req.body?.To === "string" ? req.body.To : undefined;
    const fromNumber = typeof req.body?.From === "string" ? req.body.From : undefined;
    const { resolveTwilioCredentialsForE164, resolveTwilioCredentials } = await import("../services/twilio-connector");

    let resolved = toNumber ? await resolveTwilioCredentialsForE164(toNumber) : null;
    // That resolver falls back to the global credential for an unknown number, so a `To` miss
    // is indistinguishable from a platform-owned number by return value alone. Only consult
    // `From` when `To` is demonstrably not one of ours.
    if (fromNumber) {
      const toIsOurs = toNumber ? await isKnownPlatformNumber(toNumber) : false;
      if (!toIsOurs) {
        const byFrom = await resolveTwilioCredentialsForE164(fromNumber);
        if (byFrom) resolved = byFrom;
      }
    }
    if (!resolved) resolved = await resolveTwilioCredentials();

    const authTokenValue = resolved?.authToken;

    if (!authTokenValue || typeof authTokenValue !== "string") {
      // Without a token the request cannot be proven to come from Twilio. In production that
      // must fail closed; local development keeps working without Twilio credentials.
      if (process.env.NODE_ENV === "production") {
        throw new WebhookValidationError("twilio", "No Twilio auth token configured to verify the webhook");
      }
      console.warn("[Twilio Webhook] No auth token configured, skipping signature verification (development only)");
      return next();
    }

    if (!twilioSignature) {
      throw new WebhookValidationError("twilio", "Missing Twilio signature header");
    }

    const authToken: string = authTokenValue;
    const twilioModule = await import("twilio");
    
    // Handle both ESM (development) and CommonJS (production bundled) module structures
    // In ESM/tsx: twilioModule.default.validateRequest exists
    // In bundled production: twilioModule.validateRequest or twilioModule.default may differ
    const twilio = twilioModule.default || twilioModule;
    const validateRequest = typeof twilio.validateRequest === "function" 
      ? twilio.validateRequest 
      : (twilioModule as any).validateRequest;
    
    if (typeof validateRequest !== "function") {
      console.error("[Twilio Webhook] validateRequest function not found in Twilio module");
      console.error("[Twilio Webhook] Module keys:", Object.keys(twilioModule));
      console.error("[Twilio Webhook] Default keys:", twilio ? Object.keys(twilio) : "no default");
      throw new Error("Twilio validateRequest function not available");
    }
    
    // Construct the URL that Twilio used to calculate the signature
    // Behind proxies (reverse proxies, load balancers), req.protocol is 'http' but Twilio calls 'https'
    const protocol = (req.headers["x-forwarded-proto"] as string) || req.protocol;
    
    // Get the host - prefer X-Forwarded-Host, then configured domain, then req.get("host")
    const forwardedHost = req.headers["x-forwarded-host"] as string;
    let host: string;
    
    if (forwardedHost) {
      // Extract just the first host if multiple are provided (comma-separated)
      host = forwardedHost.split(",")[0].trim();
    } else {
      // Try to get from environment/configured domain
      const devDomain = process.env.DEV_DOMAIN;
      const appDomain = process.env.APP_DOMAIN;
      
      if (process.env.NODE_ENV !== "production" && devDomain) {
        // Remove protocol prefix if present in DEV_DOMAIN
        host = devDomain.replace(/^https?:\/\//, "");
      } else if (appDomain) {
        // Remove protocol prefix if present in APP_DOMAIN
        host = appDomain.replace(/^https?:\/\//, "");
      } else {
        host = req.get("host") || "localhost";
      }
    }
    
    const url = `${protocol}://${host}${req.originalUrl}`;
    
    console.log(`[Twilio Webhook] Validating signature for URL: ${url}`);
    
    const isValid = validateRequest(
      authToken,
      twilioSignature,
      url,
      req.body
    );

    if (!isValid) {
      console.error(`[Twilio Webhook] Signature mismatch. URL used: ${url}`);
      throw new WebhookValidationError("twilio", "Invalid Twilio webhook signature");
    }

    console.log("[Twilio Webhook] Signature verified successfully");
    next();
  } catch (error) {
    if (error instanceof WebhookValidationError) {
      console.error(`[Twilio Webhook] Validation failed: ${error.message}`);
      res.status(401).json(error.toJSON());
    } else {
      next(error);
    }
  }
}

/**
 * Validates ElevenLabs webhook signatures using HMAC-SHA256.
 * 
 * @param {Request} req - Express request object
 * @param {Response} res - Express response object
 * @param {NextFunction} next - Express next function
 */
export async function validateElevenLabsWebhook(
  req: RawBodyRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const signature = req.headers["x-elevenlabs-signature"] as string;

    const webhookSecretSetting = await storage.getGlobalSetting("elevenlabs_webhook_secret");
    const webhookSecret = webhookSecretSetting?.value;

    if (!webhookSecret || typeof webhookSecret !== "string") {
      console.warn("[ElevenLabs Webhook] No webhook secret configured, skipping signature verification");
      return next();
    }

    if (!signature) {
      throw new WebhookValidationError("elevenlabs", "Missing ElevenLabs signature header");
    }

    const rawBody = req.rawBody?.toString() || JSON.stringify(req.body);

    const expectedSignature = crypto
      .createHmac("sha256", webhookSecret as string)
      .update(rawBody)
      .digest("hex");

    if (!timingSafeEqualHex(expectedSignature, signature)) {
      throw new WebhookValidationError("elevenlabs", "Invalid webhook signature");
    }

    console.log("[ElevenLabs Webhook] Signature verified successfully");
    next();
  } catch (error) {
    if (error instanceof WebhookValidationError) {
      console.error(`[ElevenLabs Webhook] Validation failed: ${error.message}`);
      res.status(401).json(error.toJSON());
    } else {
      next(error);
    }
  }
}

/**
 * Generic HMAC-SHA256 webhook signature validator.
 * Can be configured for different providers.
 * 
 * @param {object} config - Configuration for the validator
 * @param {string} config.provider - Name of the webhook provider
 * @param {string} config.signatureHeader - HTTP header containing the signature
 * @param {string} config.secretKey - Key name in global settings for webhook secret
 * @param {string} config.secretEnvVar - Environment variable name for webhook secret
 * @returns {Function} Express middleware function
 */
export function createHmacWebhookValidator(config: {
  provider: string;
  signatureHeader: string;
  secretKey: string;
  secretEnvVar?: string;
}): (req: RawBodyRequest, res: Response, next: NextFunction) => Promise<void> {
  return async (req: RawBodyRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      const signature = req.headers[config.signatureHeader.toLowerCase()] as string;

      const secretSetting = await storage.getGlobalSetting(config.secretKey);
      const secretValue = secretSetting?.value || (config.secretEnvVar ? process.env[config.secretEnvVar] : undefined);

      if (!secretValue || typeof secretValue !== "string") {
        console.warn(`[${config.provider} Webhook] No secret configured, skipping signature verification`);
        return next();
      }

      if (!signature) {
        throw new WebhookValidationError(config.provider, `Missing ${config.signatureHeader} header`);
      }

      const secret: string = secretValue;
      const rawBody = req.rawBody?.toString() || JSON.stringify(req.body);

      const expectedSignature = crypto
        .createHmac("sha256", secret)
        .update(rawBody)
        .digest("hex");

      if (!timingSafeEqualHex(expectedSignature, signature)) {
        throw new WebhookValidationError(config.provider, "Invalid webhook signature");
      }

      console.log(`[${config.provider} Webhook] Signature verified successfully`);
      next();
    } catch (error) {
      if (error instanceof WebhookValidationError) {
        console.error(`[${config.provider} Webhook] Validation failed: ${error.message}`);
        res.status(401).json(error.toJSON());
      } else {
        next(error);
      }
    }
  };
}

/**
 * Logs webhook requests for debugging and auditing.
 * 
 * @param {string} provider - Name of the webhook provider
 * @returns {Function} Express middleware function
 */
export function logWebhookRequest(provider: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    console.log(`[${provider} Webhook] Received request:`, {
      method: req.method,
      path: req.path,
      headers: {
        "content-type": req.headers["content-type"],
        "user-agent": req.headers["user-agent"]
      },
      timestamp: new Date().toISOString()
    });
    next();
  };
}
