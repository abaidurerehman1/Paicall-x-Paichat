"use strict";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CRMStorage } from "../../storage/crm-storage";
import { callInternalApi } from "../internal-api-client";
import { McpAuthContext, hasScope, scopeErrorResult, jsonResult, errorResult, notFoundResult, validationResult } from "../context";

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

export function registerCrmTools(server: McpServer, ctx: McpAuthContext): void {
  server.registerTool(
    "list_leads",
    {
      title: "List CRM Leads",
      description: "List leads in your CRM pipeline (generated from calls), optionally filtered by pipeline stage or a text search.",
      inputSchema: {
        stage: z.string().optional().describe("Filter to leads in this pipeline stage."),
        search: z.string().optional().describe("Text search across lead name/phone/email."),
        limit: z.number().int().min(1).max(MAX_PAGE_SIZE).optional().describe(`Max results (default ${DEFAULT_PAGE_SIZE}, max ${MAX_PAGE_SIZE}).`),
        offset: z.number().int().min(0).optional().describe("Number of results to skip, for pagination."),
      },
    },
    async ({ stage, search, limit, offset }) => {
      if (!hasScope(ctx, "contacts:read")) return scopeErrorResult("contacts:read");

      const leads = await CRMStorage.getAllLeads(ctx.userId, { stage, search });
      const total = leads.length;
      const pageSize = Math.min(limit || DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
      const start = offset || 0;
      const page = leads.slice(start, start + pageSize);

      return jsonResult({
        total,
        returned: page.length,
        offset: start,
        leads: page.map((l) => ({
          id: l.id,
          globalContactId: l.globalContactId,
          name: [l.firstName, l.lastName].filter(Boolean).join(" ") || null,
          phone: l.phone,
          email: l.email,
          stage: l.stage,
          leadScore: l.leadScore,
          aiCategory: l.aiCategory,
          createdAt: l.createdAt,
        })),
      });
    }
  );

  server.registerTool(
    "get_lead",
    {
      title: "Get CRM Lead",
      description: "Get full details for one lead by id.",
      inputSchema: {
        leadId: z.string().describe("The lead's id, from list_leads."),
      },
    },
    async ({ leadId }) => {
      if (!hasScope(ctx, "contacts:read")) return scopeErrorResult("contacts:read");
      const lead = await CRMStorage.getLeadById(leadId, ctx.userId);
      if (!lead) {
        return notFoundResult(`No lead found with id "${leadId}"`);
      }
      return jsonResult(lead);
    }
  );

  server.registerTool(
    "add_lead_note",
    {
      title: "Add Note to CRM Lead",
      description: "Add a note to a lead's timeline - use this to record context an AI agent gathered or an action it took.",
      inputSchema: {
        leadId: z.string().describe("The lead's id."),
        content: z.string().min(1).max(5000).describe("The note text."),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async ({ leadId, content }) => {
      if (!hasScope(ctx, "contacts:write")) return scopeErrorResult("contacts:write");
      if (!content.trim()) return validationResult("content must not be empty");

      const result = await callInternalApi(ctx.userId, ctx.role, "POST", `/api/crm/leads/${leadId}/notes`, { content });
      if (!result.ok) {
        return errorResult(`Failed to add note (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );
}
