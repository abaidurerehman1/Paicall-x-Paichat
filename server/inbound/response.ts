/**
 * INB-05: speed to lead — every new inbound lead is answered within seconds on the best channel.
 *
 *   startResponse()   picks the flow (business hours → in_hours, otherwise after_hours) and the channels for the
 *                     lead's source (Settings: rules per source, default rule), and queues a run (delaySeconds).
 *   runLeadResponses() (every 2 s) tries the channels in order through the shared senders (server/outreach:
 *                     consent, DNC, calling hours, recorded in the inbox):
 *                       sent            → done (a call is checked: not answered in noAnswerMinutes → next channel)
 *                       skipped/failed  → next channel at once
 *                       retry           → again in a minute (twice), then the next channel
 *                       deferred        → next channel (a lead shouldn't wait for calling hours)
 *                     Nothing worked → "exhausted", and the owner is told.
 *   The lead keeps its first response: when, on which channel, and the seconds it took.
 * Answers to an enquiry the person just sent are transactional messages (CMP-02): the person asked to be contacted.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOrCreateWorkspace, getWorkspaceSettings } from "../services/workspace";
import { NotificationService } from "../services/notification-service";
import { placeCampaignCall, sendEmailTo, sendSmsTo, sendWhatsAppTemplateTo, type OutreachResult } from "../outreach/channels";
import {
  DEFAULT_RESPONSE_SETTINGS, fillTemplate, normalizeResponseSettings, planResponse, LeadInputError, type ResponseChannel, type ResponseSettings,
} from "@shared/inbound";
import { InboundError } from "./sources";

const MAX_RETRIES = 2;
const BATCH = 20;
/** A placed call still ringing after noAnswerMinutes + this is treated as not answered. */
const CALL_GRACE_MS = 2 * 60_000;
const ANSWERED = ["in-progress", "in_progress", "answered", "completed", "active"];
const NOT_ANSWERED = ["no-answer", "no_answer", "busy", "failed", "canceled", "cancelled", "rejected"];

export async function getResponseSettings(userId: string): Promise<ResponseSettings> {
  const { rows } = await utcQuery(pool, `SELECT lead_response_settings FROM workspaces WHERE user_id = $1`, [userId]);
  try {
    return normalizeResponseSettings(rows[0]?.lead_response_settings ?? {});
  } catch {
    return DEFAULT_RESPONSE_SETTINGS;
  }
}

export async function saveResponseSettings(userId: string, raw: unknown) {
  let next: ResponseSettings;
  try {
    next = normalizeResponseSettings(raw, await getResponseSettings(userId));
  } catch (e) {
    if (e instanceof LeadInputError) throw new InboundError(400, e.message);
    throw e;
  }
  if (next.call.campaignId) {
    const { rows } = await utcQuery(pool, `SELECT 1 FROM campaigns WHERE id = $1 AND user_id = $2`, [next.call.campaignId, userId]);
    if (!rows[0]) throw new InboundError(400, "The calling campaign is not in this account");
  }
  if (next.sms.fromPhoneNumberId) {
    const { rows } = await utcQuery(pool, `SELECT 1 FROM phone_numbers WHERE id = $1 AND user_id = $2`, [next.sms.fromPhoneNumberId, userId]);
    if (!rows[0]) throw new InboundError(400, "The SMS number is not in this account");
  }
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET lead_response_settings = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(next)]);
  return next;
}

/** Queues the instant response for a lead (once per lead; a repeat enquiry only when it was never answered today). */
export async function startResponse(userId: string, leadId: string, opts: { repeat?: boolean } = {}) {
  const settings = await getResponseSettings(userId);
  if (!settings.enabled) return null;
  const { rows } = await utcQuery(pool, `SELECT id, source_id, phone, email, first_response_at, contacted_at FROM leads WHERE id = $1 AND user_id = $2`, [leadId, userId]);
  const lead = rows[0];
  if (!lead || lead.contacted_at) return null;
  if (!lead.phone && !lead.email) return null;
  if (opts.repeat && lead.first_response_at && Date.now() - new Date(lead.first_response_at).getTime() < 24 * 3600_000) return null;
  const zone = (await getWorkspaceSettings(userId)).timezone || "UTC";
  const plan = planResponse(settings, { sourceId: lead.source_id }, new Date(), zone);
  if (!plan.channels.length) return null;
  const due = new Date(Date.now() + settings.delaySeconds * 1000);
  // A repeat restarts the lead's run; a lead never gets two at once.
  const { rows: run } = await utcQuery(pool,
    `INSERT INTO lead_response_runs (user_id, lead_id, flow, channels, due_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (lead_id) DO UPDATE SET flow = EXCLUDED.flow, channels = EXCLUDED.channels, step = 0, retries = 0, call_id = NULL,
       status = 'pending', due_at = EXCLUDED.due_at, updated_at = now() AT TIME ZONE 'UTC'
       WHERE lead_response_runs.status IN ('done', 'exhausted', 'cancelled')
     RETURNING id`,
    [userId, leadId, plan.flow, plan.channels, due]);
  return run[0]?.id ?? null;
}

/** Stops the instant response (e.g. a rep already called the lead). */
export async function cancelResponse(userId: string, leadId: string) {
  await utcQuery(pool,
    `UPDATE lead_response_runs SET status = 'cancelled', updated_at = now() AT TIME ZONE 'UTC'
     WHERE user_id = $1 AND lead_id = $2 AND status IN ('pending', 'checking_call')`, [userId, leadId]);
}

async function attempt(run: any, channel: string, outcome: "sent" | "skipped" | "failed" | "no_answer", detail: string) {
  await utcQuery(pool,
    `INSERT INTO lead_response_attempts (run_id, user_id, lead_id, channel, outcome, detail) VALUES ($1, $2, $3, $4, $5, $6)`,
    [run.id, run.user_id, run.lead_id, channel, outcome, detail.slice(0, 500)]);
}

/** The lead's first answer (kept once). */
async function recordFirstResponse(leadId: string, channel: string, at: Date) {
  await utcQuery(pool,
    `UPDATE leads SET first_response_at = $2, first_response_channel = $3,
       response_seconds = greatest(0, round(extract(epoch FROM ($2::timestamp - created_at))))::int, updated_at = now() AT TIME ZONE 'UTC'
     WHERE id = $1 AND first_response_at IS NULL`, [leadId, at, channel]);
}

async function moveOn(run: any, patch: { step?: number; status?: string; dueAt?: Date; retries?: number; callId?: string | null }) {
  await utcQuery(pool,
    `UPDATE lead_response_runs SET step = $2, status = $3, due_at = $4, retries = $5, call_id = $6, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1`,
    [run.id, patch.step ?? run.step, patch.status ?? run.status, patch.dueAt ?? new Date(), patch.retries ?? run.retries, patch.callId === undefined ? run.call_id : patch.callId]);
}

async function send(userId: string, channel: ResponseChannel, s: ResponseSettings, flow: string, lead: any): Promise<OutreachResult> {
  const afterHours = flow === "after_hours";
  const meta = { source: "lead_response", leadId: lead.id, flow };
  switch (channel) {
    case "call":
      return placeCampaignCall(userId, { to: lead.phone || null, campaignId: s.call.campaignId, globalContactId: lead.global_contact_id, purpose: "lead_response" });
    case "whatsapp":
      return sendWhatsAppTemplateTo(userId, {
        to: lead.phone || null, contactName: [lead.first_name, lead.last_name].filter(Boolean).join(" ") || lead.phone,
        templateName: (afterHours ? s.whatsapp.afterHoursTemplateName : null) ?? s.whatsapp.templateName, language: s.whatsapp.language,
        bodyParams: s.whatsapp.includeName ? [lead.first_name || "there"] : undefined, category: "transactional", metadata: meta,
      });
    case "sms":
      return sendSmsTo(userId, {
        to: lead.phone || null, body: fillTemplate(afterHours ? s.sms.afterHoursBody : s.sms.body, toNames(lead)),
        fromPhoneNumberId: s.sms.fromPhoneNumberId, category: "transactional", metadata: meta,
      });
    case "email": {
      const body = fillTemplate(afterHours ? s.email.afterHoursBody : s.email.body, toNames(lead));
      const esc = body.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!).replace(/\n/g, "<br>");
      return sendEmailTo(userId, {
        to: lead.email || null, subject: fillTemplate(s.email.subject, toNames(lead)),
        html: `<div style="font-family:Arial,sans-serif;line-height:1.5">${esc}</div>`, text: body, category: "transactional",
        reference: `lead_response:${lead.id}`, providerRef: `lead_response:${lead.id}:email`, metadata: meta,
      });
    }
  }
}

const toNames = (lead: any) => ({ firstName: lead.first_name, lastName: lead.last_name, company: lead.company });

/** The status of a placed call, from whichever calling engine holds it. */
async function callStatus(callId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT status, duration, started_at FROM calls WHERE id = $1
     UNION ALL SELECT status, duration, started_at FROM twilio_openai_calls WHERE id = $1
     UNION ALL SELECT status, duration, started_at FROM plivo_calls WHERE id = $1 LIMIT 1`, [callId]);
  return rows[0] ?? null;
}

async function step(run: any) {
  const { rows } = await utcQuery(pool, `SELECT * FROM leads WHERE id = $1 AND user_id = $2`, [run.lead_id, run.user_id]);
  const lead = rows[0];
  if (!lead) return;
  const settings = await getResponseSettings(run.user_id);
  const channel = run.channels[run.step] as ResponseChannel | undefined;

  // A person already reached the lead: nothing more to do.
  if (lead.contacted_at) {
    await moveOn(run, { status: "cancelled" });
    return;
  }

  if (run.status === "checking_call" && channel === "call") {
    const call = run.call_id ? await callStatus(run.call_id) : null;
    const status = String(call?.status ?? "").toLowerCase();
    if (call && (ANSWERED.includes(status) && (status !== "completed" || Number(call.duration ?? 0) > 0))) {
      await attempt(run, "call", "sent", "The call was answered");
      await recordFirstResponse(lead.id, "call", call.started_at ?? new Date());
      await moveOn(run, { status: "done" });
      return;
    }
    const placedAt = new Date(run.updated_at).getTime();
    const tooLong = Date.now() - placedAt > settings.noAnswerMinutes * 60_000 + CALL_GRACE_MS;
    if (NOT_ANSWERED.includes(status) || (status === "completed" && !Number(call?.duration)) || tooLong || !run.call_id) {
      await attempt(run, "call", "no_answer", status ? `Not answered (${status})` : "Not answered");
      await moveOn(run, { step: run.step + 1, status: "pending", retries: 0, callId: null });
      return;
    }
    await moveOn(run, { dueAt: new Date(Date.now() + 20_000) }); // still ringing / in progress: look again shortly
    return;
  }

  if (!channel) {
    await moveOn(run, { status: "exhausted" });
    const name = [lead.first_name, lead.last_name].filter(Boolean).join(" ") || lead.phone || lead.email;
    await NotificationService.create({
      userId: run.user_id, type: "new_lead", priority: 1, title: `Couldn't reach new lead ${name}`.slice(0, 200),
      message: "The instant response tried every channel and none worked. Please contact them yourself.", link: `/app/crm?lead=${lead.id}`,
    }).catch(() => {});
    return;
  }

  let result: OutreachResult;
  try {
    result = await send(run.user_id, channel, settings, run.flow, lead);
  } catch (e: any) {
    result = { status: "retry", detail: e?.message ?? "Unexpected error" };
  }

  if (result.status === "sent") {
    if (channel === "call") {
      // Placed: answered or not decides the next step.
      await attempt(run, "call", "sent", result.detail);
      await moveOn(run, { status: "checking_call", callId: String(result.result?.callId ?? "") || null, dueAt: new Date(Date.now() + 15_000) });
      return;
    }
    await attempt(run, channel, "sent", result.detail);
    await recordFirstResponse(lead.id, channel, new Date());
    await moveOn(run, { status: "done" });
    return;
  }
  if (result.status === "retry" && run.retries < MAX_RETRIES) {
    await moveOn(run, { retries: run.retries + 1, dueAt: new Date(Date.now() + 60_000) });
    return;
  }
  await attempt(run, channel, result.status === "skipped" ? "skipped" : "failed", result.detail);
  await moveOn(run, { step: run.step + 1, status: "pending", retries: 0 });
}

/** Works through due runs. Safe with several servers (rows are claimed with SKIP LOCKED). */
export async function runLeadResponses() {
  const client = await pool.connect();
  let runs: any[] = [];
  try {
    await client.query("BEGIN");
    const { rows } = await utcQuery(client,
      `UPDATE lead_response_runs SET due_at = (now() AT TIME ZONE 'UTC') + interval '2 minutes'
       WHERE id IN (SELECT id FROM lead_response_runs WHERE status IN ('pending', 'checking_call') AND due_at <= (now() AT TIME ZONE 'UTC')
                    ORDER BY due_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
       RETURNING *`);
    await client.query("COMMIT");
    runs = rows;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  for (const run of runs) {
    try {
      await step(run);
    } catch (e) {
      console.error("[Speed to lead] run failed:", run.id, e);
    }
  }
  return runs.length;
}

/** What happened for one lead (CRM lead details). */
export async function responseFor(userId: string, leadId: string) {
  const [run, attempts] = await Promise.all([
    utcQuery(pool, `SELECT flow, channels, status, step FROM lead_response_runs WHERE lead_id = $1 AND user_id = $2`, [leadId, userId]),
    utcQuery(pool, `SELECT channel, outcome, detail, created_at FROM lead_response_attempts WHERE lead_id = $1 AND user_id = $2 ORDER BY created_at`, [leadId, userId]),
  ]);
  return {
    run: run.rows[0] ? { flow: run.rows[0].flow, channels: run.rows[0].channels, status: run.rows[0].status, step: run.rows[0].step } : null,
    attempts: attempts.rows.map((a) => ({ channel: a.channel, outcome: a.outcome, detail: a.detail, at: a.created_at })),
  };
}
