"use strict";
/**
 * DSH-04: the unified inbox for the AI (PLT-06 / CHT-05) — conversations on every channel
 * (WhatsApp, SMS, email, web chat, booking platforms). Reading needs conversations:read; sending
 * a message to a customer or guest needs conversations:write and is high-risk: by default it
 * waits for a person's approval (PLT-07). Sent messages appear in the inbox like any reply.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAuthContext, errorResult, hasScope, jsonResult, notFoundResult, scopeErrorResult } from "../context";
import { ConversationError, getConversation, listConversations } from "../../services/conversations";
import { InboxError, reply, resolveActor } from "../../inbox/service";

export function registerConversationTools(server: McpServer, ctx: McpAuthContext): void {
  const run = async (scope: string, fn: () => Promise<unknown>) => {
    if (!hasScope(ctx, scope)) return scopeErrorResult(scope);
    try {
      return jsonResult(await fn());
    } catch (e) {
      if (e instanceof ConversationError || e instanceof InboxError) return e.status === 404 ? notFoundResult(e.message) : errorResult(e.message);
      throw e;
    }
  };

  server.registerTool("list_conversations", {
    title: "List Conversations",
    description: "Inbox conversations, newest first: contact, channel, status (open, waiting for staff …), who handles it and the last message.",
    inputSchema: {
      status: z.string().optional().describe("active (default), all, closed, waiting_staff …"), channel: z.string().optional().describe("whatsapp, sms, email, web_chat, pms, call"),
      search: z.string().optional().describe("Contact name or address."), unread: z.boolean().optional(), limit: z.number().int().min(1).max(100).optional(),
    },
    annotations: { readOnlyHint: true },
  }, async (a) => run("conversations:read", async () => {
    const r: any = await listConversations(ctx.userId, { ...a, limit: a.limit ?? 25 });
    return { nextCursor: r.nextCursor ?? null, conversations: (r.data ?? r.conversations ?? []).map((c: any) => ({
      id: c.id, channel: c.channel, contact: c.contactName ?? c.contactAddress, status: c.status, handledBy: c.handledBy,
      lastMessage: c.lastMessagePreview, lastMessageAt: c.lastMessageAt, unread: c.unreadCount,
    })) };
  }));

  server.registerTool("get_conversation", {
    title: "Get Conversation",
    description: "One conversation with its latest messages (who wrote each: the contact, staff, the AI or the system).",
    inputSchema: { conversationId: z.string(), limit: z.number().int().min(1).max(200).optional() },
    annotations: { readOnlyHint: true },
  }, async (a) => run("conversations:read", async () => {
    const c: any = await getConversation(ctx.userId, a.conversationId, { limit: a.limit ?? 30 });
    return {
      id: c.id, channel: c.channel, contact: c.contactName ?? c.contactAddress, status: c.status, handledBy: c.handledBy,
      messages: c.messages.map((m: any) => ({ at: m.occurredAt, direction: m.direction, from: m.senderType, text: m.body })),
    };
  }));

  server.registerTool("send_message", {
    title: "Send Message",
    description: "Replies in a conversation on its own channel (WhatsApp, SMS, email, web chat, booking platform). The customer receives it; it shows in the inbox.",
    inputSchema: { conversationId: z.string(), text: z.string().min(1).max(4000), subject: z.string().max(200).optional().describe("Email only.") },
    annotations: { destructiveHint: true },
  }, async (a) => run("conversations:write", async () => {
    await reply(ctx.userId, a.conversationId, await resolveActor(ctx.userId, null), { text: a.text, subject: a.subject });
    return { sent: true };
  }));
}
