"use strict";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getContact, getTimeline, GlobalContactError, listContacts, updateContact } from "../../services/global-contacts";
import { McpAuthContext, errorResult, hasScope, scopeErrorResult, jsonResult, notFoundResult } from "../context";

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

/**
 * PLT-05: unified contacts. One contact per person across campaigns, CRM, website chat,
 * calls, appointments, forms and WhatsApp. Other tools return the same id as globalContactId.
 */
export function registerContactTools(server: McpServer, ctx: McpAuthContext): void {
  // DSH-04: correct a contact's details.
  server.registerTool(
    "update_contact",
    {
      title: "Update Contact",
      description: "Changes a contact's name, company or tags (phones and emails are kept as they are).",
      inputSchema: {
        contactId: z.string().describe("The globalContactId."),
        firstName: z.string().max(100).optional(), lastName: z.string().max(100).optional(), company: z.string().max(200).optional(),
        displayName: z.string().max(200).optional(), tags: z.array(z.string().max(50)).max(30).optional(),
      },
    },
    async ({ contactId, ...input }) => {
      if (!hasScope(ctx, "contacts:write")) return scopeErrorResult("contacts:write");
      try {
        return jsonResult(await updateContact(ctx.userId, contactId, input));
      } catch (e) {
        if (e instanceof GlobalContactError) return e.status === 404 ? notFoundResult(e.message) : errorResult(e.message);
        throw e;
      }
    },
  );

  server.registerTool(
    "find_contacts",
    {
      title: "Find Contacts",
      description:
        "Search the account's people (one record per person across every campaign and channel) by name, company, phone or email. Each result's id is the globalContactId that calls, leads and appointments also return.",
      inputSchema: {
        search: z.string().optional().describe("Name, company, phone (any format) or email."),
        tag: z.string().optional().describe("Only contacts with this tag."),
        limit: z.number().int().min(1).max(MAX_PAGE_SIZE).optional().describe(`Max results (default ${DEFAULT_PAGE_SIZE}, max ${MAX_PAGE_SIZE}).`),
        offset: z.number().int().min(0).optional().describe("Number of results to skip, for pagination."),
      },
    },
    async ({ search, tag, limit, offset }) => {
      if (!hasScope(ctx, "contacts:read")) return scopeErrorResult("contacts:read");
      const { data, total } = await listContacts(ctx.userId, { search, tag, limit: limit || DEFAULT_PAGE_SIZE, offset });
      return jsonResult({
        total,
        returned: data.length,
        offset: offset || 0,
        contacts: data.map((c) => ({
          globalContactId: c.id,
          name: c.displayName,
          company: c.company,
          phones: c.identities.filter((i: any) => i.type === "phone").map((i: any) => i.value),
          emails: c.identities.filter((i: any) => i.type === "email").map((i: any) => i.value),
          tags: c.tags,
          campaigns: c.campaignCount,
          lastActivityAt: c.lastActivityAt,
        })),
      });
    }
  );

  server.registerTool(
    "get_contact",
    {
      title: "Get Contact",
      description:
        "Get one person by globalContactId: phones, emails, tags, consent, campaigns, and their timeline of calls, website chats, WhatsApp messages, emails, CRM activity, appointments and forms (newest first).",
      inputSchema: {
        globalContactId: z.string().describe("The contact's id, from find_contacts or the globalContactId on a call, lead or appointment."),
        timelineLimit: z.number().int().min(0).max(200).optional().describe("How many timeline events to include (default 30, 0 for none)."),
      },
    },
    async ({ globalContactId, timelineLimit }) => {
      if (!hasScope(ctx, "contacts:read")) return scopeErrorResult("contacts:read");
      try {
        const contact = await getContact(ctx.userId, globalContactId);
        const n = timelineLimit ?? 30;
        const timeline = n > 0 ? await getTimeline(ctx.userId, contact.id, { limit: n }) : [];
        const customFields = await import("../../custom-fields/service")
          .then(({ labelled }) => labelled(ctx.userId, "contact", (contact as any).customFields)).catch(() => (contact as any).customFields ?? {});
        return jsonResult({ ...contact, globalContactId: contact.id, customFields, timeline });
      } catch (e) {
        if (e instanceof GlobalContactError && e.status === 404) return notFoundResult(`No contact found with id "${globalContactId}"`);
        throw e;
      }
    }
  );
}
