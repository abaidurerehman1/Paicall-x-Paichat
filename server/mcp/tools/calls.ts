"use strict";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { storage } from "../../storage";
import { McpAuthContext, hasScope, scopeErrorResult, jsonResult, notFoundResult } from "../context";

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

export function registerCallTools(server: McpServer, ctx: McpAuthContext): void {
  server.registerTool(
    "list_calls",
    {
      title: "List Calls",
      description:
        "List recent calls on your account (from any campaign, incoming line, or test call), most recent first. Transcripts are omitted here for size - use get_call for the full transcript/recording/insights of one call.",
      inputSchema: {
        campaignId: z.string().optional().describe("Only return calls from this campaign."),
        status: z.string().optional().describe("Filter by call status, e.g. 'completed', 'failed', 'no-answer'."),
        limit: z.number().int().min(1).max(MAX_PAGE_SIZE).optional().describe(`Max results to return (default ${DEFAULT_PAGE_SIZE}, max ${MAX_PAGE_SIZE}).`),
        offset: z.number().int().min(0).optional().describe("Number of results to skip, for pagination."),
      },
    },
    async ({ campaignId, status, limit, offset }) => {
      if (!hasScope(ctx, "calls:read")) return scopeErrorResult("calls:read");

      const pageSize = Math.min(limit || DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
      const start = offset || 0;
      // Filtered/ordered/paginated at the DB level - does not load the account's full call
      // history into memory just to return one page of it.
      const { calls, total } = await storage.getUserCallsPage(ctx.userId, { campaignId, status, limit: pageSize, offset: start });

      return jsonResult({
        total,
        returned: calls.length,
        offset: start,
        calls: calls.map((c) => ({
          id: c.id,
          globalContactId: c.globalContactId,
          campaignId: c.campaignId,
          status: c.status,
          callDirection: c.callDirection,
          duration: c.duration,
          classification: c.classification,
          sentiment: c.sentiment,
          fromNumber: c.fromNumber,
          toNumber: c.toNumber,
          createdAt: c.createdAt,
        })),
      });
    }
  );

  server.registerTool(
    "get_call",
    {
      title: "Get Call",
      description: "Get full details for one call, including transcript, AI summary, and recording URL if available.",
      inputSchema: {
        callId: z.string().describe("The call's id, from list_calls."),
      },
    },
    async ({ callId }) => {
      if (!hasScope(ctx, "calls:read")) return scopeErrorResult("calls:read");

      // Ownership-checked with one targeted query (calls can be owned directly, via a
      // campaign, or via an incoming connection) rather than loading the whole account's
      // call history to check set membership.
      const owned = await storage.isCallOwnedByUser(callId, ctx.userId);
      if (!owned) {
        return notFoundResult(`No call found with id "${callId}"`);
      }

      const call = await storage.getCall(callId);
      if (!call) {
        return notFoundResult(`No call found with id "${callId}"`);
      }
      return jsonResult(call);
    }
  );
}
