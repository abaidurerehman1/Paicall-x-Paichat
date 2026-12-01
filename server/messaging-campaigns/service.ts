/**
 * CMP-03: the messaging campaign builder. A campaign = an audience (CAL-04 lists and segments to include and leave
 * out), an objective and offer, a sequence of steps (CMP-04) with AI-written copy in the workspace's brand voice,
 * a send window and stop rules. It runs as an automation (PLT-09) built from it at launch.
 *
 *   draft            edited freely; preview any contact's exact messages; send tests
 *   launch           every blocking check must pass (audience, sender set up, templates approved, content, tokens);
 *                    the automation is built; launching asks for approval (PLT-07, action "campaign.launch")
 *   pending_approval waiting for someone to approve (or withdraw → draft); rejected / expired → draft with the note
 *   scheduled        approved: goes live at schedule_at (the scheduler job)
 *   running          the automation is live and its audience enrolled; each message keeps to the send window in
 *                    the contact's time zone, the stop rules, consent / suppressions (CMP-02) and caps (CMP-07)
 *   paused / completed / cancelled
 *
 * PRO-06: a prospect campaign (prospect_search_id set) reaches the approved prospects of a prospecting search instead
 * of lists, at most daily_cap new people a day (server/prospecting/outreach.ts starts them; the rest is the same).
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOpenAIBaseUrl } from "../modules/chat/chat-text";
import { getOrCreateWorkspace } from "../services/workspace";
import { importPlugin } from "../utils/plugin-import";
import { precheckRecipients } from "../messaging-compliance/precheck";
import { sendingDomainFor } from "../bulk-email/domains";
import { businessName, unsubscribeUrl, withUnsubscribe } from "../bulk-email/send";
import { smsBody } from "../sms/send";
import { sendEmailTo, sendSmsTo, sendWhatsAppTemplateTo } from "../outreach/channels";
import { emailHtml } from "../automations/actions";
import { enrollMany, loadContact, loadVersion } from "../automations/engine";
import { renderTemplate } from "../automations/logic";
import { activateAutomation, AUTOMATION_NAME_MAX, AutomationError, createAutomation, pauseAutomation, updateAutomation } from "../automations/service";
import { guard, registerExecutor, registerOutcomeListener, type ExecutableRequest } from "../approvals/service";
import { contentOf, quotaStatus } from "../messaging-limits/service";
import {
  canDeleteCampaign, CampaignInputError, compileCampaign, DEFAULT_BRAND_VOICE, MESSAGE_STEPS, normalizeBrandVoice, normalizeCampaign, unknownTokens,
  type BrandVoice, type CampaignInput, type CampaignStep,
} from "@shared/messaging-campaigns";

import { openAiKey } from "../services/platform-keys";
export class CampaignError extends Error {
  constructor(public status: number, message: string, public details?: unknown) { super(message); }
}

export const LAUNCH_ACTION = "campaign.launch";
const ID = /^[0-9a-f-]{36}$/i;
const EDITABLE = ["draft"];

const view = (r: any) => ({
  id: r.id as string, name: r.name as string, status: r.status as string, objective: r.objective, offer: r.offer,
  audience: r.audience, steps: r.steps as CampaignStep[], settings: r.settings, scheduleAt: r.schedule_at, automationId: r.automation_id,
  approvalRequestId: r.approval_request_id, approvalNote: r.approval_note, enrolled: r.enrolled, launchedAt: r.launched_at,
  completedAt: r.completed_at, createdAt: r.created_at, updatedAt: r.updated_at,
  pausedReason: r.paused_reason ?? null, reviewStatus: r.review_status ?? null,
  prospectSearchId: r.prospect_search_id ?? null, dailyCap: r.daily_cap ?? null,
});

const prospects = () => import("../prospecting/outreach");

async function row(userId: string, id: string) {
  if (!ID.test(id)) throw new CampaignError(404, "Campaign not found");
  const { rows } = await utcQuery(pool,
    `SELECT c.*, a.paused_reason, a.review_status FROM messaging_campaigns c LEFT JOIN automations a ON a.id = c.automation_id WHERE c.id = $1 AND c.user_id = $2`, [id, userId]);
  if (!rows[0]) throw new CampaignError(404, "Campaign not found");
  return rows[0];
}

/** The automation behind a campaign: "Campaign: <name>", cut to fit the automation name limit (a long name failed the launch). */
export const automationNameFor = (campaignName: string) => `Campaign: ${campaignName}`.slice(0, AUTOMATION_NAME_MAX).trim();

const asInput = (r: any): CampaignInput => ({ name: r.name, objective: r.objective, offer: r.offer, audience: r.audience, steps: r.steps, settings: r.settings });

function parse(raw: unknown, base?: CampaignInput) {
  try {
    return normalizeCampaign(raw, base);
  } catch (e) {
    if (e instanceof CampaignInputError) throw new CampaignError(400, e.message);
    throw e;
  }
}

export async function listCampaigns(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT c.*, a.paused_reason, a.review_status FROM messaging_campaigns c LEFT JOIN automations a ON a.id = c.automation_id WHERE c.user_id = $1 ORDER BY c.created_at DESC LIMIT 200`, [userId]);
  return rows.map(view);
}

export async function getCampaign(userId: string, id: string) {
  return view(await row(userId, id));
}

export async function createCampaign(userId: string, raw: unknown) {
  const c = parse({ steps: [{ key: "s1", type: "email", subject: "", body: "" }], ...(raw as object) });
  const { rows } = await utcQuery(pool,
    `INSERT INTO messaging_campaigns (user_id, name, objective, offer, audience, steps, settings) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [userId, c.name, c.objective, c.offer, JSON.stringify(c.audience), JSON.stringify(c.steps), JSON.stringify(c.settings)]);
  return getCampaign(userId, rows[0].id);
}

export async function updateCampaign(userId: string, id: string, raw: unknown) {
  const r = await row(userId, id);
  if (!EDITABLE.includes(r.status)) throw new CampaignError(409, "Only a draft can be edited (withdraw it from approval first)");
  const c = parse(raw, asInput(r));
  // PRO-06: new prospects started per day.
  let cap = r.daily_cap;
  const rawCap = (raw as any)?.dailyCap;
  if (r.prospect_search_id && rawCap !== undefined) {
    cap = Math.round(Number(rawCap));
    if (!Number.isFinite(cap) || cap < 1 || cap > 1000) throw new CampaignError(400, "Daily limit: 1 to 1,000 new prospects a day");
  }
  await utcQuery(pool,
    `UPDATE messaging_campaigns SET name = $3, objective = $4, offer = $5, audience = $6, steps = $7, settings = $8, daily_cap = $9, updated_at = now() WHERE id = $1 AND user_id = $2`,
    [id, userId, c.name, c.objective, c.offer, JSON.stringify(c.audience), JSON.stringify(c.steps), JSON.stringify(c.settings), cap]);
  return getCampaign(userId, id);
}

export async function deleteCampaign(userId: string, id: string) {
  const r = await row(userId, id);
  if (!canDeleteCampaign(r.status)) throw new CampaignError(409, "Cancel the campaign before deleting it");
  // The automation a launch built only ever ran this campaign: it goes too (one statement, so all or nothing).
  await utcQuery(pool,
    `WITH c AS (DELETE FROM messaging_campaigns WHERE id = $1 AND user_id = $2 RETURNING automation_id)
     DELETE FROM automations WHERE id IN (SELECT automation_id FROM c) AND user_id = $2`, [id, userId]);
  return { deleted: true };
}

// ── Audience ─────────────────────────────────────────────────────────────────────────

/** The people the campaign reaches: members of the included lists / segments, minus the left-out ones. */
export async function audienceIds(userId: string, audience: { include: string[]; exclude: string[] }): Promise<string[]> {
  const { memberIds } = await import("../contact-lists/service");
  const inc = new Set<string>();
  for (const l of audience.include) for (const id of await memberIds(userId, l).catch(() => [] as string[])) inc.add(id);
  for (const l of audience.exclude) for (const id of await memberIds(userId, l).catch(() => [] as string[])) inc.delete(id);
  return [...inc];
}

export async function audienceSummary(userId: string, id: string) {
  const r = await row(userId, id);
  if (r.prospect_search_id) {
    const a = await (await prospects()).prospectAudience(userId, r.prospect_search_id, r.steps, r.id);
    const { rows: sample } = await utcQuery(pool,
      `SELECT p.id, p.display_name AS name FROM prospect_search_members m JOIN prospects p ON p.id = m.prospect_id
       WHERE m.search_id = $1 AND p.user_id = $2 AND p.status = 'approved' ORDER BY p.score DESC NULLS LAST LIMIT 50`, [r.prospect_search_id, userId]);
    return { total: a.approved, reachable: { email: null, sms: null, whatsapp: null }, sample, prospects: { ...a, dailyCap: r.daily_cap } };
  }
  const ids = await audienceIds(userId, r.audience);
  const { rows } = await utcQuery(pool,
    `SELECT id, coalesce(nullif(display_name, ''), nullif(concat_ws(' ', first_name, last_name), ''), primary_email, primary_phone) AS name, primary_email, primary_phone
     FROM global_contacts WHERE user_id = $1 AND id = ANY ($2::varchar[]) AND merged_into_id IS NULL ORDER BY name LIMIT 5000`, [userId, ids]);
  const reach = async (channel: "email" | "sms" | "whatsapp", list: string[]) =>
    list.length ? (await precheckRecipients(userId, channel, list, "marketing")).filter((x) => x.allowed).length : 0;
  const channels = new Set((r.steps as CampaignStep[]).map((s) => s.type));
  return {
    total: ids.length,
    reachable: {
      email: channels.has("email") ? await reach("email", rows.map((x) => x.primary_email).filter(Boolean)) : null,
      sms: channels.has("sms") ? await reach("sms", rows.map((x) => x.primary_phone).filter(Boolean)) : null,
      whatsapp: channels.has("whatsapp") ? await reach("whatsapp", rows.map((x) => x.primary_phone).filter(Boolean)) : null,
    },
    sample: rows.slice(0, 50).map((x) => ({ id: x.id, name: x.name })),
  };
}

// ── Brand voice and AI copy ──────────────────────────────────────────────────────────

export async function getBrandVoice(userId: string): Promise<BrandVoice> {
  const { rows } = await utcQuery(pool, `SELECT brand_voice FROM workspaces WHERE user_id = $1`, [userId]);
  return rows[0]?.brand_voice ? normalizeBrandVoice(rows[0].brand_voice) : DEFAULT_BRAND_VOICE;
}

export async function saveBrandVoice(userId: string, raw: unknown) {
  const v = normalizeBrandVoice(raw);
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET brand_voice = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(v)]);
  return v;
}

async function whatsappTemplate(userId: string, name: string | undefined, language?: string) {
  if (!name) return null;
  try {
    const { metaWhatsAppService } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts");
    return await metaWhatsAppService.getTemplateByName(userId, name, language);
  } catch {
    return null;
  }
}

const templateBody = (t: any): string => String((t?.components ?? []).find((c: any) => String(c.type).toUpperCase() === "BODY")?.text ?? "");
const templateVars = (t: any) => new Set(templateBody(t).match(/\{\{\d+\}\}/g) ?? []).size;

/**
 * AI-written copy for the campaign's message steps (or one step), in the brand voice, with personalisation tokens.
 * Returns suggestions; nothing is saved until the user applies them.
 */
export async function writeCopy(userId: string, id: string, opts: { stepKey?: unknown; instruction?: unknown }) {
  const r = await row(userId, id);
  const key = openAiKey();
  if (!key) throw new CampaignError(503, "AI copy needs OPENAI_API_KEY");
  const steps = r.steps as CampaignStep[];
  const targets = steps.filter((s) => MESSAGE_STEPS.includes(s.type) && (!opts.stepKey || s.key === opts.stepKey));
  if (!targets.length) throw new CampaignError(400, "Add an email, SMS or WhatsApp step first");
  const [voice, business] = await Promise.all([getBrandVoice(userId), businessName(userId)]);
  const out: Array<{ key: string; subjects?: string[]; subject?: string; body?: string; bodyParams?: string[] }> = [];
  for (const s of targets) {
    const position = steps.indexOf(s) + 1;
    const before = steps.slice(0, steps.indexOf(s)).filter((x) => MESSAGE_STEPS.includes(x.type) || x.type === "condition").map((x) => x.type === "condition" ? `(only if step ${steps.findIndex((y) => y.key === x.stepKey) + 1} was ${x.negate ? "not " : ""}${x.event})` : `${x.type}: ${x.subject ?? ""} ${String(x.body ?? "").slice(0, 300)}`);
    const tpl = s.type === "whatsapp" ? await whatsappTemplate(userId, s.templateName, s.language) : null;
    const shape = s.type === "email"
      ? `{"subjects":["3 subject lines, max 60 characters"],"body":"plain-text email body, 60-150 words, short paragraphs separated by blank lines"}`
      : s.type === "sms"
        ? `{"body":"one SMS, max 300 characters"}`
        : `{"bodyParams":["values for the template's ${templateVars(tpl)} variables {{1}}.. in order"]}`;
    const res = await fetch(`${getOpenAIBaseUrl()}/v1/chat/completions`, {
      method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(45_000),
      body: JSON.stringify({
        model: process.env.CAMPAIGN_COPY_MODEL || "gpt-4o-mini", temperature: 0.7, max_tokens: 900, response_format: { type: "json_object" },
        messages: [
          {
            role: "system", content: `You write marketing messages for a business. Write in this brand voice: tone "${voice.tone}"${voice.audience ? `, for ${voice.audience}` : ""}.`
              + (voice.dos.length ? ` Do: ${voice.dos.join("; ")}.` : "") + (voice.donts.length ? ` Don't: ${voice.donts.join("; ")}.` : "")
              + ` Personalise with tokens exactly like {{contact.firstName|there}} (a fallback after the bar), {{contact.company}}. One clear call to action. No spam phrases ("act now", "100% free", "guaranteed", "click here"), no ALL CAPS, at most one exclamation mark, no link shorteners. Don't invent prices, discounts or facts that are not in the brief. Don't add an unsubscribe line (it is added automatically).`
              + (voice.signature ? ` Sign emails as: ${voice.signature}.` : "") + (voice.example ? ` Example of the brand's writing: """${voice.example}"""` : "")
              + ` Answer JSON only: ${shape}.`,
          },
          {
            role: "user", content: JSON.stringify({
              business, objective: r.objective, offer: r.offer, channel: s.type, step: position,
              earlierSteps: before, whatsappTemplate: tpl ? templateBody(tpl) : undefined, instruction: opts.instruction ? String(opts.instruction).slice(0, 500) : undefined,
            }),
          },
        ],
      }),
    });
    if (!res.ok) throw new CampaignError(502, `The AI didn't answer (${res.status}); try again`);
    let j: any = {};
    try { j = JSON.parse(String((await res.json())?.choices?.[0]?.message?.content ?? "{}")); } catch { /* handled below */ }
    if (s.type === "email") {
      const subjects = (Array.isArray(j.subjects) ? j.subjects : []).map((x: unknown) => String(x).slice(0, 200)).filter(Boolean).slice(0, 3);
      out.push({ key: s.key, subjects, subject: subjects[0] ?? "", body: String(j.body ?? "").slice(0, 10_000) });
    } else if (s.type === "sms") {
      out.push({ key: s.key, body: String(j.body ?? "").slice(0, 1_600) });
    } else {
      out.push({ key: s.key, bodyParams: (Array.isArray(j.bodyParams) ? j.bodyParams : []).map((x: unknown) => String(x).slice(0, 500)).slice(0, 10) });
    }
  }
  return { suggestions: out };
}

// ── Preview and test ─────────────────────────────────────────────────────────────────

/** Each message exactly as this contact would get it (tokens, links, the unsubscribe footer, STOP line). */
export async function preview(userId: string, id: string, contactId: unknown) {
  const r = await row(userId, id);
  let loaded: Awaited<ReturnType<typeof loadContact>>;
  if (r.prospect_search_id) {
    // PRO-06: as the prospect will get it (their fields and an opening line; the AI writes each person's own at the start).
    loaded = await (await prospects()).prospectPreviewContext(userId, r.prospect_search_id, contactId) as any;
    if (!loaded) throw new CampaignError(400, "The search has no prospects yet");
  } else {
    let cid = typeof contactId === "string" && ID.test(contactId) ? contactId : null;
    if (!cid) cid = (await audienceIds(userId, r.audience))[0] ?? null;
    if (!cid) throw new CampaignError(400, "The audience is empty: add a list first");
    loaded = await loadContact(userId, cid);
  }
  if (!loaded) throw new CampaignError(404, "Contact not found");
  const ctx = { ...loaded, trigger: {}, steps: {} };
  const domain = await sendingDomainFor(userId);
  const business = domain ? await businessName(userId) : null;
  const messages = [];
  for (const s of r.steps as CampaignStep[]) {
    if (s.type === "email") {
      const designed = s.designId ? await (await import("../email-designs/service")).designEmail(userId, s.designId, ctx, "marketing", null) : null;
      const html = designed?.html ?? await emailHtml(s.body ?? "", ctx, "marketing", null);
      const to = loaded.contact.email;
      const final = withUnsubscribe({ html, text: designed?.text ?? renderTemplate(s.body ?? "", ctx) }, unsubscribeUrl(userId, to ?? "preview@example.com"), business);
      messages.push({ key: s.key, type: s.type, to, subject: renderTemplate(s.subject ?? "", ctx), html: final.html, text: final.text });
    } else if (s.type === "sms") {
      messages.push({ key: s.key, type: s.type, to: loaded.contact.phone, text: smsBody(renderTemplate(s.body ?? "", ctx), "marketing") });
    } else if (s.type === "whatsapp") {
      const params = (s.bodyParams ?? []).map((p) => renderTemplate(p, ctx));
      const tpl = await whatsappTemplate(userId, s.templateName, s.language);
      const text = tpl ? templateBody(tpl).replace(/\{\{(\d+)\}\}/g, (_m, n) => params[Number(n) - 1] ?? "") : null;
      messages.push({ key: s.key, type: s.type, to: loaded.contact.phone, template: s.templateName, params, text });
    }
  }
  return { contact: { id: loaded.contact.id, name: loaded.contact.name, email: loaded.contact.email, phone: loaded.contact.phone }, messages };
}

/** Sends one step to a test address, with the preview contact's data and "[Test]" in front. */
export async function testSend(userId: string, id: string, raw: { stepKey?: unknown; to?: unknown; contactId?: unknown }) {
  const r = await row(userId, id);
  const s = (r.steps as CampaignStep[]).find((x) => x.key === raw.stepKey);
  if (!s || !MESSAGE_STEPS.includes(s.type)) throw new CampaignError(400, "Choose a message step");
  const to = String(raw.to ?? "").trim();
  if (!to) throw new CampaignError(400, s.type === "email" ? "Enter an email address" : "Enter a phone number with country code");
  const p = await preview(userId, id, raw.contactId);
  const m: any = p.messages.find((x: any) => x.key === s.key);
  const meta = { source: "campaign_test", campaignId: id };
  let res;
  if (s.type === "email") {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new CampaignError(400, "Enter a valid email address");
    res = await sendEmailTo(userId, { to, subject: `[Test] ${m.subject}`, html: m.html, text: m.text, category: "transactional", reference: `campaign-test:${id}`, providerRef: `campaign-test:${id}:${Date.now()}`, metadata: meta });
  } else if (s.type === "sms") {
    res = await sendSmsTo(userId, { to, body: `[Test] ${m.text}`, fromPhoneNumberId: r.settings.fromPhoneNumberId, category: "transactional", metadata: meta });
  } else {
    res = await sendWhatsAppTemplateTo(userId, { to, contactName: "Test", templateName: s.templateName ?? null, language: s.language ?? "en_US", bodyParams: m.params, category: "transactional", metadata: meta });
  }
  if (res.status !== "sent") throw new CampaignError(400, res.detail);
  return { sent: true, detail: res.detail };
}

// ── Checks before launch ─────────────────────────────────────────────────────────────

export interface Check { key: string; label: string; ok: boolean; blocking: boolean; detail: string }

export async function checks(userId: string, id: string): Promise<{ ok: boolean; checks: Check[] }> {
  const r = await row(userId, id);
  const steps = r.steps as CampaignStep[];
  const out: Check[] = [];
  const add = (key: string, label: string, ok: boolean, detail: string, blocking = true) => out.push({ key, label, ok, blocking, detail });

  let ids: string[];
  if (r.prospect_search_id) {
    // PRO-02 / PRO-06: only approved prospects are ever contacted.
    const a = await (await prospects()).prospectAudience(userId, r.prospect_search_id, steps, r.id);
    ids = Array.from({ length: a.reachable });
    add("audience", "Approved prospects", a.reachable > 0,
      a.reachable ? `${a.reachable.toLocaleString("en-US")} approved and reachable on this sequence's channels (of ${a.approved.toLocaleString("en-US")} approved)` : a.approved ? "No approved prospect has an email or phone number for these channels" : "Approve prospects in the search's review first");
    if (a.toReview) add("review", "Review", true, `${a.toReview.toLocaleString("en-US")} prospects still waiting for review are not contacted unless you approve them`, false);
    add("daily_cap", "Daily limit", !!r.daily_cap, r.daily_cap ? `Up to ${r.daily_cap} new prospects a day (${Math.ceil(a.reachable / r.daily_cap)} days for everyone approved now)` : "Set how many new prospects a day", true);
  } else {
    ids = await audienceIds(userId, r.audience);
    add("audience", "Audience", ids.length > 0, ids.length ? `${ids.length.toLocaleString("en-US")} people (after leaving out the excluded lists)` : "Choose at least one list or segment with people in it");
  }
  const reaching = steps.filter((s) => MESSAGE_STEPS.includes(s.type) || s.type === "call").length;
  add("steps", "Messages", reaching > 0, reaching ? `${steps.length} steps, ${reaching} reaching people` : "The sequence needs at least one message or call");

  const types = new Set(steps.map((s) => s.type));
  if (types.has("email")) {
    const d = await sendingDomainFor(userId);
    add("email_domain", "Email sending domain", !!d, d ? `Sending from ${d.domain}` : "Verify a sending domain (Email sending) so campaign email goes from your own domain");
  }
  if (types.has("sms")) add("sms_number", "SMS number", !!r.settings.fromPhoneNumberId, r.settings.fromPhoneNumberId ? "Sending number chosen" : "Choose the number SMS are sent from");
  for (const s of steps) {
    const n = steps.indexOf(s) + 1;
    if (s.type === "email" && s.designId) {
      // CMP-08: the design must exist and pass the email-client checks.
      const { getDesign, preview: designPreview } = await import("../email-designs/service");
      const d = await getDesign(userId, s.designId).catch(() => null);
      const p = d ? await designPreview(userId, d.design) : null;
      const errors = p?.issues.filter((i) => i.level === "error") ?? [];
      add(`content_${s.key}`, `Step ${n}: email`, !!(s.subject && d && !errors.length),
        !d ? "The chosen design was deleted" : !s.subject ? "Write the subject" : errors.length ? `Design: ${errors.map((e) => e.message).join("; ")}` : `Subject and design "${d.name}"`);
      if (p) s.body = p.text; // the content checks below read the design's text
    } else if (s.type === "email") add(`content_${s.key}`, `Step ${n}: email`, !!(s.subject && s.body), s.subject && s.body ? "Subject and text written" : "Write the subject and the text");
    if (s.type === "sms") add(`content_${s.key}`, `Step ${n}: SMS`, !!s.body, s.body ? `${s.body.length} characters` : "Write the text");
    if (s.type === "whatsapp") {
      const tpl = await whatsappTemplate(userId, s.templateName, s.language);
      const approved = !!tpl && String(tpl.status).toUpperCase() === "APPROVED";
      const needs = tpl ? templateVars(tpl) : 0;
      add(`template_${s.key}`, `Step ${n}: WhatsApp template`, approved && (s.bodyParams ?? []).filter(Boolean).length >= needs,
        !s.templateName ? "Choose an approved template" : !tpl ? `Template "${s.templateName}" not found` : !approved ? `Template "${s.templateName}" is ${String(tpl.status).toLowerCase()} (needs Meta's approval)` : (s.bodyParams ?? []).filter(Boolean).length < needs ? `Fill in all ${needs} variables` : "Approved template, variables filled");
    }
    if (s.type === "call") {
      const { rows } = s.campaignId && ID.test(s.campaignId) ? await utcQuery(pool, `SELECT 1 FROM campaigns WHERE id = $1 AND user_id = $2 AND deleted_at IS NULL`, [s.campaignId, userId]) : { rows: [] as any[] };
      add(`call_${s.key}`, `Step ${n}: AI call`, !!rows[0], rows[0] ? "Calls with the chosen call campaign's agent and number" : "Choose the call campaign whose agent makes the call");
    }
    if (MESSAGE_STEPS.includes(s.type)) {
      const text = s.type === "whatsapp" ? (s.bodyParams ?? []).join("\n") : String(s.body ?? "");
      const subject = String(s.subject ?? "");
      const verdict = await contentOf(text, subject);
      if (verdict.banned.length) add(`banned_${s.key}`, `Step ${n}: content`, false, `Banned words: ${verdict.banned.join(", ")}`);
      else if (verdict.spam.score >= 6) add(`spam_${s.key}`, `Step ${n}: spam check`, false, `Looks like spam (${verdict.spam.score}/10): ${verdict.spam.reasons.join("; ")}`);
      else add(`spam_${s.key}`, `Step ${n}: spam check`, true, verdict.spam.score >= 3 ? `Score ${verdict.spam.score}/10: ${verdict.spam.reasons.join("; ")}` : `Score ${verdict.spam.score}/10`, false);
      const unknown = unknownTokens(`${subject}\n${text}`);
      if (unknown.length) add(`tokens_${s.key}`, `Step ${n}: personalisation`, false, `Unknown tokens: ${unknown.map((t) => `{{${t}}}`).join(", ")}`);
    }
  }
  add("compliance", "Consent and unsubscribe", true, "Suppressed or opted-out people are skipped; every email gets an unsubscribe link and SMS a STOP line", false);
  const q = await quotaStatus(userId);
  const msgs = ids.length * steps.filter((s) => MESSAGE_STEPS.includes(s.type)).length;
  add("caps", "Sending limits", true, `${msgs.toLocaleString("en-US")} messages; your plan sends up to ${q.caps.perDay.toLocaleString("en-US")} a day and ${q.caps.perHour.toLocaleString("en-US")} an hour${msgs > q.caps.perDay ? ` (about ${Math.ceil(msgs / q.caps.perDay)} days; the rest waits in the queue)` : ""}`, false);
  return { ok: out.every((c) => c.ok || !c.blocking), checks: out };
}

// ── Launch ───────────────────────────────────────────────────────────────────────────

/** Checks, builds the automation and asks for approval; approved → scheduled for `scheduleAt` (or now). */
export async function launch(userId: string, id: string, raw: { scheduleAt?: unknown }) {
  const r = await row(userId, id);
  if (r.status !== "draft") throw new CampaignError(409, "Only a draft can be launched");
  const when = raw.scheduleAt ? new Date(String(raw.scheduleAt)) : new Date();
  if (Number.isNaN(when.getTime())) throw new CampaignError(400, "Schedule: a date and time");
  if (when.getTime() < Date.now() - 5 * 60_000) throw new CampaignError(400, "The schedule is in the past");
  const c = await checks(userId, id);
  if (!c.ok) throw new CampaignError(400, "Fix the checks before launching", c.checks.filter((x) => !x.ok && x.blocking));
  const compiled = compileCampaign(asInput(r));
  const body = { name: automationNameFor(r.name), description: "Built by the campaign builder; edit the campaign rather than this automation.", ...compiled };
  let automationId = r.automation_id as string | null;
  try {
    if (automationId) await updateAutomation(userId, automationId, body);
    else automationId = (await createAutomation(userId, body)).id;
  } catch (e) {
    if (e instanceof AutomationError) throw new CampaignError(400, e.message);
    throw e;
  }
  // Timestamps are stored in UTC (the column has no time zone).
  await utcQuery(pool, `UPDATE messaging_campaigns SET automation_id = $3, schedule_at = $4::timestamptz AT TIME ZONE 'UTC', approval_note = NULL, updated_at = now() WHERE id = $1 AND user_id = $2`, [id, userId, automationId, when.toISOString()]);
  const audience = r.prospect_search_id
    ? (await (await prospects()).prospectAudience(userId, r.prospect_search_id, r.steps, r.id)).reachable
    : (await audienceIds(userId, r.audience)).length;
  const g = await guard({
    userId, actionKey: LAUNCH_ACTION, actor: { type: "user", id: userId },
    title: `Launch ${r.prospect_search_id ? "prospect " : ""}campaign "${r.name}"`, reason: `${audience.toLocaleString("en-US")} ${r.prospect_search_id ? `approved prospects (up to ${r.daily_cap} a day)` : "people"}, ${(r.steps as CampaignStep[]).length} steps, from ${when.toISOString()}${r.objective ? `. Goal: ${String(r.objective).slice(0, 200)}` : ""}`,
    payload: { kind: "messaging_campaign", campaignId: id }, entity: { type: "messaging_campaign", id },
  });
  if (g.decision === "denied") throw new CampaignError(403, `Launching campaigns is not allowed: ${g.reason}`);
  if (g.decision === "approved") {
    await utcQuery(pool, `UPDATE messaging_campaigns SET status = 'scheduled', updated_at = now() WHERE id = $1`, [id]);
  } else {
    await utcQuery(pool, `UPDATE messaging_campaigns SET status = 'pending_approval', approval_request_id = $2, updated_at = now() WHERE id = $1`, [id, g.request.id]);
  }
  return getCampaign(userId, id);
}

/** Back to draft (e.g. to edit while it waits for approval). */
export async function withdraw(userId: string, id: string) {
  const r = await row(userId, id);
  if (!["pending_approval", "scheduled"].includes(r.status)) throw new CampaignError(409, "Only a campaign waiting for approval or its start can be withdrawn");
  if (r.approval_request_id) await utcQuery(pool, `UPDATE approval_requests SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status = 'pending'`, [r.approval_request_id]).catch(() => {});
  await utcQuery(pool, `UPDATE messaging_campaigns SET status = 'draft', approval_request_id = NULL, updated_at = now() WHERE id = $1`, [id]);
  return getCampaign(userId, id);
}

export async function pause(userId: string, id: string) {
  const r = await row(userId, id);
  if (r.status !== "running") throw new CampaignError(409, "Only a running campaign can be paused");
  if (r.automation_id) await pauseAutomation(userId, r.automation_id);
  await utcQuery(pool, `UPDATE messaging_campaigns SET status = 'paused', updated_at = now() WHERE id = $1`, [id]);
  return getCampaign(userId, id);
}

export async function resume(userId: string, id: string) {
  const r = await row(userId, id);
  if (r.status !== "paused" || !r.automation_id) throw new CampaignError(409, "Only a paused campaign can be resumed");
  if (r.review_status === "needs_review") throw new CampaignError(409, "Paused for a high bounce or complaint rate: an admin must review it first");
  if (r.review_status === "blocked") throw new CampaignError(409, "An admin stopped this campaign after reviewing it");
  // The same version continues (people keep their place in the sequence).
  await utcQuery(pool, `UPDATE automations SET status = 'active', updated_at = now() WHERE id = $1 AND user_id = $2 AND published_version_id IS NOT NULL`, [r.automation_id, userId]);
  await utcQuery(pool, `UPDATE messaging_campaigns SET status = 'running', updated_at = now() WHERE id = $1`, [id]);
  return getCampaign(userId, id);
}

export async function cancel(userId: string, id: string) {
  const r = await row(userId, id);
  if (["completed", "cancelled"].includes(r.status)) throw new CampaignError(409, "The campaign has already ended");
  if (r.approval_request_id) await utcQuery(pool, `UPDATE approval_requests SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status = 'pending'`, [r.approval_request_id]).catch(() => {});
  if (r.automation_id) {
    await utcQuery(pool, `UPDATE automations SET status = 'paused', updated_at = now() WHERE id = $1 AND user_id = $2`, [r.automation_id, userId]);
    await utcQuery(pool, `UPDATE automation_runs SET status = 'cancelled', exit_reason = 'campaign_cancelled', finished_at = now(), locked_until = NULL WHERE automation_id = $1 AND status IN ('active', 'waiting')`, [r.automation_id]);
  }
  await utcQuery(pool, `UPDATE messaging_campaigns SET status = 'cancelled', completed_at = now(), updated_at = now() WHERE id = $1`, [id]);
  return getCampaign(userId, id);
}

// ── Going live (job) ─────────────────────────────────────────────────────────────────

/** Activates the automation and enrolls the audience; on a problem the campaign goes back to draft with the reason. */
async function goLive(c: any) {
  try {
    await activateAutomation(c.user_id, c.automation_id);
    if (c.prospect_search_id) {
      // PRO-06: prospects are started a day's share at a time by the enrolment job.
      await utcQuery(pool, `UPDATE messaging_campaigns SET status = 'running', launched_at = now(), updated_at = now() WHERE id = $1`, [c.id]);
      return;
    }
    const ids = await audienceIds(c.user_id, c.audience);
    const { rows } = await utcQuery(pool, `SELECT published_version_id FROM automations WHERE id = $1`, [c.automation_id]);
    const version = await loadVersion(rows[0].published_version_id);
    if (!version) throw new Error("The campaign's automation has no published version");
    let enrolled = 0;
    for (let i = 0; i < ids.length; i += 5000) {
      enrolled += await enrollMany(version, c.user_id, { contactIds: ids.slice(i, i + 5000) }, { type: "manual", source: "messaging_campaign", campaignId: c.id, at: new Date().toISOString() });
    }
    await utcQuery(pool, `UPDATE messaging_campaigns SET status = 'running', enrolled = $2, launched_at = now(), updated_at = now() WHERE id = $1`, [c.id, enrolled]);
  } catch (e: any) {
    await utcQuery(pool, `UPDATE messaging_campaigns SET status = 'draft', approval_note = $2, updated_at = now() WHERE id = $1`, [c.id, `Could not start: ${String(e?.message ?? e).slice(0, 400)}`]);
  }
}

export async function runCampaignScheduler() {
  // A start interrupted by a restart is tried again.
  await utcQuery(pool, `UPDATE messaging_campaigns SET status = 'scheduled' WHERE status = 'starting' AND updated_at < now() - interval '10 minutes'`);
  const { rows: due } = await utcQuery(pool,
    `UPDATE messaging_campaigns SET status = 'starting', updated_at = now()
     WHERE id IN (SELECT id FROM messaging_campaigns WHERE status = 'scheduled' AND schedule_at <= now() AND automation_id IS NOT NULL ORDER BY schedule_at LIMIT 10 FOR UPDATE SKIP LOCKED)
     RETURNING *`);
  for (const c of due) await goLive(c);
  // PRO-06: today's prospects (and finishing prospect campaigns).
  await (await prospects()).enrollDueProspects().catch((e) => console.error("[Messaging campaigns] prospect enrolment:", e?.message ?? e));
  // Finished: everyone has left the sequence.
  await utcQuery(pool,
    `UPDATE messaging_campaigns c SET status = 'completed', completed_at = now(), updated_at = now()
     WHERE c.status = 'running' AND c.launched_at < now() - interval '1 minute' AND c.prospect_search_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM automation_runs r WHERE r.automation_id = c.automation_id AND r.status IN ('active', 'waiting'))`);
  return due.length;
}

// ── Approval (PLT-07) ────────────────────────────────────────────────────────────────

async function onApproved(r: ExecutableRequest) {
  const p = r.payload as { kind?: string; campaignId?: string };
  if (p.kind !== "messaging_campaign" || !p.campaignId) return { ok: false, error: "Not a campaign" };
  const { rowCount } = await utcQuery(pool,
    `UPDATE messaging_campaigns SET status = 'scheduled', approval_note = $3, updated_at = now() WHERE id = $1 AND user_id = $2 AND status = 'pending_approval'`,
    [p.campaignId, r.userId, r.decisionNote ? `Approved: ${r.decisionNote}` : null]);
  return rowCount ? { ok: true, result: { scheduled: true } } : { ok: false, error: "The campaign is no longer waiting for approval" };
}

async function onClosed(r: ExecutableRequest, outcome: "rejected" | "expired") {
  const p = r.payload as { kind?: string; campaignId?: string };
  if (p.kind !== "messaging_campaign" || !p.campaignId) return;
  await utcQuery(pool,
    `UPDATE messaging_campaigns SET status = 'draft', approval_request_id = NULL, approval_note = $3, updated_at = now() WHERE id = $1 AND user_id = $2 AND status = 'pending_approval'`,
    [p.campaignId, r.userId, outcome === "rejected" ? `Not approved${r.decisionNote ? `: ${r.decisionNote}` : ""}` : "Nobody approved the launch in time"]);
}

let started = false;
export function startCampaignJobs() {
  if (started) return;
  started = true;
  registerExecutor((key) => key === LAUNCH_ACTION, onApproved);
  registerOutcomeListener((key) => key === LAUNCH_ACTION, onClosed);
  const every = Number(process.env.CAMPAIGN_SCHEDULER_MS) || 20_000;
  let busy = false;
  setInterval(() => {
    if (busy) return;
    busy = true;
    runCampaignScheduler().catch((e) => console.error("[Messaging campaigns]", e?.message ?? e)).finally(() => { busy = false; });
  }, every).unref();
}

