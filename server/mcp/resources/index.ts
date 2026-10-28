"use strict";
/**
 * MCP Resources: read-only, URI-addressable account data an agent can inspect directly
 * (resources/list, resources/read) rather than invoking as an action. Distinct from the
 * tools in ../tools/*.ts, which perform actions (including reads that take filter
 * parameters like list_calls) - resources are for the simpler "give me this exact record"
 * case with no parameters beyond the id in the URI itself.
 *
 * URI scheme: agentlabs://<collection>[/<id>]. Every read is scoped to ctx.userId exactly
 * like the corresponding tool, and every resource requires the same scope its list_ tool
 * requires, so a key with a Resources-only client still can't read what its scopes forbid.
 */
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { storage } from "../../storage";
import { db } from "../../db";
import { flows } from "@shared/schema";
import { eq } from "drizzle-orm";
import { McpAuthContext, hasScope } from "../context";

function textResource(uri: string, mimeType: string, data: unknown) {
  return { contents: [{ uri, mimeType, text: JSON.stringify(data, null, 2) }] };
}

function forbidden(uri: string, scope: string) {
  return { contents: [{ uri, mimeType: "application/json", text: JSON.stringify({ error: `Missing required scope: ${scope}` }) }] };
}

export function registerResources(server: McpServer, ctx: McpAuthContext): void {
  // --- Agents ---
  server.registerResource(
    "agents-list",
    "agentlabs://agents",
    { title: "Your Agents", description: "All voice agents on your account.", mimeType: "application/json" },
    async (uri) => {
      if (!hasScope(ctx, "agents:read")) return forbidden(uri.href, "agents:read");
      const agents = await storage.getUserAgents(ctx.userId);
      return textResource(uri.href, "application/json", agents.map((a) => ({ id: a.id, name: a.name, type: a.type })));
    }
  );

  server.registerResource(
    "agent",
    new ResourceTemplate("agentlabs://agents/{agentId}", {
      list: async () => {
        if (!hasScope(ctx, "agents:read")) return { resources: [] };
        const agents = await storage.getUserAgents(ctx.userId);
        return { resources: agents.map((a) => ({ uri: `agentlabs://agents/${a.id}`, name: a.name, mimeType: "application/json" })) };
      },
    }),
    { title: "Agent", description: "Full configuration for one agent.", mimeType: "application/json" },
    async (uri, { agentId }) => {
      if (!hasScope(ctx, "agents:read")) return forbidden(uri.href, "agents:read");
      const agent = await storage.getAgent(agentId as string);
      if (!agent || agent.userId !== ctx.userId) {
        return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify({ error: "Not found" }) }] };
      }
      return textResource(uri.href, "application/json", agent);
    }
  );

  // --- Campaigns ---
  server.registerResource(
    "campaigns-list",
    "agentlabs://campaigns",
    { title: "Your Campaigns", description: "All outbound calling campaigns on your account.", mimeType: "application/json" },
    async (uri) => {
      if (!hasScope(ctx, "campaigns:read")) return forbidden(uri.href, "campaigns:read");
      const campaigns = await storage.getUserCampaigns(ctx.userId);
      return textResource(uri.href, "application/json", campaigns.map((c) => ({ id: c.id, name: c.name, status: c.status })));
    }
  );

  server.registerResource(
    "campaign",
    new ResourceTemplate("agentlabs://campaigns/{campaignId}", {
      list: async () => {
        if (!hasScope(ctx, "campaigns:read")) return { resources: [] };
        const campaigns = await storage.getUserCampaigns(ctx.userId);
        return { resources: campaigns.map((c) => ({ uri: `agentlabs://campaigns/${c.id}`, name: c.name, mimeType: "application/json" })) };
      },
    }),
    { title: "Campaign", description: "Full details and progress for one campaign.", mimeType: "application/json" },
    async (uri, { campaignId }) => {
      if (!hasScope(ctx, "campaigns:read")) return forbidden(uri.href, "campaigns:read");
      const campaign = await storage.getCampaign(campaignId as string);
      if (!campaign || campaign.userId !== ctx.userId) {
        return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify({ error: "Not found" }) }] };
      }
      return textResource(uri.href, "application/json", campaign);
    }
  );

  // --- Flows ---
  server.registerResource(
    "flows-list",
    "agentlabs://flows",
    { title: "Your Flows", description: "All Flow Builder conversation flows on your account.", mimeType: "application/json" },
    async (uri) => {
      if (!hasScope(ctx, "agents:read")) return forbidden(uri.href, "agents:read");
      const userFlows = await db.select({ id: flows.id, name: flows.name }).from(flows).where(eq(flows.userId, ctx.userId));
      return textResource(uri.href, "application/json", userFlows);
    }
  );

  // --- Calls (detail only - the full list is unbounded, so it's a tool with pagination, not a resource) ---
  server.registerResource(
    "call",
    new ResourceTemplate("agentlabs://calls/{callId}", { list: undefined }),
    { title: "Call", description: "Full details for one call, including transcript and AI summary.", mimeType: "application/json" },
    async (uri, { callId }) => {
      if (!hasScope(ctx, "calls:read")) return forbidden(uri.href, "calls:read");
      // Targeted ownership check (one indexed query) rather than loading the account's whole
      // call history to check set membership.
      const owned = await storage.isCallOwnedByUser(callId as string, ctx.userId);
      const call = owned ? await storage.getCall(callId as string) : undefined;
      if (!call) {
        return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify({ error: "Not found" }) }] };
      }
      return textResource(uri.href, "application/json", call);
    }
  );

  // --- Account ---
  server.registerResource(
    "credit-balance",
    "agentlabs://credits",
    { title: "Credit Balance", description: "Your account's current credit balance and plan.", mimeType: "application/json" },
    async (uri) => {
      if (!hasScope(ctx, "credits:read")) return forbidden(uri.href, "credits:read");
      const user = await storage.getUser(ctx.userId);
      return textResource(uri.href, "application/json", user ? { credits: user.credits, planType: user.planType } : { error: "Not found" });
    }
  );
}
