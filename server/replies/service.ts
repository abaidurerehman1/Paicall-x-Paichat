/**
 * CMP-05: replies to campaigns.
 *
 *   Link      an inbound email / SMS / WhatsApp / DM is a campaign reply when an automation (campaign) message
 *             reached the same person within the look-back (Settings: 30 days). It stays in the person's
 *             conversation (the thread) and is recorded in campaign_replies with the campaign and the run.
 *   Auto      out-of-office and other automatic replies are recognised by rules (shared/replies.ts): they don't
 *             stop the sequence (dispatcher + exitReason) and nothing else is done with them.
 *   Classify  quick rules first (auto-reply, STOP), else the AI: interested, question, not now, not interested,
 *             unsubscribe, wrong person, other.
 *   Act       by the account's policy (planReply): positive → the lead is created / updated in the chosen stage and
 *             the owner is alerted; not now / not interested move an existing lead; "remove me" suppresses the
 *             address. Answering the person stays with the channel's own AI.
 *
 * noteInboundReply runs in the automation dispatcher (before the "replied" exit); the classification runs in a job
 * (every few seconds), so the dispatcher never waits for the AI.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOrCreateWorkspace } from "../services/workspace";
import { getOpenAIBaseUrl } from "../modules/chat/chat-text";
import { NotificationService } from "../services/notification-service";
import { CRMStorage } from "../storage/crm-storage";
import {
  classificationPrompt, DEFAULT_REPLY_SETTINGS, isAutoReply, normalizeReplySettings, parseClassification, planReply, quickIntent,
  REPLY_INTENT_LABEL, REPLY_INTENTS, ReplyInputError, type ReplyIntent, type ReplySettings,
} from "@shared/replies";

import { openAiKey } from "../services/platform-keys";
const JOB_MS = Math.max(Number(process.env.REPLY_JOB_MS) || 5_000, 500);
const BATCH = 20;
const SUPPRESSIBLE = ["email", "sms", "whatsapp"];

export class ReplyError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function getReplySettings(userId: string): Promise<ReplySettings> {
  const { rows } = await utcQuery(pool, `SELECT reply_settings FROM workspaces WHERE user_id = $1`, [userId]);
  return normalizeReplySettings(rows[0]?.reply_settings ?? {});
}

export async function saveReplySettings(userId: string, raw: unknown) {
  let next: ReplySettings;
  try {
    next = normalizeReplySettings(raw, await getReplySettings(userId));
  } catch (e) {
    if (e instanceof ReplyInputError) throw new ReplyError(400, e.message);
    throw e;
  }
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET reply_settings = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(next)]);
  return next;
}

// ── 1. On arrival (automation dispatcher) ────────────────────────────────────────────

/**
 * Called for every inbound message (message_received event). Marks automatic replies and records campaign replies.
 * Returns whether it was an automatic reply: then the sequence must go on.
 */
export async function noteInboundReply(userId: string, messageId: string): Promise<{ autoReply: boolean }> {
  const { rows } = await utcQuery(pool,
    `SELECT m.id, m.body, m.metadata, m.conversation_id, c.channel, c.global_contact_id
     FROM conversation_messages m JOIN conversations c ON c.id = m.conversation_id
     WHERE m.id = $1 AND m.user_id = $2 AND m.direction = 'inbound'`, [messageId, userId]);
  const m = rows[0];
  if (!m) return { autoReply: false };
  const autoReply = m.metadata?.autoReply === true || isAutoReply(m.body);
  if (autoReply && m.metadata?.autoReply !== true) {
    await utcQuery(pool, `UPDATE conversation_messages SET metadata = coalesce(metadata, '{}'::jsonb) || '{"autoReply": true}'::jsonb WHERE id = $1`, [m.id]);
  }
  if (!m.global_contact_id) return { autoReply };
  const settings = await getReplySettings(userId);
  if (!settings.enabled) return { autoReply };

  // The campaign message this answers: the latest one to the person (same channel first) within the look-back.
  const { rows: sent } = await utcQuery(pool,
    `SELECT o.metadata ->> 'automationId' AS automation_id, o.metadata ->> 'runId' AS run_id
     FROM conversation_messages r, conversations c JOIN conversation_messages o ON o.conversation_id = c.id
     WHERE r.id = $1 AND c.user_id = $2 AND c.global_contact_id = $3 AND o.direction = 'outbound' AND o.metadata ? 'automationId'
       AND o.occurred_at <= r.occurred_at AND o.occurred_at > r.occurred_at - make_interval(days => $4)
     ORDER BY (c.channel = $5) DESC, o.occurred_at DESC LIMIT 1`,
    [m.id, userId, m.global_contact_id, settings.lookbackDays, m.channel]);
  if (!sent[0]) return { autoReply };
  const intent: ReplyIntent | null = autoReply ? "out_of_office" : quickIntent(m.body);
  await utcQuery(pool,
    `INSERT INTO campaign_replies (user_id, message_id, conversation_id, global_contact_id, automation_id, run_id, channel, intent, confidence,
       auto_reply, actions, status, processed_at)
     SELECT $1, $2, $3, $4, a.id, $6, $7, $8::text, CASE WHEN $8::text IS NULL THEN NULL ELSE 100 END, $9, $10::jsonb,
            CASE WHEN $9 THEN 'done' ELSE 'pending' END, CASE WHEN $9 THEN now() ELSE NULL END
     FROM (SELECT $5::varchar AS wanted) w LEFT JOIN automations a ON a.id = w.wanted AND a.user_id = $1
     ON CONFLICT (message_id) DO NOTHING`,
    [userId, m.id, m.conversation_id, m.global_contact_id, sent[0].automation_id, sent[0].run_id, m.channel, intent, autoReply,
      JSON.stringify(autoReply ? ["Sequence continues (automatic reply)"] : [])]);
  return { autoReply };
}

// ── 2. Classify and act (job) ────────────────────────────────────────────────────────

async function classify(text: string, campaignText: string | null): Promise<{ intent: ReplyIntent; confidence: number; summary: string }> {
  const key = openAiKey();
  if (!key) return { intent: "other", confidence: 0, summary: "" };
  const res = await fetch(`${getOpenAIBaseUrl()}/v1/chat/completions`, {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({
      model: process.env.REPLY_MODEL || "gpt-4o-mini", temperature: 0, max_tokens: 150, response_format: { type: "json_object" },
      messages: [{ role: "system", content: classificationPrompt(campaignText) }, { role: "user", content: `The reply:\n"""${text.slice(0, 3000)}"""` }],
    }),
  });
  if (!res.ok) throw new Error(`reply classification failed (${res.status})`);
  return parseClassification(String((await res.json())?.choices?.[0]?.message?.content ?? ""));
}

/** Claims pending replies (rows left "working" by a crash come back after 10 minutes). */
async function claim(): Promise<any[]> {
  const { rows } = await utcQuery(pool,
    `UPDATE campaign_replies SET status = 'working', processed_at = now()
     WHERE id IN (SELECT id FROM campaign_replies
                  WHERE status = 'pending' OR (status = 'working' AND processed_at < now() - interval '10 minutes')
                  ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING *`, [BATCH]);
  return rows;
}

export async function runReplyJob(): Promise<number> {
  const rows = await claim();
  for (const r of rows) {
    try {
      await processReply(r);
    } catch (e: any) {
      console.error("[Campaign replies]", r.id, e?.message ?? e);
      await utcQuery(pool, `UPDATE campaign_replies SET status = 'failed', error = $2 WHERE id = $1`, [r.id, String(e?.message ?? e).slice(0, 500)]);
    }
  }
  return rows.length;
}

/** IND-06: the AI used for a reply is metered for its workspace. */
async function processReply(r: any) {
  const { withUsageUser } = await import("../usage/context");
  return withUsageUser(r.user_id, () => processReplyFor(r));
}

async function processReplyFor(r: any) {
  const { rows } = await utcQuery(pool,
    `SELECT m.body, m.metadata, g.display_name, g.first_name, g.last_name, g.primary_phone, g.primary_email, c.contact_address, a.name AS automation_name,
       (SELECT o.body FROM conversation_messages o JOIN conversations oc ON oc.id = o.conversation_id
        WHERE oc.user_id = $2 AND oc.global_contact_id = m_c.global_contact_id AND o.direction = 'outbound' AND o.metadata ->> 'runId' = $3
          AND o.occurred_at <= m.occurred_at ORDER BY o.occurred_at DESC LIMIT 1) AS campaign_text
     FROM conversation_messages m JOIN conversations m_c ON m_c.id = m.conversation_id
     JOIN conversations c ON c.id = $4
     LEFT JOIN global_contacts g ON g.id = $5
     LEFT JOIN automations a ON a.id = $6
     WHERE m.id = $1`, [r.message_id, r.user_id, r.run_id, r.conversation_id, r.global_contact_id, r.automation_id]);
  const m = rows[0];
  if (!m) return;
  const settings = await getReplySettings(r.user_id);
  const text = String(m.body ?? "");
  const verdict = r.intent ? { intent: r.intent as ReplyIntent, confidence: r.confidence ?? 100, summary: "" } : await classify(text, m.campaign_text);
  const campaign = m.automation_name || "a campaign";
  const name = m.display_name || [m.first_name, m.last_name].filter(Boolean).join(" ") || m.primary_email || m.primary_phone || m.contact_address || "Someone";
  const done: string[] = [];
  let leadId: string | null = null;

  for (const action of planReply(verdict.intent, settings)) {
    if (action.kind === "lead") {
      leadId = await leadFor(r, m, action.create, text, campaign);
      if (!leadId) continue;
      const moved = await moveStage(r.user_id, leadId, action.stage);
      await CRMStorage.createActivity({
        userId: r.user_id, leadId, activityType: "campaign_reply",
        title: `Replied to ${campaign}: ${REPLY_INTENT_LABEL[verdict.intent]}`.slice(0, 200),
        description: (verdict.summary || text).slice(0, 500),
        metadata: { campaignReplyId: r.id, automationId: r.automation_id, conversationId: r.conversation_id, intent: verdict.intent } as any,
      }).catch((e) => console.warn("[Campaign replies] activity not recorded:", e?.message ?? e));
      done.push(moved ? `Lead moved to ${action.stage}` : "Lead updated");
    } else if (action.kind === "notify") {
      await NotificationService.create({
        userId: r.user_id, type: "campaign_reply", priority: verdict.intent === "interested" ? 1 : 0,
        title: `${REPLY_INTENT_LABEL[verdict.intent]}: ${name} replied to ${campaign}`.slice(0, 200),
        message: (verdict.summary || text).slice(0, 500),
        link: leadId ? `/app/crm?lead=${leadId}` : `/app/inbox?c=${r.conversation_id}`,
      }).catch((e) => console.warn("[Campaign replies] notification failed:", e?.message ?? e));
      done.push("Owner notified");
    } else if (action.kind === "unsubscribe") {
      const address = r.channel === "email" ? (m.primary_email || m.contact_address) : (m.primary_phone || m.contact_address);
      if (SUPPRESSIBLE.includes(r.channel) && address) {
        const { suppress } = await import("../messaging-compliance/suppressions");
        await suppress(r.user_id, { channel: r.channel, address, reason: "unsubscribe", source: "Campaign reply", detail: text.slice(0, 200) } as any);
        done.push(`Unsubscribed from ${r.channel}`);
      }
    } else if (action.kind === "tag" && r.global_contact_id) {
      await utcQuery(pool,
        `UPDATE global_contacts SET tags = (SELECT array_agg(DISTINCT t) FROM unnest(coalesce(tags, '{}'::text[]) || ARRAY[$3::text]) t), updated_at = now()
         WHERE id = $1 AND user_id = $2`, [r.global_contact_id, r.user_id, action.tag]);
      done.push(`Tagged ${action.tag}`);
    } else if (action.kind === "keep_sequence") {
      done.push("Sequence continues (automatic reply)");
    }
  }

  // PRO-07: a contacted prospect's reply (status, meeting times, answers, booking).
  if (r.global_contact_id && !r.auto_reply && verdict.intent !== "out_of_office") {
    try {
      const { onProspectReply } = await import("../prospecting/replies");
      done.push(...(await onProspectReply(r, verdict.intent, text)));
    } catch (e: any) {
      console.error("[Campaign replies] prospect handling failed:", e?.message ?? e);
      done.push("Prospect handling failed (see logs)");
    }
  }

  await utcQuery(pool,
    `UPDATE conversation_messages SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('campaignReply',
       jsonb_build_object('id', $2::text, 'automationId', $3::text, 'campaign', $4::text, 'intent', $5::text))
     WHERE id = $1`, [r.message_id, r.id, r.automation_id, campaign, verdict.intent]);
  await utcQuery(pool,
    `UPDATE campaign_replies SET intent = $2, confidence = $3, summary = $4, lead_id = coalesce($5, lead_id), actions = $6::jsonb,
       status = 'done', error = NULL, processed_at = now() WHERE id = $1`,
    [r.id, verdict.intent, verdict.confidence, verdict.summary || null, leadId, JSON.stringify(done)]);
}

/** The person's lead: an existing one, or (create) a new / reopened one through lead intake. */
async function leadFor(r: any, m: any, create: boolean, text: string, campaign: string): Promise<string | null> {
  if (r.global_contact_id) {
    const { rows } = await utcQuery(pool,
      `SELECT id FROM leads WHERE user_id = $1 AND global_contact_id = $2 ORDER BY updated_at DESC LIMIT 1`, [r.user_id, r.global_contact_id]);
    if (rows[0] && !create) return rows[0].id;
  }
  if (!create) return null;
  const [{ builtInSource }, { ingestLead }] = await Promise.all([import("../inbound/sources"), import("../inbound/intake")]);
  const out = await ingestLead(r.user_id, await builtInSource(r.user_id, "campaign_reply"), {
    firstName: m.first_name || undefined, lastName: m.last_name || undefined, name: m.first_name ? undefined : (m.display_name || undefined),
    phone: m.primary_phone || undefined, email: m.primary_email || undefined, message: text.slice(0, 2000), form_name: campaign,
  }, { conversationId: r.conversation_id, respond: false });
  return out.leadId;
}

/** Moves the lead to a stage, unless it is already there or already won. */
async function moveStage(userId: string, leadId: string, stage: string): Promise<boolean> {
  const { getFunnelSettings } = await import("../inbound/funnel");
  const won = (await getFunnelSettings(userId)).wonStages;
  const { rowCount } = await utcQuery(pool,
    `UPDATE leads SET stage = $3,
       stage_id = (SELECT id FROM lead_stages WHERE user_id = $2 AND lower(regexp_replace(trim(name), '\\s+', '_', 'g')) = $3 ORDER BY "order" LIMIT 1),
       updated_at = now() AT TIME ZONE 'UTC'
     WHERE id = $1 AND user_id = $2 AND stage <> $3 AND NOT (stage = ANY ($4::text[]))`, [leadId, userId, stage, won]);
  return (rowCount ?? 0) > 0;
}

let started = false;
export function startReplyJob() {
  if (started) return;
  started = true;
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try { while ((await runReplyJob()) === BATCH); } catch (e) { console.error("[Campaign replies]", e); } finally { running = false; }
  }, JOB_MS).unref?.();
}

// ── 3. Reading ───────────────────────────────────────────────────────────────────────

export async function listReplies(userId: string, f: { intent?: unknown; automationId?: unknown; limit?: unknown }) {
  const intent = typeof f.intent === "string" && (REPLY_INTENTS as readonly string[]).includes(f.intent) ? f.intent : null;
  const automationId = typeof f.automationId === "string" && f.automationId ? f.automationId : null;
  const limit = Math.min(Math.max(Number(f.limit) || 100, 1), 500);
  const { rows } = await utcQuery(pool,
    `SELECT r.id, r.channel, r.intent, r.confidence, r.auto_reply, r.summary, r.actions, r.status, r.error, r.created_at, r.lead_id,
       r.conversation_id, r.automation_id, a.name AS automation_name, left(m.body, 300) AS text,
       coalesce(g.display_name, nullif(concat_ws(' ', g.first_name, g.last_name), ''), g.primary_email, g.primary_phone) AS contact_name
     FROM campaign_replies r JOIN conversation_messages m ON m.id = r.message_id
     LEFT JOIN automations a ON a.id = r.automation_id LEFT JOIN global_contacts g ON g.id = r.global_contact_id
     WHERE r.user_id = $1 AND ($2::text IS NULL OR r.intent = $2) AND ($3::text IS NULL OR r.automation_id = $3)
     ORDER BY r.created_at DESC LIMIT $4`, [userId, intent, automationId, limit]);
  const { rows: counts } = await utcQuery(pool,
    `SELECT coalesce(intent, 'pending') AS intent, count(*)::int AS n FROM campaign_replies
     WHERE user_id = $1 AND ($2::text IS NULL OR automation_id = $2) AND created_at > now() - interval '30 days' GROUP BY 1`, [userId, automationId]);
  return {
    replies: rows.map((x) => ({
      id: x.id, channel: x.channel, intent: x.intent, confidence: x.confidence, autoReply: x.auto_reply, summary: x.summary, actions: x.actions,
      status: x.status, error: x.error, createdAt: x.created_at, leadId: x.lead_id, conversationId: x.conversation_id,
      automationId: x.automation_id, automationName: x.automation_name, text: x.text, contactName: x.contact_name,
    })),
    counts: Object.fromEntries(counts.map((c) => [c.intent, c.n])),
  };
}

/** A person corrects the intent: the reply is processed again with it (lead / stage / alerts by the policy). */
export async function correctIntent(userId: string, id: string, intent: unknown) {
  if (typeof intent !== "string" || !(REPLY_INTENTS as readonly string[]).includes(intent)) throw new ReplyError(400, "Unknown intent");
  const { rows } = await utcQuery(pool,
    `UPDATE campaign_replies SET intent = $3, confidence = 100, status = 'pending', auto_reply = ($3 = 'out_of_office') WHERE id = $1 AND user_id = $2 RETURNING id`,
    [id, userId, intent]);
  if (!rows[0]) throw new ReplyError(404, "Reply not found");
  return { id, intent };
}

export { DEFAULT_REPLY_SETTINGS };
