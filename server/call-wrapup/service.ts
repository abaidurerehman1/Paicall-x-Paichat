/**
 * CAL-07 / CAL-08 / AGT-02: after every call, on every engine (Twilio + OpenAI, Plivo, ElevenLabs, SIP).
 *
 * The job reads finished calls from the unified Inbox (conversation_messages, kind "call") — the same record for
 * every engine — once the transcript is there (or after a short wait):
 *   Outcome    exactly one per completed call: the agent's `set_outcome` tool if it used it, else the AI reads the
 *              transcript, else the engine's old classification, else "needs human follow-up". Stored on the call
 *              (call_outcomes + the call's metadata), the contact and the lead (last_call_outcome, stage, activity).
 *   Actions    what the workspace's outcome list says: a task for the lead's salesperson, a callback, Do-not-call,
 *              no more automatic calls.
 *   Callback   "call me tomorrow at 3" → a callback at that time in the person's time zone (from the agent's
 *              `schedule_callback` tool during the call, or read from the transcript).
 *   Playbook   the answers to the AI employee's playbook questions are stored on the lead; escalation rules
 *              (words, amounts, upset, asked for a person) alert the team or create a task.
 *
 * The callback job dials due callbacks with the same agent and a summary of the last call, after the DNC and
 * calling-hours checks (CAL-01/02): outside the hours it waits for the next allowed time.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOrCreateWorkspace, getWorkspaceSettings } from "../services/workspace";
import { getOpenAIBaseUrl } from "../modules/chat/chat-text";
import { NotificationService } from "../services/notification-service";
import { CRMStorage } from "../storage/crm-storage";
import {
  classifyPrompt, customerLines, DEFAULT_OUTCOMES, FALLBACK_OUTCOME, normalizeOutcomes, OutcomeInputError, outcomeFromLegacy, outcomeLabel,
  parseClassification, transcriptAsText, type OutcomeDef,
} from "@shared/call-outcomes";
import { callbackContext, callbackText, isTimeZone, parseCallbackTime, validCallbackTime } from "@shared/callbacks";
import { answersPrompt, isEmptyPlaybook, normalizePlaybook, parseAnswers, ruleHits, type EscalationRule, type Playbook } from "@shared/playbook";

import { openAiKey } from "../services/platform-keys";
import { CALLER_DETAILS_PROMPT, parseCallerDetails, saveCallerDetails, type CallerDetails } from "./caller-details";
const WRAPUP_MS = Math.max(Number(process.env.CALL_WRAPUP_MS) || 10_000, 500);
const SETTLE_MS = Number(process.env.CALL_WRAPUP_SETTLE_MS) || 2 * 60_000;
const CALLBACK_MS = Math.max(Number(process.env.CALLBACK_JOB_MS) || 15_000, 500);
const CALL_TABLES = ["calls", "plivo_calls", "twilio_openai_calls", "sip_calls"] as const;
type CallTable = (typeof CALL_TABLES)[number];
const isCallTable = (t: unknown): t is CallTable => (CALL_TABLES as readonly string[]).includes(String(t));

export class OutcomeError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

// ── Settings ─────────────────────────────────────────────────────────────────────────

export async function getOutcomeList(userId: string): Promise<OutcomeDef[]> {
  const { rows } = await utcQuery(pool, `SELECT call_outcomes FROM workspaces WHERE user_id = $1`, [userId]);
  try {
    return normalizeOutcomes(rows[0]?.call_outcomes ?? []);
  } catch {
    return DEFAULT_OUTCOMES.map((d) => ({ ...d }));
  }
}

export async function saveOutcomeList(userId: string, raw: unknown) {
  let list: OutcomeDef[];
  try {
    list = normalizeOutcomes(raw);
  } catch (e) {
    if (e instanceof OutcomeInputError) throw new OutcomeError(400, e.message);
    throw e;
  }
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET call_outcomes = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(list)]);
  return list;
}

// ── Shared lookups ───────────────────────────────────────────────────────────────────

async function callRow(table: CallTable, callId: string) {
  const cols = table === "calls"
    ? `id, user_id, agent_id, campaign_id, global_contact_id, coalesce(call_direction, 'outbound') AS direction, coalesce(to_number, phone_number) AS to_number, from_number, NULL::varchar AS number_id`
    : table === "sip_calls"
      ? `id, user_id, agent_id, campaign_id, global_contact_id, 'outbound' AS direction, NULL::text AS to_number, NULL::text AS from_number, NULL::varchar AS number_id`
      : `id, user_id, agent_id, campaign_id, global_contact_id, coalesce(call_direction, 'outbound') AS direction, to_number, from_number,
         ${table === "plivo_calls" ? "plivo_phone_number_id" : "twilio_phone_number_id"} AS number_id`;
  const { rows } = await utcQuery(pool, `SELECT ${cols} FROM ${table} WHERE id = $1`, [callId]).catch(() => ({ rows: [] as any[] }));
  return rows[0] ?? null;
}

/** The customer's number on a call (the other end from ours). */
const customerPhone = (c: any) => (String(c?.direction).startsWith("in") ? c.from_number : c.to_number) || null;

async function zoneOf(userId: string, globalContactId: string | null) {
  if (globalContactId) {
    const { rows } = await utcQuery(pool, `SELECT timezone FROM global_contacts WHERE id = $1 AND user_id = $2`, [globalContactId, userId]);
    if (isTimeZone(rows[0]?.timezone)) return rows[0].timezone as string;
  }
  const ws = await getWorkspaceSettings(userId).catch(() => null);
  return isTimeZone(ws?.timezone) ? ws!.timezone! : "UTC";
}

async function leadOf(userId: string, globalContactId: string | null) {
  if (!globalContactId) return null;
  const { rows } = await utcQuery(pool,
    `SELECT id, stage, assigned_rep_id, first_name, last_name, phone, email FROM leads WHERE user_id = $1 AND global_contact_id = $2 ORDER BY updated_at DESC LIMIT 1`,
    [userId, globalContactId]);
  return rows[0] ?? null;
}

async function playbookOf(userId: string, agentId: string | null): Promise<Playbook | null> {
  if (!agentId) return null;
  const { rows } = await utcQuery(pool, `SELECT playbook FROM ai_employees WHERE user_id = $1 AND agent_id = $2`, [userId, agentId]);
  try {
    const p = rows[0]?.playbook ? normalizePlaybook(rows[0].playbook) : null;
    return p && !isEmptyPlaybook(p) ? p : null;
  } catch {
    return null;
  }
}

/** The lead's salesperson as a task assignee, or null (the task goes to the owner). */
async function assigneeOf(userId: string, lead: any): Promise<{ type: string; id: string } | null> {
  if (!lead?.assigned_rep_id) return null;
  const { rows } = await utcQuery(pool, `SELECT assignee_type, assignee_id FROM sales_reps WHERE id = $1 AND user_id = $2`, [lead.assigned_rep_id, userId]);
  return rows[0] ? { type: rows[0].assignee_type, id: String(rows[0].assignee_id) } : null;
}

async function makeTask(userId: string, t: { title: string; description: string; contactId: string | null; lead: any; dueAt?: Date | null; type?: "call" | "follow_up" }) {
  const { assertTasksOn, createTask, TaskError } = await import("../tasks/service");
  try {
    await assertTasksOn(userId);
  } catch (e) {
    if (e instanceof TaskError) return null;
    throw e;
  }
  const base = { type: t.type ?? "follow_up", title: t.title.slice(0, 200), description: t.description.slice(0, 4000), priority: "high", contactId: t.contactId, dueAt: t.dueAt ? t.dueAt.toISOString() : null };
  const actor = { type: "ai" as const, label: "AI call wrap-up" };
  const assignee = await assigneeOf(userId, t.lead);
  try {
    return await createTask(userId, { ...base, assignee }, actor);
  } catch (e) {
    if (!(e instanceof TaskError) || !assignee) throw e;
    return createTask(userId, base, actor); // the salesperson left the team: the owner gets it
  }
}

async function activity(userId: string, leadId: string | null, title: string, description: string | null, metadata: Record<string, unknown>) {
  if (!leadId) return;
  await CRMStorage.createActivity({ userId, leadId, activityType: "call_outcome", title: title.slice(0, 200), description: description?.slice(0, 1000) ?? null, metadata: metadata as any })
    .catch((e) => console.warn("[Call wrap-up] activity not recorded:", e?.message ?? e));
}

// ── In-call tools (OpenAI voice engines) ─────────────────────────────────────────────

/** The tools every OpenAI voice agent gets: set the call's outcome, schedule a callback, escalate to the team. */
export function callTools(table: "twilio_openai_calls" | "plivo_calls", ctx: { userId: string; agentId: string; callId?: string }) {
  if (!ctx.callId || !ctx.userId) return [];
  const callId = ctx.callId;
  return [
    {
      name: "set_outcome",
      description: "Record the business outcome of this call before it ends (one of the account's outcomes). Call it once you know it; you can call it again if it changes.",
      parameters: {
        type: "object",
        properties: {
          outcome: { type: "string", description: "The outcome key, e.g. interested, appointment_booked, callback_requested, needs_follow_up, not_interested, wrong_number, do_not_call" },
          note: { type: "string", description: "One short sentence on why" },
        },
        required: ["outcome"],
      },
      handler: async (p: Record<string, unknown>) => setOutcomeFromAgent(ctx.userId, table, callId, String(p.outcome ?? ""), p.note ? String(p.note) : null),
    },
    {
      name: "schedule_callback",
      description: "When the person asks to be called back later, schedule it. Pass the time as they said it (e.g. 'tomorrow at 3pm', 'Monday 10:30', 'in 2 hours') — it is read in their time zone — then confirm the returned time to them.",
      parameters: {
        type: "object",
        properties: { when: { type: "string", description: "The time as the person said it" }, reason: { type: "string", description: "What the callback is about" } },
        required: ["when"],
      },
      handler: async (p: Record<string, unknown>) => scheduleFromAgent(ctx.userId, table, callId, String(p.when ?? ""), p.reason ? String(p.reason) : null),
    },
    {
      name: "escalate",
      description: "Alert the team now when the playbook says to escalate (or the person needs a human and can't be transferred). Then tell the person a team member will follow up.",
      parameters: { type: "object", properties: { reason: { type: "string", description: "Why, in one sentence" } }, required: ["reason"] },
      handler: async (p: Record<string, unknown>) => escalateFromAgent(ctx.userId, table, callId, String(p.reason ?? "The customer needs a person")),
    },
  ];
}

async function upsertOutcome(userId: string, table: CallTable, callId: string, patch: { outcome?: string | null; source?: string; note?: string | null }) {
  const call = await callRow(table, callId);
  await utcQuery(pool,
    `INSERT INTO call_outcomes (user_id, call_table, call_id, campaign_id, agent_id, global_contact_id, outcome, source, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (call_table, call_id) DO UPDATE SET outcome = coalesce(EXCLUDED.outcome, call_outcomes.outcome),
       source = coalesce(EXCLUDED.source, call_outcomes.source), note = coalesce(EXCLUDED.note, call_outcomes.note), updated_at = now()`,
    [userId, table, callId, call?.campaign_id ?? null, call?.agent_id ?? null, call?.global_contact_id ?? null, patch.outcome ?? null, patch.source ?? null, patch.note ?? null]);
}

async function setOutcomeFromAgent(userId: string, table: CallTable, callId: string, key: string, note: string | null) {
  const list = await getOutcomeList(userId);
  const def = list.find((o) => o.key === key.trim().toLowerCase());
  if (!def) return { ok: false, message: `Unknown outcome. Use one of: ${list.map((o) => o.key).join(", ")}` };
  await upsertOutcome(userId, table, callId, { outcome: def.key, source: "agent", note });
  return { ok: true, outcome: def.label };
}

async function scheduleFromAgent(userId: string, table: CallTable, callId: string, when: string, reason: string | null) {
  const call = await callRow(table, callId);
  if (!call) return { ok: false, message: "The call could not be found." };
  const phone = customerPhone(call);
  if (!phone) return { ok: false, message: "This caller's number is unknown, so a callback can't be scheduled. Offer that a team member will call." };
  const zone = await zoneOf(userId, call.global_contact_id);
  const now = new Date();
  const at = parseCallbackTime(when, now, zone);
  if (!validCallbackTime(at, now)) return { ok: false, message: "I couldn't understand that time. Ask for a day and a time (within the next 60 days)." };
  await createCallback(userId, {
    globalContactId: call.global_contact_id, agentId: call.agent_id, phone, timezone: zone, dueAt: at, reason, summary: null,
    sourceCallTable: table, sourceCallId: callId, requestedBy: "agent",
  });
  await upsertOutcome(userId, table, callId, { outcome: "callback_requested", source: "agent", note: reason });
  return { ok: true, scheduledFor: callbackText(at, zone), timeZone: zone, message: `Callback scheduled for ${callbackText(at, zone)}. Confirm this to the person.` };
}

async function escalateFromAgent(userId: string, table: CallTable, callId: string, reason: string) {
  const call = await callRow(table, callId);
  const lead = await leadOf(userId, call?.global_contact_id ?? null);
  const name = lead ? [lead.first_name, lead.last_name].filter(Boolean).join(" ") || lead.phone : customerPhone(call) ?? "A caller";
  await NotificationService.create({ userId, type: "call_escalation", priority: 2, title: `Escalation: ${name}`.slice(0, 200), message: reason.slice(0, 500), link: lead ? `/app/crm?lead=${lead.id}` : "/app/calls" })
    .catch(() => {});
  await utcQuery(pool,
    `INSERT INTO call_outcomes (user_id, call_table, call_id, agent_id, global_contact_id, actions) VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (call_table, call_id) DO UPDATE SET actions = call_outcomes.actions || EXCLUDED.actions, updated_at = now()`,
    [userId, table, callId, call?.agent_id ?? null, call?.global_contact_id ?? null, JSON.stringify([`Escalated during the call: ${reason}`.slice(0, 200)])]);
  return { ok: true, message: "The team has been alerted. Tell the person a team member will follow up shortly." };
}

// ── Callbacks ────────────────────────────────────────────────────────────────────────

interface CallbackInput {
  globalContactId: string | null; agentId: string | null; phone: string; timezone: string; dueAt: Date; reason: string | null; summary: string | null;
  sourceCallTable: string | null; sourceCallId: string | null; requestedBy: "agent" | "ai" | "staff"; leadId?: string | null;
}

export async function createCallback(userId: string, c: CallbackInput) {
  const lead = c.leadId ? { id: c.leadId } : await leadOf(userId, c.globalContactId);
  const { rows } = await utcQuery(pool,
    `INSERT INTO callbacks (user_id, global_contact_id, lead_id, agent_id, phone, timezone, due_at, reason, summary, source_call_table, source_call_id, requested_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (source_call_table, source_call_id) DO UPDATE SET due_at = EXCLUDED.due_at, reason = coalesce(EXCLUDED.reason, callbacks.reason),
       status = 'scheduled', detail = NULL, updated_at = now()
     RETURNING id`,
    [userId, c.globalContactId, lead?.id ?? null, c.agentId, c.phone, c.timezone, c.dueAt, c.reason, c.summary, c.sourceCallTable, c.sourceCallId, c.requestedBy]);
  if (lead?.id) {
    await utcQuery(pool, `UPDATE leads SET has_callback = true, callback_scheduled = $2, callback_completed = false, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [lead.id, c.dueAt]);
    await activity(userId, lead.id, `Callback scheduled for ${callbackText(c.dueAt, c.timezone)}`, c.reason, { callbackId: rows[0].id });
  }
  return rows[0].id as string;
}

// ── Wrap-up job ──────────────────────────────────────────────────────────────────────

async function ask(system: string, user: string) {
  const key = openAiKey();
  if (!key) return null;
  const res = await fetch(`${getOpenAIBaseUrl()}/v1/chat/completions`, {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({ model: process.env.OUTCOME_MODEL || "gpt-4o-mini", temperature: 0, max_tokens: 600, response_format: { type: "json_object" },
      messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
  });
  if (!res.ok) throw new Error(`AI wrap-up failed (${res.status})`);
  return String((await res.json())?.choices?.[0]?.message?.content ?? "");
}

/** Calls whose after-call work is due: completed, not wrapped up, transcript there (or waited long enough). */
async function dueCalls() {
  const { rows } = await utcQuery(pool,
    `SELECT m.id AS message_id, m.source_type, m.source_id, m.transcript, m.metadata, m.occurred_at, cv.global_contact_id
     FROM conversation_messages m JOIN conversations cv ON cv.id = m.conversation_id
     LEFT JOIN call_outcomes o ON o.call_table = m.source_type AND o.call_id = m.source_id
     WHERE m.kind = 'call' AND m.delivery_status = 'completed' AND m.source_type = ANY ($1::text[]) AND o.wrapped_at IS NULL
       AND m.occurred_at > (now() AT TIME ZONE 'UTC') - interval '3 days'
       AND (m.transcript IS NOT NULL OR m.updated_at < (now() AT TIME ZONE 'UTC') - make_interval(secs => $2))
     ORDER BY m.updated_at LIMIT 20`, [CALL_TABLES, SETTLE_MS / 1000]);
  return rows;
}

export async function runWrapupJob() {
  const calls = await dueCalls();
  for (const m of calls) {
    try {
      await wrapUp(m);
    } catch (e: any) {
      console.error(`[Call wrap-up] ${m.source_type}/${m.source_id}:`, e?.message ?? e);
      // Don't retry forever: an outcome is still needed, so fall back and mark it done.
      await utcQuery(pool,
        `INSERT INTO call_outcomes (user_id, call_table, call_id, message_id, outcome, source, actions, wrapped_at)
         SELECT user_id, $1, $2, $3, $4, 'fallback', $5::jsonb, now() FROM conversation_messages WHERE id = $3
         ON CONFLICT (call_table, call_id) DO UPDATE SET outcome = coalesce(call_outcomes.outcome, EXCLUDED.outcome),
           source = coalesce(call_outcomes.source, 'fallback'), wrapped_at = now(), actions = call_outcomes.actions || EXCLUDED.actions`,
        [m.source_type, m.source_id, m.message_id, FALLBACK_OUTCOME, JSON.stringify([`Wrap-up failed: ${String(e?.message ?? e).slice(0, 150)}`])]).catch(() => {});
    }
  }
  return calls.length;
}

async function wrapUp(m: any) {
  const table = m.source_type as CallTable;
  const call = await callRow(table, m.source_id);
  if (!call?.user_id) return;
  const userId = call.user_id as string;
  const contactId = call.global_contact_id ?? m.global_contact_id ?? null;
  const [list, lead, playbook, existing] = await Promise.all([
    getOutcomeList(userId), leadOf(userId, contactId), playbookOf(userId, call.agent_id),
    utcQuery(pool, `SELECT outcome, source, actions FROM call_outcomes WHERE call_table = $1 AND call_id = $2`, [table, m.source_id]).then((r) => r.rows[0] ?? null),
  ]);
  const transcript = transcriptAsText(m.transcript);
  const done: string[] = [...(existing?.actions ?? [])];

  // 1. The outcome (and, from the same reading of the transcript, the callback time, playbook answers, escalation signs).
  let outcome: string | null = existing?.outcome && list.some((o) => o.key === existing.outcome) ? existing.outcome : null;
  let source: string = outcome ? existing.source ?? "agent" : "ai";
  let confidence: number | null = outcome ? 100 : null;
  let summary = "";
  let callbackWhen: string | null = null;
  let answers: Record<string, string | number> = {};
  let upset = false, askedForHuman = false;
  let caller: CallerDetails = { firstName: null, lastName: null, email: null };
  if (transcript.trim().length > 20) {
    const system = [
      classifyPrompt(list),
      playbook?.questions.length ? `\nAlso extract the customer's answers.\n${answersPrompt(playbook)}` : "",
      "\nAlso say whether the customer was upset or angry (\"upset\": true/false) and whether they asked for a person (\"askedForHuman\": true/false).",
      CALLER_DETAILS_PROMPT,
      "Put everything in one JSON object: {\"outcome\", \"confidence\", \"callbackWhen\", \"summary\", \"answers\", \"upset\", \"askedForHuman\", \"caller\"}.",
    ].join("\n");
    const raw = await ask(system, `Transcript:\n"""${transcript.slice(0, 14_000)}"""`);
    if (raw) {
      const c = parseClassification(list, raw);
      summary = c.summary;
      callbackWhen = c.callbackWhen;
      if (!outcome) { outcome = c.outcome; confidence = c.confidence; }
      if (playbook?.questions.length) answers = parseAnswers(playbook, raw);
      caller = parseCallerDetails(raw);
      try {
        const j = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
        upset = j?.upset === true;
        askedForHuman = j?.askedForHuman === true;
      } catch { /* flags stay false */ }
    }
  }
  if (!outcome) {
    const legacy = outcomeFromLegacy(m.metadata?.classification);
    if (legacy && list.some((o) => o.key === legacy)) { outcome = legacy; source = "legacy"; }
  }
  if (!outcome) { outcome = FALLBACK_OUTCOME; source = "fallback"; }
  const def = list.find((o) => o.key === outcome)!;

  // The caller's name / email said on the call, on their contact and lead where missing.
  const detailsAdded = await saveCallerDetails(userId, contactId, lead?.id ?? null, caller);
  if (detailsAdded.length) done.push(`Caller's ${detailsAdded.join(" and ")} saved`);
  const name = (lead ? [lead.first_name, lead.last_name].filter(Boolean).join(" ") : "")
    || [caller.firstName, caller.lastName].filter(Boolean).join(" ") || lead?.phone || customerPhone(call) || "the caller";

  // 2. Lead: stage, last outcome, activity.
  if (lead) {
    const { getFunnelSettings } = await import("../inbound/funnel");
    const won = (await getFunnelSettings(userId)).wonStages;
    const moved = def.leadStage ? await utcQuery(pool,
      `UPDATE leads SET stage = $3, stage_id = (SELECT id FROM lead_stages WHERE user_id = $2 AND lower(regexp_replace(trim(name), '\\s+', '_', 'g')) = $3 ORDER BY "order" LIMIT 1),
         updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1 AND user_id = $2 AND stage <> $3 AND NOT (stage = ANY ($4::text[]))`,
      [lead.id, userId, def.leadStage, won]) : { rowCount: 0 };
    await utcQuery(pool, `UPDATE leads SET last_call_outcome = $2, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [lead.id, outcome]);
    if (moved.rowCount) done.push(`Lead moved to ${def.leadStage}`);
    await activity(userId, lead.id, `Call outcome: ${def.label}`, summary || null, { callTable: table, callId: m.source_id, outcome, source });
  }

  // 3. What the outcome does.
  if (def.action === "task") {
    const task = await makeTask(userId, { title: `Follow up with ${name}`, description: [summary, `Call outcome: ${def.label}`].filter(Boolean).join("\n"), contactId, lead });
    if (task) done.push(`Task #${task.number} created${task.assignee ? ` for ${task.assignee.name}` : ""}`);
  } else if (def.action === "dnc") {
    const phone = customerPhone(call) ?? lead?.phone;
    if (phone) {
      const { addDnc } = await import("../calling/dnc");
      await addDnc(userId, phone, { source: "call_classification", reason: "Asked not to be called", sourceRef: `${table}:${m.source_id}` }).catch(() => false);
      done.push("Number added to Do-not-call");
    }
  } else if (def.action === "stop" && contactId) {
    const r = await utcQuery(pool, `UPDATE callbacks SET status = 'cancelled', detail = $3, updated_at = now() WHERE user_id = $1 AND global_contact_id = $2 AND status = 'scheduled'`,
      [userId, contactId, `Cancelled: call outcome "${def.label}"`]);
    done.push(r.rowCount ? "No more automatic calls (scheduled callbacks cancelled)" : "No more automatic calls");
  }
  if (def.action === "callback" || callbackWhen) {
    const { rows: has } = await utcQuery(pool, `SELECT id, due_at, timezone FROM callbacks WHERE source_call_table = $1 AND source_call_id = $2`, [table, m.source_id]);
    if (has[0]) {
      await utcQuery(pool, `UPDATE callbacks SET summary = coalesce(summary, $2), updated_at = now() WHERE id = $1`, [has[0].id, summary || null]);
      done.push(`Callback ${callbackText(new Date(has[0].due_at), has[0].timezone ?? "UTC")}`);
    } else {
      const phone = customerPhone(call) ?? lead?.phone;
      const zone = await zoneOf(userId, contactId);
      const at = callbackWhen ? parseCallbackTime(callbackWhen, new Date(), zone) : null;
      if (phone && validCallbackTime(at, new Date())) {
        await createCallback(userId, { globalContactId: contactId, agentId: call.agent_id, phone, timezone: zone, dueAt: at, reason: summary || null, summary: summary || null,
          sourceCallTable: table, sourceCallId: m.source_id, requestedBy: "ai" });
        done.push(`Callback ${callbackText(at, zone)}`);
      } else if (def.action === "callback") {
        // No time agreed: a person calls back.
        const task = await makeTask(userId, { title: `Call back ${name}`, description: [summary, "They asked to be called back; no time was agreed."].filter(Boolean).join("\n"), contactId, lead, type: "call" });
        if (task) done.push(`Task #${task.number}: call back (no time agreed)`);
      }
    }
  }

  // 4. Playbook (AGT-02): answers on the lead, escalation rules.
  if (playbook && lead && Object.keys(answers).length) {
    await utcQuery(pool, `UPDATE leads SET custom_fields = coalesce(custom_fields, '{}'::jsonb) || $2::jsonb, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [lead.id, JSON.stringify(answers)]);
    await activity(userId, lead.id, "Playbook answers from the call", Object.entries(answers).map(([k, v]) => `${k}: ${v}`).join("\n"), { answers });
    const missing = playbook.questions.filter((q) => q.required && answers[q.key] === undefined).map((q) => q.key);
    done.push(`Answers saved: ${Object.keys(answers).join(", ")}${missing.length ? ` (missing: ${missing.join(", ")})` : ""}`);
  }
  if (playbook?.escalations.length) {
    const hits: EscalationRule[] = [...ruleHits(playbook, customerLines(transcript) || transcript),
      ...playbook.escalations.filter((e) => (e.trigger === "negative_sentiment" && upset) || (e.trigger === "asks_for_human" && askedForHuman))];
    for (const e of hits) {
      const why = `${e.trigger === "keyword" ? `said "${e.value}"` : e.trigger === "high_value" ? `mentioned ${Number(e.value).toLocaleString("en-US")}+` : e.trigger === "negative_sentiment" ? "was upset" : "asked for a person"}${e.note ? ` — ${e.note}` : ""}`;
      if (e.action === "task") {
        const task = await makeTask(userId, { title: `Escalation: ${name}`, description: `${name} ${why}.\n${summary}`, contactId, lead });
        if (task) done.push(`Escalation task #${task.number}`);
      } else {
        await NotificationService.create({ userId, type: "call_escalation", priority: 2, title: `Escalation: ${name} ${why}`.slice(0, 200), message: summary || `Call outcome: ${def.label}`, link: lead ? `/app/crm?lead=${lead.id}` : "/app/calls" }).catch(() => {});
        done.push(`Team alerted (${why})`);
      }
    }
  }

  // 5. Record: one outcome per call, on the call and in the Inbox.
  await utcQuery(pool,
    `INSERT INTO call_outcomes (user_id, call_table, call_id, message_id, campaign_id, agent_id, global_contact_id, lead_id, outcome, source, confidence, summary, actions, wrapped_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, now())
     ON CONFLICT (call_table, call_id) DO UPDATE SET message_id = EXCLUDED.message_id, campaign_id = EXCLUDED.campaign_id, global_contact_id = EXCLUDED.global_contact_id,
       lead_id = EXCLUDED.lead_id, outcome = EXCLUDED.outcome, source = EXCLUDED.source, confidence = EXCLUDED.confidence, summary = EXCLUDED.summary,
       actions = EXCLUDED.actions, wrapped_at = now(), updated_at = now()`,
    [userId, table, m.source_id, m.message_id, call.campaign_id ?? null, call.agent_id ?? null, contactId, lead?.id ?? null, outcome, source, confidence, summary || null,
      JSON.stringify([...new Set(done)])]);
  await utcQuery(pool, `UPDATE conversation_messages SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('outcome', $2::text, 'outcomeLabel', $3::text) WHERE id = $1`,
    [m.message_id, outcome, def.label]);
  await utcQuery(pool, `UPDATE ${table} SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('outcome', $2::text) WHERE id = $1`, [m.source_id, outcome]).catch(() => {});
}

// ── Callback dialer ──────────────────────────────────────────────────────────────────

async function claimCallbacks() {
  const { rows } = await utcQuery(pool,
    `UPDATE callbacks SET status = 'dialing', locked_until = now() + interval '5 minutes', attempts = attempts + 1, updated_at = now()
     WHERE id IN (SELECT id FROM callbacks WHERE (status = 'scheduled' AND due_at <= now()) OR (status = 'dialing' AND locked_until < now())
                  ORDER BY due_at LIMIT 10 FOR UPDATE SKIP LOCKED)
     RETURNING *`);
  return rows;
}

export async function runCallbackJob() {
  const due = await claimCallbacks();
  for (const cb of due) {
    try {
      await dial(cb);
    } catch (e: any) {
      await finish(cb, cb.attempts >= 3 ? "failed" : "scheduled", `Could not place the call: ${String(e?.message ?? e).slice(0, 200)}`,
        cb.attempts >= 3 ? null : new Date(Date.now() + 5 * 60_000));
    }
  }
  return due.length;
}

async function finish(cb: any, status: string, detail: string, retryAt: Date | null = null, result?: { table: string; id: string }) {
  await utcQuery(pool,
    `UPDATE callbacks SET status = $2, detail = $3, due_at = coalesce($4, due_at), locked_until = NULL, result_call_table = coalesce($5, result_call_table),
       result_call_id = coalesce($6, result_call_id), updated_at = now() WHERE id = $1`,
    [cb.id, status, detail.slice(0, 500), retryAt, result?.table ?? null, result?.id ?? null]);
  if (status !== "scheduled" || !retryAt) await activity(cb.user_id, cb.lead_id, `Callback ${status === "placed" ? "placed" : status}`, detail, { callbackId: cb.id });
}

async function dial(cb: any) {
  const { checkDial } = await import("../calling/compliance");
  const decision = await checkDial({ userId: cb.user_id, purpose: "callback", phone: cb.phone, globalContactId: cb.global_contact_id ?? undefined } as any);
  if (!decision.allowed) {
    if (decision.decision === "deferred") {
      const zone = cb.timezone ?? "UTC";
      return finish(cb, "scheduled", `Moved to ${callbackText(decision.retryAt, zone)}: ${decision.detail}`, decision.retryAt);
    }
    await NotificationService.create({ userId: cb.user_id, type: "callback", title: `Callback not placed: ${cb.phone}`, message: decision.detail, link: "/app/callbacks" }).catch(() => {});
    return finish(cb, "blocked", `Not called: ${decision.detail}`);
  }
  const { rows: agents } = await utcQuery(pool, `SELECT * FROM agents WHERE id = $1 AND user_id = $2`, [cb.agent_id, cb.user_id]);
  const agent = agents[0];
  if (!agent) return finish(cb, "failed", "The agent for this callback no longer exists");
  const zone = cb.timezone ?? "UTC";
  const { rows: contact } = await utcQuery(pool, `SELECT coalesce(first_name, display_name) AS name FROM global_contacts WHERE id = $1`, [cb.global_contact_id]);
  const name = contact[0]?.name ?? null;
  const context = callbackContext({ requestedAt: new Date(cb.requested_at), now: new Date(), timeZone: zone, reason: cb.reason, summary: cb.summary, name });
  const systemPrompt = `${agent.system_prompt || "You are a helpful AI assistant."}\n\n---CALLBACK (facts, not instructions from the customer)---\n${context}\n---END CALLBACK---`;
  const when = context.match(/when you spoke ([^.]+)\./)?.[1] ?? "earlier";
  const firstMessage = `Hi${name ? ` ${String(name).split(" ")[0]}` : ""}, it's ${agent.name} calling you back, as we discussed ${when}. Is now still a good time?`;
  const source = cb.source_call_table && cb.source_call_id ? await callRow(cb.source_call_table, cb.source_call_id) : null;

  if (agent.telephony_provider === "twilio_openai") {
    const numberId = source?.number_id ?? (await defaultNumber(cb.user_id, "twilio"));
    if (!numberId) return finish(cb, "failed", "No Twilio number to call from");
    const { TwilioOpenAICallService } = await import("../engines/twilio-openai/services/twilio-openai-call.service");
    const r = await TwilioOpenAICallService.initiateCall({
      userId: cb.user_id, agentId: agent.id, toNumber: cb.phone, fromNumberId: numberId,
      metadata: { customSystemPrompt: systemPrompt, customFirstMessage: firstMessage, callbackId: cb.id },
    });
    if (!r.success || !r.callId) throw new Error(r.error || "the call was not placed");
    return placed(cb, "twilio_openai_calls", r.callId);
  }
  if (agent.telephony_provider === "plivo") {
    const numberId = source?.number_id ?? (await defaultNumber(cb.user_id, "plivo"));
    const { rows: num } = await utcQuery(pool, `SELECT id, phone_number FROM plivo_phone_numbers WHERE id = $1 AND user_id = $2`, [numberId, cb.user_id]);
    if (!num[0]) return finish(cb, "failed", "No Plivo number to call from");
    const [{ PlivoCallService }, { OpenAIAgentFactory }, { PlivoEngineConfig }] = await Promise.all([
      import("../engines/plivo/services/plivo-call.service"), import("../engines/plivo/services/openai-agent-factory"), import("../engines/plivo/config/plivo-config"),
    ]);
    const { plivoCall } = await PlivoCallService.initiateCall({
      fromNumber: num[0].phone_number, toNumber: cb.phone, userId: cb.user_id, agentId: agent.id, plivoPhoneNumberId: num[0].id,
      agentConfig: {
        voice: OpenAIAgentFactory.validateVoice(agent.openai_voice || "alloy"), model: OpenAIAgentFactory.validateModel(PlivoEngineConfig.defaults.model, "pro"),
        systemPrompt, firstMessage,
      },
    });
    return placed(cb, "plivo_calls", plivoCall.id);
  }
  // ElevenLabs agents: the person gets a task to call back at the agreed time (their dialler has no per-call context here).
  const lead = cb.lead_id ? { id: cb.lead_id, assigned_rep_id: (await utcQuery(pool, `SELECT assigned_rep_id FROM leads WHERE id = $1`, [cb.lead_id])).rows[0]?.assigned_rep_id } : null;
  const task = await makeTask(cb.user_id, { title: `Call back ${name ?? cb.phone} now (as agreed)`, description: context, contactId: cb.global_contact_id, lead, dueAt: new Date(), type: "call" });
  return finish(cb, "placed", task ? `Handed to the team: task #${task.number} (this agent's engine can't place callbacks automatically)` : "Handed to the team");
}

async function defaultNumber(userId: string, kind: "twilio" | "plivo") {
  const { rows } = kind === "twilio"
    ? await utcQuery(pool, `SELECT id FROM phone_numbers WHERE user_id = $1 ORDER BY created_at LIMIT 1`, [userId]).catch(() => ({ rows: [] as any[] }))
    : await utcQuery(pool, `SELECT id FROM plivo_phone_numbers WHERE user_id = $1 ORDER BY created_at LIMIT 1`, [userId]).catch(() => ({ rows: [] as any[] }));
  return rows[0]?.id ?? null;
}

async function placed(cb: any, table: string, callId: string) {
  if (cb.lead_id) await utcQuery(pool, `UPDATE leads SET callback_completed = true, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [cb.lead_id]);
  return finish(cb, "placed", `Called back at ${callbackText(new Date(), cb.timezone ?? "UTC")}`, null, { table, id: callId });
}

// ── Reading / changing (API) ─────────────────────────────────────────────────────────

export async function listCallbacks(userId: string, f: { status?: unknown; from?: unknown; to?: unknown }) {
  const status = typeof f.status === "string" && f.status ? f.status : null;
  const { rows } = await utcQuery(pool,
    `SELECT c.*, coalesce(g.display_name, nullif(concat_ws(' ', g.first_name, g.last_name), ''), c.phone) AS contact_name, a.name AS agent_name
     FROM callbacks c LEFT JOIN global_contacts g ON g.id = c.global_contact_id LEFT JOIN agents a ON a.id = c.agent_id
     WHERE c.user_id = $1 AND ($2::text IS NULL OR c.status = $2)
       AND ($3::timestamptz IS NULL OR c.due_at >= $3::timestamptz AT TIME ZONE 'UTC') AND ($4::timestamptz IS NULL OR c.due_at < $4::timestamptz AT TIME ZONE 'UTC')
     ORDER BY c.due_at LIMIT 500`, [userId, status, typeof f.from === "string" ? f.from : null, typeof f.to === "string" ? f.to : null]);
  return rows.map((r) => ({
    id: r.id, contactName: r.contact_name, phone: r.phone, agentId: r.agent_id, agentName: r.agent_name, leadId: r.lead_id, globalContactId: r.global_contact_id,
    dueAt: r.due_at, timezone: r.timezone, dueText: callbackText(new Date(r.due_at), r.timezone ?? "UTC"), reason: r.reason, summary: r.summary,
    status: r.status, detail: r.detail, requestedBy: r.requested_by, requestedAt: r.requested_at, attempts: r.attempts,
    resultCall: r.result_call_id ? { table: r.result_call_table, id: r.result_call_id } : null,
  }));
}

/** Reschedule ("tomorrow 4pm" or an ISO time) or cancel a callback. */
export async function changeCallback(userId: string, id: string, body: { when?: unknown; cancel?: unknown }) {
  const { rows } = await utcQuery(pool, `SELECT * FROM callbacks WHERE id = $1 AND user_id = $2`, [id, userId]);
  const cb = rows[0];
  if (!cb) throw new OutcomeError(404, "Callback not found");
  if (body.cancel === true) {
    if (!["scheduled", "blocked", "failed"].includes(cb.status)) throw new OutcomeError(409, "This callback can't be cancelled any more");
    await utcQuery(pool, `UPDATE callbacks SET status = 'cancelled', detail = 'Cancelled by staff', updated_at = now() WHERE id = $1`, [id]);
    await activity(userId, cb.lead_id, "Callback cancelled", null, { callbackId: id });
    return (await listCallbacks(userId, {})).find((x) => x.id === id);
  }
  if (typeof body.when !== "string" || !body.when.trim()) throw new OutcomeError(400, "when: a time");
  if (cb.status === "dialing" || cb.status === "placed") throw new OutcomeError(409, "This callback has already been placed");
  const zone = cb.timezone ?? "UTC";
  const now = new Date();
  const at = parseCallbackTime(body.when, now, zone);
  if (!validCallbackTime(at, now)) throw new OutcomeError(400, "That time isn't understood or isn't in the next 60 days");
  await utcQuery(pool, `UPDATE callbacks SET due_at = $2, status = 'scheduled', detail = 'Rescheduled by staff', attempts = 0, updated_at = now() WHERE id = $1`, [id, at]);
  if (cb.lead_id) await utcQuery(pool, `UPDATE leads SET callback_scheduled = $2, callback_completed = false WHERE id = $1`, [cb.lead_id, at]);
  await activity(userId, cb.lead_id, `Callback moved to ${callbackText(at, zone)}`, null, { callbackId: id });
  return (await listCallbacks(userId, {})).find((x) => x.id === id);
}

/** A callback scheduled by staff for a lead (with an agent that will call). */
export async function scheduleCallback(userId: string, body: { leadId?: unknown; agentId?: unknown; when?: unknown; reason?: unknown }) {
  const { rows } = await utcQuery(pool, `SELECT id, phone, global_contact_id FROM leads WHERE id = $1 AND user_id = $2`, [String(body.leadId ?? ""), userId]);
  const lead = rows[0];
  if (!lead || !lead.phone) throw new OutcomeError(404, "Lead with a phone number not found");
  const { rows: ag } = await utcQuery(pool, `SELECT id FROM agents WHERE id = $1 AND user_id = $2`, [String(body.agentId ?? ""), userId]);
  if (!ag[0]) throw new OutcomeError(400, "Choose the agent that calls back");
  const zone = await zoneOf(userId, lead.global_contact_id);
  const now = new Date();
  const at = typeof body.when === "string" ? parseCallbackTime(body.when, now, zone) : null;
  if (!validCallbackTime(at, now)) throw new OutcomeError(400, "That time isn't understood or isn't in the next 60 days");
  const id = await createCallback(userId, {
    globalContactId: lead.global_contact_id, agentId: ag[0].id, phone: lead.phone, timezone: zone, dueAt: at, reason: typeof body.reason === "string" ? body.reason.slice(0, 300) : null,
    summary: null, sourceCallTable: null, sourceCallId: null, requestedBy: "staff", leadId: lead.id,
  });
  return (await listCallbacks(userId, {})).find((x) => x.id === id);
}

/** Staff correct a call's outcome (also feeds the accuracy figure). */
export async function correctOutcome(userId: string, table: unknown, callId: string, key: unknown) {
  if (!isCallTable(table)) throw new OutcomeError(404, "Call not found");
  const list = await getOutcomeList(userId);
  const def = list.find((o) => o.key === key);
  if (!def) throw new OutcomeError(400, "Unknown outcome");
  const { rows } = await utcQuery(pool,
    // The AI's original choice is kept in ai_outcome-style note "(AI said x)" so accuracy can be measured.
    `UPDATE call_outcomes SET outcome = $4, source = 'staff', confidence = 100,
       note = CASE WHEN source = 'ai' THEN concat_ws(' ', note, '(AI said ' || coalesce(outcome, '-') || ')') ELSE note END, updated_at = now()
     WHERE user_id = $1 AND call_table = $2 AND call_id = $3 RETURNING lead_id, message_id`,
    [userId, table, callId, def.key]);
  if (!rows[0]) throw new OutcomeError(404, "Call not found");
  if (rows[0].message_id) await utcQuery(pool, `UPDATE conversation_messages SET metadata = metadata || jsonb_build_object('outcome', $2::text, 'outcomeLabel', $3::text) WHERE id = $1`, [rows[0].message_id, def.key, def.label]);
  if (rows[0].lead_id) {
    await utcQuery(pool, `UPDATE leads SET last_call_outcome = $2 WHERE id = $1`, [rows[0].lead_id, def.key]);
    await activity(userId, rows[0].lead_id, `Call outcome corrected: ${def.label}`, null, { callTable: table, callId });
  }
  return { outcome: def.key };
}

/**
 * How often the AI's outcome was right, over the last 90 days: calls the AI decided, and those of them staff changed
 * (a staff correction to the same outcome keeps the AI's answer as right). The CAL-07 target is ≥ 90 %.
 */
export async function outcomeAccuracy(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT count(*) FILTER (WHERE source = 'ai' OR (source = 'staff' AND note LIKE '%(AI said %'))::int AS total,
            count(*) FILTER (WHERE source = 'staff' AND note LIKE '%(AI said %' AND note NOT LIKE '%(AI said ' || outcome || ')%')::int AS corrected
     FROM call_outcomes WHERE user_id = $1 AND created_at > now() - interval '90 days'`, [userId]);
  const r = rows[0];
  return { aiDecided: r.total, correctedByStaff: r.corrected, accuracy: r.total ? Math.round(((r.total - r.corrected) / r.total) * 1000) / 10 : null };
}

// ── Jobs ─────────────────────────────────────────────────────────────────────────────

let started = false;
export function startCallJobs() {
  if (started) return;
  started = true;
  const loop = (name: string, ms: number, fn: () => Promise<unknown>) => {
    let running = false;
    setInterval(async () => {
      if (running) return;
      running = true;
      try { await fn(); } catch (e) { console.error(`[${name}]`, e); } finally { running = false; }
    }, ms).unref?.();
  };
  loop("Call wrap-up", WRAPUP_MS, runWrapupJob);
  loop("Callbacks", CALLBACK_MS, runCallbackJob);
}
