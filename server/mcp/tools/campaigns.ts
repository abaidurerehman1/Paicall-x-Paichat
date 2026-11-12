"use strict";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { storage } from "../../storage";
import { callInternalApi } from "../internal-api-client";
import { McpAuthContext, hasScope, scopeErrorResult, jsonResult, errorResult, notFoundResult, validationResult } from "../context";
import { pool } from "../../db";
import { createList, listLists, ListError, saveAudience } from "../../contact-lists/service";

export function registerCampaignTools(server: McpServer, ctx: McpAuthContext): void {
  server.registerTool(
    "list_campaigns",
    {
      title: "List Campaigns",
      description: "List all outbound calling campaigns belonging to your account.",
      inputSchema: {},
    },
    async () => {
      if (!hasScope(ctx, "campaigns:read")) return scopeErrorResult("campaigns:read");
      const campaigns = await storage.getUserCampaigns(ctx.userId);
      return jsonResult(
        campaigns.map((c) => ({ id: c.id, name: c.name, type: c.type, status: c.status, agentId: c.agentId, totalContacts: c.totalContacts, createdAt: c.createdAt }))
      );
    }
  );

  server.registerTool(
    "get_campaign",
    {
      title: "Get Campaign",
      description: "Get full details for one campaign by id, including status and progress.",
      inputSchema: {
        campaignId: z.string().describe("The campaign's id, from list_campaigns."),
      },
    },
    async ({ campaignId }) => {
      if (!hasScope(ctx, "campaigns:read")) return scopeErrorResult("campaigns:read");
      const campaign = await storage.getCampaign(campaignId);
      if (!campaign || campaign.userId !== ctx.userId) {
        return notFoundResult(`No campaign found with id "${campaignId}"`);
      }
      return jsonResult(campaign);
    }
  );

  server.registerTool(
    "create_campaign",
    {
      title: "Create Campaign",
      description:
        "Create a new outbound calling campaign for an existing agent. The campaign is created empty (no contacts, status 'pending') - add contacts separately via the dashboard's CSV upload, then call execute_campaign to start calling.",
      inputSchema: {
        name: z.string().min(1).max(100).describe("Campaign name."),
        type: z.string().describe("Campaign type, e.g. 'outbound'."),
        agentId: z.string().describe("The id of an existing agent (from list_agents) this campaign will use to make calls."),
        goal: z.string().optional().describe("Plain-English goal/objective for the campaign, used to guide the agent's calls."),
        phoneNumberId: z.string().optional().describe("The id of the phone number to call from, if not using the system pool."),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (args) => {
      if (!hasScope(ctx, "campaigns:write")) return scopeErrorResult("campaigns:write");

      const result = await callInternalApi(ctx.userId, ctx.role, "POST", "/api/campaigns", args);
      if (!result.ok) {
        return errorResult(`Failed to create campaign (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "execute_campaign",
    {
      title: "Execute Campaign",
      description: "Start (or resume) calling contacts in a campaign. The campaign must already have contacts uploaded via the dashboard.",
      inputSchema: {
        campaignId: z.string().describe("The campaign's id."),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async ({ campaignId }) => {
      if (!hasScope(ctx, "campaigns:write")) return scopeErrorResult("campaigns:write");
      const result = await callInternalApi(ctx.userId, ctx.role, "POST", `/api/campaigns/${campaignId}/execute`);
      if (!result.ok) {
        return errorResult(`Failed to execute campaign (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "pause_campaign",
    {
      title: "Pause Campaign",
      description: "Pause a running campaign - stops placing new calls, in-progress calls finish normally.",
      inputSchema: {
        campaignId: z.string().describe("The campaign's id."),
      },
    },
    async ({ campaignId }) => {
      if (!hasScope(ctx, "campaigns:write")) return scopeErrorResult("campaigns:write");
      const result = await callInternalApi(ctx.userId, ctx.role, "POST", `/api/campaigns/${campaignId}/pause`);
      if (!result.ok) {
        return errorResult(`Failed to pause campaign (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "resume_campaign",
    {
      title: "Resume Campaign",
      description: "Resume a paused campaign.",
      inputSchema: {
        campaignId: z.string().describe("The campaign's id."),
      },
    },
    async ({ campaignId }) => {
      if (!hasScope(ctx, "campaigns:write")) return scopeErrorResult("campaigns:write");
      const result = await callInternalApi(ctx.userId, ctx.role, "POST", `/api/campaigns/${campaignId}/resume`);
      if (!result.ok) {
        return errorResult(`Failed to resume campaign (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "test_call_campaign",
    {
      title: "Place a Test Call",
      description:
        "Places a REAL, immediate outbound phone call to the given number using a campaign's configured agent and phone number - this is not a simulation, it dials the number and spends credits like any other call. Use this to verify a campaign/agent sounds right before running it against real contacts. The campaign must already have a phone number configured.",
      inputSchema: {
        campaignId: z.string().describe("The campaign's id - must have a phoneNumberId configured."),
        phoneNumber: z.string().describe("The number to call, in E.164 format (e.g. '+14155551234')."),
      },
      annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async ({ campaignId, phoneNumber }) => {
      if (!hasScope(ctx, "campaigns:write")) return scopeErrorResult("campaigns:write");
      if (!phoneNumber.startsWith("+")) {
        return errorResult("phoneNumber must include a country code (e.g. '+14155551234')");
      }
      const result = await callInternalApi(ctx.userId, ctx.role, "POST", `/api/campaigns/${campaignId}/test-call`, { phoneNumber });
      if (!result.ok) {
        return errorResult(`Failed to place test call (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "update_campaign",
    {
      title: "Update Campaign",
      description: "Update an existing campaign's configuration. Only the fields you provide are changed. Does not affect campaigns that are already running - pause first if you need to change agent/phone number mid-run.",
      inputSchema: {
        campaignId: z.string().describe("The campaign's id."),
        name: z.string().min(1).max(100).optional(),
        goal: z.string().optional(),
        script: z.string().optional(),
        agentId: z.string().optional().describe("Reassign to a different agent."),
        phoneNumberId: z.string().optional().describe("Reassign to a different phone number."),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async ({ campaignId, ...updates }) => {
      if (!hasScope(ctx, "campaigns:write")) return scopeErrorResult("campaigns:write");
      if (Object.keys(updates).length === 0) {
        return validationResult("Provide at least one field to update");
      }
      const result = await callInternalApi(ctx.userId, ctx.role, "PATCH", `/api/campaigns/${campaignId}`, updates);
      if (!result.ok) {
        return errorResult(`Failed to update campaign (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "delete_campaign",
    {
      title: "Delete Campaign",
      description: "Permanently delete a campaign and its contact list. This cannot be undone. Call history from calls already made is preserved.",
      inputSchema: {
        campaignId: z.string().describe("The campaign's id."),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ campaignId }) => {
      if (!hasScope(ctx, "campaigns:write")) return scopeErrorResult("campaigns:write");
      const result = await callInternalApi(ctx.userId, ctx.role, "DELETE", `/api/campaigns/${campaignId}`);
      if (!result.ok) {
        return errorResult(`Failed to delete campaign (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult({ deleted: true, campaignId });
    }
  );

  // ── Who a call campaign calls: contact lists and segments (CAL-04) ────────────────
  const listError = (e: unknown) => {
    if (e instanceof ListError) return e.status === 404 ? notFoundResult(e.message) : validationResult(e.message);
    throw e;
  };

  server.registerTool(
    "list_contact_lists",
    {
      title: "List Contact Lists",
      description:
        "The account's contact lists (static) and segments (saved filters that stay current), with how many people each has. Use the ids with set_campaign_audience to choose who a call campaign calls.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      if (!hasScope(ctx, "campaigns:read")) return scopeErrorResult("campaigns:read");
      const lists = await listLists(ctx.userId);
      return jsonResult({
        total: lists.length,
        lists: lists.map((l) => ({ id: l.id, name: l.name, kind: l.kind, people: l.count, description: l.description ?? null, ...(l.summary ? { filter: l.summary } : {}) })),
      });
    }
  );

  server.registerTool(
    "create_contact_list",
    {
      title: "Create Contact List",
      description:
        "Create a static contact list from people (globalContactId from find_contacts / search_records) and/or CRM leads (ids from list_leads: their person is added). Use it to call or message a chosen group: then set_campaign_audience (call campaign) or draft_messaging_campaign.",
      inputSchema: {
        name: z.string().min(1).max(120).describe("The list's name, e.g. 'Marina buyers – hot'."),
        contactIds: z.array(z.string()).max(1000).optional().describe("globalContactId values of the people to add."),
        leadIds: z.array(z.string()).max(1000).optional().describe("CRM lead ids; each lead's person is added."),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async ({ name, contactIds, leadIds }) => {
      if (!hasScope(ctx, "campaigns:write")) return scopeErrorResult("campaigns:write");
      const people = new Set((contactIds ?? []).filter((x) => /^[0-9a-f-]{36}$/i.test(x)));
      let leadsWithoutPerson = 0;
      if (leadIds?.length) {
        const { rows } = await pool.query(
          `SELECT id, global_contact_id FROM leads WHERE user_id = $1 AND id = ANY ($2::varchar[])`, [ctx.userId, leadIds]);
        for (const r of rows) r.global_contact_id ? people.add(r.global_contact_id) : leadsWithoutPerson++;
        const unknown = leadIds.length - rows.length;
        if (unknown) return validationResult(`${unknown} of the leads are not in this account; look them up with list_leads first`);
      }
      if (!people.size) return validationResult("Give the people (contactIds) or leads (leadIds) to put in the list");
      try {
        const list = await createList(ctx.userId, { name, kind: "static", contactIds: [...people] });
        return jsonResult({ list: { id: list.id, name: list.name, people: list.count }, leadsWithoutPerson, link: "/app/contacts" });
      } catch (e) {
        return listError(e);
      }
    }
  );

  server.registerTool(
    "set_campaign_audience",
    {
      title: "Set Who a Call Campaign Calls",
      description:
        "Choose a call campaign's audience: the people of the included contact lists / segments, minus those of the excluded lists. They are added as the campaign's contacts at once (people without a phone are skipped; people already called are kept). Get list ids from list_contact_lists or create_contact_list.",
      inputSchema: {
        campaignId: z.string().describe("The call campaign's id (from list_campaigns / create_campaign)."),
        listIds: z.array(z.string()).min(1).max(50).describe("Contact lists / segments to call."),
        excludeListIds: z.array(z.string()).max(50).optional().describe("Lists whose people must not be called."),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async ({ campaignId, listIds, excludeListIds }) => {
      if (!hasScope(ctx, "campaigns:write")) return scopeErrorResult("campaigns:write");
      try {
        const r = await saveAudience(ctx.userId, campaignId, { include: listIds, exclude: excludeListIds ?? [] });
        return jsonResult({ ...r, link: `/app/campaigns/${campaignId}` });
      } catch (e) {
        return listError(e);
      }
    }
  );
}
