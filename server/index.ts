"use strict";
// First: outgoing connections use IPv4 first, without the 250 ms IPv6/IPv4 race (see the file).
import "./utils/network-defaults";
import express, { type Request, Response, NextFunction } from "express";
import path from "path";
import type { IncomingMessage } from "http";
import cookieParser from "cookie-parser";
import compression from "compression";
import helmet from "helmet";
import { registerRoutes } from "./routes";
import { usageContextMiddleware } from "./usage/context";
import { installAiMeter } from "./usage/ai-meter";
import { registerApiDocsPage } from "./routes/api-docs-page";
function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
  console.log(`${formattedTime} [${source}] ${message}`);
}
import { startPhoneBillingCron } from "./services/phone-billing-cron";
import { runStartupHealthCheck, getHealthStatus } from "./services/startup-health-check";
import { setupGlobalHandlers, registerServer, signalReady } from "./services/graceful-shutdown";
import { startWatchdog } from "./services/resource-watchdog";
import { webhookRetryService } from "./services/webhook-retry-service";
import { preloadJwtExpiry } from "./middleware/auth";
import { storage } from "./storage";
import { initializeMigrationEngine } from "./engines/elevenlabs-migration";
import { correlationIdMiddleware } from "./middleware/correlation-id";
import { errorCaptureMiddleware } from "./observability/errors";
import { installProviderTiming } from "./observability/provider-latency";
import { legacyRedirectPath, withQuery } from "@shared/legacy-routes";
import { emailService } from "./services/email-service";
import { initializeDirectories } from "./utils/init-directories";
import { runAllSeeds } from "./seed-all";
import { startPlatformKeys } from "./services/platform-keys";
import { resyncSipAgentTransferTools, resyncSipTrunkConfigs, resyncAppointmentWebhookUrls } from "./services/sip-transfer-resync";

// Setup global error handlers and shutdown signals FIRST
// This ensures crashes are caught even during initialization
setupGlobalHandlers();

// Ensure all required directories exist before starting
initializeDirectories();

console.log(`
====================================
Platform Initialized
====================================
`);
if (process.env.SKIP_INSTALLER?.trim() === "true") {
  console.log("SKIP_INSTALLER=true — /install wizard is bypassed (not for production)\n");
}

if (process.env.NODE_ENV === "production") {
  const raw =
    process.env.APP_DOMAIN ||
    process.env.BASE_URL ||
    process.env.APP_URL ||
    "";
  if (/localhost|127\.0\.0\.1/i.test(raw)) {
    console.warn(
      "⚠️  [Production] APP_DOMAIN / BASE_URL / APP_URL points to localhost. Callbacks to this app (e.g. ElevenLabs conversation webhooks, Stripe) will be unreachable — set APP_DOMAIN to your public https origin (e.g. https://app.example.com).\n" +
        "   ElevenLabs native Twilio inbound uses Twilio → api.elevenlabs.io/twilio/inbound_call; that Voice URL is not derived from APP_DOMAIN. Bind the agent to the phone and enable inbound in ElevenLabs.\n",
    );
  }
}

const app = express();

// Behind Nginx / ALB: trust X-Forwarded-* so req.secure, req.ip, rate limits, and Helmet HSTS match the client connection
if (process.env.TRUST_PROXY === "true" || process.env.TRUST_PROXY === "1") {
  app.set("trust proxy", 1);
}

// Enable gzip compression for all responses (improves load times by 60-80%)
app.use(compression({
  level: 6, // Balanced compression level (1-9, 6 is default)
  threshold: 1024, // Only compress responses > 1KB
  filter: (req, res) => {
    // Don't compress if client doesn't accept it
    if (req.headers["x-no-compression"]) {
      return false;
    }
    // Streams (DSH-02 assistant answers) must reach the browser as they are written, not when gzip fills a block.
    if (String(res.getHeader("Content-Type") ?? "").startsWith("text/event-stream")) {
      return false;
    }
    // Use default filter (compresses text, json, etc.)
    return compression.filter(req, res);
  }
}));

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown
  }
}
const keepRawBody = (req: IncomingMessage, _res: unknown, buf: Buffer) => {
  req.rawBody = buf;
};
const jsonBody = express.json({ limit: "2mb", verify: keepRawBody });
// ElevenLabs' post-call audio webhook carries the whole call recording (base64), far over 2 MB for a long call.
const recordingWebhookBody = express.json({ limit: "60mb", verify: keepRawBody });
const carriesRecording = (req: express.Request) => req.path === "/api/webhooks/elevenlabs";
const formBody = express.urlencoded({ extended: false, limit: "2mb" });
// FIN-02: forwarded invoice emails carry attachments; that webhook parses its own (larger) body.
const ownBody = (req: express.Request) => req.path.startsWith("/api/webhooks/finance-inbox/");
app.use((req, res, next) => (ownBody(req) ? next() : (carriesRecording(req) ? recordingWebhookBody : jsonBody)(req, res, next)));
app.use((req, res, next) => (ownBody(req) ? next() : formBody(req, res, next)));
app.use(cookieParser()); // Parse cookies for refresh token handling

// Static file caching options (7 days for images/audio, reduces repeat requests)
const staticCacheOptions = { maxAge: "7d", etag: true, lastModified: true };

// Serve static files from client/public folder (for uploads like SEO images)
// This must come before API routes so /uploads/* URLs are served correctly
app.use("/uploads", (_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Disposition", "attachment");
  next();
}, express.static(path.join(process.cwd(), "client", "public", "uploads"), staticCacheOptions));

// Serve static images from client/public/images folder (for logos, favicons, SEO images)
// Images are stored as files instead of base64 to prevent database timeouts
app.use("/images", express.static(path.join(process.cwd(), "client", "public", "images"), staticCacheOptions));

// Serve audio files from public/audio folder (for flow automation play_audio nodes)
app.use("/audio", express.static(path.join(process.cwd(), "public", "audio"), staticCacheOptions));

// Serve widget files from public/widget folder (for embeddable voice widgets)
// CORS enabled for cross-origin embedding on external websites
app.use("/widget", (req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
}, express.static(path.join(process.cwd(), "public", "widget")));

// Security headers via helmet
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" },
  hsts: { maxAge: 31536000, includeSubDomains: true },
}));

app.disable("x-powered-by");

// CSP is REPORT-ONLY on purpose. Helmet's enforcing CSP is off above because this is a Vite SPA
// with inline bootstrap scripts, and a wrong enforcing policy is a white screen for every user.
// Report-Only blocks nothing — browsers just log violations to the console — so it is safe to
// ship without a browser test, and it lets us see exactly what a real policy would break before
// anyone turns enforcement on. Set CSP_ENFORCE=true only after the console is quiet.
// Permissions-Policy is safe to enforce now: the app needs the microphone (Voice Playground and
// the widget both capture audio), so that stays self; the rest are switched off — except
// geolocation on the staff app (/s/<token>, OPS-05), which records where staff clock in and out.

// --- Payment gateways -------------------------------------------------------------------
// Two of the five gateways run in the browser and therefore need CSP entries.
//   Stripe   — client/src/components/CreditPurchaseDialog.tsx imports loadStripe from
//              @stripe/stripe-js, which injects a <script> from js.stripe.com; <Elements> then
//              mounts the card/expiry/CVC fields in cross-origin iframes, and
//              stripe.confirmPayment() calls api.stripe.com plus Stripe's fraud/telemetry
//              endpoints. All three directives below are required, or the card form renders as
//              empty boxes and confirmation fails after the user has entered card data.
//   Razorpay — CreditPurchaseDialog.tsx and client/src/pages/Upgrade.tsx both inject
//              checkout.razorpay.com/v1/checkout.js at runtime and then call
//              `new window.Razorpay(...)`. Without script-src the global is never defined and
//              that constructor throws an uncaught TypeError; without frame-src the modal opens
//              blank.
// PayPal, Paystack and MercadoPago hand off via full-page navigation (window.location.href),
// which CSP does not gate, so they need no entries here.
const PAYMENT_SCRIPT_SRC = [
  "https://js.stripe.com",
  "https://checkout.razorpay.com",
];
const PAYMENT_CONNECT_SRC = [
  "https://api.stripe.com",
  "https://m.stripe.network",
  "https://r.stripe.com",
  "https://api.razorpay.com",
  "https://lumberjack.razorpay.com",
];
const PAYMENT_FRAME_SRC = [
  "https://js.stripe.com",
  "https://hooks.stripe.com",   // 3D Secure / redirect-based authentication
  "https://m.stripe.network",   // Stripe.js fraud-detection iframe
  "https://api.razorpay.com",
  "https://checkout.razorpay.com",
];

// --- Admin analytics --------------------------------------------------------------------
// ⚠️ THIS IS THE OPEN BLOCKER FOR CSP_ENFORCE=true. READ BEFORE FLIPPING IT.
// client/src/components/AnalyticsScripts.tsx is mounted globally and re-creates whatever
// <script src> tags an admin pastes into the analytics panel, so every origin those snippets
// reach has to be allowlisted here or the tag silently never fires. The lists below cover the
// vendors the admin panel ships snippet templates for (SCRIPT_TYPES in
// client/src/components/admin/AnalyticsModule.tsx); keep them in sync with that list.
// They do NOT cover that panel's "Custom Script" type, which takes an arbitrary origin supplied
// at runtime — no static allowlist can. Before enforcing, either constrain the admin UI to these
// documented origins, or compose these directives per request from the enabled analytics_scripts
// rows. Until one of those lands, enforcing turns a working, configurable feature into one that
// quietly stops reporting.
const ANALYTICS_SCRIPT_SRC = [
  "https://www.googletagmanager.com",  // Google Tag Manager + Google Analytics 4
  "https://connect.facebook.net",      // Facebook Pixel
  "https://snap.licdn.com",            // LinkedIn Insight
  "https://static.ads-twitter.com",    // Twitter Pixel
  "https://analytics.tiktok.com",      // TikTok Pixel
  "https://static.hotjar.com",         // Hotjar bootstrap
  "https://script.hotjar.com",         // Hotjar recorder, pulled in by the bootstrap
  "https://www.clarity.ms",            // Microsoft Clarity
];
const ANALYTICS_CONNECT_SRC = [
  "https://*.google-analytics.com",    // GA4 collect endpoint (region-sharded hostnames)
  "https://analytics.google.com",
  "https://stats.g.doubleclick.net",
  "https://www.facebook.com",          // Facebook Pixel /tr beacon
  "https://px.ads.linkedin.com",
  "https://analytics.twitter.com",
  "https://analytics.tiktok.com",
  "https://*.hotjar.com",
  "https://*.clarity.ms",
  "https://c.bing.com",                // Clarity upload endpoint
];
const ANALYTICS_FRAME_SRC = [
  "https://www.googletagmanager.com",  // GTM <noscript> ns.html iframe
  "https://www.facebook.com",
  "https://vars.hotjar.com",
];

const CSP_DIRECTIVES = [
  "default-src 'self'",
  // KEEP 'unsafe-inline' AND 'unsafe-eval'. They are load-bearing, not leftovers to clean up
  // during the enforce cutover. A nonce or hash is not a workaround either: adding either one
  // makes browsers ignore 'unsafe-inline' entirely, which white-screens the SPA shell before
  // React ever mounts. Four things depend on these keywords today:
  //   1. client/index.html, first inline <script>: the SyntaxError suppressor. Must run before
  //      anything else, so it cannot become an external file without a blocking request.
  //   2. client/index.html, second inline <script>: the branding/favicon bootstrap that reads
  //      localStorage so the tab title does not flash "Loading...".
  //   3. client/index.html: the inline onload="this.media='all'" handler on the Google Fonts
  //      <link>. Inline event handlers need 'unsafe-inline' in script-src, not style-src.
  //   4. client/src/components/plugin-bootstrapper.tsx: new Function(bundleCode) executes every
  //      fetched plugin bundle. Without 'unsafe-eval' no plugin loads at all.
  // The three index.html items are copied verbatim into dist/public/index.html by the Vite build,
  // so they are present in production too. Rewrite those four call sites first if these keywords
  // ever need to go; do not drop them just because the Report-Only console looks quiet.
  [
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    ...PAYMENT_SCRIPT_SRC,
    ...ANALYTICS_SCRIPT_SRC,
  ].join(" "),
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  // Realtime voice: the browser talks straight to the providers, plus our own API/WS.
  [
    "connect-src 'self' ws: wss: https://api.openai.com https://api.elevenlabs.io https://api.us.elevenlabs.io",
    ...PAYMENT_CONNECT_SRC,
    ...ANALYTICS_CONNECT_SRC,
  ].join(" "),
  "media-src 'self' blob: data: https:",
  // Without an explicit frame-src this falls back to default-src 'self', which blanks every
  // cross-origin payment iframe (Stripe Elements fields, the Razorpay modal).
  ["frame-src 'self'", ...PAYMENT_FRAME_SRC, ...ANALYTICS_FRAME_SRC].join(" "),
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

if (process.env.CSP_ENFORCE === "true") {
  console.warn(
    "⚠️  [CSP] CSP_ENFORCE=true — the policy is enforced, not report-only.\n" +
      "   Payment gateways (Stripe, Razorpay) are covered. Admin analytics is covered only for the\n" +
      "   built-in vendor templates (GTM/GA4, Facebook, LinkedIn, Twitter, TikTok, Hotjar, Clarity).\n" +
      "   An analytics entry of type \"Custom Script\" pointing at any other origin WILL be blocked,\n" +
      "   and it fails silently. Check the analytics panel before relying on this in production.\n",
  );
}

const STAFF_APP_PAGE = /^\/s\/[^/]+\/?$/;
app.use((req: Request, res: Response, next: NextFunction) => {
  const header = process.env.CSP_ENFORCE === "true"
    ? "Content-Security-Policy"
    : "Content-Security-Policy-Report-Only";
  res.setHeader(header, CSP_DIRECTIVES);
  res.setHeader("Permissions-Policy", `microphone=(self), camera=(), geolocation=${STAFF_APP_PAGE.test(req.path) ? "(self)" : "()"}, payment=()`);
  next();
});

// Chat widget (merged from PaiChat): customer sites load widget.js and frame
// widget-chat.html, so these three files must be embeddable from any origin.
// Same headers PaiChat's nginx sent.
app.use(["/widget.js", "/widget-chat.html", "/widget-embed-config.js", "/lead-form.js"], (req: Request, res: Response, next: NextFunction) => {
  res.removeHeader("X-Frame-Options");
  if (req.baseUrl === "/widget-chat.html") {
    res.removeHeader("Content-Security-Policy-Report-Only");
    res.setHeader("Content-Security-Policy", "frame-ancestors *");
    res.setHeader("Cache-Control", "no-cache");
  } else {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", req.baseUrl === "/widget.js" || req.baseUrl === "/lead-form.js" ? "public, max-age=3600" : "no-cache");
  }
  next();
});

const seoPublicPaths = [
  "/", "/product", "/pricing", "/for-business", "/resources", "/company", "/contact-sales",
  "/login", "/register", "/about", "/privacy", "/data-deletion", "/terms", "/sitemap.xml", "/robots.txt",
  // Product detail, industry, resource and company pages. These are public marketing pages and
  // should be indexed like the rest; without an entry here they fall through to the default and
  // miss the index,follow hint.
  "/product/voice-agent", "/product/chat-agent", "/product/sms-agent", "/product/api",
  "/integrations",
  "/for-business/healthcare", "/for-business/insurance", "/for-business/real-estate",
  "/for-business/financial-services", "/for-business/ecommerce", "/for-business/automotive",
  "/docs", "/api-reference", "/blog", "/case-studies", "/changelog", "/status",
  "/careers", "/contact", "/partners", "/security", "/cookies",
];

// PLT-03: retired URLs (PaiChat's copy of the marketing site under /chat, its old dashboard
// paths) move permanently to the one page that remains (shared/legacy-routes.ts).
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  const target = legacyRedirectPath(req.path);
  if (!target) return next();
  const q = req.originalUrl.indexOf("?");
  res.redirect(301, withQuery(target, q >= 0 ? req.originalUrl.slice(q) : ""));
});
app.use((req: Request, res: Response, next: NextFunction) => {
  const p = req.path.replace(/\/+$/, "") || "/";
  const isPublicPage = seoPublicPaths.includes(p);
  if (isPublicPage) {
    res.setHeader("X-Robots-Tag", "index, follow");
  }
  next();
});

// Correlation ID middleware for distributed request tracing
app.use(correlationIdMiddleware);
// PLT-13: every 5xx answer is recorded in Admin → Monitoring, with the user and correlation id.
app.use(errorCaptureMiddleware());
// IND-06: each request runs in a usage context (whose workspace an AI call is for); AI tokens are metered.
app.use(usageContextMiddleware);
// PLT-13: provider latency is timed under the AI meter, so calls it refuses are not counted.
installProviderTiming();
installAiMeter();

// Simple health check endpoint for deployment
app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok", timestamp: new Date().toISOString() });
});

// Public API/MCP documentation page. Registered here (before registerRoutes) so it's
// matched before the widget-routes auth gate mounted broadly at '/api' further down,
// which would otherwise swallow it and return a misleading 401.
registerApiDocsPage(app);

// Detailed health check endpoint - returns minimal info without auth
app.get("/health/detailed", async (_req, res) => {
  try {
    const status = await getHealthStatus();
    const httpStatus = status.status === "healthy" ? 200 : status.status === "degraded" ? 200 : 503;
    res.status(httpStatus).json({ 
      status: status.status,
      timestamp: new Date().toISOString()
    });
  } catch (error: any) {
    res.status(503).json({ status: "unhealthy" });
  }
});

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      // Include correlation ID (first 8 chars) in logs for request tracing
      const correlationPrefix = req.correlationId ? `[${req.correlationId.slice(0, 8)}] ` : "";
      let logLine = `${correlationPrefix}${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      if (logLine.length > 90) {
        logLine = `${logLine.slice(0, 89)  }…`;
      }

      log(logLine);
    }
  });

  next();
});

(async () => {
  // Initialize Demo Mode if enabled (INTERNAL USE ONLY - not distributed to clients)
  // This folder is excluded from production ZIP packages
  if (process.env.DEMO_MODE === "true") {
    try {
      const { initDemoMode, registerDemoModeRoutes } = await import("./demo-mode");
      initDemoMode(app);
      registerDemoModeRoutes(app);
    } catch (error) {
      console.error("[Demo Mode] Failed to initialize:", error);
    }
  } else {
    // Every page asks whether to show the demo banner; without demo mode the answer is simply "no" (not a 404).
    app.get("/api/demo-mode/status", (_req, res) => {
      res.json({ enabled: false, message: "Demo mode is not active." });
    });
  }

  // OpenAI / ElevenLabs / Twilio keys saved in Admin → Settings (they win over .env).
  await startPlatformKeys();

  // Refresh email sender from database (From name/email) and apply DB SMTP if no Resend env key
  try {
    const emailInitialized = await emailService.reinitializeFromDatabase();
    if (emailInitialized) {
      console.log(
        process.env.RESEND_API_KEY?.trim()
          ? "📧 [Email] Resend ready (sender details synced from DB where set)"
          : "📧 [Email] Service initialized from database settings"
      );
    }
  } catch (error) {
    console.error("⚠️ [Email] Failed to initialize from database:", error);
  }
  
  // Run startup health checks before serving traffic. In production, a genuinely unhealthy
  // result (DB unreachable, required env vars missing) now actually stops the process instead
  // of just logging - previously `result.healthy` was computed but never inspected here, so a
  // misconfigured production deploy would come up and serve traffic anyway, failing confusingly
  // on the first real request instead of with a clear startup error. DATABASE_URL/JWT_SECRET
  // being merely unset is already caught earlier via hard throws at import time; this catches
  // the remaining case where they're set but not actually usable (e.g. DB unreachable).
  try {
    const healthCheckResult = await runStartupHealthCheck();
    if (!healthCheckResult.healthy && process.env.NODE_ENV === "production") {
      console.error("❌ [Startup] Health check failed in production - refusing to serve traffic:", healthCheckResult.errors);
      process.exit(1);
    }
  } catch (error) {
    console.error("❌ [Startup] Health check failed:", error);
  }
  
  // Run database seeding on startup (safe - skips if data already exists)
  try {
    await runAllSeeds();
    console.log("✅ [Startup] Database seeding completed");
  } catch (error) {
    console.error("⚠️ [Startup] Database seeding failed (non-fatal):", error);
  }
  
  // Preload JWT expiry settings from database
  await preloadJwtExpiry(storage);

  // Encrypt users' Twilio auth tokens still stored in plain text (one-time per row; non-blocking)
  import("./services/twilio-credential-secret").then(async ({ encryptPlainTwilioAuthTokens }) => {
    const converted = await encryptPlainTwilioAuthTokens();
    if (converted > 0) console.log(`🔐 [Startup] Encrypted ${converted} stored Twilio auth token(s)`);
  }).catch(err => {
    console.warn("[Startup] Twilio auth token encryption failed (non-fatal):", err);
  });

  // Encrypt platform keys (Admin settings, ElevenLabs / OpenAI pools) still stored in plain text (non-blocking)
  import("./services/secret-settings").then(async ({ encryptStoredSecrets }) => {
    const converted = await encryptStoredSecrets();
    if (converted > 0) console.log(`🔐 [Startup] Encrypted ${converted} stored platform key(s)`);
  }).catch(err => {
    console.warn("[Startup] Platform key encryption failed (non-fatal):", err);
  });

  // Give existing ElevenLabs agents the end_call tool once (migration 0074; non-blocking)
  import("./services/end-call-tool").then(async ({ backfillEndCallTool }) => {
    const { added, failed } = await backfillEndCallTool();
    if (added || failed) console.log(`📞 [Startup] end_call tool added to ${added} agent(s)${failed ? `, ${failed} failed (retried next start)` : ""}`);
  }).catch(err => {
    console.warn("[Startup] end_call backfill failed (non-fatal):", err);
  });

  // Resync SIP agents' transfer tools on startup (non-blocking)
  resyncSipAgentTransferTools().catch(err => {
    console.warn("[Startup] SIP transfer resync failed (non-fatal):", err);
  });

  // Resync SIP trunk configs (media encryption, addresses) on startup (non-blocking)
  resyncSipTrunkConfigs().catch(err => {
    console.warn("[Startup] SIP trunk config resync failed (non-fatal):", err);
  });

  // Resync appointment webhook URLs with current persisted secret (non-blocking)
  // Prevents "Invalid authentication token" errors when ElevenLabs agents have stale webhook URLs
  resyncAppointmentWebhookUrls().catch(err => {
    console.warn("[Startup] Appointment webhook resync failed (non-fatal):", err);
  });

  // SIP Credit Guard: Disconnect agents from SIP numbers for users below credit threshold
  import("./services/sip-credit-guard").then(({ runStartupCreditGuardScan }) => {
    runStartupCreditGuardScan().catch(err => {
      console.warn("[Startup] SIP credit guard scan failed (non-fatal):", err);
    });
  }).catch(() => {});
  
  const server = await registerRoutes(app);

  // Global error handler - ALWAYS returns JSON for API routes
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const isProduction = process.env.NODE_ENV === "production";
    const message = status >= 500 && isProduction
      ? "Internal Server Error"
      : (err.message || "Internal Server Error");
    
    const correlationId = req.correlationId;
    res.locals.monitoringError = err; // PLT-13: the real message and stack for Admin → Monitoring
    const errorResponse: any = {
      success: false,
      error: message, 
      message 
    };
    if (correlationId) {
      errorResponse.correlationId = correlationId;
    }

    console.error(`[Error Handler] ${req.method} ${req.path}:`, err.message || err);
    
    if (!res.headersSent) {
      res.setHeader("Content-Type", "application/json");
      res.status(status).json(errorResponse);
    }
  });

  // API 404 handler - catches any /api/* route that wasn't matched
  // This MUST run before Vite catch-all to prevent HTML responses for API routes
  app.use("/api/*", (req: Request, res: Response) => {
    res.setHeader("Content-Type", "application/json");
    res.status(404).json({
      success: false,
      error: "API endpoint not found",
      path: req.originalUrl,
      method: req.method
    });
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  const isProduction = app.get("env") === "production" || process.env.NODE_ENV === "production";
  
  // SEO meta tag injection middleware for social sharing (Facebook, WhatsApp, Twitter, etc.)
  // This injects og:image and other meta tags server-side since crawlers don't execute JavaScript
  const isPublicRoute = (pagePath: string): boolean => {
    const normalized = pagePath.replace(/\/+$/, "") || "/";
    return seoPublicPaths.includes(normalized);
  };

  const injectSeoMetaTags = async (html: string, baseUrl: string, pageUrl: string, pagePath: string): Promise<string> => {
    try {
      const [seoSettings, appNameSetting, appTaglineSetting] = await Promise.all([
        storage.getSeoSettings(),
        storage.getGlobalSetting("app_name"),
        storage.getGlobalSetting("app_tagline")
      ]);

      const escapeHtml = (str: string): string => {
        return str
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#039;");
      };

      const siteName: string = String(appNameSetting?.value || "AI Platform");
      const tagline: string = String(appTaglineSetting?.value || "");
      const title: string = String(seoSettings?.defaultTitle || siteName);
      const fullTitle = tagline ? `${title} - ${tagline}` : title;
      const description: string = String(seoSettings?.defaultDescription || tagline || "AI-powered voice agents for automated calling");

      const isPublic = isPublicRoute(pagePath);

      if (isPublic) {
        html = html.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(fullTitle)}</title>`);
        html = html.replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?>/, `<meta name="description" content="${escapeHtml(description)}" />`);
      }
      
      let ogImageUrl: string = String(seoSettings?.defaultOgImage || "/og-image.png");
      if (!ogImageUrl.startsWith("http")) {
        ogImageUrl = `${baseUrl}${ogImageUrl}`;
      }

      const ogImageExt = ogImageUrl.toLowerCase().split(".").pop()?.split("?")[0] || "png";
      const ogImageType = ["jpg", "jpeg"].includes(ogImageExt) ? "image/jpeg" 
        : ogImageExt === "gif" ? "image/gif" 
        : ogImageExt === "webp" ? "image/webp" 
        : "image/png";

      const secureImageUrl = ogImageUrl.startsWith("https://") ? ogImageUrl : ogImageUrl.replace("http://", "https://");

      let robotsTag = "";
      let canonicalTag = "";
      let verificationTags = "";

      if (isPublic) {
        robotsTag = `\n    <meta name="robots" content="index, follow" />`;
        const canonicalUrl = pageUrl.split("?")[0].split("#")[0];
        canonicalTag = `\n    <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`;

        const googleVerification = seoSettings?.googleVerification;
        const bingVerification = seoSettings?.bingVerification;
        if (googleVerification) {
          verificationTags += `\n    <meta name="google-site-verification" content="${escapeHtml(googleVerification)}" />`;
        }
        if (bingVerification) {
          verificationTags += `\n    <meta name="msvalidate.01" content="${escapeHtml(bingVerification)}" />`;
        }
      } else {
        robotsTag = `\n    <meta name="robots" content="noindex, nofollow" />`;
      }
      
      const seoMetaTags = `
    <!-- Server-side SEO meta tags -->${robotsTag}${canonicalTag}${verificationTags}
    <meta property="og:title" content="${escapeHtml(fullTitle)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:url" content="${escapeHtml(pageUrl)}" />
    <meta property="og:image" content="${escapeHtml(ogImageUrl)}" />
    <meta property="og:image:secure_url" content="${escapeHtml(secureImageUrl)}" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:type" content="${ogImageType}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="${escapeHtml(siteName)}" />
    <meta property="og:locale" content="en_US" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(fullTitle)}" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    <meta name="twitter:image" content="${escapeHtml(ogImageUrl)}" />
    <!-- End server-side SEO meta tags -->`;

      return html.replace("</head>", `${seoMetaTags}\n  </head>`);
    } catch (error) {
      console.error("Error injecting SEO meta tags:", error);
      return html;
    }
  };
  
  // Crawler user agents that need server-rendered OG meta tags
  const crawlerUserAgents = [
    "facebookexternalhit",
    "Facebot",
    "WhatsApp",
    "Twitterbot",
    "LinkedInBot",
    "Slackbot",
    "Discordbot",
    "TelegramBot",
    "Pinterest",
    "Googlebot",
    "bingbot",
    "Applebot",
    "iMessageBot",
    "Apple-Messages"
  ];
  
  const isCrawler = (userAgent: string | undefined): boolean => {
    if (!userAgent) return false;
    return crawlerUserAgents.some(crawler => userAgent.toLowerCase().includes(crawler.toLowerCase()));
  };
  
  // Middleware to serve SEO-optimized HTML for social media crawlers
  // This runs BEFORE Vite/static file serving to catch crawler requests
  app.use(async (req: Request, res: Response, next: NextFunction) => {
    const userAgent = req.headers["user-agent"];
    
    // Only intercept non-API HTML page requests from crawlers
    if (!req.path.startsWith("/api") && !req.path.includes(".") && isCrawler(userAgent)) {
      try {
        const protocol = req.headers["x-forwarded-proto"] || req.protocol || "https";
        const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost";
        const baseUrl = `${protocol}://${host}`;
        const pageUrl = `${baseUrl}${req.originalUrl || req.path}`;
        
        // Read the appropriate HTML template based on environment
        const fs = await import("fs").then(m => m.promises);
        const prodPath = path.resolve(import.meta.dirname, "public", "index.html");
        const devPath = path.join(process.cwd(), "client", "index.html");
        
        // Use production build in production, dev template in development
        let indexPath = devPath;
        try {
          await fs.access(prodPath);
          if (isProduction) {
            indexPath = prodPath;
          }
        } catch {
          // Production build doesn't exist, use dev path
        }
        
        let html = await fs.readFile(indexPath, "utf-8");
        
        html = await injectSeoMetaTags(html, baseUrl, pageUrl, req.path);
        
        res.setHeader("Content-Type", "text/html");
        res.send(html);
        return;
      } catch (error) {
        console.error("Error serving crawler-optimized HTML:", error);
      }
    }
    next();
  });
  
  if (!isProduction) {
    const devModule = "./vite";
    const { setupVite } = await import(/* @vite-ignore */ devModule);
    await setupVite(app, server);
  } else {
    // Set NODE_ENV to production for proper middleware behavior
    process.env.NODE_ENV = "production";
    app.set("env", "production");
    log("Running in PRODUCTION mode");
    
    // In production, serve static files with SEO injection
    const fs = await import("fs");
    const distPath = path.resolve(import.meta.dirname, "public");
    
    if (!fs.existsSync(distPath)) {
      throw new Error(
        `Could not find the build directory: ${distPath}, make sure to build the client first`,
      );
    }
    
    // Vite fingerprints built JS/CSS filenames with content hashes, so they're safe to
    // cache indefinitely. `index: false` keeps this middleware from directly serving
    // index.html (e.g. for "/" or "/index.html" requests) under that same long-lived
    // cache header - index.html must stay fresh so users pick up new bundle references
    // after a deploy, and it needs the SEO meta tag injection below anyway.
    app.use(express.static(distPath, { maxAge: "1y", immutable: true, etag: true, index: false }));

    // Serve index.html with SEO meta tags for all non-file routes
    app.use("*", async (req, res) => {
      try {
        const indexPath = path.resolve(distPath, "index.html");
        let html = await fs.promises.readFile(indexPath, "utf-8");
        
        const protocol = req.headers["x-forwarded-proto"] || req.protocol || "https";
        const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost";
        const baseUrl = `${protocol}://${host}`;
        const pageUrl = `${baseUrl}${req.originalUrl || req.path}`;
        
        const pagePath = req.originalUrl?.split("?")[0] || req.path;
        html = await injectSeoMetaTags(html, baseUrl, pageUrl, pagePath);
        res.setHeader("Content-Type", "text/html");
        res.send(html);
      } catch (error) {
        console.error("Error serving index.html:", error);
        res.sendFile(path.resolve(distPath, "index.html"));
      }
    });
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || "5000", 10);
  
  // Register the server for graceful shutdown
  registerServer(server);
  
  // In production ESM mode, Node.js can exit if the event loop appears empty
  // Set up keepalive BEFORE server.listen to ensure event loop stays active
  if (process.env.NODE_ENV === "production") {
    const keepalive = setInterval(() => {
      // Heartbeat to keep process alive - do not use .unref()
      // This interval reference keeps the event loop active
    }, 30000);
    // Store reference to prevent garbage collection
    (global as any).__keepalive = keepalive;
    console.log("🔄 [Production] Keepalive interval started before server.listen");
  }
  
  // Wrap server.listen in a Promise to ensure IIFE awaits server startup
  // This prevents premature exit in ESM mode on Cloud Run/containerized deployments
  await new Promise<void>((resolve) => {
    // Build listen options - reusePort is only supported on Linux/Unix, not Windows
    const listenOptions: any = {
      port,
      host: "0.0.0.0",
    };
    // reusePort is Linux-only; enabling it on macOS/Darwin causes listen ENOTSUP
    if (process.platform === "linux") {
      listenOptions.reusePort = true;
    }
    
    server.listen(listenOptions, () => {
      log(`serving on port ${port}`);
      
      // Start phone number billing cron job
      startPhoneBillingCron();
      
      // Start resource watchdog for auto-restart monitoring
      startWatchdog();
      
      // Start webhook retry service for failed payment webhooks
      webhookRetryService.start();
      
      // Start ElevenLabs migration engine (handles retry queue for capacity errors)
      initializeMigrationEngine();
      
      // Initialize BullMQ if enabled (opt-in via ENABLE_BULLMQ=true and REDIS_URL)
      // This runs async and won't block startup if Redis is unavailable
      import("./infrastructure/bullmq").then(async (bullmq) => {
        try {
          const initialized = await bullmq.initializeBullMQ();
          if (initialized) {
            console.log("✅ [BullMQ] Queue system ready for campaign processing");
          }
        } catch (error: any) {
          console.warn("⚠️ [BullMQ] Failed to initialize (using fallback queues):", error.message);
        }
      }).catch(() => {
        // BullMQ module not available, continue without it
      });
      
      // Signal PM2 that the process is ready to receive connections
      signalReady();
      
      console.log("✅ [Production] Server fully initialized and listening");
      resolve();
    });
  });
  
  // Keep the IIFE alive - this line is never reached because server runs indefinitely
  // but having an unresolved promise after await ensures the event loop stays active
  console.log("🔄 [Server] Main initialization complete, server running...");
})();
