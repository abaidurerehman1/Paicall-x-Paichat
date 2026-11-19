/**
 * PLT-09: what each step does. Every action returns an outcome instead of throwing:
 *   ok / skipped / failed       → the run moves on (failed steps are logged, not fatal)
 *   handle                      → branch to take (condition, approval)
 *   waitUntil                   → pause the run (wait step) and continue at `waitNext`
 *   pollAt                      → stay on this step and look again later (approval)
 *   retryAt                     → temporary problem (rate limit, provider down): try again
 * Messages sent here are recorded in the unified conversations (PLT-06).
 */
import crypto from "crypto";
import dns from "dns/promises";
import net from "net";
import { pool } from "../db";
import { NotificationService } from "../services/notification-service";
import { getRequest, guard } from "../approvals/service";
import { TaskError, assertTasksOn, createTask as createEngineTask } from "../tasks/service";
import { toMinutes, type NodeType } from "./definition";
import { evaluateCondition, renderTemplate } from "./logic";
import { engagementOf } from "../messaging-tracking/engagement";
import { trackHtml, trackingBase } from "../messaging-tracking/tracking";

/** Plain URLs typed in the body become links (outside existing tags). */
export const autolink = (html: string) => html.replace(/(^|[\s(>])(https?:\/\/[^\s<>"')]+)/g, '$1<a href="$2">$2</a>');

/**
 * The email's HTML exactly as sent: the body with tokens filled in, URLs linked, and for marketing email the
 * CMP-06 open pixel and tracked links (pass `ref` = null for a preview: same message, nothing tracked).
 */
export async function emailHtml(bodyTemplate: string, ctx: unknown, category: "marketing" | "transactional", ref: { u: string; a: string | null; r: string | null; n: string | null } | null): Promise<string> {
  const body = autolink(renderTemplate(bodyTemplate, ctx, { html: true })).replace(/\n/g, "<br>");
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.5">${body}</div>`;
  if (category !== "marketing" || !ref) return html;
  const contactId = (ctx as RunContext | null)?.contact?.id ?? null;
  return trackHtml(html, { ...ref, g: contactId, c: "email" }, await trackingBase(ref.u));
}
import { placeCampaignCall, sendEmailTo, sendSmsTo, sendWhatsAppTemplateTo, type OutreachResult } from "../outreach/channels";

export interface RunContext {
  contact: {
    id: string; name: string; firstName: string | null; lastName: string | null; email: string | null; phone: string | null;
    company: string | null; tags: string[]; customFields: Record<string, unknown>; consent: Record<string, { status?: string }>;
    /** IANA time zone recorded for the person (global_contacts.timezone), if any. */
    timezone?: string | null;
  };
  lead: { id: string; stage: string | null; source: string | null; customFields?: Record<string, unknown> } | null;
  trigger: Record<string, unknown>;
  steps: Record<string, Record<string, unknown>>;
}

export interface ActionInput {
  userId: string;
  run: { id: string; automationId: string; automationName: string; stepsTaken: number; startedAt: Date; context: Record<string, any> };
  node: { id: string; type: NodeType; label: string };
  config: any;
  ctx: RunContext;
}

export interface ActionOutcome {
  status: "ok" | "skipped" | "failed" | "waiting";
  message: string;
  result?: Record<string, unknown>;
  handle?: string;
  waitUntil?: Date;
  pollAt?: Date;
  retryAt?: Date;
  /** Saved into run.context (e.g. a pending approval id). */
  memory?: Record<string, unknown>;
}

const MAX_RETRIES = 3;
const RETRY_DELAYS_MIN = [1, 5, 15];

/** A temporary failure: retry later, or fail after MAX_RETRIES. */
function retryOrFail(input: ActionInput, message: string): ActionOutcome {
  const tries = Number(input.run.context.retries?.[input.node.id] ?? 0);
  if (tries >= MAX_RETRIES) return { status: "failed", message: `${message} (gave up after ${MAX_RETRIES} retries)` };
  return {
    status: "waiting", message: `${message} – retrying`,
    retryAt: new Date(Date.now() + RETRY_DELAYS_MIN[tries] * 60_000),
    memory: { retries: { ...(input.run.context.retries ?? {}), [input.node.id]: tries + 1 } },
  };
}

const text = (s: string, input: ActionInput) => renderTemplate(s, input.ctx);
const messageId = (input: ActionInput) => `${input.run.id}:${input.node.id}:${input.run.stepsTaken}`;

// ── Outreach ─────────────────────────────────────────────────────────────────────────

/** CMP-02: automation messages are marketing unless the step says they are transactional. */
const categoryOf = (input: ActionInput) => (input.config.category === "transactional" ? "transactional" : "marketing");

/** The shared channel result (server/outreach/channels.ts) as a step outcome; temporary problems retry. */
function asOutcome(input: ActionInput, r: OutreachResult): ActionOutcome {
  switch (r.status) {
    case "sent": return { status: "ok", message: r.detail, result: r.result };
    case "skipped": return { status: "skipped", message: r.detail };
    case "failed": return { status: "failed", message: r.detail };
    case "deferred": return { status: "waiting", message: r.detail, retryAt: r.retryAt };
    case "retry": return retryOrFail(input, r.detail);
  }
}

/** On every message: which automation, run and step sent it (CMP-06 reports per step; CMP-04 conditions). */
const automationMeta = (input: ActionInput) => ({ automationId: input.run.automationId, runId: input.run.id, nodeId: input.node.id });

async function sendEmail(input: ActionInput): Promise<ActionOutcome> {
  if (input.config.designId) {
    // CMP-08: the saved design, with the person's details, absolute links and tracking.
    const { designEmail } = await import("../email-designs/service");
    const ref = { u: input.userId, a: input.run.automationId, r: input.run.id, n: input.node.id };
    const d = await designEmail(input.userId, input.config.designId, input.ctx, categoryOf(input), ref);
    if (!d) return { status: "failed", message: "The email design was deleted: choose another one in the step" };
    return asOutcome(input, await sendEmailTo(input.userId, {
      to: input.ctx.contact.email, subject: text(input.config.subject, input), html: d.html, text: d.text,
      category: categoryOf(input), reference: `automation:${input.run.id}`, providerRef: messageId(input), metadata: automationMeta(input),
    }));
  }
  return asOutcome(input, await sendEmailTo(input.userId, {
    to: input.ctx.contact.email, subject: text(input.config.subject, input),
    html: await emailHtml(input.config.body, input.ctx, categoryOf(input), { u: input.userId, a: input.run.automationId, r: input.run.id, n: input.node.id }),
    text: text(input.config.body, input),
    category: categoryOf(input), reference: `automation:${input.run.id}`, providerRef: messageId(input), metadata: automationMeta(input),
  }));
}

async function sendSms(input: ActionInput): Promise<ActionOutcome> {
  return asOutcome(input, await sendSmsTo(input.userId, {
    to: input.ctx.contact.phone, body: text(input.config.body, input), fromPhoneNumberId: input.config.fromPhoneNumberId ?? null,
    category: categoryOf(input), metadata: automationMeta(input),
  }));
}

async function sendWhatsApp(input: ActionInput): Promise<ActionOutcome> {
  const bodyParams = Array.isArray(input.config.bodyParams) ? input.config.bodyParams.map((p: string) => text(p, input)) : undefined;
  return asOutcome(input, await sendWhatsAppTemplateTo(input.userId, {
    to: input.ctx.contact.phone, contactName: input.ctx.contact.name, templateName: input.config.templateName, language: input.config.language || "en_US",
    bodyParams, category: categoryOf(input), metadata: { source: "automation", ...automationMeta(input) },
  }));
}

/** Uses a campaign as the call template (its agent and number), same path as the campaign test call. */
async function placeCall(input: ActionInput): Promise<ActionOutcome> {
  return asOutcome(input, await placeCampaignCall(input.userId, {
    to: input.ctx.contact.phone, campaignId: input.config.campaignId ?? null, globalContactId: input.ctx.contact.id, purpose: "automation",
  }));
}

// ── Flow ─────────────────────────────────────────────────────────────────────────────

function wait(input: ActionInput): ActionOutcome {
  const minutes = toMinutes(input.config.amount, input.config.unit);
  const until = new Date(Date.now() + minutes * 60_000);
  return { status: "ok", message: `Waiting ${input.config.amount} ${input.config.unit}`, waitUntil: until, result: { until: until.toISOString() } };
}

async function condition(input: ActionInput): Promise<ActionOutcome> {
  // CMP-04: rules on "engagement.<stepId>.opened | clicked | replied | delivered…" read what this run's messages did.
  const usesEngagement = (input.config.rules as Array<{ field: string }>).some((r) => r.field.startsWith("engagement."));
  const ctx = usesEngagement ? { ...input.ctx, engagement: await engagementOf(input.userId, input.run.id) } : input.ctx;
  const yes = evaluateCondition(ctx, input.config.match, input.config.rules);
  return { status: "ok", message: yes ? "Condition met" : "Condition not met", handle: yes ? "yes" : "no", result: { met: yes } };
}

/** Asks a person (PLT-07). Account approval rules may decide on the spot. Waits up to `waitHours`. */
async function requestApproval(input: ActionInput): Promise<ActionOutcome> {
  const pendingId = input.run.context.approvals?.[input.node.id] as string | undefined;
  if (!pendingId) {
    const r = await guard({
      userId: input.userId, actionKey: "decision.request",
      actor: { type: "workflow", id: input.run.automationId, label: `Automation: ${input.run.automationName}` },
      title: text(input.config.title, input), reason: input.config.reason ? text(input.config.reason, input) : null,
      entity: { type: "automation_run", id: input.run.id },
    });
    if (r.decision === "approved") return { status: "ok", message: "Approved automatically by the approval rules", handle: "approved" };
    if (r.decision === "denied") return { status: "ok", message: "Not allowed by the approval rules", handle: "rejected" };
    return {
      status: "waiting", message: "Waiting for approval", pollAt: new Date(Date.now() + 20_000), result: { approvalId: r.request.id },
      memory: { approvals: { ...(input.run.context.approvals ?? {}), [input.node.id]: r.request.id } },
    };
  }
  const req = await getRequest(input.userId, pendingId).catch(() => null);
  if (!req) return { status: "ok", message: "Approval request is gone", handle: "rejected" };
  if (["approved", "executing", "executed"].includes(req.status)) return { status: "ok", message: "Approved", handle: "approved", result: { approvalId: pendingId } };
  if (req.status !== "pending") return { status: "ok", message: `Not approved (${req.status})`, handle: "rejected", result: { approvalId: pendingId } };
  const deadline = new Date(req.createdAt).getTime() + Number(input.config.waitHours ?? 48) * 3600_000;
  if (Date.now() > deadline) return { status: "ok", message: "No answer in time", handle: "rejected", result: { approvalId: pendingId } };
  return { status: "waiting", message: "Waiting for approval", pollAt: new Date(Date.now() + 20_000) };
}

// ── Records ──────────────────────────────────────────────────────────────────────────

async function updateContact(input: ActionInput): Promise<ActionOutcome> {
  const add: string[] = input.config.addTags ?? [];
  const remove: string[] = input.config.removeTags ?? [];
  const fields: Record<string, string> = Object.fromEntries(Object.entries(input.config.fields ?? {}).map(([k, v]) => [k, text(String(v), input)]));
  await pool.query(
    `UPDATE global_contacts SET
       tags = ARRAY(SELECT DISTINCT t FROM unnest(tags || $3::text[]) t WHERE NOT (t = ANY ($4::text[])) ORDER BY 1),
       custom_fields = custom_fields || $5::jsonb, updated_at = now()
     WHERE id = $1 AND user_id = $2`,
    [input.ctx.contact.id, input.userId, add, remove, JSON.stringify(fields)],
  );
  return { status: "ok", message: "Contact updated", result: { addTags: add, removeTags: remove, fields: Object.keys(fields) } };
}

async function updateLead(input: ActionInput): Promise<ActionOutcome> {
  if (!input.ctx.lead) return { status: "skipped", message: "This contact has no CRM lead" };
  const stage = text(input.config.stage, input);
  const { rows } = await pool.query(`SELECT id FROM lead_stages WHERE user_id = $1 AND lower(name) = lower($2) LIMIT 1`, [input.userId, stage]).catch(() => ({ rows: [] as any[] }));
  // INB-09: closing a lead can record why (e.g. "no_response" at the end of the follow-ups).
  const lostReason = input.config.lostReason ? text(input.config.lostReason, input) : null;
  await pool.query(
    `UPDATE leads SET stage = $3, stage_id = coalesce($4, stage_id), lost_reason = coalesce($5, lost_reason), updated_at = now() WHERE id = $1 AND user_id = $2`,
    [input.ctx.lead.id, input.userId, stage, rows[0]?.id ?? null, lostReason],
  );
  return { status: "ok", message: `Lead moved to "${stage}"${lostReason ? ` (${lostReason})` : ""}`, result: { leadId: input.ctx.lead.id, stage, lostReason } };
}

/** OPS-01: a task in the task engine, linked to the contact (overdue ones trigger task_overdue automations). */
async function createTask(input: ActionInput): Promise<ActionOutcome> {
  try {
    await assertTasksOn(input.userId);
  } catch (e) {
    if (e instanceof TaskError) return { status: "skipped", message: e.message };
    throw e;
  }
  const dueAt = input.config.dueInHours != null ? new Date(Date.now() + input.config.dueInHours * 3600_000).toISOString() : null;
  const description = input.config.description ? text(input.config.description, input) : null;
  const base = {
    type: input.config.type ?? "follow_up", title: text(input.config.title, input), priority: input.config.priority ?? "normal",
    description, dueAt, contactId: input.ctx.contact.id,
  };
  const actor = { type: "automation" as const, id: input.run.automationId, label: `Automation "${input.run.automationName}"` };
  let task;
  try {
    task = await createEngineTask(input.userId, { ...base, assignee: input.config.assignee ?? null }, actor, { automationRunId: input.run.id });
  } catch (e) {
    if (!(e instanceof TaskError) || !input.config.assignee) throw e;
    task = await createEngineTask(input.userId, base, actor, { automationRunId: input.run.id }); // the assignee left the team
  }
  return { status: "ok", message: `Task #${task.number} created${task.assignee ? ` for ${task.assignee.name}` : ""}`, result: { taskId: task.id, number: task.number, dueAt } };
}

/** IND-05: a job's tasks for the field team from a task template (e.g. an accepted quote → site prep, job, inspection). */
async function createTasksFromTemplate(input: ActionInput): Promise<ActionOutcome> {
  try {
    await assertTasksOn(input.userId);
  } catch (e) {
    if (e instanceof TaskError) return { status: "skipped", message: e.message };
    throw e;
  }
  const [{ createFromTemplate }, { getWorkspaceSettings }, { addDays, todayIn }] = await Promise.all([
    import("../tasks/templates"), import("../services/workspace"), import("../utils/zoned-time"),
  ]);
  const zone = (await getWorkspaceSettings(input.userId)).timezone || "UTC";
  const date = addDays(todayIn(zone), Number(input.config.inDays) || 0);
  const actor = { type: "automation" as const, id: input.run.automationId, label: `Automation "${input.run.automationName}"` };
  try {
    const r = await createFromTemplate(input.userId, String(input.config.templateId), { scope: "contacts", contactIds: [input.ctx.contact.id], date }, actor);
    return { status: "ok", message: `${r.created} task(s) created for ${date}`, result: { date, tasks: r.tasks } };
  } catch (e) {
    // A deleted or archived template: the step is skipped with the reason, the run goes on.
    if (e instanceof TaskError && (e.status === 404 || e.status === 409)) return { status: "skipped", message: e.message };
    throw e;
  }
}

async function notifyStaff(input: ActionInput): Promise<ActionOutcome> {
  await NotificationService.create({
    userId: input.userId, type: "automation_alert", title: text(input.config.title, input).slice(0, 200),
    message: text(input.config.message, input).slice(0, 1000), link: `/app/contacts/${input.ctx.contact.id}`, priority: 1,
  });
  return { status: "ok", message: "Staff notified" };
}

// ── Webhook ──────────────────────────────────────────────────────────────────────────

function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v = ip.toLowerCase();
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("::ffff:127.") || v.startsWith("::ffff:10.") || v.startsWith("::ffff:192.168.");
}

/** Refuses internal addresses (SSRF). Local addresses are allowed outside production for testing. */
export async function assertPublicUrl(raw: string) {
  const url = new URL(raw);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only http(s) URLs");
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") throw new Error("Webhooks must use https");
  if (process.env.NODE_ENV !== "production") return url;
  const addresses = net.isIP(url.hostname) ? [url.hostname] : (await dns.lookup(url.hostname, { all: true })).map((a) => a.address);
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error("Webhooks cannot call internal addresses");
  return url;
}

async function webhook(input: ActionInput): Promise<ActionOutcome> {
  let url: URL;
  try {
    url = await assertPublicUrl(input.config.url);
  } catch (e: any) {
    return { status: "failed", message: e.message };
  }
  const payload = JSON.stringify({
    event: "automation.step",
    automation: { id: input.run.automationId, name: input.run.automationName },
    run: { id: input.run.id, step: input.node.id },
    contact: { id: input.ctx.contact.id, name: input.ctx.contact.name, email: input.ctx.contact.email, phone: input.ctx.contact.phone, tags: input.ctx.contact.tags },
    trigger: input.ctx.trigger,
    sentAt: new Date().toISOString(),
  });
  const headers: Record<string, string> = { "Content-Type": "application/json", "User-Agent": "AtlasAI-Automations/1.0" };
  if (input.config.secret) headers["X-Signature"] = `sha256=${crypto.createHmac("sha256", input.config.secret).update(payload).digest("hex")}`;
  try {
    const res = await fetch(url, { method: "POST", headers, body: payload, redirect: "manual", signal: AbortSignal.timeout(10_000) });
    if (res.status === 429 || res.status >= 500) return retryOrFail(input, `Webhook answered ${res.status}`);
    if (!res.ok) return { status: "failed", message: `Webhook answered ${res.status}` };
    return { status: "ok", message: `Webhook answered ${res.status}`, result: { status: res.status } };
  } catch (e: any) {
    return retryOrFail(input, `Webhook unreachable: ${e?.name === "TimeoutError" ? "timeout" : e?.message ?? e}`);
  }
}

export const ACTIONS: Record<NodeType, (input: ActionInput) => Promise<ActionOutcome> | ActionOutcome> = {
  send_email: sendEmail,
  send_sms: sendSms,
  send_whatsapp: sendWhatsApp,
  place_call: placeCall,
  wait,
  condition,
  update_contact: updateContact,
  update_lead: updateLead,
  create_task: createTask,
  create_tasks_from_template: createTasksFromTemplate,
  notify_staff: notifyStaff,
  request_approval: requestApproval,
  webhook,
};
