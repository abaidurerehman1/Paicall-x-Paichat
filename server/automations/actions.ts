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
import { emailService } from "../services/email-service";
import { NotificationService } from "../services/notification-service";
import { recordMessage } from "../services/conversations";
import { getTwilioClientForPhoneNumberId } from "../services/twilio-connector";
import { callInternalApi } from "../mcp/internal-api-client";
import { importPlugin } from "../utils/plugin-import";
import { getRequest, guard } from "../approvals/service";
import { TaskError, assertTasksOn, createTask as createEngineTask } from "../tasks/service";
import { toMinutes, type NodeType } from "./definition";
import { evaluateCondition, renderTemplate } from "./logic";
import { checkDial } from "../calling/compliance";
import { precheckRecipient } from "../messaging-compliance/precheck";
import { sendingDomainFor } from "../bulk-email/domains";
import { sendBulkEmail, unsubscribeUrl, withUnsubscribe } from "../bulk-email/send";

export interface RunContext {
  contact: {
    id: string; name: string; firstName: string | null; lastName: string | null; email: string | null; phone: string | null;
    company: string | null; tags: string[]; customFields: Record<string, unknown>; consent: Record<string, { status?: string }>;
  };
  lead: { id: string; stage: string | null; source: string | null } | null;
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

async function sendEmail(input: ActionInput): Promise<ActionOutcome> {
  const to = input.ctx.contact.email;
  if (!to) return { status: "skipped", message: "No email address" };
  const category = categoryOf(input);
  const check = await precheckRecipient(input.userId, "email", to, category);
  if (!check.allowed) return { status: "skipped", message: `Not sent: ${check.detail}` };
  const subject = text(input.config.subject, input);
  const body = renderTemplate(input.config.body, input.ctx, { html: true }).replace(/\n/g, "<br>");
  const plain = text(input.config.body, input);
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.5">${body}</div>`;

  // CMP-01: from the workspace's own verified domain on the bulk stream when it has one.
  if (await sendingDomainFor(input.userId)) {
    const r = await sendBulkEmail(input.userId, { to, subject, html, text: plain, category, reference: `automation:${input.run.id}` });
    if (r.status === "blocked") return { status: "skipped", message: `Not sent: ${r.detail}` };
    if (r.status === "throttled") return { status: "waiting", message: `Sending limit reached – sending later`, retryAt: new Date(Date.now() + r.retryAfterSeconds * 1000) };
    if (r.status === "failed") return retryOrFail(input, `Email not sent: ${r.error}`);
    await recordAutomationEmail(input, to, subject, plain, r.providerMessageId);
    return { status: "ok", message: `Email sent to ${to}`, result: { to, messageId: r.providerMessageId, stream: "bulk" } };
  }
  // No sending domain yet: the platform sender, still with the unsubscribe link for marketing.
  const out = category === "marketing" ? withUnsubscribe({ html, text: plain }, unsubscribeUrl(input.userId, check.address), null) : { html, text: plain };
  const res = await emailService.sendEmail(to, subject, out.html, undefined, { text: out.text });
  if (!res.success) return /not configured|not enabled/i.test(res.error ?? "") ? { status: "failed", message: `Email is not set up: ${res.error}` } : retryOrFail(input, `Email not sent: ${res.error}`);
  await recordAutomationEmail(input, to, subject, plain, messageId(input));
  return { status: "ok", message: `Email sent to ${to}`, result: { to, messageId: res.messageId ?? null } };
}

async function recordAutomationEmail(input: ActionInput, to: string, subject: string, plain: string, providerMessageId: string) {
  await recordMessage({
    userId: input.userId, channel: "email", threadKey: to, direction: "outbound", senderType: "ai", kind: "email",
    body: `${subject}\n\n${plain}`, provider: "automation", providerMessageId, deliveryStatus: "sent",
    metadata: { automationId: input.run.automationId, runId: input.run.id }, contact: { email: to },
  }).catch((e) => console.warn("[Automations] could not record email in conversations:", e.message));
}

async function sendSms(input: ActionInput): Promise<ActionOutcome> {
  const to = input.ctx.contact.phone;
  if (!to) return { status: "skipped", message: "No phone number" };
  const category = categoryOf(input);
  const check = await precheckRecipient(input.userId, "sms", to, category);
  if (!check.allowed) return { status: "skipped", message: `Not sent: ${check.detail}` };
  const { rows } = await pool.query(`SELECT id, phone_number FROM phone_numbers WHERE id = $1 AND user_id = $2`, [input.config.fromPhoneNumberId, input.userId]);
  if (!rows[0]) return { status: "failed", message: "The sending number is not in this account" };
  const client = await getTwilioClientForPhoneNumberId(rows[0].id);
  if (!client) return { status: "failed", message: "Twilio is not set up for this number" };
  const typed = text(input.config.body, input);
  // Marketing texts say how to opt out (carrier and TCPA practice) unless the text already does.
  const body = category === "marketing" && !/\bstop\b/i.test(typed) ? `${typed}\nReply STOP to opt out.` : typed;
  try {
    const msg = await client.messages.create({ from: rows[0].phone_number, to, body });
    await recordMessage({
      userId: input.userId, channel: "sms", threadKey: to, direction: "outbound", senderType: "ai", body,
      provider: "twilio", providerMessageId: msg.sid, deliveryStatus: msg.status ?? "queued",
      metadata: { automationId: input.run.automationId, runId: input.run.id }, contact: { phone: to },
    }).catch((e) => console.warn("[Automations] could not record SMS in conversations:", e.message));
    return { status: "ok", message: `SMS sent to ${to}`, result: { to, sid: msg.sid } };
  } catch (e: any) {
    const status = Number(e?.status);
    if (status === 429 || status >= 500) return retryOrFail(input, `SMS provider busy (${status})`);
    return { status: "failed", message: `SMS not sent: ${e?.message ?? e}` };
  }
}

async function sendWhatsApp(input: ActionInput): Promise<ActionOutcome> {
  const to = input.ctx.contact.phone;
  if (!to) return { status: "skipped", message: "No phone number" };
  const check = await precheckRecipient(input.userId, "whatsapp", to, categoryOf(input));
  if (!check.allowed) return { status: "skipped", message: `Not sent: ${check.detail}` };
  let svc: any, conv: any;
  try {
    ({ metaWhatsAppService: svc } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts"));
    ({ whatsAppConversationService: conv } = await importPlugin("plugins/messaging/services/whatsapp-conversation.service.ts"));
  } catch {
    return { status: "failed", message: "WhatsApp is not installed" };
  }
  const settings = await svc.getSettings(input.userId).catch(() => null);
  if (!settings?.isActive) return { status: "failed", message: "WhatsApp is not connected (Settings → Messaging)" };
  try {
    const sent = await svc.sendTemplate(input.userId, to, input.config.templateName, input.config.language || "en_US", []);
    const c = await conv.getOrCreateConversation(input.userId, to, input.ctx.contact.name);
    await conv.addMessage({
      conversationId: c.id, userId: input.userId, direction: "outbound", senderType: "agent", messageType: "template",
      content: `[Template: ${input.config.templateName}]`, templateName: input.config.templateName, metaMessageId: sent.messageId,
      status: "sent", metadata: { source: "automation", automationId: input.run.automationId, runId: input.run.id },
    });
    return { status: "ok", message: `WhatsApp template "${input.config.templateName}" sent`, result: { to, messageId: sent.messageId } };
  } catch (e: any) {
    const status = Number(e?.status ?? e?.statusCode);
    if (status === 429 || status >= 500) return retryOrFail(input, `WhatsApp busy (${status})`);
    return { status: "failed", message: `WhatsApp not sent: ${e?.message ?? e}` };
  }
}

/** Uses a campaign as the call template (its agent and number), same path as the campaign test call. */
async function placeCall(input: ActionInput): Promise<ActionOutcome> {
  const to = input.ctx.contact.phone;
  if (!to) return { status: "skipped", message: "No phone number" };
  if (!to.startsWith("+")) return { status: "skipped", message: "Phone number has no country code" };
  const { rows } = await pool.query(
    `SELECT c.id, c.name, u.role FROM campaigns c JOIN users u ON u.id = c.user_id WHERE c.id = $1 AND c.user_id = $2`,
    [input.config.campaignId, input.userId],
  );
  if (!rows[0]) return { status: "failed", message: "The call campaign is not in this account" };
  // CAL-01/02: DNC, opt-out / consent, call cap and the contact's local calling hours.
  const verdict = await checkDial({ userId: input.userId, purpose: "automation", phone: to, globalContactId: input.ctx.contact.id, campaignId: rows[0].id });
  if (!verdict.allowed) {
    if (verdict.decision === "deferred") return { status: "waiting", message: `${verdict.detail} – calling later`, retryAt: verdict.retryAt };
    return { status: "skipped", message: `Not called: ${verdict.detail}` };
  }
  const r = await callInternalApi(input.userId, rows[0].role || "user", "POST", `/api/campaigns/${rows[0].id}/test-call`, { phoneNumber: to });
  if (r.status === 429 || r.status >= 500) return retryOrFail(input, `Calling is busy (${r.status})`);
  if (!r.ok) return { status: "failed", message: `Call not placed: ${r.data?.error || r.data?.message || r.status}` };
  return { status: "ok", message: `Call placed to ${to} with "${rows[0].name}"`, result: { to, callId: r.data?.callId ?? r.data?.call?.id ?? null } };
}

// ── Flow ─────────────────────────────────────────────────────────────────────────────

function wait(input: ActionInput): ActionOutcome {
  const minutes = toMinutes(input.config.amount, input.config.unit);
  const until = new Date(Date.now() + minutes * 60_000);
  return { status: "ok", message: `Waiting ${input.config.amount} ${input.config.unit}`, waitUntil: until, result: { until: until.toISOString() } };
}

function condition(input: ActionInput): ActionOutcome {
  const yes = evaluateCondition(input.ctx, input.config.match, input.config.rules);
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
  await pool.query(
    `UPDATE leads SET stage = $3, stage_id = coalesce($4, stage_id), updated_at = now() WHERE id = $1 AND user_id = $2`,
    [input.ctx.lead.id, input.userId, stage, rows[0]?.id ?? null],
  );
  return { status: "ok", message: `Lead moved to "${stage}"`, result: { leadId: input.ctx.lead.id, stage } };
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
  const headers: Record<string, string> = { "Content-Type": "application/json", "User-Agent": "Paicall-Automations/1.0" };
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
  notify_staff: notifyStaff,
  request_approval: requestApproval,
  webhook,
};
