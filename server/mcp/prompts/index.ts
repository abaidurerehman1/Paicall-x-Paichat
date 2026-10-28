"use strict";
/**
 * MCP Prompts: reusable, pre-built prompt templates for common workflows on this platform.
 * Unlike tools (single actions) or resources (raw data), a prompt returns a ready-to-send
 * message embedding real account data, so the client doesn't have to first call a tool,
 * then hand-assemble its own analysis prompt around the result.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { storage } from "../../storage";
import { CRMStorage } from "../../storage/crm-storage";
import { McpAuthContext, hasScope } from "../context";

function userMessage(text: string) {
  return { messages: [{ role: "user" as const, content: { type: "text" as const, text } }] };
}

function deniedPrompt(scope: string) {
  return userMessage(`This request cannot be completed: the connected API key is missing the required scope "${scope}".`);
}

export function registerPrompts(server: McpServer, ctx: McpAuthContext): void {
  server.registerPrompt(
    "analyze_campaign_performance",
    {
      title: "Analyze Campaign Performance",
      description: "Pulls a campaign's calls and produces a ready-to-send prompt asking for a performance analysis: conversion rate, common objections, sentiment breakdown, and recommended next steps.",
      argsSchema: { campaignId: z.string().describe("The campaign's id, from list_campaigns.") },
    },
    async ({ campaignId }) => {
      if (!hasScope(ctx, "campaigns:read") || !hasScope(ctx, "calls:read")) return deniedPrompt("campaigns:read and calls:read");

      const campaign = await storage.getCampaign(campaignId);
      if (!campaign || campaign.userId !== ctx.userId) {
        return userMessage(`No campaign found with id "${campaignId}".`);
      }
      const allCalls = await storage.getUserCalls(ctx.userId);
      const campaignCalls = allCalls.filter((c) => c.campaignId === campaignId);

      const summary = {
        campaign: { id: campaign.id, name: campaign.name, status: campaign.status, totalContacts: campaign.totalContacts },
        callCount: campaignCalls.length,
        byStatus: campaignCalls.reduce<Record<string, number>>((acc, c) => { acc[c.status] = (acc[c.status] || 0) + 1; return acc; }, {}),
        bySentiment: campaignCalls.reduce<Record<string, number>>((acc, c) => { const s = c.sentiment || "unknown"; acc[s] = (acc[s] || 0) + 1; return acc; }, {}),
        byClassification: campaignCalls.reduce<Record<string, number>>((acc, c) => { const cl = c.classification || "unclassified"; acc[cl] = (acc[cl] || 0) + 1; return acc; }, {}),
        sampleSummaries: campaignCalls.slice(0, 15).map((c) => c.aiSummary).filter(Boolean),
      };

      return userMessage(
        `Analyze the performance of the calling campaign "${campaign.name}" using the data below.\n\n` +
        `Cover: overall conversion/success rate, the most common objections or reasons calls didn't convert (look at the sample call summaries), sentiment trends, and 2-3 concrete recommendations to improve this campaign's results.\n\n` +
        `Campaign data:\n${JSON.stringify(summary, null, 2)}`
      );
    }
  );

  server.registerPrompt(
    "summarize_lead",
    {
      title: "Summarize CRM Lead",
      description: "Pulls a lead's details and notes and produces a ready-to-send prompt asking for a summary and a recommended next action.",
      argsSchema: { leadId: z.string().describe("The lead's id, from list_leads.") },
    },
    async ({ leadId }) => {
      if (!hasScope(ctx, "contacts:read")) return deniedPrompt("contacts:read");

      const lead = await CRMStorage.getLeadById(leadId, ctx.userId);
      if (!lead) {
        return userMessage(`No lead found with id "${leadId}".`);
      }
      const notes = await CRMStorage.getNotesByLead(leadId, ctx.userId);

      const data = {
        lead: {
          name: [lead.firstName, lead.lastName].filter(Boolean).join(" ") || null,
          phone: lead.phone,
          email: lead.email,
          company: lead.company,
          stage: lead.stage,
          leadScore: lead.leadScore,
          aiCategory: lead.aiCategory,
          aiSummary: lead.aiSummary,
          aiNextAction: lead.aiNextAction,
        },
        notes: notes.map((n) => ({ content: n.content, createdAt: n.createdAt })),
      };

      return userMessage(
        `Summarize this CRM lead in 2-3 sentences and recommend one concrete next action for the sales/support team.\n\n` +
        `Lead data:\n${JSON.stringify(data, null, 2)}`
      );
    }
  );

  server.registerPrompt(
    "design_voice_agent_workflow",
    {
      title: "Design a Voice Agent Workflow",
      description: "Given a plain-English business requirement, returns a step-by-step plan for using this platform's tools (generate_flow -> create_agent -> create_campaign -> execute_campaign) to build it, rather than a data summary.",
      argsSchema: { requirement: z.string().describe("Plain-English description of what you want the voice agent to accomplish.") },
    },
    async ({ requirement }) => {
      return userMessage(
        `I want to build an AI voice agent workflow for this requirement:\n\n"${requirement}"\n\n` +
        `Using the tools available on this MCP server, plan and execute the following, confirming with me before any step that spends credits or contacts real phone numbers:\n` +
        `1. Decide whether this needs a scripted multi-step conversation (a "flow") or a single freeform system-prompt agent. If it needs a flow, call generate_flow with a clear description derived from the requirement above, then review the generated nodes/edges before proceeding.\n` +
        `2. Call create_agent, referencing the flow if one was created.\n` +
        `3. If this requirement involves outbound calling (not just answering inbound calls), call create_campaign for the new agent. Note that contacts must still be uploaded via the dashboard before execute_campaign will do anything.\n` +
        `4. Summarize what was created and what the user still needs to do manually (e.g. uploading a contact list, assigning a phone number).`
      );
    }
  );
}
