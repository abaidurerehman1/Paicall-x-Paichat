"use strict";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { storage } from "../../storage";
import { callInternalApi } from "../internal-api-client";
import { McpAuthContext, hasScope, scopeErrorResult, jsonResult, errorResult, notFoundResult, validationResult } from "../context";
import { filterVoices, VOICE_FILTER_KEYS, voiceFacets, voiceLabel, type LabelledVoice } from "@shared/voice";
import { OPENAI_VOICES } from "@shared/ai-employees";

export function registerAgentTools(server: McpServer, ctx: McpAuthContext): void {
  server.registerTool(
    "list_agents",
    {
      title: "List Agents",
      description: "List all voice agents belonging to your account, optionally filtered by type.",
      inputSchema: {
        type: z.enum(["incoming", "flow"]).optional().describe("Filter to only 'incoming' (inbound/general-purpose) or 'flow' (visual Flow Builder) agents."),
      },
    },
    async ({ type }) => {
      if (!hasScope(ctx, "agents:read")) return scopeErrorResult("agents:read");
      let agents = await storage.getUserAgents(ctx.userId);
      if (type) agents = agents.filter((a) => a.type === type);
      return jsonResult(agents.map((a) => ({ id: a.id, name: a.name, type: a.type, telephonyProvider: a.telephonyProvider, createdAt: a.createdAt })));
    }
  );

  server.registerTool(
    "get_agent",
    {
      title: "Get Agent",
      description: "Get full configuration details for one agent by id.",
      inputSchema: {
        agentId: z.string().describe("The agent's id, from list_agents."),
      },
    },
    async ({ agentId }) => {
      if (!hasScope(ctx, "agents:read")) return scopeErrorResult("agents:read");
      const agent = await storage.getAgent(agentId);
      if (!agent || agent.userId !== ctx.userId) {
        return notFoundResult(`No agent found with id "${agentId}"`);
      }
      return jsonResult(agent);
    }
  );

  // Shared between create_agent and update_agent so both stay in sync with what
  // POST/PATCH /api/agents actually accepts (server/routes/agent-routes.ts).
  const agentConfigFields = {
    voiceTone: z.string().optional().describe("Required for type=flow (and settable for type=incoming): e.g. 'friendly', 'professional', 'energetic'."),
    personality: z.string().optional().describe("Required for type=flow (and settable for type=incoming): e.g. 'helpful', 'empathetic assistant'."),
    llmModel: z.string().optional().describe("LLM model name or id to use, e.g. 'gpt-4o-mini'. Defaults to the account/admin default if omitted."),
    temperature: z.number().min(0).max(1).optional().describe("LLM sampling temperature (0-1)."),
    knowledgeBaseIds: z.array(z.string()).optional().describe("Knowledge base item ids (from list_knowledge_base) to attach to this agent."),
    transferEnabled: z.boolean().optional().describe("Whether the agent can transfer the call to a human."),
    transferPhoneNumber: z.string().optional().describe("Phone number to transfer to. Required if transferEnabled is true."),
    transferMessage: z.string().optional().describe("What the agent says before transferring the call."),
    detectLanguageEnabled: z.boolean().optional().describe("Auto-detect the caller's language mid-call."),
    endConversationEnabled: z.boolean().optional().describe("Let the agent end the call on its own when the conversation is done."),
    appointmentBookingEnabled: z.boolean().optional().describe("Enable native appointment booking for this agent (an alternative to a custom webhook)."),
    messagingEmailEnabled: z.boolean().optional().describe("Enable the agent sending follow-up emails."),
    messagingEmailTemplate: z.string().optional().describe("Email template name to use, if messagingEmailEnabled."),
    messagingWhatsappEnabled: z.boolean().optional().describe("Enable native WhatsApp messaging for this agent (requires a WhatsApp provider connected on the account)."),
    messagingWhatsappTemplate: z.string().optional().describe("WhatsApp template name to use, if messagingWhatsappEnabled."),
    messagingWhatsappVariables: z.string().optional().describe("Variable substitutions for the WhatsApp template, as the provider's expected string format."),
    expressiveMode: z.boolean().optional().describe("Enable more expressive/emotive voice delivery, if supported by the voice provider."),
    voiceStability: z.number().optional().describe("ElevenLabs voice stability (0-1)."),
    voiceSimilarityBoost: z.number().optional().describe("ElevenLabs voice similarity boost (0-1)."),
    voiceSpeed: z.number().optional().describe("Voice playback speed multiplier."),
    turnTimeout: z.number().optional().describe("Seconds of caller silence before the agent takes its turn."),
    openaiVoice: z.string().optional().describe("OpenAI voice name (e.g. 'alloy'), for OpenAI-based telephony providers instead of elevenLabsVoiceId."),
  };

  server.registerTool(
    "create_agent",
    {
      title: "Create Agent",
      description:
        "Create a new voice agent. 'incoming' agents handle live calls with a system prompt and voice; 'flow' agents run a pre-built visual conversation flow (create one first with generate_flow or create_flow) and require voiceTone + personality instead of a systemPrompt. This provisions real infra (e.g. an ElevenLabs conversational agent) and counts against your plan's agent limit.",
      inputSchema: {
        type: z.enum(["incoming", "flow"]).describe("Agent type."),
        name: z.string().min(1).max(100).describe("Display name for the agent."),
        systemPrompt: z.string().optional().describe("Required for type=incoming: the agent's system prompt / personality and instructions."),
        elevenLabsVoiceId: z.string().optional().describe("Required for type=incoming (unless using an OpenAI-based provider): the ElevenLabs voice id to speak with."),
        flowId: z.string().optional().describe("Required for type=flow: the id of an existing flow (from list_flows/create_flow/generate_flow) this agent will run."),
        firstMessage: z.string().optional().describe("What the agent says first when a call connects."),
        language: z.string().optional().describe("Language code, e.g. 'en'."),
        telephonyProvider: z.string().optional().describe("Telephony provider, e.g. 'twilio', 'plivo', 'twilio_openai', 'plivo_openai'. Defaults to 'twilio' if omitted."),
        ...agentConfigFields,
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (args) => {
      if (!hasScope(ctx, "agents:write")) return scopeErrorResult("agents:write");

      if (args.type === "incoming" && !args.systemPrompt) {
        return validationResult("systemPrompt is required when type=incoming");
      }
      if (args.type === "flow" && !args.flowId) {
        return validationResult("flowId is required when type=flow - create a flow first with generate_flow or create_flow");
      }
      if (args.type === "flow" && (!args.voiceTone || !args.personality)) {
        return validationResult("voiceTone and personality are required when type=flow");
      }
      if (args.transferEnabled && !args.transferPhoneNumber?.trim()) {
        return validationResult("transferPhoneNumber is required when transferEnabled is true");
      }

      const result = await callInternalApi(ctx.userId, ctx.role, "POST", "/api/agents", args);
      if (!result.ok) {
        return errorResult(`Failed to create agent (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "update_agent",
    {
      title: "Update Agent",
      description: "Update an existing agent's configuration. Only the fields you provide are changed; everything else is left as-is.",
      inputSchema: {
        agentId: z.string().describe("The agent's id, from list_agents."),
        name: z.string().min(1).max(100).optional(),
        systemPrompt: z.string().optional(),
        firstMessage: z.string().optional(),
        elevenLabsVoiceId: z.string().optional(),
        language: z.string().optional(),
        flowId: z.string().optional().describe("Switch a flow agent to run a different flow."),
        ...agentConfigFields,
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async ({ agentId, ...updates }) => {
      if (!hasScope(ctx, "agents:write")) return scopeErrorResult("agents:write");
      if (Object.keys(updates).length === 0) {
        return validationResult("Provide at least one field to update");
      }
      if (updates.transferEnabled === true && !updates.transferPhoneNumber?.trim()) {
        return validationResult("transferPhoneNumber is required when setting transferEnabled to true");
      }

      const result = await callInternalApi(ctx.userId, ctx.role, "PATCH", `/api/agents/${agentId}`, updates);
      if (!result.ok) {
        return errorResult(`Failed to update agent (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "delete_agent",
    {
      title: "Delete Agent",
      description: "Permanently delete an agent. This cannot be undone - any campaign or phone number still using this agent will stop working until reassigned.",
      inputSchema: {
        agentId: z.string().describe("The agent's id, from list_agents."),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ agentId }) => {
      if (!hasScope(ctx, "agents:write")) return scopeErrorResult("agents:write");
      const result = await callInternalApi(ctx.userId, ctx.role, "DELETE", `/api/agents/${agentId}`);
      if (!result.ok) {
        return errorResult(`Failed to delete agent (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult({ deleted: true, agentId });
    }
  );

  server.registerTool(
    "list_voices",
    {
      title: "List Voices",
      description:
        "The voices an agent can speak with, to choose one before create_agent / create_ai_employee. ElevenLabs voices (for telephonyProvider 'twilio' / 'plivo' with ElevenLabs: use voiceId as elevenLabsVoiceId) can be filtered by language, accent, gender, age and use case, as labelled by ElevenLabs. OpenAI voices (for 'twilio_openai' / 'plivo_openai' engines: use the id as the voice) are always listed.",
      inputSchema: {
        language: z.string().max(40).optional().describe("e.g. 'en', 'arabic'"),
        accent: z.string().max(40).optional().describe("e.g. 'british', 'american'"),
        gender: z.string().max(20).optional().describe("'female' or 'male'"),
        age: z.string().max(20).optional().describe("e.g. 'young', 'middle_aged'"),
        useCase: z.string().max(40).optional().describe("e.g. 'conversational', 'customer_service'"),
        search: z.string().max(60).optional().describe("Part of the voice's name or description."),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ language, accent, gender, age, useCase, search }) => {
      if (!hasScope(ctx, "agents:read")) return scopeErrorResult("agents:read");
      const result = await callInternalApi(ctx.userId, ctx.role, "GET", "/api/elevenlabs/voices");
      const all: Array<LabelledVoice & { description?: string; preview_url?: string }> = result.ok && Array.isArray(result.data) ? result.data : [];
      // Same form as the voices' labels ("British" → "british", "middle aged" → "middle_aged").
      const tidy = (v: string | undefined) => (v?.trim() ? v.trim().toLowerCase().replace(/[\s-]+/g, "_") : undefined);
      const filters = { language: tidy(language), accent: tidy(accent), gender: tidy(gender), age: tidy(age), use_case: tidy(useCase) };
      const matching = filterVoices(all, filters, search ?? "");
      const MAX = 30;
      return jsonResult({
        elevenLabs: {
          available: result.ok,
          total: all.length,
          matching: matching.length,
          returned: Math.min(matching.length, MAX),
          // When nothing matches, the values that exist (so the person can pick one).
          ...(matching.length ? {} : { choices: voiceFacets(all) }),
          voices: matching.slice(0, MAX).map((v) => ({
            voiceId: v.voice_id,
            name: v.name,
            ...Object.fromEntries(VOICE_FILTER_KEYS.map((k) => [k, voiceLabel(v, k)]).filter(([, value]) => value)),
            ...(v.description ? { description: String(v.description).slice(0, 160) } : {}),
          })),
        },
        openAi: { voices: OPENAI_VOICES, note: "For the OpenAI engines (twilio_openai, plivo_openai): not filtered by accent or language; they speak the call's language." },
      });
    }
  );
}
