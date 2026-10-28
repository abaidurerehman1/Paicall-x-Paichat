"use strict";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { storage } from "../../storage";
import { McpAuthContext, hasScope, scopeErrorResult, jsonResult, notFoundResult } from "../context";

export function registerAccountTools(server: McpServer, ctx: McpAuthContext): void {
  server.registerTool(
    "get_credit_balance",
    {
      title: "Get Credit Balance",
      description: "Get your account's current credit balance and plan type. Credits are consumed by calls; campaigns/agents that run out of credits stop making calls.",
      inputSchema: {},
    },
    async () => {
      if (!hasScope(ctx, "credits:read")) return scopeErrorResult("credits:read");
      const user = await storage.getUser(ctx.userId);
      if (!user) {
        return notFoundResult("Account not found");
      }
      return jsonResult({ credits: user.credits, planType: user.planType, planExpiresAt: user.planExpiresAt });
    }
  );
}
