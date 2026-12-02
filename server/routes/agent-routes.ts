"use strict";

import { permissionsOf, restorePermissions, type PermissionEntry } from "../agent-permissions/service";
import { previewPace } from "../services/voice-preview";
import { playbookOfAgent, restoreFromAgentVersion } from "../ai-employees/service";
import { Router, Request, Response } from "express";
import { RouteContext, AuthRequest } from "./common";
import { eq, and } from "drizzle-orm";
import { llmModels, flows, FlowNode, FlowEdge, knowledgeBase } from "@shared/schema";
import { ElevenLabsService, isAgentOnSipPhoneNumber, getSipTrunkOutboundAddress } from "../services/elevenlabs";
import { ElevenLabsPoolService } from "../services/elevenlabs-pool";
import { OpenAIPoolService } from "../engines/plivo/services/openai-pool.service";
import { openAiKey } from "../services/platform-keys";
import { IncomingAgentService } from "../services/incoming-agent";
import { FlowAgentService } from "../services/flow-agent";
import { switchAgentType, AgentTypeSwitchError } from "../services/agent-type-switch";
import { isAgentType, runsOnOpenAI } from "@shared/agent-types";
import { setupRAGToolForAgent, isRAGEnabled } from "../services/rag-elevenlabs-tool";
import { strictRateLimiter } from "../middleware/rateLimiter";
import { applyAgentVoiceExtras, applyAgentVoiceExtrasLater } from "../voices/extras";
import { normalizeLanguageVoices, VoiceInputError } from "@shared/voice";
import { randomUUID } from "crypto";
import { checkSufficientCredits, calculateCreditsForDuration, deductCallCredits } from "../services/credit-service";
import { END_CALL_TOOL } from "../services/end-call-tool";

// Fields that must never be settable via a generic agent update payload -- reassigning
// these lets a caller hijack another tenant's account/credentials or bypass ownership checks.
const AGENT_UPDATE_FORBIDDEN_FIELDS = [
  "id", "userId", "elevenLabsAgentId", "elevenLabsCredentialId", "createdAt", "updatedAt"
];

function sanitizeAgentUpdateBody(body: Record<string, any>): Record<string, any> {
  const sanitized = { ...body };
  for (const field of AGENT_UPDATE_FORBIDDEN_FIELDS) {
    delete sanitized[field];
  }
  return sanitized;
}

async function fetchWhatsappTemplateNames(userId: string): Promise<string[]> {
  try {
    const { importPlugin } = await import("../utils/plugin-import");
    const { metaWhatsAppService, whatswayService } = await importPlugin("plugins/messaging/index.ts");

    try {
      const metaSettings = await metaWhatsAppService.getSettings(userId);
      if (metaSettings && metaSettings.isActive) {
        const templates = await metaWhatsAppService.getTemplates(userId);
        const names = templates.map((t: any) => t.name);
        console.log(`📋 [WhatsApp Templates] Fetched ${names.length} Meta template(s) for user ${userId}`);
        return names;
      }
    } catch (metaErr: any) {
      console.log(`⚠️  [WhatsApp Templates] Meta fetch failed: ${metaErr.message}`);
    }

    try {
      const wwSettings = await whatswayService.getSettings(userId);
      if (wwSettings && wwSettings.isActive) {
        const templates = await whatswayService.getTemplates(userId);
        const names = templates.map((t: any) => t.name);
        console.log(`📋 [WhatsApp Templates] Fetched ${names.length} WhatsWay template(s) for user ${userId}`);
        return names;
      }
    } catch (wwErr: any) {
      console.log(`⚠️  [WhatsApp Templates] WhatsWay fetch failed: ${wwErr.message}`);
    }

    return [];
  } catch (err: any) {
    console.log(`⚠️  [WhatsApp Templates] Messaging plugin not available: ${err.message}`);
    return [];
  }
}

// ========================================
// Voice Playground session bookkeeping
// ========================================
// A Playground session hands the browser a real OpenAI/ElevenLabs credential and our server
// is never in the media path, so the only record we have of one is what we keep here. Billing
// used to happen exclusively in POST .../test-session/end, from a duration the client picked:
// closing the tab, or simply never sending that request, bought an uncapped free realtime
// call on the platform's pooled keys. Every minted session is tracked in-process, billed on
// server-observed elapsed time, and finalized on its own if the client never reports it.
const PLAYGROUND_MAX_DURATION_SECONDS = 600;
// Slack for a well-behaved client to report the end itself before we bill on its behalf.
const PLAYGROUND_ABANDON_GRACE_SECONDS = 30;
// Bounds how much unbilled realtime usage one account can have in flight: an abandoned
// session is only charged after the cap elapses, so without this a burst of mints (10/min
// gets past strictRateLimiter) could run dozens of concurrent sessions before the first bill.
const PLAYGROUND_MAX_ACTIVE_SESSIONS_PER_USER = 3;
// A token is minted before the browser has negotiated WebRTC/WS with the provider, and that
// negotiation can fail (mic denied late, provider 5xx, network). Billing wall-clock from mint
// would charge for a call that never happened — and because the client abandons a failed attempt
// without reporting, the abandon sweep would charge the full ten minutes. So a session the client
// reports as failed inside this window settles at zero. It stays short deliberately: a real
// failure surfaces in seconds, and nobody gets a useful conversation out of it before the normal
// wall-clock billing takes over.
const PLAYGROUND_FAILED_CANCEL_WINDOW_SECONDS = 20;

interface PlaygroundSession {
  userId: string;
  agentName: string;
  startedAt: number;
  timer: ReturnType<typeof setTimeout>;
}

const playgroundSessions = new Map<string, PlaygroundSession>();
// Sessions whose credits could not be taken (the balance ran out mid-session, or the
// deduction itself failed). Kept so the account has to settle before it gets another
// credential — otherwise a permanent 1-credit balance could keep opening sessions it can
// never pay for. Keyed userId -> sessionId -> debt rather than one debt per user: the
// concurrency cap lets several sessions be in flight at once, and remembering only the most
// recent bounce would silently write off the others.
const playgroundUnsettled = new Map<string, Map<string, { agentName: string; durationSeconds: number }>>();

function recordPlaygroundDebt(userId: string, sessionId: string, agentName: string, durationSeconds: number): void {
  let debts = playgroundUnsettled.get(userId);
  if (!debts) {
    debts = new Map();
    playgroundUnsettled.set(userId, debts);
  }
  debts.set(sessionId, { agentName, durationSeconds });
}

function playgroundElapsedSeconds(session: PlaygroundSession): number {
  const elapsed = Math.max(0, Math.floor((Date.now() - session.startedAt) / 1000));
  return Math.min(elapsed, PLAYGROUND_MAX_DURATION_SECONDS);
}

function chargePlaygroundSession(params: {
  sessionId: string;
  userId: string;
  agentName: string;
  durationSeconds: number;
}) {
  return calculateCreditsForDuration(params.durationSeconds).then(({ creditsToDeduct }) =>
    deductCallCredits({
      userId: params.userId,
      creditsToDeduct,
      callId: params.sessionId,
      fromNumber: "Voice Playground",
      toNumber: params.agentName,
      durationSeconds: params.durationSeconds,
      engine: "voice-playground",
    })
  );
}

// Removes the session from the registry first (the delete and the timer clear happen before
// any await, so a late /end and the abandon timer can't both bill), then charges the elapsed
// time. The deduction is idempotent on sessionId, so a duplicate attempt is a no-op anyway.
async function finalizePlaygroundSession(sessionId: string) {
  const session = playgroundSessions.get(sessionId);
  if (!session) return null;
  clearTimeout(session.timer);
  playgroundSessions.delete(sessionId);

  // Floor of one second: a live provider credential was handed out, so this session is never
  // free. Without the floor, a client that reports the end inside the first second (the mint
  // response carries the sessionId, so that is a winnable race) settles the whole session for
  // zero credits and then keeps talking on the credential it already holds.
  const durationSeconds = Math.max(1, playgroundElapsedSeconds(session));

  let result;
  try {
    result = await chargePlaygroundSession({
      sessionId,
      userId: session.userId,
      agentName: session.agentName,
      durationSeconds,
    });
  } catch (err) {
    // The registry entry is already gone and its timer cleared, so nothing else will ever come
    // back for this session — remember the debt or a transient DB fault buys a free call.
    recordPlaygroundDebt(session.userId, sessionId, session.agentName, durationSeconds);
    throw err;
  }
  if (!result.success) {
    recordPlaygroundDebt(session.userId, sessionId, session.agentName, durationSeconds);
  }
  return { result, durationSeconds };
}

function registerPlaygroundSession(sessionId: string, userId: string, agentName: string): void {
  const timer = setTimeout(() => {
    finalizePlaygroundSession(sessionId).catch((err) => {
      console.error("[Voice Playground] Failed to finalize abandoned session:", err);
    });
  }, (PLAYGROUND_MAX_DURATION_SECONDS + PLAYGROUND_ABANDON_GRACE_SECONDS) * 1000);
  timer.unref();
  playgroundSessions.set(sessionId, { userId, agentName, startedAt: Date.now(), timer });
}

function countActivePlaygroundSessions(userId: string): number {
  let count = 0;
  for (const session of playgroundSessions.values()) {
    if (session.userId === userId) count++;
  }
  return count;
}

export function createAgentRoutes(ctx: RouteContext): Router {
  const router = Router();
  const { db, storage, authenticateToken, authenticateHybrid, elevenLabsService, upload } = ctx;

  // ========================================
  // Agent CRUD Routes
  // ========================================

  router.get("/api/agents", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      let agents = await storage.getUserAgents(req.userId!);
      
      const typeFilter = req.query.type as string | undefined;
      if (typeFilter && (typeFilter === "incoming" || typeFilter === "flow")) {
        agents = agents.filter(agent => agent.type === typeFilter);
      }
      
      res.json(agents);
    } catch (error: any) {
      console.error("Get agents error:", error);
      res.status(500).json({ error: "Failed to get agents" });
    }
  });

  router.post("/api/agents", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { 
        type, 
        name, 
        voiceTone, 
        personality, 
        systemPrompt, 
        config,
        elevenLabsVoiceId,
        firstMessage,
        language,
        llmModel,
        temperature,
        knowledgeBaseIds,
        transferEnabled,
        transferPhoneNumber,
        transferMessage,
        detectLanguageEnabled,
        endConversationEnabled,
        appointmentBookingEnabled,
        messagingEmailEnabled,
        messagingWhatsappEnabled,
        messagingEmailTemplate,
        messagingWhatsappTemplate,
        messagingWhatsappVariables,
        expressiveMode,
        voiceStability,
        voiceSimilarityBoost,
        voiceSpeed,
        turnTimeout,
        telephonyProvider,
        openaiVoice
      } = req.body;

      if (!type || (type !== "incoming" && type !== "flow")) {
        return res.status(400).json({ error: "Valid agent type is required (incoming or flow)" });
      }

      if (!name) {
        return res.status(400).json({ error: "Agent name is required" });
      }

      if (type === "incoming" && !systemPrompt) {
        return res.status(400).json({ error: "System prompt is required for incoming agents" });
      }

      if (type === "flow" && (!voiceTone || !personality)) {
        return res.status(400).json({ error: "Voice tone and personality are required for flow agents" });
      }

      // Voice validation depends on telephony provider
      // OpenAI-based providers (plivo, twilio_openai, openai-sip) use OpenAI voices, not ElevenLabs
      // SIP providers (elevenlabs-sip, openai-sip) need special handling
      const isOpenAIProvider = runsOnOpenAI(telephonyProvider);
      const isSipProvider = telephonyProvider === "elevenlabs-sip" || telephonyProvider === "openai-sip";
      
      if (type === "incoming") {
        if (isOpenAIProvider) {
          // OpenAI-based agents use OpenAI voices - openaiVoice has a default in schema ('alloy')
          // No validation needed as schema provides default
          console.log(`📞 Creating ${telephonyProvider} agent with OpenAI voice: ${openaiVoice || "alloy"}`);
        } else {
          // Twilio/ElevenLabs agents require elevenLabsVoiceId
          if (!elevenLabsVoiceId) {
            return res.status(400).json({ error: "Voice ID is required for incoming agents" });
          }
        }
      }

      if (type === "incoming" && transferEnabled && !transferPhoneNumber?.trim()) {
        return res.status(400).json({ error: "Transfer phone number is required when call transfer is enabled" });
      }

      // Sanitize sipPhoneNumberId: convert empty string to null to avoid foreign key constraint violation
      if ("sipPhoneNumberId" in req.body && req.body.sipPhoneNumberId === "") {
        req.body.sipPhoneNumberId = null;
      }

      const user = await storage.getUser(req.userId!);
      if (!user) {
        return res.status(404).json({ error: "User not found" });
      }

      const plan = await storage.getPlanByName(user.planType || "free");
      if (!plan) {
        return res.status(500).json({ error: "Plan configuration not found" });
      }

      const existingAgents = await storage.getUserAgents(req.userId!);
      // Skip limit check if explicitly unlimited (-1 or 999)
      if (plan.maxAgents !== -1 && plan.maxAgents !== 999 && existingAgents.length >= plan.maxAgents) {
        return res.status(403).json({ 
          error: `Agent limit reached. Your ${plan.displayName} allows maximum ${plan.maxAgents} agent(s).`,
          upgradeRequired: true
        });
      }

      if (llmModel) {
        const { getUserPlanCapabilities } = await import("../services/membership-service");
        const capabilities = await getUserPlanCapabilities(req.userId!);
        
        if (!capabilities.canChooseLlm) {
          const { or } = await import("drizzle-orm");
          const requestedModel = await db
            .select({ tier: llmModels.tier })
            .from(llmModels)
            .where(or(eq(llmModels.name, llmModel), eq(llmModels.modelId, llmModel)))
            .limit(1);
          
          const modelTier = requestedModel.length > 0 ? requestedModel[0].tier : null;
          
          if (modelTier && modelTier !== "free") {
            return res.status(403).json({
              error: "Plan upgrade required",
              message: `Your ${capabilities.planDisplayName} plan only allows free-tier LLM models. Please upgrade to Pro to use premium models.`,
              upgradeRequired: true
            });
          }
        }
      }

      let elevenLabsAgentId = null;
      let effectiveLlmModelId: string | null = "gpt-4o-mini";
      
      if (llmModel) {
        const modelRecord = await db
          .select({ modelId: llmModels.modelId })
          .from(llmModels)
          .where(eq(llmModels.name, llmModel))
          .limit(1);
        
        if (modelRecord.length > 0) {
          effectiveLlmModelId = modelRecord[0].modelId;
          console.log(`📝 Using user-selected LLM model: ${llmModel} → ${effectiveLlmModelId}`);
        } else {
          effectiveLlmModelId = llmModel;
          console.log(`📝 Using user-provided LLM model ID: ${effectiveLlmModelId}`);
        }
      } else {
        const defaultSetting = await storage.getGlobalSetting("default_llm_free");
        if (defaultSetting?.value) {
          const displayName = String(defaultSetting.value).replace(/^"|"$/g, "");
          console.log(`📝 Admin default LLM display name: ${displayName}`);
          
          const modelRecord = await db
            .select({ modelId: llmModels.modelId })
            .from(llmModels)
            .where(eq(llmModels.name, displayName))
            .limit(1);
          
          if (modelRecord.length > 0) {
            effectiveLlmModelId = modelRecord[0].modelId;
            console.log(`📝 Resolved to model ID: ${effectiveLlmModelId}`);
          } else {
            console.log(`⚠️  Could not find model for "${displayName}", using default: ${effectiveLlmModelId}`);
          }
        }
      }

      // Validate that the model is a conversational model, not a transcription model
      // Transcription models like "scribe_v2_realtime" are not valid for ElevenLabs Conversational AI
      const INVALID_TRANSCRIPTION_MODELS = ["scribe_v2_realtime", "scribe_v2", "scribe"];
      if (effectiveLlmModelId && INVALID_TRANSCRIPTION_MODELS.some(m => effectiveLlmModelId!.toLowerCase().includes(m))) {
        return res.status(400).json({ 
          error: "Invalid LLM model for conversational agents",
          message: "Scribe models are designed for transcription, not conversational AI. Please select a different LLM model such as GPT-4o Mini, Claude 3, or Gemini."
        });
      }

      let usedCredentialId: string | null = null;

      // Only create ElevenLabs agent for Twilio-based incoming agents (not OpenAI providers)
      if (type === "incoming" && !isOpenAIProvider) {
        const resolved = await ElevenLabsPoolService.resolveApiKeyForAgentCreation(req.userId!);
        if (!resolved) {
          return res.status(500).json({
            error:
              "No ElevenLabs API key available. Set ELEVENLABS_API_KEY on the server, add elevenlabs_api_key in Admin → Settings, or add a key in the ElevenLabs pool.",
          });
        }
        usedCredentialId = resolved.credentialId;

        try {
          const knowledgeBases: Array<{ type: string; title: string; elevenLabsDocId: string }> = [];
          if (knowledgeBaseIds && Array.isArray(knowledgeBaseIds) && knowledgeBaseIds.length > 0) {
            console.log(`📚 Preparing ${knowledgeBaseIds.length} knowledge base(s) for agent creation`);
            
            for (const kbId of knowledgeBaseIds) {
              try {
                const kbItem = await storage.getKnowledgeBaseItem(kbId);

                if (!kbItem) {
                  console.warn(`⚠️  Knowledge base item ${kbId} not found, skipping`);
                  continue;
                }

                if (kbItem.userId !== req.userId) {
                  console.warn(`⚠️  Knowledge base item ${kbId} does not belong to user ${req.userId}, skipping`);
                  continue;
                }

                if (!kbItem.elevenLabsDocId) {
                  console.warn(`⚠️  Knowledge base item ${kbId} has no ElevenLabs doc ID, skipping`);
                  continue;
                }

                console.log(`   Adding KB "${kbItem.title}" (${kbItem.elevenLabsDocId})`);
                knowledgeBases.push({
                  type: kbItem.type,
                  title: kbItem.title,
                  elevenLabsDocId: kbItem.elevenLabsDocId
                });
              } catch (error: any) {
                console.error(`   ❌ Failed to fetch KB ${kbId}:`, error.message);
              }
            }
          }

          const incomingElevenLabsService = new ElevenLabsService(resolved.apiKey);

          const agentResponse = await incomingElevenLabsService.createAgent({
            name,
            voice_id: elevenLabsVoiceId,
            prompt: systemPrompt,
            first_message: firstMessage || "Hello! How can I help you today?",
            language: language || "en",
            model: effectiveLlmModelId!,
            temperature: temperature || 0.5,
            personality: personality || "helpful",
            voice_tone: voiceTone || "professional",
            knowledge_bases: knowledgeBases.length > 0 ? knowledgeBases : undefined,
            transferEnabled: transferEnabled || false,
            transferPhoneNumber: transferPhoneNumber || undefined,
            detectLanguageEnabled: detectLanguageEnabled || false,
            endConversationEnabled: endConversationEnabled !== false,
            suggestedAudioTags: expressiveMode || false,
            voiceStability: voiceStability ?? 0.65,
            voiceSimilarityBoost: voiceSimilarityBoost ?? 0.85,
            voiceSpeed: voiceSpeed ?? 0.92,
            turnTimeout: turnTimeout ?? 1.5,
            skipWorkflow: true,
          });

          elevenLabsAgentId = agentResponse.agent_id;
        } catch (error) {
          console.error("Error creating ElevenLabs agent:", error);
          return res.status(500).json({ error: "Failed to create ElevenLabs agent" });
        }
      }
      
      // Log OpenAI-based agent creation
      if (type === "incoming" && isOpenAIProvider) {
        console.log(`📞 [${telephonyProvider} Agent Create] Creating ${telephonyProvider} agent "${name}" with OpenAI voice: ${openaiVoice || "alloy"}`);
      }

      if (type === "flow") {
        const { flowId, maxDurationSeconds } = req.body;
        
        if (!flowId) {
          return res.status(400).json({ error: "Flow ID is required for flow agents" });
        }
        
        // Voice validation depends on telephony provider for flow agents
        if (isOpenAIProvider) {
          // OpenAI-based flow agents use OpenAI voices - openaiVoice has a default in schema ('alloy')
          console.log(`📞 [Flow Agent Create] Creating ${telephonyProvider} flow agent with OpenAI voice: ${openaiVoice || "alloy"}`);
        } else {
          // ElevenLabs/Twilio flow agents require elevenLabsVoiceId
          if (!elevenLabsVoiceId) {
            return res.status(400).json({ error: "Voice ID is required for flow agents" });
          }
        }

        const [flow] = await db
          .select()
          .from(flows)
          .where(and(eq(flows.id, flowId), eq(flows.userId, req.userId!)));

        if (!flow) {
          return res.status(404).json({ error: "Selected flow not found" });
        }

        // For OpenAI-based flow agents (Plivo or Twilio+OpenAI), skip ElevenLabs agent creation
        // These flow agents will use OpenAI Realtime API directly during calls
        if (isOpenAIProvider) {
          console.log(`📞 [Flow Agent Create] Skipping ElevenLabs agent creation for ${telephonyProvider} flow agent`);
          // elevenLabsAgentId remains null for OpenAI-based flow agents
        } else {
          // ElevenLabs/Twilio flow agents - delegate to FlowAgentService for proper two-phase creation
          // This handles play audio nodes, appointment nodes, form nodes, and webhook tools correctly
          try {
            const result = await FlowAgentService.createInElevenLabs({
              userId: req.userId!,
              name,
              flowId,
              elevenLabsVoiceId: elevenLabsVoiceId!,
              systemPrompt: systemPrompt || undefined,
              firstMessage: firstMessage || undefined,
              language: language || "en",
              llmModel: effectiveLlmModelId || undefined,
              temperature: temperature ?? 0.3,
              maxDurationSeconds: maxDurationSeconds || 600,
              voiceStability: voiceStability ?? 0.65,
              voiceSimilarityBoost: voiceSimilarityBoost ?? 0.85,
              voiceSpeed: voiceSpeed ?? 0.92,
              turnTimeout: turnTimeout ?? 1.5,
              detectLanguageEnabled: detectLanguageEnabled || false,
              expressiveMode: expressiveMode || false,
              knowledgeBaseIds: knowledgeBaseIds || undefined,
            });
            
            elevenLabsAgentId = result.elevenLabsAgentId;
            usedCredentialId = result.credentialId;
            console.log(`✅ [Flow Agent Create] ElevenLabs agent created via FlowAgentService: ${elevenLabsAgentId}`);
          } catch (error: any) {
            console.error("Error creating ElevenLabs Flow agent:", error);
            const statusCode = error.status || 500;
            return res.status(statusCode).json({ 
              error: "Failed to create ElevenLabs Flow agent",
              code: error.code || "INTERNAL_ERROR"
            });
          }
        } // End of else block for non-OpenAI providers
      }

      const { flowId, maxDurationSeconds } = req.body;

      const agent = await storage.createAgent({
        userId: req.userId!,
        type,
        name,
        voiceTone: voiceTone || null,
        personality: personality || null,
        systemPrompt,
        config: config || null,
        elevenLabsAgentId,
        elevenLabsCredentialId: usedCredentialId,
        elevenLabsVoiceId: (type === "incoming" || type === "flow") ? elevenLabsVoiceId : null,
        firstMessage: (type === "incoming" || type === "flow") ? (firstMessage || null) : null,
        language: (type === "incoming" || type === "flow") ? (language || null) : null,
        llmModel: (type === "incoming" || type === "flow") ? effectiveLlmModelId : null,
        temperature: (type === "incoming" || type === "flow") ? (temperature ?? null) : null,
        knowledgeBaseIds: (type === "incoming" || type === "flow") ? (knowledgeBaseIds || null) : null,
        transferEnabled: type === "incoming" ? (transferEnabled || false) : false,
        transferPhoneNumber: type === "incoming" ? (transferPhoneNumber || null) : null,
        detectLanguageEnabled: (type === "incoming" || type === "flow") ? (detectLanguageEnabled || false) : false,
        endConversationEnabled: endConversationEnabled !== false,
        appointmentBookingEnabled: type === "incoming" ? (appointmentBookingEnabled || false) : false,
        messagingEmailEnabled: (type === "incoming") ? (messagingEmailEnabled || false) : false,
        messagingWhatsappEnabled: (type === "incoming") ? (messagingWhatsappEnabled || false) : false,
        messagingEmailTemplate: (type === "incoming") ? (messagingEmailTemplate || null) : null,
        messagingWhatsappTemplate: (type === "incoming") ? (messagingWhatsappTemplate || null) : null,
        messagingWhatsappVariables: (type === "incoming") ? (messagingWhatsappVariables || null) : null,
        expressiveMode: (type === "incoming" || type === "flow") ? (expressiveMode || false) : false,
        flowId: type === "flow" ? flowId : null,
        maxDurationSeconds: type === "flow" ? (maxDurationSeconds || 600) : null,
        voiceStability: (type === "incoming" || type === "flow") ? (voiceStability ?? 0.65) : null,
        voiceSimilarityBoost: (type === "incoming" || type === "flow") ? (voiceSimilarityBoost ?? 0.85) : null,
        voiceSpeed: (type === "incoming" || type === "flow") ? (voiceSpeed ?? 0.92) : null,
        turnTimeout: (type === "incoming" || type === "flow") ? (turnTimeout ?? 1.5) : null,
        // Telephony provider: preserve SIP providers, OpenAI providers, otherwise default to twilio
        telephonyProvider: isSipProvider ? telephonyProvider : (isOpenAIProvider ? telephonyProvider : "twilio"),
        openaiVoice: isOpenAIProvider ? (openaiVoice || "alloy") : null,
      });

      if (usedCredentialId) {
        try {
          await ElevenLabsPoolService.updateAssignmentCount(usedCredentialId, true);
          console.log(`📊 [Agent Create] Incremented agent count for credential ${usedCredentialId}`);
        } catch (countError) {
          console.warn("Failed to update credential agent count:", countError);
        }
      }

      if (type === "flow" && flowId) {
        try {
          await db
            .update(flows)
            .set({ agentId: agent.id })
            .where(and(eq(flows.id, flowId), eq(flows.userId, req.userId!)));
          console.log(`✅ [Flow Agent Create] Flow ${flowId} now references agent ${agent.id}`);
          
          await ElevenLabsPoolService.syncExistingAgents();
        } catch (poolError) {
          console.warn("Failed to update flow or sync agent to pool:", poolError);
        }
      }
      
      if (type === "incoming") {
        try {
          await ElevenLabsPoolService.syncExistingAgents();
        } catch (poolError) {
          console.warn("Failed to sync incoming agent to pool:", poolError);
        }
      }

      let updatedAgent = agent;
      
      // If appointment booking is enabled for incoming agents, update ElevenLabs with the tool
      // The webhook URL uses the ElevenLabs agent ID which is available at this point
      if (type === "incoming" && appointmentBookingEnabled && elevenLabsAgentId && usedCredentialId) {
        try {
          console.log(`📅 [Agent Create] Adding appointment booking tool for ElevenLabs agent ${elevenLabsAgentId}`);
          const credential = await ElevenLabsPoolService.getCredentialForAgent(agent.id);
          if (credential) {
            const appointmentElevenLabsService = new ElevenLabsService(credential.apiKey);
            await appointmentElevenLabsService.updateAgent(elevenLabsAgentId, {
              appointmentBookingEnabled: true,
              transferEnabled: transferEnabled || false,
              transferPhoneNumber: transferPhoneNumber || undefined,
              detectLanguageEnabled: detectLanguageEnabled || false,
              endConversationEnabled: endConversationEnabled !== false,
              databaseAgentId: agent.id,
              skipWorkflowRebuild: true,
            });
            console.log(`✅ [Agent Create] Appointment booking tool added (with system tools preserved)`);
          }
        } catch (appointmentError) {
          console.warn("Failed to add appointment booking tool (non-fatal):", appointmentError);
        }
      }

      if (type === "incoming" && (messagingEmailEnabled || messagingWhatsappEnabled) && elevenLabsAgentId && usedCredentialId) {
        try {
          console.log(`📨 [Agent Create] Adding messaging tools for ElevenLabs agent ${elevenLabsAgentId}`);

          let whatsappTemplateNames: string[] = [];
          if (messagingWhatsappEnabled) {
            whatsappTemplateNames = await fetchWhatsappTemplateNames(req.userId!);
          }

          const credential = await ElevenLabsPoolService.getCredentialForAgent(agent.id);
          if (credential) {
            const messagingElevenLabsService = new ElevenLabsService(credential.apiKey);
            await messagingElevenLabsService.updateAgent(elevenLabsAgentId, {
              messagingEmailEnabled: messagingEmailEnabled || false,
              messagingWhatsappEnabled: messagingWhatsappEnabled || false,
              messagingWhatsappTemplates: whatsappTemplateNames,
              messagingEmailSelectedTemplate: messagingEmailTemplate || undefined,
              messagingWhatsappSelectedTemplate: messagingWhatsappTemplate || undefined,
              messagingWhatsappVariables: messagingWhatsappVariables || undefined,
              transferEnabled: transferEnabled || false,
              transferPhoneNumber: transferPhoneNumber || undefined,
              detectLanguageEnabled: detectLanguageEnabled || false,
              endConversationEnabled: endConversationEnabled !== false,
              appointmentBookingEnabled: appointmentBookingEnabled || false,
              databaseAgentId: agent.id,
              skipWorkflowRebuild: true,
            });
            console.log(`✅ [Agent Create] Messaging tools added`);
          }
        } catch (messagingError) {
          console.warn("Failed to add messaging tools (non-fatal):", messagingError);
        }
      }
      
      if (elevenLabsAgentId && isRAGEnabled() && knowledgeBaseIds && knowledgeBaseIds.length > 0) {
        try {
          console.log(`📚 [Agent Create] Setting up RAG workspace tool for agent ${agent.id}`);
          
          const systemTools: any[] = [];
          
          if (type === "incoming") {
            if (transferEnabled && transferPhoneNumber) {
              let agentTransferType: "conference" | "sip_refer" = "conference";
              let sipTrunkAddress: string | null = null;
              try {
                if (await isAgentOnSipPhoneNumber(agent.id)) {
                  agentTransferType = "sip_refer";
                  sipTrunkAddress = await getSipTrunkOutboundAddress(agent.id);
                  console.log(`   📞 [Agent Create] SIP agent detected - using sip_refer transfer type (trunk: ${sipTrunkAddress})`);
                }
              } catch {}

              let transferDestination: any;
              if (agentTransferType === "sip_refer" && sipTrunkAddress) {
                const phoneNum = transferPhoneNumber.startsWith("+") ? transferPhoneNumber : `+${transferPhoneNumber}`;
                const sipUri = `sip:${phoneNum}@${sipTrunkAddress}`;
                transferDestination = { type: "sip_uri", sip_uri: sipUri };
                console.log(`   📞 [Agent Create] SIP REFER: ${phoneNum} → ${sipUri}`);
              } else {
                transferDestination = { type: "phone", phone_number: transferPhoneNumber };
              }

              systemTools.push({
                type: "system",
                name: "transfer_to_number",
                description: "Transfer the caller to a human agent when they request it or when you cannot handle their request.",
                params: {
                  system_tool_type: "transfer_to_number",
                  transfers: [
                    {
                      transfer_destination: transferDestination,
                      condition: "When the user asks to speak with a human or when the AI cannot handle the request.",
                      transfer_type: agentTransferType
                    }
                  ]
                }
              });
            }
            if (detectLanguageEnabled) {
              systemTools.push({
                type: "system",
                name: "language_detection",
                description: "Automatically detect and switch to the user's preferred language"
              });
            }
            if (endConversationEnabled) systemTools.push(END_CALL_TOOL);
          }
          
          if (type === "flow") {
            if (detectLanguageEnabled) {
              systemTools.push({
                type: "system",
                name: "language_detection",
                description: "Automatically detect and switch to the user's preferred language"
              });
            }
            // The tools are relinked below with exactly this list: without it the flow agent lost end_call.
            systemTools.push(END_CALL_TOOL);
          }
          
          await setupRAGToolForAgent(
            elevenLabsAgentId,
            agent.id,
            knowledgeBaseIds && knowledgeBaseIds.length > 0,
            systemTools,
            type === "incoming" ? (appointmentBookingEnabled || false) : false
          );
          console.log(`✅ [Agent Create] RAG tool setup complete`);
          
          updatedAgent = await storage.getAgent(agent.id) || agent;
        } catch (ragError) {
          console.warn("Failed to setup RAG tool (non-fatal):", ragError);
        }
      }
      
      if (elevenLabsVoiceId) {
        setImmediate(async () => {
          try {
            const { VoiceSyncService } = await import("../services/voice-sync");
            
            if (elevenLabsVoiceId.startsWith("21m00") || elevenLabsVoiceId.length < 20) {
              console.log(`🔊 Voice ${elevenLabsVoiceId} is a default voice, skipping sync`);
              return;
            }
            
            const agentCredential = usedCredentialId 
              ? await ElevenLabsPoolService.getCredentialForAgent(agent.id)
              : null;
            const syncService = agentCredential 
              ? new ElevenLabsService(agentCredential.apiKey) 
              : elevenLabsService;
            
            const sharedVoices = await syncService.listSharedVoices({ search: "" });
            const matchingVoice = sharedVoices.voices.find(v => v.voice_id === elevenLabsVoiceId);
            
            if (matchingVoice?.public_owner_id) {
              console.log(`🔊 Starting async voice sync for ${elevenLabsVoiceId} (${matchingVoice.name})`);
              const result = await VoiceSyncService.syncVoiceToAllCredentials(
                elevenLabsVoiceId,
                matchingVoice.public_owner_id,
                matchingVoice.name
              );
              console.log(`🔊 Voice sync complete: ${result.synced} synced, ${result.failed} failed`);
            } else {
              console.log(`🔊 Voice ${elevenLabsVoiceId} not found in shared library, skipping pool sync`);
            }
          } catch (syncError) {
            console.warn(`⚠️ Async voice sync failed (non-fatal):`, syncError instanceof Error ? syncError.message : syncError);
          }
        });
      }

      applyAgentVoiceExtrasLater(updatedAgent?.id); // AGT-07: pronunciations / voices per language
      res.json(updatedAgent);
    } catch (error: any) {
      console.error("Create agent error:", error);
      res.status(500).json({ error: "Failed to create agent" });
    }
  });

  router.get("/api/agents/:id", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const agent = await storage.getAgent(req.params.id);
      if (!agent || agent.userId !== req.userId) {
        return res.status(404).json({ error: "Agent not found" });
      }

      res.json(agent);
    } catch (error: any) {
      console.error("Get agent error:", error);
      res.status(500).json({ error: "Failed to get agent" });
    }
  });

  // ========================================
  // Voice Playground — live browser test session for an agent
  // ========================================
  // Mirrors the public widget's ephemeral-token flow (server/modules/widget/public-widget-routes.ts)
  // but reads the agent's real config directly, gated behind dashboard auth instead of a
  // public embed token. Audio never transits our server: the browser talks WebRTC/WS
  // straight to OpenAI or ElevenLabs using the short-lived token/URL this issues.
  router.post("/api/agents/:id/test-session/ephemeral-token", strictRateLimiter, authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const agent = await storage.getAgent(req.params.id);
      if (!agent || agent.userId !== req.userId) {
        return res.status(404).json({ error: "Agent not found" });
      }
      if (agent.type !== "incoming") {
        // Flow agents' real behavior comes from their flow graph, not systemPrompt — a
        // realtime session built from their raw fields wouldn't represent what a real
        // call does, so refuse rather than silently testing the wrong thing.
        return res.status(400).json({ error: "Only incoming agents can be tested in the Voice Playground" });
      }

      // An earlier session whose charge bounced (balance hit zero while it ran) has to be
      // paid before this account gets another live credential — otherwise a single credit
      // funds an endless series of sessions that each fail to bill.
      const outstanding = playgroundUnsettled.get(req.userId!);
      if (outstanding) {
        for (const [debtSessionId, debt] of Array.from(outstanding.entries())) {
          const settlement = await chargePlaygroundSession({
            sessionId: debtSessionId,
            userId: req.userId!,
            agentName: debt.agentName,
            durationSeconds: debt.durationSeconds,
          });
          if (!settlement.success && settlement.error === "Insufficient credits") {
            // Leave this debt (and any still behind it) on the books until it can be paid.
            return res.status(402).json({ error: "A previous test call is still unpaid. Please add credits and try again." });
          }
          if (!settlement.success) {
            // Anything other than an empty balance is an infrastructure failure, not an unpaid
            // debt — don't let a transient DB error lock an account out of the Playground.
            console.error("[Voice Playground] Could not settle previous session:", settlement.error);
          }
          outstanding.delete(debtSessionId);
        }
        if (outstanding.size === 0) {
          playgroundUnsettled.delete(req.userId!);
        }
      }

      // Test calls go through the same real-time voice providers as production calls and
      // cost real money — without this gate, the Voice Playground was a free, uncapped way
      // to burn OpenAI/ElevenLabs usage. Same minimum-balance bar as a real call.
      const hasCredits = await checkSufficientCredits(req.userId!, 1);
      if (!hasCredits) {
        return res.status(402).json({ error: "You don't have enough credits to start a test call. Please add credits and try again." });
      }

      // Each live session is only billed once it ends (or once the abandon sweep fires), so
      // cap how many an account can hold open at once rather than letting a mint burst run
      // unbounded concurrent realtime calls against a balance none of them has touched yet.
      if (countActivePlaygroundSessions(req.userId!) >= PLAYGROUND_MAX_ACTIVE_SESSIONS_PER_USER) {
        return res.status(429).json({ error: "You already have test calls in progress. Please end them before starting another." });
      }

      // Idempotency key for the credit deduction this session will eventually record — minted
      // once here, handed back to the client so it can report the end, and the key under which
      // the session is tracked server-side so it gets billed either way.
      const sessionId = randomUUID();

      // The client sets this after an ElevenLabs session dies on an upstream fault it cannot
      // recover from — most often "This request exceeds your quota limit." Retrying ElevenLabs
      // would fail identically, so the retry asks for the OpenAI path instead. The OpenAI branch
      // below builds its session from the agent's own systemPrompt/voice/tools, so an ElevenLabs
      // agent runs there unchanged; only the speech engine differs.
      const forceOpenAI = (req.body as { forceEngine?: unknown })?.forceEngine === "openai";

      // ========== ELEVENLABS PATH ==========
      if (agent.elevenLabsAgentId && !forceOpenAI) {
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

        const testElevenLabs = new ElevenLabsService(credential.apiKey);
        try {
          const wsAuth = await testElevenLabs.getConversationWebSocketAuth(agent.elevenLabsAgentId);
          if (!wsAuth.signed_url) {
            throw new Error("Failed to get signed URL from ElevenLabs");
          }
          // The signed URL is live from here on, so the session starts counting now.
          registerPlaygroundSession(sessionId, req.userId!, agent.name);
          return res.json({
            engine: "elevenlabs",
            signed_url: wsAuth.signed_url,
            agent_id: agent.elevenLabsAgentId,
            agentName: agent.name,
            maxDuration: PLAYGROUND_MAX_DURATION_SECONDS,
            sessionId,
          });
        } catch (elevenLabsError: any) {
          console.error("[Voice Playground] ElevenLabs signed URL error:", elevenLabsError);
          return res.status(500).json({ error: "Failed to connect to ElevenLabs. Please try again." });
        }
      }

      // ========== OPENAI PATH ==========
      const credential = await OpenAIPoolService.getCredentialForAgent(agent.id);
      if (!credential) {
        return res.status(503).json({ error: "AI service unavailable. Please try again later." });
      }

      let systemPrompt = agent.systemPrompt || "You are a helpful AI voice assistant.";
      const voice = agent.openaiVoice || "alloy";
      // OpenAI retired the -preview realtime models on the GA WebSocket: a session opened with
      // gpt-4o-realtime-preview now fails with model_not_found, which is what broke live
      // OpenAI+Twilio calls. (The REST client_secrets endpoint still accepts them, which is why
      // this did not show up in a token-minting test.) Every retired id is remapped onto a live
      // model here so agents holding an old value keep working without a database migration.
      const OPENAI_MODEL_ALIASES: Record<string, string> = {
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
      const openaiModel = OPENAI_MODEL_ALIASES[rawModel] || rawModel;

      // Same tools a real call gets (server/modules/widget/public-widget-routes.ts) — without
      // these, testing an agent with appointment booking or a knowledge base enabled would
      // silently skip exercising those code paths in the Playground.
      const tools: any[] = [];
      if (agent.appointmentBookingEnabled) {
        tools.push({
          type: "function",
          name: "book_appointment",
          description: "Books an appointment for the caller. Call this when the user wants to schedule an appointment. Collect their name, phone number, email (optional), preferred date/time, and reason for the appointment.",
          parameters: {
            type: "object",
            properties: {
              customerName: { type: "string", description: "Full name of the person booking the appointment" },
              customerPhone: { type: "string", description: "Phone number to contact the customer" },
              customerEmail: { type: "string", description: "Email address (optional)" },
              appointmentDate: { type: "string", description: "Preferred date for the appointment in YYYY-MM-DD format" },
              appointmentTime: { type: "string", description: "Preferred time in HH:MM format (24-hour)" },
              notes: { type: "string", description: "Reason for appointment or additional notes" },
            },
            required: ["customerName", "customerPhone", "appointmentDate", "appointmentTime"],
          },
        });
        systemPrompt += "\n\nIMPORTANT: You have the ability to book appointments. When a user expresses interest in booking an appointment, you MUST collect ALL of the following information before calling the book_appointment function:\n1. Their full name (ask: \"May I have your full name please?\")\n2. Their phone number (ask: \"What phone number can we reach you at?\")\n3. Their preferred date (ask: \"What date works best for you?\" - convert to YYYY-MM-DD format)\n4. Their preferred time (ask: \"What time would you prefer?\" - convert to HH:MM 24-hour format)\n5. Optionally their email and reason for the appointment\n\nDo NOT call the book_appointment function until you have confirmed all required details (name, phone, date, time). Once you have all the information, call the book_appointment function to complete the booking and confirm the appointment details with the caller.";
      }
      if (agent.knowledgeBaseIds && agent.knowledgeBaseIds.length > 0) {
        tools.push({
          type: "function",
          name: "lookup_knowledge_base",
          description: "Search the knowledge base for relevant information to answer user questions. Use this when you need facts, policies, product details, or any information that might be stored.",
          parameters: {
            type: "object",
            properties: {
              query: { type: "string", description: "The search query to find relevant information. Be specific and include key terms." },
            },
            required: ["query"],
          },
        });
      }

      // OpenAI retired POST /v1/realtime/sessions — it now answers "Invalid URL". Everything is
      // minted through the GA endpoint (/v1/realtime/client_secrets), which takes this one
      // session shape and accepts the older -preview model ids as well, so the previous
      // preview-vs-GA branch is gone.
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

      const ephemeralResponse = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${credential.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ session: sessionConfig }),
      });

      if (!ephemeralResponse.ok) {
        const errorData = await ephemeralResponse.text();
        console.error("[Voice Playground] OpenAI Realtime API error:", {
          status: ephemeralResponse.status,
          body: errorData,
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
        } catch {}

        return res.status(500).json({ error: userMessage });
      }

      const gaToken = await ephemeralResponse.json();
      // GA answers { value, expires_at, session }, the old endpoint answered
      // { client_secret: { value, ... } }. The Playground reads client_secret.value, so keep
      // handing it that shape rather than teaching the client both.
      const tokenData = {
        client_secret: gaToken?.client_secret ?? { value: gaToken?.value, expires_at: gaToken?.expires_at },
      };
      if (!tokenData.client_secret?.value) {
        console.error("[Voice Playground] OpenAI returned no client secret:", JSON.stringify(gaToken).slice(0, 300));
        return res.status(502).json({ error: "AI service returned an unusable session token." });
      }

      // The ephemeral token is live from here on, so the session starts counting now.
      registerPlaygroundSession(sessionId, req.userId!, agent.name);

      res.json({
        engine: "openai",
        client_secret: tokenData.client_secret,
        model: openaiModel,
        agentName: agent.name,
        maxDuration: PLAYGROUND_MAX_DURATION_SECONDS,
        sessionId,
      });
    } catch (error: any) {
      console.error("[Voice Playground] Error creating test session:", error);
      res.status(500).json({ error: "Failed to start test session" });
    }
  });

  // Reports how long a Voice Playground call actually ran and deducts credits for it,
  // using the same per-minute rate and atomic/idempotent deduction path as real calls.
  // Called by the client when a test call ends (normal hangup or the session's max-duration
  // auto-cutoff) — see VoicePlayground.tsx's handleEnd.
  router.post("/api/agents/:id/test-session/end", strictRateLimiter, authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const agent = await storage.getAgent(req.params.id);
      if (!agent || agent.userId !== req.userId) {
        return res.status(404).json({ error: "Agent not found" });
      }

      const { sessionId, durationSeconds } = req.body as { sessionId?: string; durationSeconds?: number };
      if (!sessionId || typeof sessionId !== "string") {
        return res.status(400).json({ error: "sessionId is required" });
      }
      if (typeof durationSeconds !== "number" || !Number.isFinite(durationSeconds) || durationSeconds < 0) {
        return res.status(400).json({ error: "durationSeconds must be a non-negative number" });
      }

      const tracked = playgroundSessions.get(sessionId);
      // Somebody else's session id must never settle against this account (or be closed out
      // from under its owner) — treat it exactly like an id we've never seen for this caller.
      if (tracked && tracked.userId !== req.userId) {
        return res.status(404).json({ error: "Session not found" });
      }

      if (tracked) {
        // A session the client reports as never having connected settles free, but only if it
        // says so almost immediately. Beyond that window we fall through to normal wall-clock
        // billing, so "failed" cannot be used to talk for ten minutes and then decline the bill.
        const reportedFailed = (req.body as { failed?: unknown }).failed === true;
        const elapsed = Math.max(0, Math.floor((Date.now() - tracked.startedAt) / 1000));
        if (reportedFailed && elapsed <= PLAYGROUND_FAILED_CANCEL_WINDOW_SECONDS) {
          clearTimeout(tracked.timer);
          playgroundSessions.delete(sessionId);
          return res.json({ success: true, creditsDeducted: 0, cancelled: true });
        }

        // Bill the time the server actually had a live credential outstanding, not what the
        // client chose to report: the browser talks to OpenAI/ElevenLabs directly, so a caller
        // could hold a full ten-minute conversation and then report one second (or nothing at
        // all — that case is what the abandon timer covers).
        const finalized = await finalizePlaygroundSession(sessionId);
        if (!finalized) {
          return res.json({ success: true, creditsDeducted: 0 });
        }
        if (!finalized.result.success) {
          return res.status(402).json({ error: finalized.result.error || "Failed to charge credits for this test call" });
        }
        return res.json({ success: true, creditsDeducted: finalized.result.creditsDeducted, newBalance: finalized.result.newBalance });
      }

      // No tracked session: the process restarted, or the abandon sweep already finalized it.
      // Fall back to the reported duration, still clamped to the server's own ceiling. The
      // deduction is keyed on sessionId, so a session the sweep already charged is a no-op.
      const clampedDuration = Math.min(durationSeconds, PLAYGROUND_MAX_DURATION_SECONDS);

      if (clampedDuration < 1) {
        return res.json({ success: true, creditsDeducted: 0 });
      }

      const result = await chargePlaygroundSession({
        sessionId,
        userId: req.userId!,
        agentName: agent.name,
        durationSeconds: clampedDuration,
      });

      if (!result.success) {
        return res.status(402).json({ error: result.error || "Failed to charge credits for this test call" });
      }

      res.json({ success: true, creditsDeducted: result.creditsDeducted, newBalance: result.newBalance });
    } catch (error: any) {
      console.error("[Voice Playground] Error ending test session:", error);
      res.status(500).json({ error: "Failed to record test session" });
    }
  });

  // AGT-07: the voice per detected language { languageVoices: [{ language, voiceId }] } (ElevenLabs agents switch to it
  // when language detection is on; OpenAI realtime calls start with the voice for their language).
  router.put("/api/agents/:id/language-voices", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const agent = await storage.getAgent(req.params.id);
      if (!agent || agent.userId !== req.userId) return res.status(404).json({ error: "Agent not found" });
      let languageVoices;
      try { languageVoices = normalizeLanguageVoices(req.body?.languageVoices); } catch (e: any) {
        if (e instanceof VoiceInputError) return res.status(400).json({ error: e.message });
        throw e;
      }
      await storage.updateAgent(req.params.id, { languageVoices } as any);
      let applied = false;
      let warning: string | null = null;
      try { applied = (await applyAgentVoiceExtras(req.params.id)).applied; } catch (e: any) { warning = `Saved, but ElevenLabs didn't take it: ${String(e?.message ?? e).slice(0, 200)}`; }
      if (languageVoices.length && !agent.detectLanguageEnabled) warning = warning ?? "Turn on language detection so the agent switches voice when the caller's language changes.";
      res.json({ languageVoices, applied, warning });
    } catch (error: any) {
      console.error("Language voices error:", error);
      res.status(500).json({ error: "Failed to save the voices per language" });
    }
  });

  router.patch("/api/agents/:id", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    // AGT-01: a saved agent's instructions go to its AI employee and the employee's other channels.
    res.on("finish", () => {
      if (res.statusCode >= 300 || !req.userId) return;
      import("../ai-employees/service").then((m) => m.syncFromChannel(req.userId!, "agent", req.params.id))
        .catch((e) => console.warn("[AI employees] agent edit not synced:", e?.message ?? e));
      // AGT-06: the agent's test scenarios run again after a change (when switched on for it).
      import("../agent-sandbox/service").then((m) => m.afterAgentChange(req.userId!, req.params.id))
        .catch((e) => console.warn("[Agent sandbox] regression not scheduled:", e?.message ?? e));
    });
    try {
      const agent = await storage.getAgent(req.params.id);
      if (!agent || agent.userId !== req.userId) {
        return res.status(404).json({ error: "Agent not found" });
      }

      // The type can be switched between incoming and flow (below, after the version is kept).
      const switchingType = Boolean(req.body.type) && req.body.type !== agent.type;
      const targetType = switchingType ? req.body.type : agent.type;
      if (switchingType && !isAgentType(targetType)) {
        return res.status(400).json({ error: "Agent type must be 'incoming' or 'flow'" });
      }

      if (targetType === "incoming" && req.body.transferEnabled === true && !req.body.transferPhoneNumber?.trim()) {
        return res.status(400).json({ error: "Transfer phone number is required when call transfer is enabled" });
      }

      // Sanitize sipPhoneNumberId: convert empty string to null to avoid foreign key constraint violation
      if ("sipPhoneNumberId" in req.body && req.body.sipPhoneNumberId === "") {
        req.body.sipPhoneNumberId = null;
      }

      try {
        console.log(`📝 [Version History] Agent update for ${agent.id} (${agent.type})`);
        console.log(`   Request body keys: ${Object.keys(req.body).join(", ")}`);
        
        const latestVersion = await storage.getLatestAgentVersion(agent.id);
        const nextVersionNumber = (latestVersion?.versionNumber || 0) + 1;
        
        const currentSnapshot = {
          name: agent.name,
          type: agent.type,
          voiceTone: agent.voiceTone,
          personality: agent.personality,
          systemPrompt: agent.systemPrompt,
          language: agent.language,
          firstMessage: agent.firstMessage,
          llmModel: agent.llmModel,
          temperature: agent.temperature,
          elevenLabsVoiceId: agent.elevenLabsVoiceId,
          voiceStability: agent.voiceStability,
          voiceSimilarityBoost: agent.voiceSimilarityBoost,
          voiceSpeed: agent.voiceSpeed,
          transferPhoneNumber: agent.transferPhoneNumber,
          transferEnabled: agent.transferEnabled,
          detectLanguageEnabled: agent.detectLanguageEnabled,
          endConversationEnabled: agent.endConversationEnabled,
          knowledgeBaseIds: agent.knowledgeBaseIds,
          maxDurationSeconds: agent.maxDurationSeconds,
          config: agent.config as Record<string, unknown> | null,
        };
        
        const changedFields: string[] = [];
        const changeDescriptions: string[] = [];
        
        const fieldsToCheck = [
          "name", "voiceTone", "personality", "systemPrompt", "language",
          "firstMessage", "llmModel", "temperature", "elevenLabsVoiceId",
          "voiceStability", "voiceSimilarityBoost", "voiceSpeed", "turnTimeout",
          "transferPhoneNumber", "transferEnabled", "detectLanguageEnabled",
          "endConversationEnabled", "knowledgeBaseIds", "maxDurationSeconds",
          "flowId", "config", "type"
        ];
        
        for (const field of fieldsToCheck) {
          const reqValue = req.body[field];
          const agentValue = (agent as any)[field];
          
          if (reqValue !== undefined) {
            let hasChanged = false;
            
            if (field === "config" || field === "knowledgeBaseIds") {
              hasChanged = JSON.stringify(reqValue) !== JSON.stringify(agentValue);
            } else {
              hasChanged = reqValue !== agentValue;
            }
            
            if (hasChanged) {
              changedFields.push(field);
              if (field === "systemPrompt" || field === "firstMessage") {
                changeDescriptions.push(`Updated ${field.replace(/([A-Z])/g, " $1").toLowerCase()}`);
              } else if (field === "config") {
                changeDescriptions.push("Updated agent configuration");
              } else if (field === "flowId") {
                changeDescriptions.push("Changed conversation flow");
              } else if (field === "type") {
                changeDescriptions.push(`Switched from ${agent.type} to ${reqValue} agent`);
              } else {
                changeDescriptions.push(`Changed ${field.replace(/([A-Z])/g, " $1").toLowerCase()}`);
              }
            }
          }
        }
        
        if (changedFields.length > 0) {
          console.log(`   ✅ Creating version ${nextVersionNumber}: ${changedFields.join(", ")}`);
          await storage.createAgentVersion({
            agentId: agent.id,
            versionNumber: nextVersionNumber,
            // AGT-03: each version also keeps the agent's permissions matrix.
            // AGT-02: and the AI employee's playbook.
            snapshot: { ...currentSnapshot, permissions: await permissionsOf(req.userId!, agent.id), playbook: await playbookOfAgent(req.userId!, agent.id) },
            changesSummary: changeDescriptions.join(", ") || "Configuration updated",
            changedFields,
            editedBy: req.userId!,
            note: null,
          });
        } else {
          console.log(`   ⏭️ No changes detected, skipping version creation`);
        }
      } catch (versionError) {
        console.warn("Failed to create agent version:", versionError);
      }

      const { 
        name, 
        systemPrompt, 
        elevenLabsVoiceId, 
        language, 
        llmModel, 
        knowledgeBaseIds, 
        transferEnabled, 
        transferPhoneNumber,
        detectLanguageEnabled,
        endConversationEnabled,
        appointmentBookingEnabled,
        messagingEmailEnabled,
        messagingWhatsappEnabled,
        messagingEmailTemplate,
        messagingWhatsappTemplate,
        messagingWhatsappVariables,
        expressiveMode,
        flowId: newFlowId,
        maxDurationSeconds: newMaxDuration,
        voiceStability,
        voiceSimilarityBoost,
        voiceSpeed,
        turnTimeout
      } = req.body;

      if (llmModel && llmModel !== agent.llmModel) {
        const { getUserPlanCapabilities } = await import("../services/membership-service");
        const capabilities = await getUserPlanCapabilities(req.userId!);
        
        if (!capabilities.canChooseLlm) {
          const { or } = await import("drizzle-orm");
          const requestedModel = await db
            .select({ tier: llmModels.tier })
            .from(llmModels)
            .where(or(eq(llmModels.name, llmModel), eq(llmModels.modelId, llmModel)))
            .limit(1);
          
          const modelTier = requestedModel.length > 0 ? requestedModel[0].tier : null;
          
          if (modelTier && modelTier !== "free") {
            return res.status(403).json({
              error: "Plan upgrade required",
              message: `Your ${capabilities.planDisplayName} plan only allows free-tier LLM models. Please upgrade to Pro to use premium models.`,
              upgradeRequired: true
            });
          }
        }
      }

      if (switchingType) {
        try {
          await switchAgentType(agent, req.body.type, sanitizeAgentUpdateBody(req.body));
        } catch (error) {
          if (error instanceof AgentTypeSwitchError) return res.status(error.status).json({ error: error.message });
          throw error;
        }
        applyAgentVoiceExtrasLater(req.params.id); // AGT-07
        return res.json(await storage.getAgent(req.params.id));
      }

      // An agent on an OpenAI engine, or being moved to one, has nothing to sync at ElevenLabs (it would reject the
      // OpenAI model). Its old ElevenLabs agent is left as it is.
      const syncElevenLabs = !runsOnOpenAI(req.body.telephonyProvider ?? agent.telephonyProvider);

      if (agent.type === "flow") {
        if (agent.elevenLabsAgentId && syncElevenLabs) {
          try {
            await FlowAgentService.updateInElevenLabs(
              agent.id,
              agent.elevenLabsAgentId,
              agent,
              {
                name,
                flowId: newFlowId,
                elevenLabsVoiceId,
                systemPrompt,
                firstMessage: req.body.firstMessage,
                language,
                llmModel,
                temperature: req.body.temperature,
                maxDurationSeconds: newMaxDuration,
                detectLanguageEnabled,
                knowledgeBaseIds,
                voiceStability,
                voiceSimilarityBoost,
                voiceSpeed,
                turnTimeout,
                expressiveMode,
              }
            );
          } catch (syncError: any) {
            console.error(`❌ Flow agent ElevenLabs sync failed:`);
            console.error(`   Agent ID: ${agent.id}`);
            console.error(`   ElevenLabs Agent ID: ${agent.elevenLabsAgentId}`);
            console.error(`   Flow ID: ${newFlowId || agent.flowId || "none"}`);
            console.error(`   Error: ${syncError.message}`);
            if (syncError.details) {
              console.error(`   Details:`, JSON.stringify(syncError.details, null, 2));
            }
            if (syncError.stack) {
              console.error(`   Stack:`, syncError.stack.split("\n").slice(0, 5).join("\n"));
            }
            return res.status(500).json({ 
              error: "Failed to sync changes to ElevenLabs",
              details: syncError.message 
            });
          }
        }
        
        let resolvedLlmModel: string | null = agent.llmModel;
        if (llmModel) {
          const modelRecord = await db
            .select({ modelId: llmModels.modelId })
            .from(llmModels)
            .where(eq(llmModels.name, llmModel))
            .limit(1);
          resolvedLlmModel = modelRecord.length > 0 ? modelRecord[0].modelId : llmModel;
        }
        
        const flowAgentUpdateBody = {
          ...sanitizeAgentUpdateBody(req.body),
          llmModel: resolvedLlmModel || agent.llmModel,
          temperature: req.body.temperature !== undefined ? req.body.temperature : agent.temperature,
          knowledgeBaseIds: knowledgeBaseIds !== undefined ? knowledgeBaseIds : agent.knowledgeBaseIds,
        };
        await storage.updateAgent(req.params.id, flowAgentUpdateBody);
        const updatedAgent = await storage.getAgent(req.params.id);
        applyAgentVoiceExtrasLater(req.params.id); // AGT-07
        return res.json(updatedAgent);
      }

      if (agent.type === "incoming") {
        await storage.updateAgent(req.params.id, sanitizeAgentUpdateBody(req.body));

        const updatedAgent = await storage.getAgent(req.params.id);
        if (!updatedAgent) {
          return res.status(500).json({ error: "Failed to retrieve updated agent" });
        }
        
        if (updatedAgent.elevenLabsAgentId && syncElevenLabs) {
          try {
            let whatsappTemplateNames: string[] = [];
            const effectiveWhatsappEnabled = messagingWhatsappEnabled !== undefined
              ? messagingWhatsappEnabled
              : agent.messagingWhatsappEnabled;
            if (effectiveWhatsappEnabled) {
              whatsappTemplateNames = await fetchWhatsappTemplateNames(req.userId!);
            }

            await IncomingAgentService.updateInElevenLabs(
              agent.id,
              updatedAgent.elevenLabsAgentId,
              agent,
              {
                name,
                systemPrompt,
                elevenLabsVoiceId,
                firstMessage: req.body.firstMessage,
                language,
                llmModel,
                temperature: req.body.temperature,
                knowledgeBaseIds,
                transferEnabled,
                transferPhoneNumber,
                detectLanguageEnabled,
                endConversationEnabled,
                appointmentBookingEnabled,
                messagingEmailEnabled,
                messagingWhatsappEnabled,
                messagingWhatsappTemplates: whatsappTemplateNames,
                messagingEmailSelectedTemplate: messagingEmailTemplate || updatedAgent.messagingEmailTemplate || undefined,
                messagingWhatsappSelectedTemplate: messagingWhatsappTemplate || updatedAgent.messagingWhatsappTemplate || undefined,
                messagingWhatsappVariables: messagingWhatsappVariables || updatedAgent.messagingWhatsappVariables || undefined,
                expressiveMode,
                voiceStability,
                voiceSimilarityBoost,
                voiceSpeed,
                turnTimeout,
                databaseAgentId: agent.id,
              }
            );
          } catch (error: any) {
            console.error("Failed to sync Incoming agent to ElevenLabs:", error);
          }
        }

        applyAgentVoiceExtrasLater(req.params.id); // AGT-07
        return res.json(updatedAgent);
      }

      await storage.updateAgent(req.params.id, sanitizeAgentUpdateBody(req.body));
      const updatedAgent = await storage.getAgent(req.params.id);
      if (!updatedAgent) {
        return res.status(500).json({ error: "Failed to retrieve updated agent" });
      }

      res.json(updatedAgent);
    } catch (error: any) {
      console.error("Update agent error:", error);
      res.status(500).json({ error: "Failed to update agent" });
    }
  });

  router.delete("/api/agents/:id", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const agent = await storage.getAgent(req.params.id);
      if (!agent || agent.userId !== req.userId) {
        return res.status(404).json({ error: "Agent not found" });
      }

      if (agent.elevenLabsAgentId) {
        try {
          const credential = await ElevenLabsPoolService.getCredentialForAgent(agent.id);
          if (credential) {
            const agentElevenLabsService = new ElevenLabsService(credential.apiKey);
            await agentElevenLabsService.deleteAgent(agent.elevenLabsAgentId);
            console.log(`✅ Deleted agent ${agent.name} from ElevenLabs (${agent.elevenLabsAgentId})`);
          } else {
            await elevenLabsService.deleteAgent(agent.elevenLabsAgentId);
            console.log(`✅ Deleted agent ${agent.name} from ElevenLabs using default credential`);
          }
        } catch (elevenLabsError: any) {
          console.error(`⚠️ Failed to delete from ElevenLabs (will still delete from database):`, elevenLabsError.message);
        }
      }

      if (agent.elevenLabsCredentialId) {
        try {
          await ElevenLabsPoolService.updateAssignmentCount(agent.elevenLabsCredentialId, false);
          console.log(`📊 [Agent Delete] Decremented agent count for credential ${agent.elevenLabsCredentialId}`);
        } catch (countError) {
          console.warn("Failed to update credential agent count:", countError);
        }
      }

      await storage.deleteAgent(req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Delete agent error:", error);
      res.status(500).json({ error: "Failed to delete agent" });
    }
  });

  // ========================================
  // Knowledge Base Routes
  // ========================================

  router.get("/api/knowledge-base", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const items = await storage.getUserKnowledgeBase(req.userId!);
      res.json(items);
    } catch (error: any) {
      console.error("Get knowledge base error:", error);
      res.status(500).json({ error: "Failed to get knowledge base" });
    }
  });

  router.post("/api/knowledge-base", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { type, title, content, url, metadata } = req.body;

      if (!type || !title) {
        return res.status(400).json({ error: "Type and title are required" });
      }

      const currentCount = await storage.getUserKnowledgeBaseCount(req.userId!);
      const limits = await storage.getUserEffectiveLimits(req.userId!);
      const maxKnowledgeBases = typeof limits.maxKnowledgeBases === "number" ? limits.maxKnowledgeBases : 5;
      
      // Skip limit check if explicitly unlimited (999 or -1)
      if (maxKnowledgeBases !== 999 && maxKnowledgeBases !== -1 && currentCount >= maxKnowledgeBases) {
        return res.status(403).json({ 
          error: `Knowledge base limit reached (${maxKnowledgeBases}). Upgrade your plan or contact support to increase your limit.`
        });
      }

      const storageSize = content ? content.length : 0;

      const item = await storage.createKnowledgeBaseItem({
        userId: req.userId!,
        type,
        title,
        content: content || null,
        url: url || null,
        fileUrl: null,
        metadata: metadata || null,
        storageSize,
      });

      res.json(item);
    } catch (error: any) {
      console.error("Create knowledge base item error:", error);
      res.status(500).json({ error: "Failed to create knowledge base item" });
    }
  });

  router.post("/api/knowledge-base/upload", authenticateHybrid, upload.single("file"), async (req: AuthRequest, res: Response) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "No file uploaded" });
      }

      const currentCount = await storage.getUserKnowledgeBaseCount(req.userId!);
      const limits = await storage.getUserEffectiveLimits(req.userId!);
      const maxKnowledgeBases = typeof limits.maxKnowledgeBases === "number" ? limits.maxKnowledgeBases : 5;
      
      // Skip limit check if explicitly unlimited (999 or -1)
      if (maxKnowledgeBases !== 999 && maxKnowledgeBases !== -1 && currentCount >= maxKnowledgeBases) {
        return res.status(403).json({ 
          error: `Knowledge base limit reached (${maxKnowledgeBases}). Upgrade your plan or contact support to increase your limit.`
        });
      }

      const { name } = req.body;
      const filename = req.file.originalname;
      
      if (req.file.size > 20 * 1024 * 1024) {
        return res.status(400).json({ error: "File size exceeds 20MB limit" });
      }

      const elevenLabsResult = await elevenLabsService.uploadKnowledgeBaseFile(
        req.file.buffer,
        filename,
        name || filename
      );

      const item = await storage.createKnowledgeBaseItem({
        userId: req.userId!,
        type: "file",
        title: name || filename,
        content: null,
        url: null,
        fileUrl: filename,
        elevenLabsDocId: elevenLabsResult.id,
        metadata: { filename, mimeType: req.file.mimetype },
        storageSize: req.file.size,
      });

      res.json(item);
    } catch (error: any) {
      console.error("Upload knowledge base file error:", error);
      res.status(500).json({ error: "Failed to upload file" });
    }
  });

  router.post("/api/knowledge-base/url", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { url, name } = req.body;

      if (!url) {
        return res.status(400).json({ error: "URL is required" });
      }

      const currentCount = await storage.getUserKnowledgeBaseCount(req.userId!);
      const limits = await storage.getUserEffectiveLimits(req.userId!);
      const maxKnowledgeBases = typeof limits.maxKnowledgeBases === "number" ? limits.maxKnowledgeBases : 5;
      
      // Skip limit check if explicitly unlimited (999 or -1)
      if (maxKnowledgeBases !== 999 && maxKnowledgeBases !== -1 && currentCount >= maxKnowledgeBases) {
        return res.status(403).json({ 
          error: `Knowledge base limit reached (${maxKnowledgeBases}). Upgrade your plan or contact support to increase your limit.`
        });
      }

      const elevenLabsResult = await elevenLabsService.addKnowledgeBaseFromUrl(url, name);

      const item = await storage.createKnowledgeBaseItem({
        userId: req.userId!,
        type: "url",
        title: name || url,
        content: null,
        url: url,
        fileUrl: null,
        elevenLabsDocId: elevenLabsResult.id,
        metadata: { url },
        storageSize: 0,
      });

      res.json(item);
    } catch (error: any) {
      console.error("Add knowledge base URL error:", error);
      res.status(500).json({ error: "Failed to add URL" });
    }
  });

  router.post("/api/knowledge-base/text", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const { text, name } = req.body;

      if (!text || !name) {
        return res.status(400).json({ error: "Text and name are required" });
      }

      const currentCount = await storage.getUserKnowledgeBaseCount(req.userId!);
      const limits = await storage.getUserEffectiveLimits(req.userId!);
      const maxKnowledgeBases = typeof limits.maxKnowledgeBases === "number" ? limits.maxKnowledgeBases : 5;
      
      // Skip limit check if explicitly unlimited (999 or -1)
      if (maxKnowledgeBases !== 999 && maxKnowledgeBases !== -1 && currentCount >= maxKnowledgeBases) {
        return res.status(403).json({ 
          error: `Knowledge base limit reached (${maxKnowledgeBases}). Upgrade your plan or contact support to increase your limit.`
        });
      }

      if (text.length > 300000) {
        return res.status(400).json({ error: "Text exceeds 300,000 character limit" });
      }

      const elevenLabsResult = await elevenLabsService.addKnowledgeBaseFromText(text, name);

      const item = await storage.createKnowledgeBaseItem({
        userId: req.userId!,
        type: "text",
        title: name,
        content: text,
        url: null,
        fileUrl: null,
        elevenLabsDocId: elevenLabsResult.id,
        metadata: null,
        storageSize: text.length,
      });

      res.json(item);
    } catch (error: any) {
      console.error("Add knowledge base text error:", error);
      res.status(500).json({ error: "Failed to add text" });
    }
  });

  router.delete("/api/knowledge-base/:id", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const item = await storage.getKnowledgeBaseItem(req.params.id);
      if (!item || item.userId !== req.userId) {
        return res.status(404).json({ error: "Knowledge base item not found" });
      }

      if (item.elevenLabsDocId) {
        try {
          await elevenLabsService.deleteKnowledgeBase(item.elevenLabsDocId);
        } catch (elevenLabsError: any) {
          console.error("Failed to delete from ElevenLabs:", elevenLabsError.message);
        }
      }

      await storage.deleteKnowledgeBaseItem(req.params.id);
      res.json({ success: true });
    } catch (error: any) {
      console.error("Delete knowledge base item error:", error);
      res.status(500).json({ error: "Failed to delete knowledge base item" });
    }
  });

  // ========================================
  // Agent Version History Routes
  // ========================================
  
  router.get("/api/agents/:agentId/versions", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const agent = await storage.getAgent(req.params.agentId);
      if (!agent) {
        return res.status(404).json({ error: "Agent not found" });
      }
      if (agent.userId !== req.userId) {
        return res.status(403).json({ error: "Access denied" });
      }
      
      const versions = await storage.getAgentVersions(req.params.agentId);
      res.json(versions);
    } catch (error: any) {
      console.error("Get agent versions error:", error);
      res.status(500).json({ error: "Failed to get agent versions" });
    }
  });

  router.get("/api/agents/:agentId/versions/:versionNumber", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const agent = await storage.getAgent(req.params.agentId);
      if (!agent) {
        return res.status(404).json({ error: "Agent not found" });
      }
      if (agent.userId !== req.userId) {
        return res.status(403).json({ error: "Access denied" });
      }
      
      const versionNumber = parseInt(req.params.versionNumber, 10);
      if (isNaN(versionNumber)) {
        return res.status(400).json({ error: "Invalid version number" });
      }
      
      const version = await storage.getAgentVersionByNumber(req.params.agentId, versionNumber);
      if (!version) {
        return res.status(404).json({ error: "Version not found" });
      }
      
      res.json(version);
    } catch (error: any) {
      console.error("Get agent version error:", error);
      res.status(500).json({ error: "Failed to get agent version" });
    }
  });

  router.post("/api/agents/:agentId/versions/:versionNumber/rollback", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    // AGT-06: a rollback is a change too: the scenarios run again on the restored version.
    res.on("finish", () => {
      if (res.statusCode >= 300 || !req.userId) return;
      import("../agent-sandbox/service").then((m) => m.afterAgentChange(req.userId!, req.params.agentId))
        .catch((e) => console.warn("[Agent sandbox] regression not scheduled:", e?.message ?? e));
    });
    try {
      const agent = await storage.getAgent(req.params.agentId);
      if (!agent) {
        return res.status(404).json({ error: "Agent not found" });
      }
      if (agent.userId !== req.userId) {
        return res.status(403).json({ error: "Access denied" });
      }
      
      const versionNumber = parseInt(req.params.versionNumber, 10);
      if (isNaN(versionNumber)) {
        return res.status(400).json({ error: "Invalid version number" });
      }
      
      const targetVersion = await storage.getAgentVersionByNumber(req.params.agentId, versionNumber);
      if (!targetVersion) {
        return res.status(404).json({ error: "Version not found" });
      }
      
      const latestVersion = await storage.getLatestAgentVersion(req.params.agentId);
      const nextVersionNumber = (latestVersion?.versionNumber || 0) + 1;
      
      const currentSnapshot = {
        name: agent.name,
        type: agent.type,
        voiceTone: agent.voiceTone,
        personality: agent.personality,
        systemPrompt: agent.systemPrompt,
        language: agent.language,
        firstMessage: agent.firstMessage,
        llmModel: agent.llmModel,
        temperature: agent.temperature,
        elevenLabsVoiceId: agent.elevenLabsVoiceId,
        voiceStability: agent.voiceStability,
        voiceSimilarityBoost: agent.voiceSimilarityBoost,
        voiceSpeed: agent.voiceSpeed,
        transferPhoneNumber: agent.transferPhoneNumber,
        transferEnabled: agent.transferEnabled,
        detectLanguageEnabled: agent.detectLanguageEnabled,
        endConversationEnabled: agent.endConversationEnabled,
        knowledgeBaseIds: agent.knowledgeBaseIds,
        maxDurationSeconds: agent.maxDurationSeconds,
        config: agent.config as Record<string, unknown> | null,
      };
      
      await storage.createAgentVersion({
        agentId: req.params.agentId,
        versionNumber: nextVersionNumber,
        snapshot: { ...currentSnapshot, permissions: await permissionsOf(req.userId!, req.params.agentId), playbook: await playbookOfAgent(req.userId!, req.params.agentId) },
        changesSummary: `Snapshot before rollback to version ${versionNumber}`,
        changedFields: [],
        editedBy: req.userId!,
        note: req.body.note || null,
      });
      
      const targetSnapshot = targetVersion.snapshot as typeof currentSnapshot;
      await storage.updateAgent(req.params.agentId, {
        name: targetSnapshot.name,
        voiceTone: targetSnapshot.voiceTone,
        personality: targetSnapshot.personality,
        systemPrompt: targetSnapshot.systemPrompt,
        language: targetSnapshot.language,
        firstMessage: targetSnapshot.firstMessage,
        llmModel: targetSnapshot.llmModel,
        temperature: targetSnapshot.temperature,
        elevenLabsVoiceId: targetSnapshot.elevenLabsVoiceId,
        voiceStability: targetSnapshot.voiceStability,
        voiceSimilarityBoost: targetSnapshot.voiceSimilarityBoost,
        voiceSpeed: targetSnapshot.voiceSpeed,
        transferPhoneNumber: targetSnapshot.transferPhoneNumber,
        transferEnabled: targetSnapshot.transferEnabled,
        detectLanguageEnabled: targetSnapshot.detectLanguageEnabled,
        endConversationEnabled: targetSnapshot.endConversationEnabled,
        knowledgeBaseIds: targetSnapshot.knowledgeBaseIds,
        maxDurationSeconds: targetSnapshot.maxDurationSeconds,
        config: targetSnapshot.config,
        updatedAt: new Date(),
      });
      // AGT-03: the permissions matrix as it was in that version (versions from before AGT-03 keep today's rules).
      await restorePermissions(req.userId!, req.params.agentId, targetVersion.snapshot as { permissions?: PermissionEntry[] }, req.userId!);
      // AGT-02: the AI employee (playbook, instructions) goes back with it, on every channel.
      await restoreFromAgentVersion(req.userId!, req.params.agentId, targetVersion.snapshot as { systemPrompt?: string; playbook?: unknown }, req.userId!)
        .catch((e) => console.warn("[AI employees] employee not rolled back with the agent:", e?.message ?? e));
      
      if (agent.elevenLabsAgentId) {
        try {
          const credential = await ElevenLabsPoolService.getCredentialForAgent(agent.id);
          if (credential) {
            const rollbackElevenLabsService = new ElevenLabsService(credential.apiKey);
            await rollbackElevenLabsService.updateAgent(agent.elevenLabsAgentId, {
              name: targetSnapshot.name,
              first_message: targetSnapshot.firstMessage || undefined,
              prompt: targetSnapshot.systemPrompt || undefined,
              voice_id: targetSnapshot.elevenLabsVoiceId || undefined,
              language: targetSnapshot.language || "en",
              model: targetSnapshot.llmModel || undefined,
              temperature: targetSnapshot.temperature || undefined,
            });
          }
        } catch (syncError) {
          console.warn("Failed to sync rollback with ElevenLabs:", syncError);
        }
      }
      
      const updatedAgent = await storage.getAgent(req.params.agentId);
      
      res.json({
        success: true,
        message: `Rolled back to version ${versionNumber}`,
        agent: updatedAgent,
        previousVersionNumber: nextVersionNumber,
      });
    } catch (error: any) {
      console.error("Rollback agent version error:", error);
      res.status(500).json({ error: "Failed to rollback agent version" });
    }
  });

  // ========================================
  // Voices Routes (Agent-related)
  // ========================================

  router.get("/api/voices", authenticateHybrid, async (req: AuthRequest, res: Response) => {
    try {
      const voices = await storage.getUserVoices(req.userId!);
      res.json(voices);
    } catch (error: any) {
      console.error("Get voices error:", error);
      res.status(500).json({ error: "Failed to get voices" });
    }
  });

  router.post("/api/voices/preview", authenticateHybrid, strictRateLimiter, async (req: AuthRequest, res: Response) => {
    try {
      const { voiceId, text, voiceSettings, modelId, language } = req.body;
      
      if (!voiceId) {
        return res.status(400).json({ error: "Voice ID is required" });
      }
      
      const defaultPreviewTexts: Record<string, string> = {
        en: "Hello! This is a preview of how I'll sound. I can adjust my tone and style based on your preferences.",
        es: "¡Hola! Esta es una vista previa de cómo sonaré. Puedo ajustar mi tono y estilo según tus preferencias.",
        fr: "Bonjour ! Voici un aperçu de ma voix. Je peux ajuster mon ton et mon style selon vos préférences.",
        de: "Hallo! Dies ist eine Vorschau meiner Stimme. Ich kann meinen Ton und Stil an Ihre Wünsche anpassen.",
        it: "Ciao! Questa è un'anteprima di come suonerò. Posso adattare il mio tono e stile in base alle tue preferenze.",
        pt: "Olá! Esta é uma prévia de como vou soar. Posso ajustar meu tom e estilo de acordo com suas preferências.",
        ar: "مرحباً! هذه معاينة لصوتي. يمكنني تعديل نبرتي وأسلوبي حسب تفضيلاتك.",
        hi: "नमस्ते! यह मेरी आवाज़ का पूर्वावलोकन है। मैं आपकी पसंद के अनुसार अपनी आवाज़ और शैली बदल सकता हूँ।",
        ja: "こんにちは！これは私の声のプレビューです。あなたの好みに合わせてトーンやスタイルを調整できます。",
        ko: "안녕하세요! 이것은 제 목소리의 미리보기입니다. 귀하의 선호도에 따라 톤과 스타일을 조정할 수 있습니다.",
        zh: "你好！这是我声音的预览。我可以根据你的喜好调整语调和风格。",
        nl: "Hallo! Dit is een voorbeeld van hoe ik zal klinken. Ik kan mijn toon en stijl aanpassen aan uw voorkeuren.",
        pl: "Cześć! To podgląd mojego głosu. Mogę dostosować ton i styl do Twoich preferencji.",
        ru: "Привет! Это предварительный просмотр моего голоса. Я могу настроить тон и стиль в соответствии с вашими предпочтениями.",
        tr: "Merhaba! Bu sesimin bir ön izlemesidir. Tercihlerinize göre tonumu ve tarzımı ayarlayabilirim.",
        uk: "Привіт! Це попередній перегляд мого голосу. Я можу налаштувати тон і стиль відповідно до ваших уподобань.",
      };
      const langKey = language ? language.substring(0, 2).toLowerCase() : "en";
      const previewText = text || defaultPreviewTexts[langKey] || defaultPreviewTexts["en"];
      
      if (previewText.length > 500) {
        return res.status(400).json({ error: "Preview text cannot exceed 500 characters" });
      }
      
      const elevenKey = await ElevenLabsPoolService.getApiKeyForUserWithEnvFallback(req.userId!);
      if (!elevenKey) {
        return res.status(500).json({ error: "No available ElevenLabs API keys" });
      }

      const previewService = new ElevenLabsService(elevenKey);
      
      const audioBuffer = await previewService.generateVoicePreview({
        voiceId,
        text: previewText,
        voiceSettings,
        modelId,
      });
      
      res.setHeader("Content-Type", "audio/mpeg");
      res.setHeader("Content-Length", audioBuffer.length);
      res.setHeader("Cache-Control", "no-cache");
      
      res.send(audioBuffer);
    } catch (error: any) {
      console.error("Voice preview error:", error);
      // ElevenLabs returns specific, actionable failures that a blanket 500 used to swallow.
      // The important one is 402 paid_plan_required: a free-tier ElevenLabs account cannot
      // synthesize Voice Library voices, which is exactly what the Voice Library tab offers.
      // Surfacing it lets the user see "needs a paid plan" instead of a meaningless
      // "Failed to generate voice preview". ExternalServiceError puts the upstream HTTP
      // status in context.statusCode (see server/services/elevenlabs.ts).
      const upstreamStatus = Number(error?.context?.statusCode) || 0;
      if (upstreamStatus === 402) {
        return res.status(402).json({
          error:
            "This voice requires a paid ElevenLabs plan. Voice Library voices cannot be previewed or used on the free tier.",
          code: "ELEVENLABS_PLAN_REQUIRED",
        });
      }
      if (upstreamStatus === 401 || upstreamStatus === 403) {
        return res.status(502).json({
          error: "ElevenLabs rejected the configured API key. Check the key in Admin settings.",
          code: "ELEVENLABS_AUTH_FAILED",
        });
      }
      if (upstreamStatus === 429) {
        return res.status(429).json({
          error: "ElevenLabs rate limit reached. Please try again in a moment.",
          code: "ELEVENLABS_RATE_LIMITED",
        });
      }
      res.status(500).json({ error: "Failed to generate voice preview" });
    }
  });

  // ========================================
  // OpenAI Voice Preview Route
  // ========================================

  router.post("/api/openai/voices/preview", authenticateHybrid, strictRateLimiter, async (req: AuthRequest, res: Response) => {
    try {
      const { voiceId, text, speed } = req.body;
      
      if (!voiceId) {
        return res.status(400).json({ error: "Voice ID is required" });
      }
      
      const validVoices = ["alloy", "echo", "shimmer", "ash", "ballad", "coral", "sage", "verse", "cedar", "marin"];
      if (!validVoices.includes(voiceId)) {
        return res.status(400).json({ error: `Invalid voice. Must be one of: ${validVoices.join(", ")}` });
      }
      
      const previewText = text || "Hello! This is a preview of how I'll sound. I can adjust my tone and style based on your preferences.";
      
      if (previewText.length > 500) {
        return res.status(400).json({ error: "Preview text cannot exceed 500 characters" });
      }
      
      const poolOpenAi = await OpenAIPoolService.getLeastLoadedCredential();
      const openaiKey = poolOpenAi?.apiKey || openAiKey();

      if (!openaiKey) {
        return res.status(500).json({
          error:
            "No available OpenAI API keys (add a pool key in admin, set openai_api_key in settings, or OPENAI_API_KEY in environment)",
        });
      }

      const response = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openaiKey}`,
          "Content-Type": "application/json",
        },
        // gpt-4o-mini-tts speaks every voice the phone agent can use; tts-1 knew only nine of them, so previewing
        // ballad, verse, marin or cedar failed. It has no speed setting: a pace other than normal is asked for.
        body: JSON.stringify({
          model: "gpt-4o-mini-tts",
          input: previewText,
          voice: voiceId,
          response_format: "mp3",
          ...(previewPace(speed) ? { instructions: previewPace(speed) } : {}),
        }),
      });
      
      if (!response.ok) {
        const errorText = await response.text();
        console.error("OpenAI TTS error:", errorText);
        return res.status(502).json({ error: "OpenAI could not create this voice sample. Please try again in a moment." });
      }
      
      const audioBuffer = Buffer.from(await response.arrayBuffer());
      
      res.setHeader("Content-Type", "audio/mpeg");
      res.setHeader("Content-Length", audioBuffer.length);
      res.setHeader("Cache-Control", "no-cache");
      
      res.send(audioBuffer);
    } catch (error: any) {
      console.error("OpenAI voice preview error:", error);
      res.status(500).json({ error: "Failed to generate voice preview" });
    }
  });

  return router;
}
