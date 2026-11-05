import { checkSlot } from "../../scheduling/availability";
import { Router, Request, Response, NextFunction } from "express";
import crypto from "crypto";
import { widgetService } from "./widget-service";
import { widgetStorage } from "./widget-storage";
import { nanoid } from "nanoid";
import { db } from "../../db";
import { creditTransactions, users, calls, agents, appointments, appointmentSettings, elevenLabsCredentials, openaiCredentials, widgetCallSessions } from "@shared/schema";
import { eq, sql, and } from "drizzle-orm";
import { OpenAIPoolService } from "../../engines/plivo/services/openai-pool.service";
import { OpenAIAgentFactory } from "../../engines/plivo/services/openai-agent-factory";
import { ElevenLabsPoolService } from "../../services/elevenlabs-pool";
import { ElevenLabsService } from "../../services/elevenlabs";
import { storage } from "../../storage";
import { CallInsightsService } from "../../services/call-insights.service";
import { RAGKnowledgeService } from "../../services/rag-knowledge";
import { widgetRateLimiter } from "../../middleware/rateLimiter";

const router = Router();

/**
 * Constant-time comparison of a widget session token against the stored token.
 * Guards against non-string input before calling Buffer.from/timingSafeEqual.
 */
function timingSafeTokenEqual(a: string, b: unknown): boolean {
  if (typeof b !== "string") return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Atomically claim a session for a single provider-credential mint.
 * The server hands the raw OpenAI/ElevenLabs credential straight to the browser and is never in
 * the media path, so every mint is an unmetered conversation charged to the platform's pooled
 * key. Returning false when the row is no longer claimable is what makes /ephemeral-token
 * one-shot: one session token can never be replayed into a second (or thousandth) credential.
 */
async function claimSessionForCredential(sessionId: string): Promise<boolean> {
  const result = await db.execute(sql`
    UPDATE widget_call_sessions
    SET status = 'active'
    WHERE id = ${sessionId}
      AND status IN ('pending', 'connecting')
      AND created_at > NOW() - INTERVAL '5 minutes'
    RETURNING id
  `);
  return (result.rows?.length ?? 0) > 0;
}

/**
 * Undo a claim that never produced a credential. claimSessionForCredential flips the row to
 * 'active' *before* the provider call so the one-shot property holds even under concurrent
 * replays, which means a provider outage would otherwise leave the row permanently 'active'
 * with no started_at: it can never be re-claimed (the visitor's retry 409s) and it keeps
 * occupying one of the widget's maxConcurrentCalls slots until the stale sweeper runs, which
 * for a default widget is hours away. Guarding on `started_at IS NULL` means this can only ever
 * touch a session whose mint failed — one that actually received a credential is never released.
 */
async function releaseSessionClaim(sessionId: string): Promise<void> {
  try {
    await db.execute(sql`
      UPDATE widget_call_sessions
      SET status = 'completed', ended_at = NOW()
      WHERE id = ${sessionId} AND status = 'active' AND started_at IS NULL
    `);
  } catch (err) {
    console.error(`[Widget] Failed to release unminted session claim ${sessionId}:`, err);
  }
}

/**
 * Stamp the billing clock on the first successful mint only. /end and the abandoned-session
 * sweeper both bill on wall-clock elapsed since started_at, so moving this timestamp forward
 * again mid-call would reset the observed duration to ~0 and hand out free voice minutes.
 */
async function markSessionStarted(sessionId: string): Promise<void> {
  await db.execute(sql`
    UPDATE widget_call_sessions
    SET started_at = COALESCE(started_at, NOW())
    WHERE id = ${sessionId}
  `);
}

// CORS middleware for public widget endpoints - allows embedding on external websites
router.use((req: Request, res: Response, next: NextFunction) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  next();
});

// These routes are reachable by anonymous internet traffic with no auth — unlike every other
// route family in this app, they previously had no rate limiting at the Express layer at all.
router.use(widgetRateLimiter);

// Helper to check if OpenAI Realtime is available
async function isOpenAIRealtimeAvailable(): Promise<boolean> {
  try {
    const credential = await OpenAIPoolService.getAvailableCredential();
    return credential !== null;
  } catch {
    return false;
  }
}

// Engine-specific supported languages
// ElevenLabs supported languages - Flash v2.5 / Turbo v2.5 (32 languages)
// https://elevenlabs.io/docs/product/conversational-ai/guides/conversational-ai-guide-multi-language
const ELEVENLABS_LANGUAGES = [
  { code: "en", name: "English", flag: "🇺🇸" },
  { code: "es", name: "Spanish", flag: "🇪🇸" },
  { code: "fr", name: "French", flag: "🇫🇷" },
  { code: "de", name: "German", flag: "🇩🇪" },
  { code: "it", name: "Italian", flag: "🇮🇹" },
  { code: "pt", name: "Portuguese", flag: "🇵🇹" },
  { code: "pl", name: "Polish", flag: "🇵🇱" },
  { code: "hi", name: "Hindi", flag: "🇮🇳" },
  { code: "ar", name: "Arabic", flag: "🇸🇦" },
  { code: "zh", name: "Chinese", flag: "🇨🇳" },
  { code: "ja", name: "Japanese", flag: "🇯🇵" },
  { code: "ko", name: "Korean", flag: "🇰🇷" },
  { code: "nl", name: "Dutch", flag: "🇳🇱" },
  { code: "ru", name: "Russian", flag: "🇷🇺" },
  { code: "tr", name: "Turkish", flag: "🇹🇷" },
  { code: "sv", name: "Swedish", flag: "🇸🇪" },
  { code: "id", name: "Indonesian", flag: "🇮🇩" },
  { code: "fil", name: "Filipino", flag: "🇵🇭" },
  { code: "ms", name: "Malay", flag: "🇲🇾" },
  { code: "ta", name: "Tamil", flag: "🇮🇳" },
  { code: "uk", name: "Ukrainian", flag: "🇺🇦" },
  { code: "el", name: "Greek", flag: "🇬🇷" },
  { code: "cs", name: "Czech", flag: "🇨🇿" },
  { code: "fi", name: "Finnish", flag: "🇫🇮" },
  { code: "ro", name: "Romanian", flag: "🇷🇴" },
  { code: "da", name: "Danish", flag: "🇩🇰" },
  { code: "bg", name: "Bulgarian", flag: "🇧🇬" },
  { code: "hr", name: "Croatian", flag: "🇭🇷" },
  { code: "sk", name: "Slovak", flag: "🇸🇰" },
  { code: "hu", name: "Hungarian", flag: "🇭🇺" },
  { code: "no", name: "Norwegian", flag: "🇳🇴" },
  { code: "vi", name: "Vietnamese", flag: "🇻🇳" },
];

// OpenAI Realtime supported languages - full list matching agent creation
const OPENAI_LANGUAGES = [
  { code: "en", name: "English", flag: "🇺🇸" },
  { code: "es", name: "Spanish", flag: "🇪🇸" },
  { code: "fr", name: "French", flag: "🇫🇷" },
  { code: "de", name: "German", flag: "🇩🇪" },
  { code: "it", name: "Italian", flag: "🇮🇹" },
  { code: "pt", name: "Portuguese", flag: "🇵🇹" },
  { code: "zh", name: "Chinese", flag: "🇨🇳" },
  { code: "ja", name: "Japanese", flag: "🇯🇵" },
  { code: "ko", name: "Korean", flag: "🇰🇷" },
  { code: "hi", name: "Hindi", flag: "🇮🇳" },
  { code: "ar", name: "Arabic", flag: "🇸🇦" },
  { code: "ru", name: "Russian", flag: "🇷🇺" },
  { code: "nl", name: "Dutch", flag: "🇳🇱" },
  { code: "pl", name: "Polish", flag: "🇵🇱" },
  { code: "sv", name: "Swedish", flag: "🇸🇪" },
  { code: "no", name: "Norwegian", flag: "🇳🇴" },
  { code: "da", name: "Danish", flag: "🇩🇰" },
  { code: "fi", name: "Finnish", flag: "🇫🇮" },
  { code: "el", name: "Greek", flag: "🇬🇷" },
  { code: "cs", name: "Czech", flag: "🇨🇿" },
  { code: "sk", name: "Slovak", flag: "🇸🇰" },
  { code: "hu", name: "Hungarian", flag: "🇭🇺" },
  { code: "ro", name: "Romanian", flag: "🇷🇴" },
  { code: "bg", name: "Bulgarian", flag: "🇧🇬" },
  { code: "hr", name: "Croatian", flag: "🇭🇷" },
  { code: "uk", name: "Ukrainian", flag: "🇺🇦" },
  { code: "tr", name: "Turkish", flag: "🇹🇷" },
  { code: "id", name: "Indonesian", flag: "🇮🇩" },
  { code: "ms", name: "Malay", flag: "🇲🇾" },
  { code: "vi", name: "Vietnamese", flag: "🇻🇳" },
  { code: "fil", name: "Filipino", flag: "🇵🇭" },
  { code: "ta", name: "Tamil", flag: "🇮🇳" },
  { code: "th", name: "Thai", flag: "🇹🇭" },
  { code: "he", name: "Hebrew", flag: "🇮🇱" },
  { code: "bn", name: "Bengali", flag: "🇧🇩" },
  { code: "te", name: "Telugu", flag: "🇮🇳" },
  { code: "mr", name: "Marathi", flag: "🇮🇳" },
  { code: "gu", name: "Gujarati", flag: "🇮🇳" },
  { code: "kn", name: "Kannada", flag: "🇮🇳" },
  { code: "ml", name: "Malayalam", flag: "🇮🇳" },
  { code: "pa", name: "Punjabi", flag: "🇮🇳" },
  { code: "ur", name: "Urdu", flag: "🇵🇰" },
  { code: "fa", name: "Persian", flag: "🇮🇷" },
  { code: "sw", name: "Swahili", flag: "🇰🇪" },
  { code: "af", name: "Afrikaans", flag: "🇿🇦" },
  { code: "ca", name: "Catalan", flag: "🇪🇸" },
  { code: "lt", name: "Lithuanian", flag: "🇱🇹" },
  { code: "lv", name: "Latvian", flag: "🇱🇻" },
  { code: "sl", name: "Slovenian", flag: "🇸🇮" },
  { code: "et", name: "Estonian", flag: "🇪🇪" },
];

function getEngineLanguages(engine: "elevenlabs" | "openai"): typeof ELEVENLABS_LANGUAGES {
  return engine === "elevenlabs" ? ELEVENLABS_LANGUAGES : OPENAI_LANGUAGES;
}

// Get languages supported by the specific agent
function getAgentSupportedLanguages(agent: any, engine: "elevenlabs" | "openai" | "none"): typeof ELEVENLABS_LANGUAGES {
  const allLanguages = getEngineLanguages(engine === "none" ? "openai" : engine);
  
  // If agent has detectLanguageEnabled, show all languages for the engine
  if (agent?.detectLanguageEnabled) {
    return allLanguages;
  }
  
  // If agent has a specific language set, only show that language
  if (agent?.language) {
    const agentLang = allLanguages.find(l => l.code === agent.language);
    return agentLang ? [agentLang] : allLanguages;
  }
  
  // Default: show all languages for the engine
  return allLanguages;
}

// Helper to determine engine type for an agent
// Uses explicit column selection to avoid errors when production DB is missing newer columns
async function getAgentEngineType(agentId: string | null): Promise<{ engine: "elevenlabs" | "openai" | "none", agent: any }> {
  if (!agentId) {
    return { engine: "none", agent: null };
  }
  
  let agent: any = null;
  
  try {
    const [result] = await db.select({
      id: agents.id,
      name: agents.name,
      language: agents.language,
      elevenLabsAgentId: agents.elevenLabsAgentId,
      elevenLabsCredentialId: agents.elevenLabsCredentialId,
      systemPrompt: agents.systemPrompt,
      openaiVoice: agents.openaiVoice,
      knowledgeBaseIds: agents.knowledgeBaseIds,
      userId: agents.userId,
      detectLanguageEnabled: agents.detectLanguageEnabled,
    }).from(agents).where(eq(agents.id, agentId));
    agent = result;
  } catch (err: any) {
    if (err?.code === "42703") {
      console.warn(`[Widget] Column missing in agents table, using minimal query: ${err.message}`);
      const [result] = await db.select({
        id: agents.id,
        name: agents.name,
        language: agents.language,
        elevenLabsAgentId: agents.elevenLabsAgentId,
        elevenLabsCredentialId: agents.elevenLabsCredentialId,
        systemPrompt: agents.systemPrompt,
        openaiVoice: agents.openaiVoice,
        knowledgeBaseIds: agents.knowledgeBaseIds,
        userId: agents.userId,
      }).from(agents).where(eq(agents.id, agentId));
      agent = result;
    } else {
      throw err;
    }
  }
  
  if (!agent) {
    return { engine: "none", agent: null };
  }
  
  // If agent has elevenLabsAgentId, it's an ElevenLabs agent
  if (agent.elevenLabsAgentId) {
    return { engine: "elevenlabs", agent };
  }
  
  // Otherwise it's configured for OpenAI
  return { engine: "openai", agent };
}

router.get("/widget/config/:token", async (req: Request, res: Response) => {
  try {
    const widget = await widgetService.getWidgetByToken(req.params.token);
    
    if (!widget) {
      return res.status(404).json({ error: "Widget not found" });
    }
    
    const origin = req.headers.origin || req.headers.referer || "";
    let domain = "";
    try {
      const url = new URL(origin);
      domain = url.hostname;
    } catch {
      domain = origin.replace(/^https?:\/\//, "").split("/")[0];
    }
    
    // validateDomain already returns true when the widget has no allowedDomains configured —
    // gating this call on `domain &&` meant a request with no Origin/Referer header (trivial to
    // produce with curl) skipped the check entirely even when a real allowlist was configured.
    if (!widgetService.validateDomain(widget, domain)) {
      return res.status(403).json({ error: "Domain not allowed" });
    }
    
    const businessHours = widgetService.checkBusinessHours(widget);
    const creditCheck = await widgetService.checkUserCredits(widget.userId, 1);
    const concurrentCheck = await widgetService.checkConcurrentCallLimit(widget.id);
    
    const appNameSetting = await storage.getGlobalSetting("app_name");
    const platformName = (appNameSetting?.value as string) || "";
    
    // Determine engine type and availability
    const { engine, agent } = await getAgentEngineType(widget.agentId);
    let engineAvailable = true;
    let unavailableReason: string | null = null;
    let resolvedCredentialId: string | null = null;
    let resolvedCredentialName: string | null = null;
    
    console.log(`[Widget Config] Widget ${widget.name} - Engine: ${engine}, Agent: ${agent?.name || "none"}, AgentId: ${widget.agentId}`);
    
    if (engine === "none") {
      // No agent configured - check if OpenAI is available as fallback
      engineAvailable = await isOpenAIRealtimeAvailable();
      console.log(`[Widget Config] No agent - OpenAI available: ${engineAvailable}`);
      if (!engineAvailable) {
        unavailableReason = "engine_unavailable";
      }
    } else if (engine === "openai") {
      // OpenAI agent - check if OpenAI Realtime is available
      engineAvailable = await isOpenAIRealtimeAvailable();
      console.log(`[Widget Config] OpenAI engine - available: ${engineAvailable}`);
      if (!engineAvailable) {
        unavailableReason = "engine_disabled";
      }
    } else if (engine === "elevenlabs") {
      // ElevenLabs agent - check if we have valid credentials
      // Use transaction for atomic credential reassignment to prevent race conditions
      const result = await db.transaction(async (tx) => {
        let credentialIdToUse: string | null = null;
        let available = true;
        let credentialName: string | null = null;
        
        // Reload agent inside transaction to get current state and prevent races
        const [currentAgent] = await tx.select({
          id: agents.id,
          name: agents.name,
          elevenLabsCredentialId: agents.elevenLabsCredentialId,
        })
          .from(agents)
          .where(eq(agents.id, agent.id))
          .limit(1);
        
        if (!currentAgent) {
          return { credentialIdToUse: null, credentialName: null, available: false };
        }
        
        if (currentAgent.elevenLabsCredentialId) {
          const credential = await ElevenLabsPoolService.getCredentialById(currentAgent.elevenLabsCredentialId);
          if (credential && credential.isActive) {
            credentialIdToUse = credential.id;
            credentialName = credential.name;
            console.log(`[Widget Config] ElevenLabs with assigned credential ${currentAgent.elevenLabsCredentialId} - available: true`);
          } else {
            // Assigned credential is inactive/missing - try fallback to any active credential
            console.log(`[Widget Config] ElevenLabs assigned credential ${currentAgent.elevenLabsCredentialId} is inactive/missing, trying fallback...`);
            // Use locking method to prevent race conditions in credential selection
            const fallbackCredential = await ElevenLabsPoolService.getLeastLoadedCredentialWithLock(tx);
            if (fallbackCredential) {
              const oldCredentialId = currentAgent.elevenLabsCredentialId;
              credentialIdToUse = fallbackCredential.id;
              credentialName = fallbackCredential.name;
              console.log(`[Widget Config] ElevenLabs using fallback credential ${fallbackCredential.id} (${fallbackCredential.name}) - available: true`);
              
              // All updates within transaction for atomicity
              // 1. Update the agent to use this active credential (with returning to check if updated)
              const updateResult = await tx.update(agents)
                .set({ elevenLabsCredentialId: fallbackCredential.id })
                .where(and(
                  eq(agents.id, currentAgent.id),
                  eq(agents.elevenLabsCredentialId, oldCredentialId) // Only update if credential hasn't changed
                ))
                .returning({ id: agents.id });
              
              // Only adjust counters if the update actually modified the agent
              if (updateResult.length > 0) {
                // 2. Increment new credential count
                await tx.update(elevenLabsCredentials)
                  .set({ 
                    totalAssignedAgents: sql`${elevenLabsCredentials.totalAssignedAgents} + 1`,
                    updatedAt: new Date() 
                  })
                  .where(eq(elevenLabsCredentials.id, fallbackCredential.id));
                
                // 3. Decrement old credential count (if different)
                if (oldCredentialId && oldCredentialId !== fallbackCredential.id) {
                  await tx.update(elevenLabsCredentials)
                    .set({ 
                      totalAssignedAgents: sql`GREATEST(0, ${elevenLabsCredentials.totalAssignedAgents} - 1)`,
                      updatedAt: new Date() 
                    })
                    .where(eq(elevenLabsCredentials.id, oldCredentialId));
                }
                console.log(`[Widget Config] Updated agent ${currentAgent.name} to use fallback credential ${fallbackCredential.name}`);
              } else {
                // Concurrent request already reassigned - re-read agent to get actual credential
                console.log(`[Widget Config] Agent ${currentAgent.name} already reassigned by concurrent request, re-reading...`);
                const [updatedAgent] = await tx.select({
                  id: agents.id,
                  elevenLabsCredentialId: agents.elevenLabsCredentialId,
                })
                  .from(agents)
                  .where(eq(agents.id, currentAgent.id))
                  .limit(1);
                
                if (updatedAgent?.elevenLabsCredentialId) {
                  const actualCredential = await ElevenLabsPoolService.getCredentialById(updatedAgent.elevenLabsCredentialId);
                  if (actualCredential && actualCredential.isActive) {
                    credentialIdToUse = actualCredential.id;
                    credentialName = actualCredential.name;
                    console.log(`[Widget Config] Using actual assigned credential: ${actualCredential.name}`);
                  } else {
                    available = false;
                    console.log(`[Widget Config] Actual assigned credential is inactive`);
                  }
                } else {
                  available = false;
                  console.log(`[Widget Config] Agent has no credential after race`);
                }
              }
            } else {
              available = false;
              console.log(`[Widget Config] ElevenLabs no fallback credential available - available: false`);
            }
          }
        } else {
          // No assigned credential - try to get any available credential and assign it
          // Use locking method to prevent race conditions in credential selection
          const credential = await ElevenLabsPoolService.getLeastLoadedCredentialWithLock(tx);
          if (credential) {
            credentialIdToUse = credential.id;
            credentialName = credential.name;
            // All updates within transaction for atomicity
            const updateResult = await tx.update(agents)
              .set({ elevenLabsCredentialId: credential.id })
              .where(and(
                eq(agents.id, currentAgent.id),
                sql`${agents.elevenLabsCredentialId} IS NULL` // Only update if still unassigned
              ))
              .returning({ id: agents.id });
            
            // Only increment counter if the update actually modified the agent
            if (updateResult.length > 0) {
              await tx.update(elevenLabsCredentials)
                .set({ 
                  totalAssignedAgents: sql`${elevenLabsCredentials.totalAssignedAgents} + 1`,
                  updatedAt: new Date() 
                })
                .where(eq(elevenLabsCredentials.id, credential.id));
              console.log(`[Widget Config] Assigned agent ${currentAgent.name} to credential ${credential.name}`);
            } else {
              // Concurrent request already assigned - re-read agent to get actual credential
              console.log(`[Widget Config] Agent ${currentAgent.name} already assigned by concurrent request, re-reading...`);
              const [updatedAgent] = await tx.select({
                id: agents.id,
                elevenLabsCredentialId: agents.elevenLabsCredentialId,
              })
                .from(agents)
                .where(eq(agents.id, currentAgent.id))
                .limit(1);
              
              if (updatedAgent?.elevenLabsCredentialId) {
                const actualCredential = await ElevenLabsPoolService.getCredentialById(updatedAgent.elevenLabsCredentialId);
                if (actualCredential && actualCredential.isActive) {
                  credentialIdToUse = actualCredential.id;
                  credentialName = actualCredential.name;
                  console.log(`[Widget Config] Using actual assigned credential: ${actualCredential.name}`);
                } else {
                  available = false;
                  console.log(`[Widget Config] Actual assigned credential is inactive`);
                }
              } else {
                available = false;
                console.log(`[Widget Config] Agent has no credential after race`);
              }
            }
          } else {
            available = false;
          }
          console.log(`[Widget Config] ElevenLabs with pool credential - available: ${available}`);
        }
        
        return { credentialIdToUse, credentialName, available };
      });
      
      engineAvailable = result.available;
      resolvedCredentialId = result.credentialIdToUse;
      resolvedCredentialName = result.credentialName;
      if (!engineAvailable) {
        unavailableReason = "engine_unavailable";
      }
    }
    
    const isAvailable = widget.status === "active" && 
                        businessHours.isOpen && 
                        creditCheck.hasCredits && 
                        concurrentCheck.allowed &&
                        engineAvailable;
    
    console.log(`[Widget Config] Availability check - status: ${widget.status}, businessOpen: ${businessHours.isOpen}, hasCredits: ${creditCheck.hasCredits}, concurrent: ${concurrentCheck.allowed}, engine: ${engineAvailable} => isAvailable: ${isAvailable}`);
    
    if (widget.status !== "active") {
      unavailableReason = "engine_disabled";
    } else if (!businessHours.isOpen) {
      unavailableReason = "outside_hours";
    } else if (!creditCheck.hasCredits) {
      unavailableReason = "no_credits";
    } else if (!concurrentCheck.allowed) {
      unavailableReason = "busy";
    }
    
    // Get agent-specific supported languages (filters based on agent's language config)
    const finalEngine = engine === "none" ? "openai" : engine;
    const supportedLanguages = getAgentSupportedLanguages(agent, engine);
    
    res.json({
      name: widget.brandName || widget.name,
      brandName: widget.brandName,
      buttonLabel: widget.buttonLabel,
      platformName,
      iconUrl: widget.iconUrl,
      iconPath: (widget as any).iconPath,
      primaryColor: widget.primaryColor,
      accentColor: widget.accentColor,
      backgroundColor: widget.backgroundColor,
      textColor: widget.textColor,
      welcomeMessage: widget.welcomeMessage,
      launcherText: widget.launcherText,
      offlineMessage: widget.offlineMessage,
      lowCreditsMessage: widget.lowCreditsMessage,
      maxCallDuration: widget.maxCallDuration,
      requireTermsAcceptance: widget.requireTermsAcceptance,
      isAvailable,
      unavailableReason,
      engine: finalEngine,
      supportedLanguages,
      credentialId: resolvedCredentialId,
      credentialName: resolvedCredentialName,
    });
  } catch (error) {
    console.error("Error fetching widget config:", error);
    res.status(500).json({ error: "Failed to fetch widget config" });
  }
});

router.post("/widget/session/start", async (req: Request, res: Response) => {
  try {
    const { embedToken, visitorDomain } = req.body;
    
    if (!embedToken) {
      return res.status(400).json({ error: "Embed token required" });
    }
    
    const widget = await widgetService.getWidgetByToken(embedToken);
    if (!widget) {
      return res.status(404).json({ error: "Widget not found" });
    }
    
    if (widget.status !== "active") {
      return res.status(403).json({ error: "Widget is not active" });
    }

    // Enforce against the actual request Origin/Referer, not the client-supplied
    // visitorDomain body field — trusting a value the caller sets themselves lets anyone
    // POST { visitorDomain: "an-allowed-domain.com" } from any script/server and bypass the
    // allowlist entirely. visitorDomain is still stored below, for display/analytics only.
    const originHeader = req.headers.origin || req.headers.referer || "";
    let requestDomain = "";
    try {
      requestDomain = new URL(originHeader).hostname;
    } catch {
      requestDomain = originHeader.replace(/^https?:\/\//, "").split("/")[0];
    }
    if (!widgetService.validateDomain(widget, requestDomain)) {
      return res.status(403).json({ error: "Domain not allowed" });
    }

    const businessHours = widgetService.checkBusinessHours(widget);
    if (!businessHours.isOpen) {
      return res.status(403).json({ error: "Outside business hours", message: widget.offlineMessage });
    }
    
    const creditCheck = await widgetService.checkUserCredits(widget.userId, 1);
    if (!creditCheck.hasCredits) {
      return res.status(403).json({ error: "Insufficient credits", message: widget.lowCreditsMessage });
    }
    
    const concurrentCheck = await widgetService.checkConcurrentCallLimit(widget.id);
    if (!concurrentCheck.allowed) {
      return res.status(429).json({ error: "Too many concurrent calls", message: "Please try again in a moment" });
    }
    
    // Key the owner-configured cooldown (and the IP we store for their forensics) on the
    // proxy-resolved client address. The raw X-Forwarded-For header is only appended to by
    // nginx, so its leftmost element is whatever the caller typed — a fresh fake per request
    // meant getLastSessionByIp never found a prior session and the cooldown never applied.
    // req.ip honours the app's `trust proxy` hop count, which is the same value the widget
    // rate limiter already keys on.
    const visitorIp = req.ip || req.socket.remoteAddress || "";
    const cleanedIp = visitorIp.trim();
    
    // Check cooldown period for this IP
    const cooldownCheck = await widgetService.checkCooldown(widget.id, cleanedIp);
    if (!cooldownCheck.allowed) {
      const remainingMinutes = Math.ceil(cooldownCheck.remainingSeconds / 60);
      return res.status(429).json({ 
        error: "Cooldown period active", 
        message: `Please wait ${remainingMinutes} minute${remainingMinutes > 1 ? "s" : ""} before starting another call`,
        remainingSeconds: cooldownCheck.remainingSeconds
      });
    }
    
    // Determine engine type
    const { engine } = await getAgentEngineType(widget.agentId);
    
    const sessionToken = `ws_${nanoid(32)}`;

    // Re-check the concurrent-call limit and insert the session atomically under an
    // advisory lock keyed on the widget: the earlier checkConcurrentCallLimit() call is a
    // fast-fail UX check only — two requests passing it before either inserts would both
    // proceed and exceed maxConcurrentCalls without this lock serializing them.
    const session = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${widget.id}))`);

      const [{ count }] = await tx.execute<{ count: number }>(sql`
        SELECT COUNT(*)::int as count FROM widget_call_sessions
        WHERE widget_id = ${widget.id} AND status IN ('active', 'pending', 'connecting')
      `).then(r => r.rows as { count: number }[]);

      if (count >= widget.maxConcurrentCalls) {
        return null;
      }

      const [created] = await tx.insert(widgetCallSessions).values({
        widgetId: widget.id,
        userId: widget.userId,
        sessionToken,
        visitorIp: cleanedIp,
        visitorDomain: visitorDomain || null,
        status: "pending",
      }).returning();

      return created;
    });

    if (!session) {
      return res.status(429).json({ error: "Too many concurrent calls", message: "Please try again in a moment" });
    }
    
    res.json({
      sessionId: session.id,
      sessionToken,
      maxDuration: widget.maxCallDuration,
      engine: engine === "none" ? "openai" : engine,
    });
  } catch (error) {
    console.error("Error starting widget session:", error);
    res.status(500).json({ error: "Failed to start session" });
  }
});

router.post("/widget/session/:sessionId/connect", async (req: Request, res: Response) => {
  try {
    const { sessionToken } = req.body;
    const session = await widgetStorage.getSessionById(req.params.sessionId);
    
    if (!session || !timingSafeTokenEqual(session.sessionToken, sessionToken)) {
      return res.status(404).json({ error: "Session not found" });
    }
    
    if (session.status !== "pending") {
      return res.status(400).json({ error: "Session already started" });
    }
    
    await widgetStorage.updateSession(session.id, {
      status: "connecting",
      startedAt: new Date(),
    });
    
    const widget = await widgetStorage.getWidgetById(session.widgetId);
    if (!widget) {
      return res.status(404).json({ error: "Widget not found" });
    }
    
    // Determine engine type
    const { engine } = await getAgentEngineType(widget.agentId);
    
    res.json({
      success: true,
      widgetId: widget.id,
      agentId: widget.agentId,
      agentType: widget.agentType,
      engine: engine === "none" ? "openai" : engine,
    });
  } catch (error) {
    console.error("Error connecting session:", error);
    res.status(500).json({ error: "Failed to connect session" });
  }
});

router.post("/widget/session/:sessionId/end", async (req: Request, res: Response) => {
  try {
    const { sessionToken, duration, transcript, sentiment, conversationId } = req.body;
    const session = await widgetStorage.getSessionById(req.params.sessionId);
    
    if (!session || !timingSafeTokenEqual(session.sessionToken, sessionToken)) {
      return res.status(404).json({ error: "Session not found" });
    }
    
    // Check if session is already completed (idempotency check)
    if (session.status === "completed") {
      console.log(`[Widget] Session ${session.id} already completed, skipping duplicate end request`);
      return res.json({ success: true, alreadyEnded: true });
    }
    
    // Everything else in this body is anonymous, unvalidated input. The global body limit is
    // 2MB, and the transcript is both persisted and fed to an awaited gpt-4o-mini call on the
    // platform's pooled OpenAI key — an unbounded string is a direct way to burn that quota and
    // hold the request open, so cap what we store and cap the model input harder still.
    const safeTranscript = typeof transcript === "string" && transcript.trim().length > 0
      ? transcript.slice(0, 50000)
      : null;
    const safeSentiment = typeof sentiment === "string" && sentiment.trim().length > 0
      ? sentiment.trim().slice(0, 50)
      : null;
    // The conversation id is interpolated into an ElevenLabs API path below, so only accept the
    // opaque-id shape their API actually issues.
    const safeConversationId = typeof conversationId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(conversationId)
      ? conversationId
      : null;

    // Bill on server-observed wall-clock elapsed time, not the anonymous caller's
    // self-reported duration — the /end request body is fully client-controlled, so trusting
    // `duration` let a visitor complete a real N-minute call then report `duration: 0` (or
    // any smaller number) to make the widget owner's account get under-billed for it.
    const durationSeconds = session.startedAt
      ? Math.max(0, Math.floor((Date.now() - new Date(session.startedAt).getTime()) / 1000))
      : (typeof duration === "number" && duration > 0 ? duration : 0);
    const durationMinutes = Math.ceil(durationSeconds / 60);
    const creditsUsed = durationMinutes;
    
    // Use atomic update with returning to handle race conditions
    // Only proceed if we successfully transition from non-completed to completed
    const updateResult = await db.execute(sql`
      UPDATE widget_call_sessions 
      SET status = 'completed', 
          duration = ${durationSeconds}, 
          credits_used = ${creditsUsed}, 
          transcript = ${safeTranscript},
          sentiment = ${safeSentiment},
          ended_at = NOW()
      WHERE id = ${session.id} AND status != 'completed'
      RETURNING id
    `);
    
    // If no rows updated, another request already completed the session
    if (!updateResult.rows || updateResult.rows.length === 0) {
      console.log(`[Widget] Session ${session.id} was completed by concurrent request, skipping`);
      return res.json({ success: true, alreadyEnded: true });
    }
    
    const widget = await widgetStorage.getWidgetById(session.widgetId);
    if (widget && creditsUsed > 0) {
      // Use INSERT ... ON CONFLICT DO NOTHING for idempotent credit transaction
      // The partial unique index has WHERE (reference IS NOT NULL), so we use column syntax
      const insertResult = await db.execute(sql`
        INSERT INTO credit_transactions (id, user_id, type, amount, description, reference, widget_id, created_at)
        VALUES (gen_random_uuid(), ${session.userId}, 'widget_call', ${-creditsUsed}, 
                ${`Widget call: ${  widget.name}`}, ${session.id}, ${widget.id}, NOW())
        ON CONFLICT (user_id, reference) WHERE reference IS NOT NULL DO NOTHING
        RETURNING id
      `);
      
      // Only deduct credits if we successfully inserted the transaction
      if (insertResult.rows && insertResult.rows.length > 0) {
        await db.update(users)
          .set({ credits: sql`GREATEST(${users.credits} - ${creditsUsed}, 0)` })
          .where(eq(users.id, session.userId));
      } else {
        console.log(`[Widget] Credit transaction already exists for session ${session.id}, skipping credit deduction`);
      }
      
      // Create call record with agent reference if available
      const { engine, agent } = await getAgentEngineType(widget.agentId);
      
      // Determine the engine type to know where recording comes from
      const actualEngine = engine === "none" ? "openai" : engine;
      
      // Generate AI insights if transcript is available (especially for OpenAI widget calls)
      let aiSummary: string | null = null;
      let classification: string | null = null;
      let analyzedSentiment: string | null = safeSentiment;

      if (safeTranscript) {
        try {
          console.log(`[Widget] Generating AI insights for session ${session.id}`);
          
          // Get OpenAI API key from database (env var fallback is handled by service)
          let openaiApiKey: string | undefined;
          try {
            const [anyCredential] = await db
              .select()
              .from(openaiCredentials)
              .where(eq(openaiCredentials.isActive, true))
              .limit(1);
            if (anyCredential?.apiKey) {
              openaiApiKey = anyCredential.apiKey;
            }
          } catch (credError) {
            console.warn("[Widget] Could not fetch OpenAI credential from database:", credError);
          }
          
          const insights = await CallInsightsService.analyzeTranscript(
            safeTranscript.slice(0, 12000),
            {
              callId: session.id,
              agentName: agent?.name || widget.name,
              duration: durationSeconds,
            },
            openaiApiKey
          );
          
          if (insights) {
            aiSummary = insights.aiSummary;
            classification = insights.classification;
            analyzedSentiment = insights.sentiment;
            console.log(`[Widget] AI insights generated: classification=${classification}, sentiment=${analyzedSentiment}`);
          }
        } catch (insightError) {
          console.error("[Widget] Failed to generate AI insights:", insightError);
        }
      }
      
      // Check if call record already exists for this session (additional idempotency)
      const existingCall = await db.execute(
        sql`SELECT id FROM calls WHERE metadata->>'sessionId' = ${session.id} LIMIT 1`
      );
      
      if (!existingCall.rows || existingCall.rows.length === 0) {
        await db.insert(calls).values({
          userId: session.userId,
          widgetId: widget.id,
          status: "completed",
          callDirection: "incoming",
          duration: durationSeconds,
          transcript: safeTranscript,
          sentiment: analyzedSentiment,
          aiSummary: aiSummary,
          classification: classification,
          startedAt: session.startedAt,
          endedAt: new Date(),
          // Set elevenLabsConversationId for ElevenLabs calls so RecordingService can fetch recordings
          elevenLabsConversationId: actualEngine === "elevenlabs" ? safeConversationId : null,
          metadata: {
            source: "widget",
            engine: actualEngine,
            sessionId: session.id,
            conversationId: safeConversationId,
            agentId: widget.agentId || null,
            widgetName: widget.name || null,
          },
        });
        
        await widgetStorage.incrementWidgetStats(widget.id, durationMinutes);
      } else {
        console.log(`[Widget] Call record already exists for session ${session.id}, skipping`);
      }
      
      if (actualEngine === "elevenlabs" && safeConversationId && !safeTranscript) {
        setImmediate(() => {
          setTimeout(async () => {
            try {
              console.log(`[Widget] Fetching ElevenLabs conversation details for session ${session.id} (conversationId: ${safeConversationId})`);
              
              let credential = null;
              if (agent?.elevenLabsCredentialId) {
                credential = await ElevenLabsPoolService.getCredentialById(agent.elevenLabsCredentialId);
              }
              if (!credential) {
                credential = await ElevenLabsPoolService.getLeastLoadedCredential();
              }
              if (!credential) {
                console.warn(`[Widget] No ElevenLabs credential available to fetch conversation details`);
                return;
              }
              
              const elService = new ElevenLabsService(credential.apiKey);
              const conversationDetails = await elService.getConversationDetails(safeConversationId);

              // The client supplies conversationId itself with nothing server-side to check it
              // against (widget_call_sessions has no stored conversation-id column) — without
              // this check, a visitor supplying an arbitrary/guessed conversation ID belonging
              // to a different agent (potentially a different tenant on the same pooled
              // credential) would have that conversation's transcript/summary written into
              // this call record.
              if (agent?.elevenLabsAgentId && conversationDetails.agent_id !== agent.elevenLabsAgentId) {
                console.warn(`[Widget] Conversation ${safeConversationId} belongs to agent ${conversationDetails.agent_id}, not this widget's agent ${agent.elevenLabsAgentId} — refusing to attach it to session ${session.id}`);
                return;
              }

              const transcriptText = conversationDetails.transcript?.map((entry: any) =>
                `${entry.role.toUpperCase()} (${entry.time_in_call_secs}s): ${entry.message}`
              ).join("\n") || "";
              
              const elAiSummary = typeof conversationDetails.analysis === "string"
                ? conversationDetails.analysis
                : (conversationDetails.analysis?.transcript_summary || conversationDetails.analysis?.summary || null);
              
              if (transcriptText || elAiSummary || conversationDetails.call_duration_secs) {
                await db.execute(sql`
                  UPDATE calls
                  SET transcript = COALESCE(NULLIF(transcript, ''), ${transcriptText || null}),
                      ai_summary = COALESCE(ai_summary, ${elAiSummary || null}),
                      duration = COALESCE(duration, ${conversationDetails.call_duration_secs || null})
                  WHERE elevenlabs_conversation_id = ${safeConversationId}
                `);
                console.log(`[Widget] Updated call record with ElevenLabs transcript/summary for session ${session.id}`);
              } else {
                console.log(`[Widget] No transcript/summary available from ElevenLabs yet for session ${session.id}`);
              }
            } catch (fetchError: any) {
              console.warn(`[Widget] Failed to fetch ElevenLabs conversation details (non-fatal):`, fetchError?.message || fetchError);
            }
          }, 5000);
        });
      }
    }
    
    res.json({ success: true, creditsUsed });
  } catch (error) {
    console.error("Error ending session:", error);
    res.status(500).json({ error: "Failed to end session" });
  }
});

router.post("/widget/session/:sessionId/heartbeat", async (req: Request, res: Response) => {
  try {
    const { sessionToken } = req.body;
    const session = await widgetStorage.getSessionById(req.params.sessionId);
    
    if (!session || !timingSafeTokenEqual(session.sessionToken, sessionToken)) {
      return res.status(404).json({ error: "Session not found" });
    }
    
    if (session.status === "pending") {
      await widgetStorage.updateSession(session.id, { status: "active" });
    }
    
    const widget = await widgetStorage.getWidgetById(session.widgetId);
    if (!widget) {
      return res.status(404).json({ error: "Widget not found" });
    }
    
    const creditCheck = await widgetService.checkUserCredits(widget.userId, 1);
    
    res.json({
      continue: creditCheck.hasCredits,
      remainingCredits: creditCheck.credits,
    });
  } catch (error) {
    console.error("Error processing heartbeat:", error);
    res.status(500).json({ error: "Failed to process heartbeat" });
  }
});

router.post("/widget/session/:sessionId/ephemeral-token", async (req: Request, res: Response) => {
  // Set once the row has been flipped out of the claimable set; any exit from this handler that
  // did not hand a provider credential to the caller must release it again.
  let claimedSessionId: string | null = null;
  try {
    const { sessionToken } = req.body;
    const session = await widgetStorage.getSessionById(req.params.sessionId);
    
    if (!session || !timingSafeTokenEqual(session.sessionToken, sessionToken)) {
      return res.status(404).json({ error: "Session not found" });
    }
    
    if (session.status !== "pending" && session.status !== "active" && session.status !== "connecting") {
      return res.status(400).json({ error: "Session expired or completed" });
    }
    
    const widget = await widgetStorage.getWidgetById(session.widgetId);
    if (!widget) {
      return res.status(404).json({ error: "Widget not found" });
    }

    // Minting spends the platform's pooled provider credits, so re-run the same gates
    // /session/start applies. Holding an old session row must not let a caller keep drawing
    // credentials after the owner paused the widget, closed for the day, or ran out of credits.
    if (widget.status !== "active") {
      return res.status(403).json({ error: "Widget is not active" });
    }

    const businessHours = widgetService.checkBusinessHours(widget);
    if (!businessHours.isOpen) {
      return res.status(403).json({ error: "Outside business hours", message: widget.offlineMessage });
    }

    const creditCheck = await widgetService.checkUserCredits(widget.userId, 1);
    if (!creditCheck.hasCredits) {
      return res.status(403).json({ error: "Insufficient credits", message: widget.lowCreditsMessage });
    }

    // Determine engine type based on agent configuration
    const { engine, agent } = await getAgentEngineType(widget.agentId);
    
    // ========== ELEVENLABS PATH ==========
    if (engine === "elevenlabs" && agent?.elevenLabsAgentId) {
      console.log(`[Widget] Using ElevenLabs engine for agent ${agent.name} (${agent.elevenLabsAgentId})`);
      
      // Get ElevenLabs credential
      let credential = null;
      if (agent.elevenLabsCredentialId) {
        credential = await ElevenLabsPoolService.getCredentialById(agent.elevenLabsCredentialId);
      }
      if (!credential) {
        credential = await ElevenLabsPoolService.getLeastLoadedCredential();
      }
      
      if (!credential) {
        return res.status(503).json({ error: "ElevenLabs service unavailable. Please try again later." });
      }
      
      // Claim the session before the signed URL is issued — see claimSessionForCredential.
      if (!await claimSessionForCredential(session.id)) {
        return res.status(409).json({ error: "Session already started or expired" });
      }
      claimedSessionId = session.id;

      // Create ElevenLabs service with the credential
      const elevenLabsService = new ElevenLabsService(credential.apiKey);

      try {
        // Get signed URL for WebSocket connection
        const wsAuth = await elevenLabsService.getConversationWebSocketAuth(agent.elevenLabsAgentId);
        
        if (!wsAuth.signed_url) {
          throw new Error("Failed to get signed URL from ElevenLabs");
        }
        
        console.log(`[Widget] ElevenLabs signed URL obtained for agent ${agent.elevenLabsAgentId}`);
        
        await markSessionStarted(session.id);
        claimedSessionId = null;

        // Return ElevenLabs response format
        res.json({
          engine: "elevenlabs",
          signed_url: wsAuth.signed_url,
          agent_id: agent.elevenLabsAgentId,
          maxDuration: widget.maxCallDuration,
          appointmentBookingEnabled: (agent as any).appointmentBookingEnabled || (widget as any).appointmentBookingEnabled || false,
        });
        
      } catch (elevenLabsError: any) {
        console.error("[Widget] ElevenLabs signed URL error:", elevenLabsError);
        await releaseSessionClaim(session.id);
        claimedSessionId = null;
        return res.status(500).json({ error: "Failed to connect to ElevenLabs. Please try again." });
      }
      
      return;
    }
    
    // ========== OPENAI PATH ==========
    console.log(`[Widget] Using OpenAI engine${agent ? ` for agent ${agent.name}` : " (no agent)"}`);
    
    const credential = await OpenAIPoolService.getAvailableCredential();
    if (!credential) {
      return res.status(503).json({ error: "AI service unavailable. Please try again later." });
    }
    
    let systemPrompt = widget.welcomeMessage || "Hello! How can I help you today?";
    let voice = "alloy";
    let agentAppointmentBookingEnabled = false;
    let knowledgeBaseIds: string[] = [];
    
    if (agent) {
      systemPrompt = agent.systemPrompt || systemPrompt;
      voice = agent.openaiVoice || voice;
      agentAppointmentBookingEnabled = (agent as any).appointmentBookingEnabled || false;
      knowledgeBaseIds = agent.knowledgeBaseIds || [];
    }
    
    const appointmentEnabled = (widget as any).appointmentBookingEnabled || agentAppointmentBookingEnabled;
    const tools: any[] = [];
    
    if (appointmentEnabled) {
      tools.push({
        type: "function",
        name: "book_appointment",
        description: "Books an appointment for the caller. Call this when the user wants to schedule an appointment. Collect their name, phone number, email (optional), preferred date/time, and reason for the appointment.",
        parameters: {
          type: "object",
          properties: {
            customerName: {
              type: "string",
              description: "Full name of the person booking the appointment"
            },
            customerPhone: {
              type: "string",
              description: "Phone number to contact the customer"
            },
            customerEmail: {
              type: "string",
              description: "Email address (optional)"
            },
            appointmentDate: {
              type: "string",
              description: "Preferred date for the appointment in YYYY-MM-DD format"
            },
            appointmentTime: {
              type: "string",
              description: "Preferred time in HH:MM format (24-hour)"
            },
            notes: {
              type: "string",
              description: "Reason for appointment or additional notes"
            }
          },
          required: ["customerName", "customerPhone", "appointmentDate", "appointmentTime"]
        }
      });
      
      systemPrompt += '\n\nIMPORTANT: You have the ability to book appointments. When a user expresses interest in booking an appointment, you MUST collect ALL of the following information before calling the book_appointment function:\n1. Their full name (ask: "May I have your full name please?")\n2. Their phone number (ask: "What phone number can we reach you at?")\n3. Their preferred date (ask: "What date works best for you?" - convert to YYYY-MM-DD format)\n4. Their preferred time (ask: "What time would you prefer?" - convert to HH:MM 24-hour format)\n5. Optionally their email and reason for the appointment\n\nDo NOT call the book_appointment function until you have confirmed all required details (name, phone, date, time). Once you have all the information, call the book_appointment function to complete the booking and confirm the appointment details with the caller.';
    }
    
    // Add knowledge base lookup tool if agent has knowledge bases
    if (knowledgeBaseIds.length > 0) {
      tools.push({
        type: "function",
        name: "lookup_knowledge_base",
        description: "Search the knowledge base for relevant information to answer user questions. Use this when you need facts, policies, product details, or any information that might be stored.",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "The search query to find relevant information. Be specific and include key terms."
            }
          },
          required: ["query"]
        }
      });
    }
    
    const modelMapping: Record<string, string> = {
      "gpt-realtime-1.5": "gpt-realtime-1.5",
      "gpt-realtime": "gpt-realtime",
      "gpt-realtime-mini": "gpt-realtime-mini",
      "gpt-4o-realtime-preview": "gpt-realtime",
      "gpt-4o-mini-realtime-preview": "gpt-realtime-mini",
      "gpt-4o-realtime": "gpt-realtime",
      "gpt-4o-mini-realtime": "gpt-realtime-mini",
      "gpt-4o-realtime-preview-2024-12-17": "gpt-realtime",
      "gpt-4o-mini-realtime-preview-2024-12-17": "gpt-realtime-mini",
    };
    const rawModel = (agent as any).openaiModel || "gpt-realtime";
    const openaiModel = modelMapping[rawModel] || rawModel;
    
    // OpenAI retired POST /v1/realtime/sessions (it answers "Invalid URL"), so everything is
    // minted through the GA endpoint below. GA takes this one session shape and accepts the
    // older -preview model ids too, so the previous preview-vs-GA branch is gone.
    const sessionConfig: any = {
      type: "realtime",
      model: openaiModel,
      instructions: systemPrompt,
      audio: {
        input: {
          format: { type: "audio/pcm", rate: 24000 },
          transcription: { model: "whisper-1" },
          turn_detection: {
            type: "server_vad",
            threshold: 0.5,
            prefix_padding_ms: 300,
            silence_duration_ms: 500,
          },
        },
        output: {
          format: { type: "audio/pcm", rate: 24000 },
          voice,
        },
      },
    };

    if (tools.length > 0) {
      sessionConfig.tools = tools;
    }
    
    // Claim the session before the ephemeral key is issued — see claimSessionForCredential.
    if (!await claimSessionForCredential(session.id)) {
      return res.status(409).json({ error: "Session already started or expired" });
    }
    claimedSessionId = session.id;

    const ephemeralResponse = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${credential.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ session: sessionConfig }),
    });
    
    if (!ephemeralResponse.ok) {
      const errorData = await ephemeralResponse.text();
      console.error("[Widget] OpenAI Realtime API Error:", {
        status: ephemeralResponse.status,
        statusText: ephemeralResponse.statusText,
        body: errorData,
        credentialId: credential.id,
        model: openaiModel
      });
      
      let userMessage = "Failed to initialize AI session";
      try {
        const parsed = JSON.parse(errorData);
        if (parsed.error?.message) {
          if (parsed.error.message.includes("does not exist") || parsed.error.message.includes("not found")) {
            userMessage = "OpenAI Realtime API access not available. Please check your API key permissions.";
          } else if (parsed.error.message.includes("quota") || parsed.error.message.includes("rate")) {
            userMessage = "AI service is temporarily busy. Please try again in a moment.";
          } else if (parsed.error.message.includes("invalid") || parsed.error.message.includes("unauthorized")) {
            userMessage = "AI service authentication failed. Please contact support.";
          }
        }
      } catch (e) {}

      await releaseSessionClaim(session.id);
      claimedSessionId = null;
      return res.status(500).json({ error: userMessage });
    }

    const gaToken = await ephemeralResponse.json();
    // GA answers { value, expires_at, session }; the widget client reads client_secret.value,
    // which is what the retired endpoint returned. Keep handing it that shape.
    const tokenData = {
      client_secret: gaToken?.client_secret ?? { value: gaToken?.value, expires_at: gaToken?.expires_at },
    };
    if (!tokenData.client_secret?.value) {
      console.error("[Widget] OpenAI returned no client secret:", JSON.stringify(gaToken).slice(0, 300));
      return res.status(502).json({ error: "AI service returned an unusable session token." });
    }

    await markSessionStarted(session.id);
    claimedSessionId = null;

    res.json({
      engine: "openai",
      client_secret: tokenData.client_secret,
      model: openaiModel,
      maxDuration: widget.maxCallDuration,
      appointmentBookingEnabled: appointmentEnabled,
    });
  } catch (error) {
    console.error("Error getting ephemeral token:", error);
    if (claimedSessionId) {
      await releaseSessionClaim(claimedSessionId);
    }
    res.status(500).json({ error: "Failed to get ephemeral token" });
  }
});

router.post("/widget/session/:sessionId/book-appointment", async (req: Request, res: Response) => {
  try {
    const { sessionToken, customerName, customerPhone, customerEmail, appointmentDate, appointmentTime, notes } = req.body;
    const session = await widgetStorage.getSessionById(req.params.sessionId);
    
    if (!session || !timingSafeTokenEqual(session.sessionToken, sessionToken)) {
      return res.status(404).json({ error: "Session not found" });
    }
    
    const widget = await widgetStorage.getWidgetById(session.widgetId);
    if (!widget) {
      return res.status(404).json({ error: "Widget not found" });
    }

    // This endpoint writes straight into the owner's calendar, so it must only be reachable for
    // the lifetime of a live call. Without a status/age check a harvested session token stayed a
    // permanent, anonymous write channel long after the session was completed or swept.
    if (session.status !== "connecting" && session.status !== "active") {
      return res.status(403).json({ success: false, message: "Session is not active" });
    }
    const sessionAgeMs = session.createdAt ? Date.now() - new Date(session.createdAt).getTime() : Infinity;
    if (sessionAgeMs > ((widget.maxCallDuration || 300) + 300) * 1000) {
      return res.status(403).json({ success: false, message: "Session is not active" });
    }

    // The book_appointment tool is only exposed to the model when booking is switched on, but
    // nothing stopped a caller from hitting this route directly on a widget that has it off.
    let bookingEnabled = (widget as any).appointmentBookingEnabled === true;
    if (!bookingEnabled && widget.agentId) {
      try {
        const [bookingAgent] = await db
          .select({ enabled: agents.appointmentBookingEnabled })
          .from(agents)
          .where(eq(agents.id, widget.agentId))
          .limit(1);
        bookingEnabled = bookingAgent?.enabled === true;
      } catch (err: any) {
        // Older production DBs may not have the column yet - fall back to the widget flag
        if (err?.code !== "42703") throw err;
      }
    }
    if (!bookingEnabled) {
      return res.status(403).json({
        success: false,
        message: "Appointment booking is not enabled for this widget"
      });
    }

    if (!customerName || !customerPhone || !appointmentDate || !appointmentTime) {
      return res.status(400).json({
        success: false,
        message: "Missing required fields: customerName, customerPhone, appointmentDate, appointmentTime"
      });
    }

    // Everything below is attacker-controllable text on an unauthenticated route: bound it to
    // what the columns accept (contact_* are varchar(255)/varchar(50), notes is unbounded text)
    // so oversized values are rejected here instead of blowing up the insert or bloating rows.
    const trimmedString = (value: unknown, max: number): string | null =>
      typeof value === "string" && value.trim().length > 0 && value.trim().length <= max ? value.trim() : null;

    const contactName = trimmedString(customerName, 255);
    const contactPhone = trimmedString(customerPhone, 50);
    const contactEmail = customerEmail ? trimmedString(customerEmail, 255) : null;
    const contactNotes = notes ? trimmedString(notes, 2000) : null;

    if (!contactName || !contactPhone || (customerEmail && !contactEmail) || (notes && !contactNotes)) {
      return res.status(400).json({
        success: false,
        message: "One or more fields are empty or too long"
      });
    }

    // Only accept the exact YYYY-MM-DD / HH:MM shapes the tool asks for - anything else either
    // failed the Date parse below already or reached the date/time columns unvalidated.
    if (typeof appointmentDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(appointmentDate) ||
        typeof appointmentTime !== "string" || !/^\d{2}:\d{2}$/.test(appointmentTime)) {
      return res.status(400).json({
        success: false,
        message: "Invalid date or time format"
      });
    }

    const dateTimeString = `${appointmentDate}T${appointmentTime}:00`;
    const scheduledAt = new Date(dateTimeString);
    
    if (isNaN(scheduledAt.getTime())) {
      return res.status(400).json({ 
        success: false, 
        message: "Invalid date or time format" 
      });
    }
    
    if (scheduledAt < new Date()) {
      return res.status(400).json({
        success: false,
        message: "Cannot book appointments in the past"
      });
    }

    // Bound the horizon too: an unbounded future date is a free way to park rows in someone
    // else's calendar (and, with allowOverlapping off, to block slots) years out.
    const bookingHorizon = new Date();
    bookingHorizon.setFullYear(bookingHorizon.getFullYear() + 1);
    if (scheduledAt > bookingHorizon) {
      return res.status(400).json({
        success: false,
        message: "Cannot book appointments more than a year in advance"
      });
    }

    const [settings] = await db
      .select()
      .from(appointmentSettings)
      .where(eq(appointmentSettings.userId, widget.userId));
    
    // Derive the weekday from the caller-supplied calendar date directly (as UTC) rather than
    // round-tripping through a local Date, which would depend on the server process's own
    // timezone and could disagree with the date the customer actually picked.
    const [dowYear, dowMonth, dowDay] = appointmentDate.split("-").map(Number);
    const dayOfWeek = new Date(Date.UTC(dowYear, dowMonth - 1, dowDay))
      .toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })
      .toLowerCase() as keyof typeof settings.workingHours;
    
    if (settings?.workingHours) {
      const daySettings = settings.workingHours[dayOfWeek];
      if (daySettings && !daySettings.enabled) {
        return res.status(400).json({ 
          success: false, 
          message: `Appointments are not available on ${dayOfWeek}s` 
        });
      }
      
      if (daySettings && daySettings.enabled) {
        if (appointmentTime < daySettings.start || appointmentTime >= daySettings.end) {
          return res.status(400).json({ 
            success: false, 
            message: `Appointments are only available between ${daySettings.start} and ${daySettings.end}` 
          });
        }
      }
    }
    
    // AGT-03: the widget agent's booking permission (off / needs approval / autonomous, daily limit).
    if (widget.agentId) {
      const { voiceBookingGate } = await import("../../chat-tools/registry");
      const gated = await voiceBookingGate(widget.userId, widget.agentId, {
        name: contactName, phone: contactPhone, date: appointmentDate, time: String(appointmentTime), service: null, notes: contactNotes || null,
      });
      if (gated) return res.status(gated.success ? 202 : 403).json({ success: gated.success, pending: (gated as any).pending ?? false, message: gated.message });
    }

    const slotDuration = 30;
    // INB-10: only a free time — the staff calendar's busy times, other bookings and the hours rules.
    const calendarSlot = await checkSlot(widget.userId, { date: appointmentDate, time: String(appointmentTime).slice(0, 5), durationMin: slotDuration, phone: contactPhone });
    if (!calendarSlot.ok) return res.status(409).json({ success: false, message: calendarSlot.message, freeTimes: calendarSlot.alternatives });
    const slotEnd = new Date(scheduledAt.getTime() + slotDuration * 60000);
    const allowOverlapping = settings?.allowOverlapping || false;

    // Serialize concurrent booking attempts for the same user with a Postgres advisory lock,
    // then re-check for conflicts inside the same transaction as the insert. Without this, two
    // near-simultaneous requests for the same slot can both pass the conflict check before
    // either inserts, double-booking the slot.
    const appointment = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${widget.userId}))`);

      // One conversation books a handful of appointments at most. Counting inside the lock caps
      // how many rows a single session can inject into the owner's calendar even if the caller
      // drives this route directly instead of through the agent.
      const [{ count: bookedForSession }] = await tx.execute<{ count: number }>(sql`
        SELECT COUNT(*)::int as count FROM appointments WHERE metadata->>'sessionId' = ${session.id}
      `).then(r => r.rows as { count: number }[]);

      if (bookedForSession >= 5) {
        throw new Error("SESSION_BOOKING_LIMIT");
      }

      const existingAppointments = await tx
        .select()
        .from(appointments)
        .where(
          and(
            eq(appointments.userId, widget.userId),
            eq(appointments.status, "scheduled"),
            eq(appointments.appointmentDate, appointmentDate)
          )
        );

      const hasConflict = existingAppointments.some(apt => {
        const aptDateTime = new Date(`${apt.appointmentDate}T${apt.appointmentTime}`);
        const aptEnd = new Date(aptDateTime.getTime() + (apt.duration || 30) * 60000);
        return (scheduledAt < aptEnd && slotEnd > aptDateTime);
      });

      if (hasConflict && !allowOverlapping) {
        throw new Error("SLOT_CONFLICT");
      }

      const appointmentId = `appt_${crypto.randomUUID()}`;

      const [created] = await tx.insert(appointments).values({
        id: appointmentId,
        userId: widget.userId,
        contactName: contactName,
        contactPhone: contactPhone,
        contactEmail: contactEmail,
        appointmentDate: appointmentDate,
        appointmentTime: appointmentTime,
        duration: slotDuration,
        notes: contactNotes,
        status: "scheduled",
        metadata: {
          source: "widget",
          widgetId: widget.id,
          widgetName: widget.name,
          sessionId: session.id,
        },
      }).returning();
      return created;
    }).catch((err) => {
      if (err instanceof Error && err.message === "SLOT_CONFLICT") return null;
      if (err instanceof Error && err.message === "SESSION_BOOKING_LIMIT") return "limit" as const;
      throw err;
    });

    if (appointment === "limit") {
      return res.status(429).json({
        success: false,
        message: "Too many appointments have already been booked in this call."
      });
    }

    if (!appointment) {
      return res.status(400).json({
        success: false,
        message: "This time slot is not available. Please choose a different time."
      });
    }
    
    console.log(`[Widget] Appointment booked: ${appointment.id} for ${customerName} at ${scheduledAt.toISOString()}`);
    
    res.json({
      success: true,
      message: `Appointment confirmed for ${customerName} on ${appointmentDate} at ${appointmentTime}`,
      appointmentId: appointment.id,
      scheduledAt: scheduledAt.toISOString(),
    });
  } catch (error) {
    console.error("Error booking appointment:", error);
    res.status(500).json({ 
      success: false, 
      message: "Failed to book appointment. Please try again." 
    });
  }
});

// Knowledge Base lookup endpoint for widget sessions
router.post("/widget/session/:sessionId/knowledge-lookup", async (req: Request, res: Response) => {
  try {
    const { sessionToken, query } = req.body;
    const session = await widgetStorage.getSessionById(req.params.sessionId);
    
    if (!session || !timingSafeTokenEqual(session.sessionToken, sessionToken)) {
      return res.status(404).json({ error: "Session not found" });
    }
    
    const widget = await widgetStorage.getWidgetById(session.widgetId);
    if (!widget) {
      return res.status(404).json({ error: "Widget not found" });
    }
    
    // Same reasoning as /book-appointment: this route reads the tenant's knowledge base and
    // spends an OpenAI embedding call on the platform's key, so a harvested session token must
    // not stay a usable channel after the call it belongs to has ended or been swept.
    if (session.status !== "connecting" && session.status !== "active") {
      return res.status(403).json({ found: false, message: "Session is not active" });
    }
    const kbSessionAgeMs = session.createdAt ? Date.now() - new Date(session.createdAt).getTime() : Infinity;
    if (kbSessionAgeMs > ((widget.maxCallDuration || 300) + 300) * 1000) {
      return res.status(403).json({ found: false, message: "Session is not active" });
    }

    if (!query || typeof query !== "string") {
      return res.status(400).json({
        found: false,
        message: "Query is required"
      });
    }

    // The body is anonymous input bounded only by the 2MB global limit, and the whole string is
    // sent to the embeddings API. A tool-generated lookup query is a sentence; truncate rather
    // than reject so a verbose model call still succeeds.
    const safeQuery = query.slice(0, 1000);

    // Get the agent's knowledge base IDs
    let knowledgeBaseIds: string[] = [];
    if (widget.agentId) {
      const [agent] = await db
        .select({
          knowledgeBaseIds: agents.knowledgeBaseIds,
        })
        .from(agents)
        .where(eq(agents.id, widget.agentId))
        .limit(1);
      
      if (agent && agent.knowledgeBaseIds && agent.knowledgeBaseIds.length > 0) {
        knowledgeBaseIds = agent.knowledgeBaseIds;
      }
    }
    
    if (knowledgeBaseIds.length === 0) {
      return res.json({ 
        found: false, 
        message: "No knowledge base configured for this agent." 
      });
    }
    
    console.log(`[Widget KB] Searching for: "${safeQuery.substring(0, 50)}..." in ${knowledgeBaseIds.length} knowledge bases`);

    const results = await RAGKnowledgeService.searchKnowledge(
      safeQuery,
      knowledgeBaseIds,
      widget.userId,
      5 // max results
    );
    
    if (results.length === 0) {
      return res.json({ 
        found: false, 
        message: "No relevant information found in the knowledge base." 
      });
    }
    
    // Format results for the agent
    const formattedResults = RAGKnowledgeService.formatResultsForAgent(results, 800);
    
    console.log(`[Widget KB] Found ${results.length} results for session ${session.id}`);
    
    res.json({
      found: true,
      content: formattedResults,
      resultCount: results.length,
    });
  } catch (error) {
    console.error("Error in knowledge lookup:", error);
    res.status(500).json({ 
      found: false, 
      message: "Failed to search knowledge base. Please try again." 
    });
  }
});

export default router;
