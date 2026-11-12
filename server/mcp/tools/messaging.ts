/**
 * DSH-06: messaging campaigns for the assistant and other AI clients.
 *
 *   find_unresponsive_contacts   people the business messaged who haven't written back (read)
 *   draft_messaging_campaign     a DRAFT campaign for chosen leads / contacts / non-responders: its audience (a contact
 *                                list), messages written by the AI, and a preview with the launch checks. Nothing is sent.
 *   launch_messaging_campaign    launches a draft (sends messages): high risk, so the assistant shows a Confirm card
 *                                first, and the account's approval rule for launches still applies (PLT-07).
 *   list_messaging_campaigns     the campaigns with their status
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { McpAuthContext, errorResult, hasScope, jsonResult, notFoundResult, scopeErrorResult } from "../context";
import { isModuleEnabled } from "../../services/workspace";

const ID = /^[0-9a-f-]{36}$/i;
const MAX_AUDIENCE = 2_000;

export interface UnresponsiveQuery { withinDays: number; waitedDays: number; channel?: string | null; leadsOnly: boolean; limit: number }

/**
 * People the business last wrote to between `withinDays` and `waitedDays` ago, who haven't written since (automatic
 * replies such as out-of-office don't count) and haven't unsubscribed. Newest first.
 */
export async function unresponsiveContacts(userId: string, q: UnresponsiveQuery) {
  const { rows } = await utcQuery(pool,
    `WITH last AS (
       SELECT c.global_contact_id AS id,
              max(m.occurred_at) FILTER (WHERE m.direction = 'outbound') AS last_out,
              max(m.occurred_at) FILTER (WHERE m.direction = 'inbound' AND coalesce(m.metadata ->> 'autoReply', '') <> 'true') AS last_in,
              (array_agg(c.channel ORDER BY m.occurred_at DESC) FILTER (WHERE m.direction = 'outbound'))[1] AS channel
       FROM conversations c JOIN conversation_messages m ON m.conversation_id = c.id
       WHERE c.user_id = $1 AND c.global_contact_id IS NOT NULL AND ($4::text IS NULL OR c.channel = $4)
         AND m.occurred_at >= (now() AT TIME ZONE 'UTC') - make_interval(days => $2::int)
       GROUP BY c.global_contact_id)
     SELECT l.id, l.last_out, l.channel,
            coalesce(g.display_name, nullif(btrim(concat_ws(' ', g.first_name, g.last_name)), ''), g.primary_email, g.primary_phone) AS name,
            (SELECT ld.id FROM leads ld WHERE ld.user_id = $1 AND ld.global_contact_id = l.id ORDER BY ld.created_at DESC LIMIT 1) AS lead_id
     FROM last l JOIN global_contacts g ON g.id = l.id AND g.user_id = $1 AND g.merged_into_id IS NULL
     WHERE l.last_out IS NOT NULL AND l.last_out <= (now() AT TIME ZONE 'UTC') - make_interval(days => $3::int)
       AND (l.last_in IS NULL OR l.last_in < l.last_out)
       AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(g.tags, '{}'::text[])) t WHERE lower(t) = 'unsubscribed')
       AND (NOT $5::boolean OR EXISTS (SELECT 1 FROM leads ld WHERE ld.user_id = $1 AND ld.global_contact_id = l.id))
     ORDER BY l.last_out DESC LIMIT $6`,
    [userId, q.withinDays, q.waitedDays, q.channel ?? null, q.leadsOnly, q.limit]);
  return rows.map((r: any) => ({ contactId: r.id as string, name: r.name as string | null, channel: r.channel as string, lastMessagedAt: r.last_out, leadId: r.lead_id as string | null }));
}

const unresponsiveShape = {
  withinDays: z.number().int().min(1).max(180).default(30).describe("Only people messaged in the last N days (default 30)."),
  waitedDays: z.number().int().min(0).max(60).default(2).describe("…at least N days ago, so they had time to answer (default 2)."),
  channel: z.enum(["email", "sms", "whatsapp", "web_chat", "messenger", "instagram"]).optional().describe("Only this channel."),
  leadsOnly: z.boolean().default(false).describe("Only people who are CRM leads."),
};

/** The contacts of the asked audience (only ids in this account). */
async function resolveAudience(userId: string, a: { leadIds?: string[]; contactIds?: string[]; leadStage?: string; unresponsive?: z.infer<z.ZodObject<typeof unresponsiveShape>> }) {
  const ids = new Set<string>();
  if (a.contactIds?.length) {
    const { rows } = await utcQuery(pool, `SELECT id FROM global_contacts WHERE user_id = $1 AND id = ANY ($2::varchar[]) AND merged_into_id IS NULL`, [userId, a.contactIds.filter((x) => ID.test(x))]);
    rows.forEach((r: any) => ids.add(r.id));
  }
  if (a.leadIds?.length || a.leadStage) {
    const { rows } = await utcQuery(pool,
      `SELECT DISTINCT global_contact_id AS id FROM leads WHERE user_id = $1 AND global_contact_id IS NOT NULL
         AND (($2::varchar[] IS NOT NULL AND id = ANY ($2::varchar[])) OR ($3::text IS NOT NULL AND stage = $3))`,
      [userId, a.leadIds?.length ? a.leadIds.filter((x) => ID.test(x)) : null, a.leadStage ?? null]);
    rows.forEach((r: any) => ids.add(r.id));
  }
  if (a.unresponsive) {
    for (const c of await unresponsiveContacts(userId, { ...a.unresponsive, channel: a.unresponsive.channel ?? null, limit: MAX_AUDIENCE })) ids.add(c.contactId);
  }
  return [...ids].slice(0, MAX_AUDIENCE);
}

const CHANNEL_STEP = { email: "email", sms: "sms", whatsapp: "whatsapp" } as const;

export function registerMessagingTools(server: McpServer, ctx: McpAuthContext): void {
  const run = async (scope: string, fn: () => Promise<unknown>) => {
    if (!hasScope(ctx, scope)) return scopeErrorResult(scope);
    if (!(await isModuleEnabled(ctx.userId, "messaging"))) return errorResult("Messaging campaigns are switched off for this account");
    try {
      return jsonResult(await fn());
    } catch (e: any) {
      const { CampaignError } = await import("../../messaging-campaigns/service");
      if (e instanceof CampaignError) return e.status === 404 ? notFoundResult(e.message) : errorResult(e.message);
      if (e instanceof z.ZodError) return errorResult(e.errors.map((x) => `${x.path.join(".") || "input"}: ${x.message}`).join("; "));
      throw e;
    }
  };

  server.registerTool("find_unresponsive_contacts", {
    title: "Find Contacts Who Haven't Replied",
    description: "People the business messaged (any channel) who haven't written back since — e.g. for \"follow up with everyone who hasn't responded\". "
      + "Automatic replies don't count as a reply; unsubscribed people are left out. Returns the total and the first people.",
    inputSchema: { ...unresponsiveShape, limit: z.number().int().min(1).max(MAX_AUDIENCE).default(50) },
    annotations: { readOnlyHint: true },
  }, async (a) => run("contacts:read", async () => {
    const all = await unresponsiveContacts(ctx.userId, { ...a, channel: a.channel ?? null, limit: MAX_AUDIENCE });
    return {
      total: all.length, period: `messaged ${a.waitedDays}–${a.withinDays} days ago, no reply since`,
      people: all.slice(0, a.limit).map((c) => ({ ...c, link: `/app/contacts/${c.contactId}` })),
    };
  }));

  server.registerTool("list_messaging_campaigns", {
    title: "List Messaging Campaigns",
    description: "Email / SMS / WhatsApp campaigns with their status (draft, pending_approval, scheduled, running, completed…).",
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => run("campaigns:read", async () => {
    const { listCampaigns } = await import("../../messaging-campaigns/service");
    return ((await listCampaigns(ctx.userId)) as any[]).slice(0, 50).map((c) => ({ messagingCampaignId: c.id, name: c.name, status: c.status, link: `/app/messaging-campaigns/${c.id}` }));
  }));

  server.registerTool("draft_messaging_campaign", {
    title: "Draft Messaging Campaign",
    description: "Creates a DRAFT email / SMS / WhatsApp campaign — nothing is sent. Audience: lead ids, contact ids, a lead stage, and/or the people who "
      + "haven't replied (same rules as find_unresponsive_contacts). The AI writes each message in the brand voice; the result is a preview "
      + "(audience size, who can be reached, every message as the first person gets it) and the launch checks. Show the preview to the person, then "
      + "launch with launch_messaging_campaign only when they want it sent.",
    inputSchema: {
      name: z.string().min(2).max(120).describe("Campaign name, e.g. \"Follow-up: no reply (Nov)\"."),
      objective: z.string().min(5).max(500).describe("What the messages should achieve, e.g. \"get a reply to book a viewing\"."),
      instruction: z.string().max(500).optional().describe("Tone or content to include, from the person's words."),
      channel: z.enum(["email", "sms", "whatsapp"]).default("email"),
      followUps: z.number().int().min(0).max(2).default(1).describe("Extra messages after the first, each after `waitDays` (stops when they reply)."),
      waitDays: z.number().int().min(1).max(14).default(3),
      audience: z.object({
        leadIds: z.array(z.string()).max(MAX_AUDIENCE).optional(),
        contactIds: z.array(z.string()).max(MAX_AUDIENCE).optional(),
        leadStage: z.string().max(100).optional().describe("Every lead in this CRM stage key (e.g. \"hot\", \"qualified\")."),
        unresponsive: z.object(unresponsiveShape).optional().describe("Everyone who hasn't replied."),
      }),
    },
  }, async (a) => run("campaigns:write", async () => {
    const svc = await import("../../messaging-campaigns/service");
    const { createList } = await import("../../contact-lists/service");
    const contactIds = await resolveAudience(ctx.userId, a.audience);
    if (!contactIds.length) return { error: "Nobody matches that audience, so no campaign was drafted. Check the leads or the period." };
    const day = new Date().toISOString().slice(0, 10);
    const list: any = await createList(ctx.userId, { name: `Assistant: ${a.name} (${day})`.slice(0, 120), description: "Made by the assistant for a campaign draft", contactIds });
    const type = CHANNEL_STEP[a.channel];
    const steps: Array<Record<string, unknown>> = [{ key: "m1", type }];
    for (let i = 0; i < a.followUps; i++) steps.push({ key: `w${i + 1}`, type: "wait", days: a.waitDays, hours: 0 }, { key: `m${i + 2}`, type });
    const draft: any = await svc.createCampaign(ctx.userId, {
      name: a.name, objective: a.objective, audience: { include: [list.id], exclude: [] }, steps,
      settings: { stopOn: ["replied", "unsubscribed", "booked", "customer"] },
    });
    // The AI writes every message (the first subject line suggestion is used); the person can edit them on the campaign page.
    let copyNote: string | null = null;
    try {
      const { suggestions } = await svc.writeCopy(ctx.userId, draft.id, { instruction: a.instruction });
      const filled = (draft.steps as any[]).map((s) => {
        const g = suggestions.find((x) => x.key === s.key);
        return g ? { ...s, ...(g.subject !== undefined ? { subject: g.subject } : {}), ...(g.body !== undefined ? { body: g.body } : {}), ...(g.bodyParams ? { bodyParams: g.bodyParams } : {}) } : s;
      });
      await svc.updateCampaign(ctx.userId, draft.id, { steps: filled });
    } catch (e: any) {
      copyNote = `The AI couldn't write the messages (${e?.message ?? e}); write them on the campaign page.`;
    }
    const [summary, view, c] = await Promise.all([
      svc.audienceSummary(ctx.userId, draft.id),
      svc.preview(ctx.userId, draft.id, null).catch(() => null),
      svc.checks(ctx.userId, draft.id),
    ]);
    return {
      messagingCampaignId: draft.id, name: a.name, status: "draft", link: `/app/messaging-campaigns/${draft.id}`,
      audience: { total: summary.total, reachable: summary.reachable, sample: (summary.sample as any[]).slice(0, 5).map((s) => s.name) },
      preview: view && {
        to: view.contact.name,
        messages: (view.messages as any[]).map((m) => ({ channel: m.type, subject: m.subject, text: String(m.text ?? "").slice(0, 700) })),
      },
      readyToLaunch: c.ok,
      blocking: c.checks.filter((x) => !x.ok && x.blocking).map((x) => `${x.label}: ${x.detail}`),
      warnings: c.checks.filter((x) => !x.ok && !x.blocking).map((x) => `${x.label}: ${x.detail}`),
      note: copyNote ?? "Nothing has been sent. Launch with launch_messaging_campaign when the person confirms.",
    };
  }));

  server.registerTool("launch_messaging_campaign", {
    title: "Launch Messaging Campaign",
    description: "Launches a draft messaging campaign: messages go to its audience (now or at scheduleAt). The account's approval rule for launches "
      + "still applies (it may wait in Approvals). Only after the person saw the draft's preview and asked to send it.",
    inputSchema: {
      messagingCampaignId: z.string().describe("The draft, from draft_messaging_campaign or list_messaging_campaigns."),
      scheduleAt: z.string().optional().describe("ISO date-time to start; default now."),
    },
    annotations: { destructiveHint: true },
  }, async (a) => run("campaigns:write", async () => {
    const { launch } = await import("../../messaging-campaigns/service");
    const c: any = await launch(ctx.userId, a.messagingCampaignId, { scheduleAt: a.scheduleAt });
    return {
      messagingCampaignId: c.id, name: c.name, status: c.status, link: `/app/messaging-campaigns/${c.id}`,
      note: c.status === "pending_approval" ? "Waiting for approval in Approvals (the account's rule for launching campaigns)." : "Scheduled: sending starts at the scheduled time.",
    };
  }));
}
