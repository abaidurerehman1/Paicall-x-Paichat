/**
 * One place that reaches a person on a channel, with the platform's rules applied every time:
 *   email     CMP-02 consent / suppression; the workspace's own sending domain (CMP-01) when it has one; replies go
 *             to the workspace's connected mailbox (Reply-To), where the Inbox reads them and CMP-05 links them
 *   sms       CMP-02 consent / suppression; "Reply STOP" on marketing texts; Twilio
 *   whatsapp  CMP-02 consent / suppression; an approved template (first contact needs one, Meta's rule)
 *   call      CAL-01/02 DNC, consent, frequency cap and the person's local calling hours; a campaign's agent
 * Every message is recorded in the unified conversations (PLT-06). Used by automations (PLT-09) and the instant
 * response to new leads (INB-05). Results are returned, never thrown:
 *   sent · skipped (nothing to do / not allowed) · failed (won't work as set up) · retry (temporary) · deferred (later)
 */
import { pool } from "../db";
import { fitTemplateParams } from "@shared/whatsapp-template";
import { emailService } from "../services/email-service";
import { recordMessage } from "../services/conversations";
import { callInternalApi } from "../mcp/internal-api-client";
import { importPlugin } from "../utils/plugin-import";
import { checkDial } from "../calling/compliance";
import type { DialPurpose } from "../calling/decide";
import { precheckRecipient } from "../messaging-compliance/precheck";
import { sendingDomainFor } from "../bulk-email/domains";
import { sendBulkEmail, unsubscribeUrl, withUnsubscribe } from "../bulk-email/send";
import { takeMessagingQuota } from "../messaging-limits/service";

export type Category = "marketing" | "transactional";

export interface OutreachResult {
  status: "sent" | "skipped" | "failed" | "retry" | "deferred";
  detail: string;
  /** When to try again (deferred / throttled). */
  retryAt?: Date;
  result?: Record<string, unknown>;
}

/** Where a message came from, kept on the conversation message (e.g. { automationId, runId } or { source: "lead_response" }). */
type Meta = Record<string, unknown>;

/**
 * CMP-07: one marketing message from the workspace's hourly / daily allowance (plan caps). Over the cap the
 * message is not dropped: "deferred" until the next window, and the automation run waits for it.
 */
async function allowance(userId: string, category: Category): Promise<OutreachResult | null> {
  if (category !== "marketing") return null;
  const q = await takeMessagingQuota(userId);
  return q.ok ? null : { status: "deferred", detail: q.detail, retryAt: q.retryAt };
}

/**
 * Where replies to outreach email should go: the workspace's connected mailbox (Inbox → Email), which the Inbox
 * reads, so a reply reaches the conversation and its campaign (CMP-05 / PRO-07). A working one first, then the
 * oldest. None connected: no Reply-To (replies go to the sender address).
 */
export async function replyToAddress(userId: string): Promise<string | null> {
  const { rows } = await pool.query(
    `SELECT address FROM mailboxes WHERE user_id = $1 ORDER BY (last_error IS NULL) DESC, created_at LIMIT 1`, [userId]);
  return rows[0]?.address ?? null;
}

export async function sendEmailTo(userId: string, m: {
  to: string | null; subject: string; html: string; text: string; category: Category; reference: string; providerRef: string; metadata: Meta;
}): Promise<OutreachResult> {
  if (!m.to) return { status: "skipped", detail: "No email address" };
  const check = await precheckRecipient(userId, "email", m.to, m.category);
  if (!check.allowed) return { status: "skipped", detail: `Not sent: ${check.detail}` };
  const capped = await allowance(userId, m.category);
  if (capped) return capped;
  const replyTo = await replyToAddress(userId);
  const record = (providerMessageId: string) => recordMessage({
    userId, channel: "email", threadKey: m.to!, direction: "outbound", senderType: "ai", kind: "email",
    body: `${m.subject}\n\n${m.text}`, provider: "automation", providerMessageId, deliveryStatus: "sent", metadata: { ...m.metadata, subject: m.subject }, contact: { email: m.to! },
  }).catch((e) => console.warn("[Outreach] could not record email in conversations:", e.message));

  // CMP-01: from the workspace's own verified domain on the bulk stream when it has one.
  if (await sendingDomainFor(userId)) {
    const r = await sendBulkEmail(userId, { to: m.to, subject: m.subject, html: m.html, text: m.text, category: m.category, reference: m.reference, replyTo });
    if (r.status === "blocked") return { status: "skipped", detail: `Not sent: ${r.detail}` };
    if (r.status === "throttled") return { status: "deferred", detail: "Sending limit reached – sending later", retryAt: new Date(Date.now() + r.retryAfterSeconds * 1000) };
    if (r.status === "failed") return { status: "retry", detail: `Email not sent: ${r.error}` };
    await record(r.providerMessageId);
    return { status: "sent", detail: `Email sent to ${m.to}`, result: { to: m.to, messageId: r.providerMessageId, stream: "bulk" } };
  }
  // No sending domain yet: the platform sender, still with the unsubscribe link for marketing.
  const out = m.category === "marketing" ? withUnsubscribe({ html: m.html, text: m.text }, unsubscribeUrl(userId, check.address), null) : { html: m.html, text: m.text };
  const res = await emailService.sendEmail(m.to, m.subject, out.html, undefined, { text: out.text, ...(replyTo ? { replyTo } : {}) });
  if (!res.success) {
    return /not configured|not enabled/i.test(res.error ?? "")
      ? { status: "failed", detail: `Email is not set up: ${res.error}` }
      : { status: "retry", detail: `Email not sent: ${res.error}` };
  }
  await record(m.providerRef);
  return { status: "sent", detail: `Email sent to ${m.to}`, result: { to: m.to, messageId: res.messageId ?? null } };
}

/** CHT-02: through the shared SMS sender (Twilio or Plivo, STOP / consent checks, Inbox, metering). */
export async function sendSmsTo(userId: string, m: {
  to: string | null; body: string; fromPhoneNumberId: string | null; category: Category; metadata: Meta;
}): Promise<OutreachResult> {
  if (!m.fromPhoneNumberId) return { status: "failed", detail: "No sending number is set" };
  if (m.to && m.category === "marketing") {
    const check = await precheckRecipient(userId, "sms", m.to, m.category);
    if (!check.allowed) return { status: "skipped", detail: `Not sent: ${check.detail}` };
    const capped = await allowance(userId, m.category);
    if (capped) return capped;
  }
  const { sendSms } = await import("../sms/send");
  const r = await sendSms(userId, { to: m.to, body: m.body, category: m.category, numberId: m.fromPhoneNumberId, senderType: "ai", metadata: m.metadata });
  return r.status === "sent" ? { status: "sent", detail: r.detail, result: { to: r.result.to, sid: r.result.messageId } } : { status: r.status, detail: r.detail };
}

export async function sendWhatsAppTemplateTo(userId: string, m: {
  to: string | null; contactName: string; templateName: string | null; language: string; bodyParams?: string[]; category: Category; metadata: Meta;
}): Promise<OutreachResult> {
  if (!m.to) return { status: "skipped", detail: "No phone number" };
  if (!m.templateName) return { status: "failed", detail: "No WhatsApp template is set" };
  const check = await precheckRecipient(userId, "whatsapp", m.to, m.category);
  if (!check.allowed) return { status: "skipped", detail: `Not sent: ${check.detail}` };
  const capped = await allowance(userId, m.category);
  if (capped) return capped;
  // IND-06: the plan's WhatsApp allowance (templates are billable).
  const { checkUsage } = await import("../usage/service");
  const allowed = await checkUsage(userId, "whatsapp_message", 1);
  if (!allowed.allowed) return { status: "skipped", detail: `Not sent: ${allowed.message}` };
  let svc: any, conv: any;
  try {
    ({ metaWhatsAppService: svc } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts"));
    ({ whatsAppConversationService: conv } = await importPlugin("plugins/messaging/services/whatsapp-conversation.service.ts"));
  } catch {
    return { status: "failed", detail: "WhatsApp is not installed" };
  }
  const settings = await svc.getSettings(userId).catch(() => null);
  if (!settings?.isActive) return { status: "failed", detail: "WhatsApp is not connected (Settings → Messaging)" };
  // Exactly as many values as the template has placeholders: Meta refuses any other number (#132000).
  const template = await svc.getTemplateByName?.(userId, m.templateName, m.language || "en_US").catch(() => null);
  const fit = fitTemplateParams(template, m.bodyParams ?? []);
  if (fit.missing && fit.needed !== null) {
    const given = fit.needed - fit.missing;
    return { status: "failed", detail: `WhatsApp template "${m.templateName}" needs ${fit.needed} value(s) for its {{…}} placeholders, but ${given} were given` };
  }
  const components = fit.params.length ? [{ type: "body", parameters: fit.params.map((t) => ({ type: "text", text: t.slice(0, 1000) })) }] : [];
  try {
    const sent = await svc.sendTemplate(userId, m.to, m.templateName, m.language || "en_US", components);
    const c = await conv.getOrCreateConversation(userId, m.to, m.contactName);
    await conv.addMessage({
      conversationId: c.id, userId, direction: "outbound", senderType: "agent", messageType: "template",
      content: `[Template: ${m.templateName}]`, templateName: m.templateName, metaMessageId: sent.messageId, status: "sent", metadata: m.metadata,
    });
    return { status: "sent", detail: `WhatsApp template "${m.templateName}" sent`, result: { to: m.to, messageId: sent.messageId } };
  } catch (e: any) {
    const status = Number(e?.status ?? e?.statusCode);
    if (status === 429 || status >= 500) return { status: "retry", detail: `WhatsApp busy (${status})` };
    return { status: "failed", detail: `WhatsApp not sent: ${e?.message ?? e}` };
  }
}

/** A call by a campaign's agent and number (same path as the campaign test call). */
export async function placeCampaignCall(userId: string, m: {
  to: string | null; campaignId: string | null; globalContactId: string | null; purpose: DialPurpose;
}): Promise<OutreachResult> {
  if (!m.to) return { status: "skipped", detail: "No phone number" };
  if (!m.to.startsWith("+")) return { status: "skipped", detail: "Phone number has no country code" };
  if (!m.campaignId) return { status: "failed", detail: "No calling campaign is set" };
  const { rows } = await pool.query(
    `SELECT c.id, c.name, u.role FROM campaigns c JOIN users u ON u.id = c.user_id WHERE c.id = $1 AND c.user_id = $2`, [m.campaignId, userId]);
  if (!rows[0]) return { status: "failed", detail: "The call campaign is not in this account" };
  // CAL-01/02: DNC, opt-out / consent, call cap and the contact's local calling hours.
  const verdict = await checkDial({ userId, purpose: m.purpose, phone: m.to, globalContactId: m.globalContactId, campaignId: rows[0].id });
  if (!verdict.allowed) {
    if (verdict.decision === "deferred") return { status: "deferred", detail: `${verdict.detail} – calling later`, retryAt: verdict.retryAt };
    return { status: "skipped", detail: `Not called: ${verdict.detail}` };
  }
  const r = await callInternalApi(userId, rows[0].role || "user", "POST", `/api/campaigns/${rows[0].id}/test-call`, { phoneNumber: m.to });
  if (r.status === 429 || r.status >= 500) return { status: "retry", detail: `Calling is busy (${r.status})` };
  if (!r.ok) return { status: "failed", detail: `Call not placed: ${r.data?.error || r.data?.message || r.status}` };
  return { status: "sent", detail: `Call placed to ${m.to} with "${rows[0].name}"`, result: { to: m.to, callId: r.data?.callId ?? r.data?.call?.id ?? null } };
}
