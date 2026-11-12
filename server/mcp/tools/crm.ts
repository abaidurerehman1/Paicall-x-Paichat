"use strict";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CRMStorage } from "../../storage/crm-storage";
import { callInternalApi } from "../internal-api-client";
import { McpAuthContext, hasScope, scopeErrorResult, jsonResult, errorResult, notFoundResult, validationResult } from "../context";
import { getWorkspaceSettings } from "../../services/workspace";
import { PERIODS, periodRange } from "@shared/briefing";
import { zonedInstant } from "@shared/maintenance-quotes";
import { LeadInputError } from "@shared/inbound";
import { ingestLead } from "../../inbound/intake";
import { builtInSource } from "../../inbound/sources";

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** DSH-02: a created-at window in the account's time zone, from a named period or local dates. */
async function createdWindow(userId: string, period?: (typeof PERIODS)[number], from?: string, to?: string) {
  if (!period && !from && !to) return null;
  const zone = (await getWorkspaceSettings(userId)).timezone || "UTC";
  if (period) return { ...periodRange(period, new Date(), zone), zone };
  const at = (date: string, plusDays = 0) => {
    const [y, m, d] = date.split("-").map(Number);
    return zonedInstant(y, m, d + plusDays, 0, 0, zone);
  };
  return {
    from: from ?? null, to: to ?? null, zone,
    start: from ? at(from) : new Date(0), end: to ? at(to, 1) : new Date(8.64e15),
  };
}

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

export function registerCrmTools(server: McpServer, ctx: McpAuthContext): void {
  server.registerTool(
    "list_leads",
    {
      title: "List CRM Leads",
      description: "List leads in your CRM pipeline (generated from calls), optionally filtered by pipeline stage, a text search or when they came in. `total` is the exact count for the filters (use it to answer \"how many\").",
      inputSchema: {
        stage: z.string().optional().describe("Filter to leads in this pipeline stage."),
        search: z.string().optional().describe("Text search across lead name/phone/email."),
        period: z.enum(PERIODS).optional().describe("Only leads that came in during this period, in the account's time zone (weeks start Monday)."),
        createdFrom: z.string().regex(LOCAL_DATE).optional().describe("Only leads created on or after this local date (YYYY-MM-DD)."),
        createdTo: z.string().regex(LOCAL_DATE).optional().describe("Only leads created on or before this local date (YYYY-MM-DD)."),
        limit: z.number().int().min(1).max(MAX_PAGE_SIZE).optional().describe(`Max results (default ${DEFAULT_PAGE_SIZE}, max ${MAX_PAGE_SIZE}).`),
        offset: z.number().int().min(0).optional().describe("Number of results to skip, for pagination."),
      },
    },
    async ({ stage, search, period, createdFrom, createdTo, limit, offset }) => {
      if (!hasScope(ctx, "contacts:read")) return scopeErrorResult("contacts:read");

      const window = await createdWindow(ctx.userId, period, createdFrom, createdTo);
      const leads = (await CRMStorage.getAllLeads(ctx.userId, { stage, search })).filter((l) => {
        if (!window) return true;
        const at = new Date(l.createdAt as unknown as string).getTime();
        return at >= window.start.getTime() && at < window.end.getTime();
      });
      const total = leads.length;
      const pageSize = Math.min(limit || DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
      const start = offset || 0;
      const page = leads.slice(start, start + pageSize);
      // IND-02: custom fields with their labels (the raw values if the labels can't be read).
      const fields: unknown[] = await import("../../custom-fields/service")
        .then(({ labelled }) => Promise.all(page.map((l) => labelled(ctx.userId, "lead", l.customFields as Record<string, unknown> | null))))
        .catch(() => page.map((l) => l.customFields ?? {}));

      return jsonResult({
        total,
        returned: page.length,
        offset: start,
        ...(window ? { createdBetween: { from: window.from, to: window.to, timezone: window.zone } } : {}),
        link: "/app/crm",
        leads: page.map((l, i) => ({
          id: l.id,
          globalContactId: l.globalContactId,
          name: [l.firstName, l.lastName].filter(Boolean).join(" ") || null,
          phone: l.phone,
          email: l.email,
          stage: l.stage,
          leadScore: l.leadScore,
          aiCategory: l.aiCategory,
          customFields: fields[i],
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
      const customFields = await import("../../custom-fields/service")
        .then(({ labelled }) => labelled(ctx.userId, "lead", lead.customFields as Record<string, unknown> | null)).catch(() => lead.customFields ?? {});
      return jsonResult({ ...lead, customFields });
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

  server.registerTool(
    "create_lead",
    {
      title: "Add a Lead",
      description:
        "Add a lead to the CRM by hand (source \"API\"). The same person is never a second lead: if they already have an open lead, it is updated instead (created: false). A new lead is routed to a sales rep by the routing rules; it is not contacted automatically unless instantResponse is true.",
      inputSchema: {
        name: z.string().min(1).max(120).describe("Full name."),
        phone: z.string().max(40).optional().describe("Phone with country code, e.g. +971501112222."),
        email: z.string().email().max(200).optional(),
        company: z.string().max(120).optional(),
        message: z.string().max(2000).optional().describe("What they want, e.g. '2-bed in Dubai Marina, budget 2M'."),
        value: z.number().min(0).optional().describe("Deal value or budget."),
        instantResponse: z.boolean().optional().describe("true: answer them now with the instant response (call / WhatsApp / SMS / email). Default false."),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async ({ name, phone, email, company, message, value, instantResponse }) => {
      if (!hasScope(ctx, "contacts:write")) return scopeErrorResult("contacts:write");
      if (!phone && !email) return validationResult("Give a phone number or an email");
      try {
        const source = await builtInSource(ctx.userId, "api");
        const r = await ingestLead(ctx.userId, source, { name, phone, email, company, message, value }, { respond: instantResponse === true });
        return jsonResult({ leadId: r.leadId, created: r.created, contactId: r.contactId, link: `/app/crm?lead=${r.leadId}` });
      } catch (e) {
        if (e instanceof LeadInputError) return validationResult(e.message);
        throw e;
      }
    }
  );
}
