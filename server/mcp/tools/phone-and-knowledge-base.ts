"use strict";
/** Phone number and knowledge base tools - supporting resources that agents reference. */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { storage } from "../../storage";
import { callInternalApi } from "../internal-api-client";
import { McpAuthContext, hasScope, scopeErrorResult, jsonResult, errorResult, validationResult } from "../context";

export function registerPhoneAndKnowledgeBaseTools(server: McpServer, ctx: McpAuthContext): void {
  server.registerTool(
    "list_phone_numbers",
    {
      title: "List Phone Numbers",
      description: "List phone numbers owned by your account (their id, number, and current agent assignment).",
      inputSchema: {},
    },
    async () => {
      if (!hasScope(ctx, "phone-numbers:read")) return scopeErrorResult("phone-numbers:read");
      const numbers = await storage.getUserPhoneNumbers(ctx.userId);
      return jsonResult(numbers.map((n) => ({ id: n.id, phoneNumber: n.phoneNumber, friendlyName: n.friendlyName, country: n.country })));
    }
  );

  server.registerTool(
    "search_available_phone_numbers",
    {
      title: "Search Available Phone Numbers",
      description:
        "Search Twilio's live inventory of phone numbers available for purchase. Always call this before buy_phone_number - it returns the exact phoneNumber strings that can be purchased, so a purchase never has to guess or fabricate a number.",
      inputSchema: {
        country: z.string().min(2).max(2).describe("ISO country code, e.g. 'US', 'GB', 'CA'."),
        areaCode: z.string().optional().describe("Restrict to this area code (US/CA only)."),
        contains: z.string().optional().describe("Restrict to numbers containing this digit pattern."),
      },
    },
    async ({ country, areaCode, contains }) => {
      if (!hasScope(ctx, "phone-numbers:read")) return scopeErrorResult("phone-numbers:read");
      const params = new URLSearchParams({ country });
      if (areaCode) params.set("areaCode", areaCode);
      if (contains) params.set("contains", contains);

      const result = await callInternalApi(ctx.userId, ctx.role, "GET", `/api/phone-numbers/search?${params.toString()}`);
      if (!result.ok) {
        return errorResult(`Failed to search phone numbers (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "buy_phone_number",
    {
      title: "Buy Phone Number",
      description:
        "Purchase a phone number for your account. This spends real money and cannot be undone by this tool (the number must be released from the dashboard). Only call this with a phoneNumber string that was just returned by search_available_phone_numbers - never invent or guess a number to purchase. Requires your plan to allow purchasing numbers.",
      inputSchema: {
        phoneNumber: z.string().describe("The exact phoneNumber string from search_available_phone_numbers' results, e.g. '+14155551234'."),
        friendlyName: z.string().optional().describe("Optional display name for this number."),
      },
      annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
    async (args) => {
      if (!hasScope(ctx, "phone-numbers:write")) return scopeErrorResult("phone-numbers:write");
      if (!args.phoneNumber?.startsWith("+")) {
        return validationResult("phoneNumber must be in E.164 format (e.g. '+14155551234'), exactly as returned by search_available_phone_numbers");
      }

      const result = await callInternalApi(ctx.userId, ctx.role, "POST", "/api/phone-numbers/buy", args);
      if (!result.ok) {
        return errorResult(`Failed to purchase phone number (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "list_knowledge_base",
    {
      title: "List Knowledge Base Items",
      description: "List knowledge base documents/text/URLs belonging to your account that agents can reference.",
      inputSchema: {},
    },
    async () => {
      if (!hasScope(ctx, "knowledge:read")) return scopeErrorResult("knowledge:read");
      const items = await storage.getUserKnowledgeBase(ctx.userId);
      return jsonResult(items.map((i) => ({ id: i.id, type: i.type, title: i.title, url: i.url, createdAt: i.createdAt })));
    }
  );

  server.registerTool(
    "create_knowledge_base_item",
    {
      title: "Create Knowledge Base Item",
      description: "Add a text or URL knowledge base item that agents can reference. For file uploads, use the dashboard directly.",
      inputSchema: {
        type: z.enum(["text", "url"]).describe("'text' for raw pasted content, 'url' for a web page the platform will fetch."),
        title: z.string().min(1).max(200).describe("Display title."),
        content: z.string().optional().describe("Required when type=text: the raw text content."),
        url: z.string().url().optional().describe("Required when type=url: the URL to fetch."),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (args) => {
      if (!hasScope(ctx, "knowledge:write")) return scopeErrorResult("knowledge:write");
      if (args.type === "text" && !args.content) return validationResult("content is required when type=text");
      if (args.type === "url" && !args.url) return validationResult("url is required when type=url");

      const result = await callInternalApi(ctx.userId, ctx.role, "POST", "/api/knowledge-base", args);
      if (!result.ok) {
        return errorResult(`Failed to create knowledge base item (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );
}
