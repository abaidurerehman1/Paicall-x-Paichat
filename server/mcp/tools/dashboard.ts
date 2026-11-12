"use strict";
/**
 * DSH-02 / DSH-03 / DSH-05 / DSH-07: the dashboard for the AI — the briefing ("What's happening today?"),
 * calling results per campaign, everything waiting for a person, and global search. All read-only
 * (scope dashboard:read). An API key acts as the account owner, so it sees every module.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAuthContext, errorResult, hasScope, jsonResult, scopeErrorResult } from "../context";
import { getWorkspaceSettings } from "../../services/workspace";
import { briefing, campaignPerformance } from "../../dashboard/briefing";
import { attentionList } from "../../dashboard/attention";
import { search } from "../../search/service";
import { PERIODS, briefingText, periodRange } from "@shared/briefing";
import { SEARCH_KINDS } from "@shared/search";
import { findHelp, HELP_TOPICS } from "@shared/help";

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const READ = { readOnlyHint: true };

export function registerDashboardTools(server: McpServer, ctx: McpAuthContext): void {
  const run = async (fn: () => Promise<unknown>) => {
    if (!hasScope(ctx, "dashboard:read")) return scopeErrorResult("dashboard:read");
    try {
      return jsonResult(await fn());
    } catch (e: any) {
      if (/must be|Dates must/.test(String(e?.message))) return errorResult(e.message);
      throw e;
    }
  };

  server.registerTool("get_briefing", {
    title: "Get today's briefing",
    description: "What's happening today: holiday homes (check-ins, check-outs, cleaning and who does it, new guest issues, maintenance jobs, quotes being collected, low stock), yesterday's calling results and what waits for a person (approvals, expenses to approve, overdue tasks, conversations waiting, finance checks). Use for \"what's happening today?\" and morning summaries.",
    inputSchema: {
      date: z.string().regex(LOCAL_DATE).optional().describe("Another local date (YYYY-MM-DD) instead of today."),
    },
    annotations: READ,
  }, async ({ date }) => run(async () => {
    const b = await briefing(ctx.userId, date);
    return { ...b, text: briefingText(b) };
  }));

  server.registerTool("get_campaign_performance", {
    title: "Calling campaign results",
    description: "Results of calling campaigns over a period, per campaign and in total: calls, completed, connected, failed, interested, appointments booked, follow-ups needed and leads that need a person. Default period: yesterday. Use for \"how did yesterday's campaign perform?\".",
    inputSchema: {
      period: z.enum(PERIODS).optional().describe("A named period in the account's time zone (default yesterday)."),
      from: z.string().regex(LOCAL_DATE).optional().describe("Start date (YYYY-MM-DD), instead of period."),
      to: z.string().regex(LOCAL_DATE).optional().describe("End date (YYYY-MM-DD, inclusive), instead of period."),
      campaignId: z.string().optional().describe("Only this campaign (from list_campaigns)."),
    },
    annotations: READ,
  }, async ({ period, from, to, campaignId }) => run(async () => {
    const zone = (await getWorkspaceSettings(ctx.userId)).timezone || "UTC";
    const range = from || to ? { from: from ?? to!, to: to ?? from! } : periodRange(period ?? "yesterday", new Date(), zone);
    const result = await campaignPerformance(ctx.userId, { from: range.from, to: range.to, campaignId }, zone);
    return { ...result, links: result.campaigns.map((c) => ({ campaign: c.name, link: `/app/campaigns/${c.campaignId}` })) };
  }));

  server.registerTool("list_needs_attention", {
    title: "List what needs attention",
    description: "Everything waiting for a person across modules, most urgent first: approvals, quotes to approve, guest emergencies, conversations handed to a person, guest messages to check, overdue tasks, finance checks, failed integrations, hot leads, double bookings and low stock. Each item has a link.",
    inputSchema: {},
    annotations: READ,
  }, async () => run(() => attentionList(ctx.userId, { permissions: null })));

  server.registerTool("get_platform_help", {
    title: "How the platform works",
    description: "Explains the platform's own features — what each does, where it is in the app and how to use it — for every module: dashboard, setup wizard, industry packs, business settings, team, integrations, billing, AI employees, voice agents, sandbox, voices, knowledge, chatbots, inbox and channels (WhatsApp, SMS, email, Messenger), calls, call campaigns, messaging campaigns, compliance, contacts, leads, pipelines, lead intake (sources, forms, instant response, routing, qualification, follow-ups, alerts, funnel, ad lead forms), appointments, prospecting, tasks, staff, properties, reservations, concierge, cleaning, smart locks, maintenance, finance, approvals, automations, notifications, search. Use for questions like \"how do I run a call campaign?\" or \"where do I connect WhatsApp?\". Without a question it lists the features.",
    inputSchema: {
      question: z.string().max(200).optional().describe("The feature or question, in English words (translate it if the person wrote in another language), e.g. 'run a call campaign'."),
    },
    annotations: READ,
  }, async ({ question }) => run(async () => {
    const found = findHelp(question).slice(0, question ? 2 : HELP_TOPICS.length);
    if (!found.length) return { found: false, message: "No guide for that yet.", features: HELP_TOPICS.map((t) => ({ title: t.title, link: t.where.link })) };
    return { found: true, guides: found.map((t) => ({ title: t.title, where: t.where.label, link: t.where.link, summary: t.summary, steps: question ? t.steps : undefined })) };
  }));

  server.registerTool("search_records", {
    title: "Search everything",
    description: "Find contacts, leads, calls, conversations, properties, reservations, tasks, maintenance tickets, invoices, suppliers and campaigns by name, email, phone number (any format) or number (#123). A phone number returns the contact with its calls and conversations. Each result has a title, a subtitle whose fields are labelled (e.g. \"Property: …\", \"Stay: …\") — report them with those labels — and a link (an app path: use it exactly as given).",
    inputSchema: {
      query: z.string().min(2).max(100).describe("Name, email, phone number or #number."),
      kinds: z.array(z.enum(SEARCH_KINDS)).optional().describe("Only these kinds of records."),
    },
    annotations: READ,
  }, async ({ query, kinds }) => run(() => search(ctx.userId, query, { permissions: null }, { kinds, perKind: 8 })));
}
