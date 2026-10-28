"use strict";
import { z } from "zod";
import crypto from "crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { db } from "../../db";
import { webhooks } from "@shared/schema";
import { eq, desc } from "drizzle-orm";
import { callInternalApi } from "../internal-api-client";
import { McpAuthContext, hasScope, scopeErrorResult, jsonResult, errorResult } from "../context";

// The full set of event names this platform actually dispatches (webhookDeliveryService.
// triggerEvent call sites across the codebase) - keep in sync if a new event type is added.
const WEBHOOK_EVENTS = [
  "call.started", "call.ringing", "call.answered", "call.completed", "call.failed", "call.busy",
  "call.no_answer", "call.voicemail", "call.transferred",
  "inbound_call.received", "inbound_call.answered", "inbound_call.completed", "inbound_call.missed",
  "campaign.started", "campaign.paused", "campaign.resumed", "campaign.completed", "campaign.failed", "campaign.cancelled",
  "appointment.booked", "appointment.confirmed", "appointment.rescheduled", "appointment.cancelled",
  "appointment.reminder_sent", "appointment.completed", "appointment.no_show",
  "flow.started", "flow.completed", "flow.failed",
  "form.submitted",
] as const;

export function registerWebhookTools(server: McpServer, ctx: McpAuthContext): void {
  server.registerTool(
    "list_webhooks",
    {
      title: "List Webhook Subscriptions",
      description: "List your account's outbound webhook subscriptions (URLs the platform notifies when events like call.completed happen). Never returns the signing secret.",
      inputSchema: {},
    },
    async () => {
      if (!hasScope(ctx, "webhooks:read")) return scopeErrorResult("webhooks:read");
      const userWebhooks = await db
        .select({ id: webhooks.id, name: webhooks.name, url: webhooks.url, events: webhooks.events, isActive: webhooks.isActive, createdAt: webhooks.createdAt })
        .from(webhooks)
        .where(eq(webhooks.userId, ctx.userId))
        .orderBy(desc(webhooks.createdAt));
      return jsonResult(userWebhooks);
    }
  );

  server.registerTool(
    "create_webhook",
    {
      title: "Create Webhook Subscription",
      description:
        `Create an outbound webhook subscription - the platform will POST a JSON payload to the given URL whenever one of the subscribed events occurs. Valid events: ${WEBHOOK_EVENTS.join(", ")}. ` +
        "A signing secret is generated automatically if not provided, and returned once in the result (used to verify the webhook payload came from this platform - store it, it cannot be retrieved again afterward).",
      inputSchema: {
        name: z.string().min(1).max(100).describe("Display name for this webhook."),
        url: z.string().url().describe("The HTTPS URL to POST event payloads to."),
        events: z.array(z.enum(WEBHOOK_EVENTS)).min(1).describe("Which events to subscribe to."),
        description: z.string().max(500).optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (args) => {
      if (!hasScope(ctx, "webhooks:write")) return scopeErrorResult("webhooks:write");

      const secret = crypto.randomBytes(32).toString("hex");
      const result = await callInternalApi(ctx.userId, ctx.role, "POST", "/api/flow-automation/webhooks", { ...args, secret });
      if (!result.ok) {
        return errorResult(`Failed to create webhook (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult({ ...result.data, secret, secretNote: "Save this secret now - it will not be shown again." });
    }
  );

  server.registerTool(
    "delete_webhook",
    {
      title: "Delete Webhook Subscription",
      description: "Permanently delete a webhook subscription. This cannot be undone.",
      inputSchema: { webhookId: z.string().describe("The webhook's id, from list_webhooks.") },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ webhookId }) => {
      if (!hasScope(ctx, "webhooks:write")) return scopeErrorResult("webhooks:write");
      const result = await callInternalApi(ctx.userId, ctx.role, "DELETE", `/api/flow-automation/webhooks/${webhookId}`);
      if (!result.ok) {
        return errorResult(`Failed to delete webhook (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult({ deleted: true, webhookId });
    }
  );
}
