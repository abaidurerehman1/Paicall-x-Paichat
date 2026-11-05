"use strict";
/**
 * AGT-01: AI employees over MCP — one employee with the same instructions and knowledge on the phone, website chat
 * and the messaging channels. Goes through /api/ai-employees (server/ai-employees/routes.ts), so every rule of the
 * agents and chatbots APIs applies. The agent tools (list_agents …) keep working on the channel agents.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { callInternalApi } from "../internal-api-client";
import { McpAuthContext, hasScope, scopeErrorResult, jsonResult, errorResult } from "../context";
import { EMPLOYEE_TOOLS, OPENAI_VOICES, PHONE_PROVIDERS } from "@shared/ai-employees";

const channels = z.object({
  phone: z.object({
    enabled: z.boolean().optional(),
    provider: z.enum(PHONE_PROVIDERS).optional().describe("Voice engine (only when the phone agent is created): twilio_openai (default), plivo, or twilio (ElevenLabs voice)."),
    voice: z.string().optional().describe(`OpenAI voice (${OPENAI_VOICES.join(", ")}) or, for provider twilio, the ElevenLabs voice id.`),
    firstMessage: z.string().max(500).optional(),
    transferNumber: z.string().optional().describe("E.164 number calls are transferred to (with the transfer_call tool)."),
  }).optional(),
  web_chat: z.object({ enabled: z.boolean().optional(), welcomeMessage: z.string().max(300).optional() }).optional(),
  whatsapp: z.object({ enabled: z.boolean() }).optional(),
  sms: z.object({ enabled: z.boolean() }).optional(),
  email: z.object({ enabled: z.boolean() }).optional(),
  messenger: z.object({ enabled: z.boolean() }).optional().describe("Messenger and Instagram DMs."),
}).optional().describe("Channels to switch on or off. WhatsApp, SMS, email and Messenger answer with the employee's chatbot.");

const fields = {
  name: z.string().min(1).max(100).optional(),
  role: z.string().max(100).optional().describe("e.g. 'leasing consultant'"),
  department: z.string().max(100).optional(),
  objectives: z.string().max(2000).optional(),
  instructions: z.string().max(20000).optional().describe("How the employee works; the same on every channel."),
  tone: z.string().max(200).optional(),
  languages: z.array(z.string()).max(10).optional().describe("Language codes, e.g. ['en', 'ar']"),
  knowledgeIds: z.array(z.string()).max(50).optional().describe("Chat knowledge document ids; searched on chat and on OpenAI-voice calls."),
  tools: z.array(z.enum(EMPLOYEE_TOOLS)).optional(),
  status: z.enum(["active", "paused"]).optional(),
  channels,
};

const out = (r: { ok: boolean; status: number; data: any }, what: string) =>
  r.ok ? jsonResult(r.data?.data ?? r.data) : errorResult(`Failed to ${what} (${r.status}): ${r.data?.error || JSON.stringify(r.data)}`);

export function registerAiEmployeeTools(server: McpServer, ctx: McpAuthContext): void {
  server.registerTool("list_ai_employees", {
    title: "List AI Employees",
    description: "List the account's AI employees with their channels (phone, website chat, WhatsApp, SMS, email, Messenger), status and last activity.",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => {
    if (!hasScope(ctx, "agents:read")) return scopeErrorResult("agents:read");
    return out(await callInternalApi(ctx.userId, ctx.role, "GET", "/api/ai-employees"), "list AI employees");
  });

  server.registerTool("get_ai_employee", {
    title: "Get AI Employee",
    description: "One AI employee: role, objectives, instructions, knowledge, tools, channels and the agent / chatbot ids behind them.",
    inputSchema: { employeeId: z.string() },
    annotations: { readOnlyHint: true },
  }, async ({ employeeId }) => {
    if (!hasScope(ctx, "agents:read")) return scopeErrorResult("agents:read");
    return out(await callInternalApi(ctx.userId, ctx.role, "GET", `/api/ai-employees/${encodeURIComponent(employeeId)}`), "get the AI employee");
  });

  server.registerTool("create_ai_employee", {
    title: "Create AI Employee",
    description: "Create an AI employee working on one or more channels with the same instructions and knowledge (e.g. phone and website chat).",
    inputSchema: { ...fields, name: z.string().min(1).max(100) },
  }, async (args) => {
    if (!hasScope(ctx, "agents:write")) return scopeErrorResult("agents:write");
    return out(await callInternalApi(ctx.userId, ctx.role, "POST", "/api/ai-employees", args), "create the AI employee");
  });

  server.registerTool("update_ai_employee", {
    title: "Update AI Employee",
    description: "Change an AI employee; instructions, knowledge and tools are written to every channel at once. Only the fields given change.",
    inputSchema: { employeeId: z.string(), ...fields },
  }, async ({ employeeId, ...updates }) => {
    if (!hasScope(ctx, "agents:write")) return scopeErrorResult("agents:write");
    return out(await callInternalApi(ctx.userId, ctx.role, "PATCH", `/api/ai-employees/${encodeURIComponent(employeeId)}`, updates), "update the AI employee");
  });
}
