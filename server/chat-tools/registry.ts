/**
 * CHT-06: actions chatbots can take — one registry shared by every chat channel (website chat, WhatsApp, SMS) and
 * the permission checks the voice agents use too.
 *
 *   check_availability       free times (the staff calendar, INB-10)
 *   book_appointment         books a free time (checked again at booking; at most 3 per conversation)
 *   create_or_update_lead    the person as a CRM lead (INB-01 intake: dedupe, routing, instant response)
 *   lookup_booking           their own appointment / stay: the verified number on SMS / WhatsApp; on the website,
 *                            only with their phone or email AND the booking's date (no fishing for others' bookings)
 *   report_issue             a maintenance ticket on their stay (HHO), else the team is alerted
 *   handover_to_human        the conversation goes to staff (CHT-04)
 *
 * Permissions (PLT-07 approval rules, per chatbot / agent): each tool is an `agent.*` action. Forbidden → not
 * offered; needs approval → the request goes to a person and runs when approved (registerToolExecutor), reading
 * tools are simply not offered. A chatbot only gets the tools switched on in its settings.
 *
 * Every call is logged in the conversation as a tool note (kind "tool"), visible in the Inbox.
 */
import crypto from "crypto";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { checkAction, registerExecutor } from "../approvals/service";
import { gateAgentAction } from "../agent-permissions/service";
import { NotificationService } from "../services/notification-service";
import { CHAT_TOOL_NAMES, type ChatToolName } from "@shared/chat-tools";

export interface ToolContext {
  userId: string;
  /** The chatbot (or voice agent) acting — approval rules are per agent. */
  agentId: string;
  channel: "web_chat" | "whatsapp" | "sms" | "messenger" | "instagram" | "email" | "voice";
  conversationId: string | null;
  /** Verified by the channel (the number that texted / called). Never taken from what the person types. */
  contactPhone?: string | null;
}

export interface ToolOutcome { ok: boolean; message: string; data?: Record<string, unknown> }

interface ToolDef {
  name: ChatToolName;
  /** The approvals action; null = always allowed when the chatbot has the tool switched on. */
  action: string | null;
  /** Reads only: with "needs approval" it is not offered (there is nothing to approve). */
  readOnly?: boolean;
  /** Offered only with another tool (check_availability with book_appointment). */
  with?: ChatToolName;
  description: string;
  parameters: Record<string, unknown>;
  run: (ctx: ToolContext, args: Record<string, any>) => Promise<ToolOutcome>;
  /** One line for the conversation log and the approval title. */
  summary: (args: Record<string, any>) => string;
}

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const digits = (s: string) => s.replace(/\D/g, "");
const phoneOk = (s: string) => /^\+?[0-9 ()-]{7,20}$/.test(s) && digits(s).length >= 7;
const e164 = (s: string) => (s.startsWith("+") ? `+${digits(s)}` : digits(s).startsWith("00") ? `+${digits(s).slice(2)}` : `+${digits(s)}`);

// ── The tools ────────────────────────────────────────────────────────────────────────

async function bookAppointment(ctx: ToolContext, a: Record<string, any>): Promise<ToolOutcome> {
  const name = str(a.name, 100), date = str(a.date, 10), time = str(a.time, 5), service = str(a.service, 120), notes = str(a.notes, 500);
  const phone = ctx.contactPhone || str(a.phone, 30);
  const email = str(a.email, 200).toLowerCase();
  if (!name) return { ok: false, message: "Ask for their name first." };
  if (!phone || !phoneOk(phone)) return { ok: false, message: "Ask for a phone number (with country code) first." };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, message: "That email address doesn't look right; ask again." };
  if (!DATE.test(date) || !TIME.test(time)) return { ok: false, message: "Use the date as YYYY-MM-DD and the time as HH:MM." };
  const duration = 30;
  const to = e164(phone);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [ctx.userId]);
    if (ctx.conversationId) {
      const { rows } = await client.query(`SELECT count(*)::int AS n FROM appointments WHERE user_id = $1 AND metadata->>'conversationId' = $2`, [ctx.userId, ctx.conversationId]);
      if (rows[0].n >= 3) {
        await client.query("ROLLBACK");
        return { ok: false, message: "This conversation already booked 3 appointments; a team member will help with more." };
      }
    }
    // Checked inside the lock: two people can't take the same time. (Loaded lazily: scheduling → integrations →
    // holiday homes → the chat engine, which imports this file.)
    const { checkSlot } = await import("../scheduling/availability");
    const slot = await checkSlot(ctx.userId, { date, time, durationMin: duration, phone: to });
    if (!slot.ok) {
      await client.query("ROLLBACK");
      return { ok: false, message: slot.message, data: { freeTimes: slot.alternatives } };
    }
    const id = `appt_${crypto.randomUUID()}`;
    await client.query(
      `INSERT INTO appointments (id, user_id, contact_name, contact_phone, contact_email, appointment_date, appointment_time, duration, service_name, notes, status, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'scheduled', $11::jsonb)`,
      [id, ctx.userId, name, to, email || null, date, time, duration, service || null, notes || null,
        JSON.stringify({ source: ctx.channel === "voice" ? "voice_agent" : "chat", channel: ctx.channel, agentId: ctx.agentId, conversationId: ctx.conversationId })]);
    await client.query("COMMIT");
    return { ok: true, message: `Booked ${service || "the appointment"} for ${name} on ${date} at ${time}. A confirmation will follow.`, data: { appointmentId: id, date, time } };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** The lead source (CRM channel) of each chat channel; the others (email, voice) keep the chat source as before. */
const LEAD_SOURCE_OF_CHANNEL: Partial<Record<ToolContext["channel"], "chat" | "whatsapp" | "sms" | "messenger">> = {
  web_chat: "chat", whatsapp: "whatsapp", sms: "sms", messenger: "messenger", instagram: "messenger",
};

async function createLead(ctx: ToolContext, a: Record<string, any>): Promise<ToolOutcome> {
  const [{ builtInSource }, { ingestLead }] = await Promise.all([import("../inbound/sources"), import("../inbound/intake")]);
  const phone = ctx.contactPhone || str(a.phone, 30);
  const email = str(a.email, 200);
  if (!phone && !email) return { ok: false, message: "Ask for a phone number or an email first." };
  // The lead is labelled by the channel the person wrote on (WhatsApp, SMS, Messenger / Instagram, website chat).
  const source = await builtInSource(ctx.userId, LEAD_SOURCE_OF_CHANNEL[ctx.channel] ?? "chat");
  const raw = {
    name: str(a.name, 100), phone, email, company: str(a.company, 200), message: str(a.message, 2000), product: str(a.interest, 100),
    budget: str(a.budget, 40), channel: ctx.channel,
  };
  // On Messenger / Instagram (and a website chat already linked to someone) the conversation has a contact without
  // this phone / email: it goes on that contact first, so the lead is that person's, not a new separate contact.
  await addToConversationContact(ctx, { phone: ctx.contactPhone ? null : phone, email });
  // One lead per conversation: later calls update it (and phone / email dedupe still applies).
  const r = await ingestLead(ctx.userId, source, raw, {
    conversationId: ctx.conversationId, ...(ctx.conversationId ? { externalRef: `chat_conversation:${ctx.conversationId}` } : {}),
  });
  // CHT-07: the conversation now belongs to that person (it feeds their memory; a website chat never reads it).
  if (ctx.conversationId && r.contactId) {
    await utcQuery(pool, `UPDATE conversations SET global_contact_id = $3, updated_at = now() WHERE id = $1 AND user_id = $2 AND global_contact_id IS NULL`,
      [ctx.conversationId, ctx.userId, r.contactId]);
  }
  return { ok: true, message: r.created ? "Saved their details; the team will follow up." : "Updated their details.", data: { leadId: r.leadId, created: r.created } };
}

/** The phone / email a person gave in a chat, on the contact the conversation already belongs to (if any). */
async function addToConversationContact(ctx: ToolContext, given: { phone: string | null; email: string | null }) {
  if (!ctx.conversationId || (!given.phone && !given.email)) return;
  const { rows } = await utcQuery(pool, `SELECT global_contact_id FROM conversations WHERE id = $1 AND user_id = $2`, [ctx.conversationId, ctx.userId]);
  const contactId: string | null = rows[0]?.global_contact_id ?? null;
  if (!contactId) return;
  const { addIdentity, GlobalContactError } = await import("../services/global-contacts");
  for (const [type, value] of [["phone", given.phone], ["email", given.email]] as const) {
    if (!value) continue;
    // Already on this contact, or someone else's (left to the lead's phone / email matching, as before): not an error.
    await addIdentity(ctx.userId, contactId, { type, value }, ctx.channel).catch((e) => {
      if (!(e instanceof GlobalContactError)) throw e;
    });
  }
}

async function lookupBooking(ctx: ToolContext, a: Record<string, any>): Promise<ToolOutcome> {
  const verified = ctx.contactPhone ? e164(ctx.contactPhone) : null;
  const phone = verified ?? (str(a.phone, 30) ? e164(str(a.phone, 30)) : null);
  const email = str(a.email, 200).toLowerCase() || null;
  const date = str(a.date, 10);
  if (!verified) {
    // Website: the person proves it is theirs with a contact detail AND the date.
    if (!phone && !email) return { ok: false, message: "Ask for the phone number or email the booking was made with." };
    if (!DATE.test(date)) return { ok: false, message: "Ask for the date of the booking (YYYY-MM-DD) to find it." };
  }
  const key = phone ? digits(phone).slice(-9) : null;
  const { rows: appts } = await utcQuery(pool,
    `SELECT appointment_date, left(appointment_time::text, 5) AS time, service_name, status FROM appointments
     WHERE user_id = $1 AND (($2::text IS NOT NULL AND right(regexp_replace(contact_phone, '\\D', '', 'g'), 9) = $2::text) OR ($3::text IS NOT NULL AND lower(contact_email) = $3::text))
       AND ($4::date IS NULL OR appointment_date = $4::date) AND appointment_date >= (now() AT TIME ZONE 'UTC')::date - 1
     ORDER BY appointment_date, appointment_time LIMIT 5`, [ctx.userId, key, email, verified ? null : date]);
  const { rows: stays } = await utcQuery(pool,
    `SELECT r.check_in, r.check_out, r.status, p.name AS property FROM reservations r JOIN properties p ON p.id = r.property_id
     WHERE r.user_id = $1 AND r.cancelled_at IS NULL
       AND (($2::text IS NOT NULL AND right(regexp_replace(coalesce(r.guest_phone, ''), '\\D', '', 'g'), 9) = $2::text) OR ($3::text IS NOT NULL AND lower(r.guest_email) = $3::text))
       AND ($4::date IS NULL OR $4::date BETWEEN r.check_in AND r.check_out) AND r.check_out >= (now() AT TIME ZONE 'UTC')::date - 1
     ORDER BY r.check_in LIMIT 3`, [ctx.userId, key, email, verified ? null : date]).catch(() => ({ rows: [] as any[] }));
  if (!appts.length && !stays.length) return { ok: true, message: "No upcoming booking was found with those details.", data: { found: 0 } };
  const lines = [
    ...appts.map((r) => `Appointment${r.service_name ? ` (${r.service_name})` : ""} on ${r.appointment_date} at ${r.time} — ${String(r.status).replace("_", " ")}`),
    ...stays.map((r) => `Stay at ${r.property}: ${r.check_in} to ${r.check_out} — ${r.status}`),
  ];
  return { ok: true, message: lines.join("\n"), data: { found: lines.length } };
}

async function reportIssue(ctx: ToolContext, a: Record<string, any>): Promise<ToolOutcome> {
  const description = str(a.description, 2000);
  if (description.length < 5) return { ok: false, message: "Ask what the problem is first." };
  const phone = ctx.contactPhone ? e164(ctx.contactPhone) : str(a.phone, 30) ? e164(str(a.phone, 30)) : null;
  const email = str(a.email, 200).toLowerCase() || null;
  if (ctx.conversationId) {
    const { rows } = await utcQuery(pool,
      `SELECT count(*)::int AS n FROM maintenance_tickets WHERE conversation_id = $1 AND created_at > (now() AT TIME ZONE 'UTC') - interval '1 day'`, [ctx.conversationId]);
    if (rows[0].n >= 3) return { ok: false, message: "Several issues were already reported here today; a team member will follow up." };
  }
  // A current stay of this guest → a ticket on that property (HHO); otherwise the team is alerted.
  const key = phone ? digits(phone).slice(-9) : null;
  const { rows: stay } = key || email ? await utcQuery(pool,
    `SELECT r.id, r.property_id, r.guest_contact_id FROM reservations r
     WHERE r.user_id = $1 AND r.cancelled_at IS NULL AND (now() AT TIME ZONE 'UTC')::date BETWEEN r.check_in - 1 AND r.check_out
       AND (($2::text IS NOT NULL AND right(regexp_replace(coalesce(r.guest_phone, ''), '\\D', '', 'g'), 9) = $2::text) OR ($3::text IS NOT NULL AND lower(r.guest_email) = $3::text))
     ORDER BY r.check_in DESC LIMIT 1`, [ctx.userId, key, email]).catch(() => ({ rows: [] as any[] })) : { rows: [] as any[] };
  if (stay[0]) {
    const [{ classifyIssue, CATEGORY_LABEL }, { createTicket }] = await Promise.all([
      import("../holiday-homes/issues/classify"), import("../holiday-homes/maintenance/tickets"),
    ]);
    const c = classifyIssue(description);
    const category = c.isIssue ? c.category : "other";
    const urgency = c.isIssue ? c.urgency : "can_wait";
    const t = await createTicket(ctx.userId, {
      propertyId: stay[0].property_id, reservationId: stay[0].id, conversationId: ctx.conversationId, guestContactId: stay[0].guest_contact_id ?? null,
      category, urgency, safetyFlags: c.isIssue ? c.safetyFlags : [], title: `${CATEGORY_LABEL[category]} problem (reported in chat)`,
      description, source: "ai", status: "triaged",
    }, { type: "ai" });
    await NotificationService.create({
      userId: ctx.userId, type: "maintenance_ticket", priority: urgency === "emergency" ? 10 : 1, title: `New ticket #${t.number}: ${CATEGORY_LABEL[category]} problem`,
      message: description.slice(0, 300), link: `/app/maintenance/${t.id}`,
    }).catch(() => {});
    return { ok: true, message: `Reported to the team as ticket #${t.number}${urgency === "emergency" ? " (urgent)" : ""}. They'll keep the guest updated.`, data: { ticketId: t.id } };
  }
  await NotificationService.create({
    userId: ctx.userId, type: "lead_alert", priority: 1, title: `Issue reported in ${ctx.channel === "web_chat" ? "website chat" : ctx.channel}`.slice(0, 200),
    message: [description.slice(0, 600), phone, email].filter(Boolean).join("\n"), link: ctx.conversationId ? `/app/inbox?c=${ctx.conversationId}` : "/app/inbox",
  }).catch(() => {});
  return { ok: true, message: "Passed to the team; they'll get back to them.", data: { ticketId: null } };
}

async function handover(ctx: ToolContext, a: Record<string, any>): Promise<ToolOutcome> {
  if (!ctx.conversationId) return { ok: false, message: "A team member can't take over this conversation here." };
  const { startHandover } = await import("../handover/service");
  await startHandover({ userId: ctx.userId, conversationId: ctx.conversationId, reason: "human_request", detail: str(a.reason, 300) || "Asked by the AI" });
  return { ok: true, message: "A team member will reply in this conversation." };
}

const TOOLS: ToolDef[] = [
  {
    name: "check_availability", action: null, readOnly: true, with: "book_appointment",
    description: "Free appointment times. Call before offering or booking a time. Only offer times returned here.",
    parameters: { type: "object", properties: { date: { type: "string", description: "YYYY-MM-DD; leave out for the next days with free times" }, duration: { type: "number", description: "minutes (default 30)" } } },
    run: async (ctx, a) => {
      const { availabilityForAgent } = await import("../scheduling/availability");
      const r: any = await availabilityForAgent(ctx.userId, a, { phone: ctx.contactPhone ?? null });
      return { ok: true, message: r.message, data: r };
    },
    summary: (a) => `Checked free times${a.date ? ` on ${a.date}` : ""}`,
  },
  {
    name: "book_appointment", action: "agent.book_appointment",
    description: "Book an appointment at a free time, once the person confirmed the time and gave their name and phone number.",
    parameters: {
      type: "object", required: ["name", "date", "time"],
      properties: {
        name: { type: "string" }, phone: { type: "string", description: "with country code" }, email: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" }, time: { type: "string", description: "HH:MM (24h)" },
        service: { type: "string", description: "what the appointment is for" }, notes: { type: "string" },
      },
    },
    run: bookAppointment,
    summary: (a) => `Book ${str(a.service, 60) || "an appointment"} for ${str(a.name, 60) || "?"} on ${str(a.date, 10)} at ${str(a.time, 5)}`,
  },
  {
    name: "create_or_update_lead", action: "agent.create_lead",
    description: "Save the person as a lead once they shared a phone number or email and what they are interested in. Call again to add details.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" }, phone: { type: "string" }, email: { type: "string" }, company: { type: "string" },
        interest: { type: "string", description: "the product / service they want" }, budget: { type: "string" }, message: { type: "string", description: "a short summary of what they need" },
      },
    },
    run: createLead,
    summary: (a) => `Save lead ${[str(a.name, 60), str(a.phone, 30), str(a.email, 60)].filter(Boolean).join(", ") || ""}`.trim(),
  },
  {
    name: "lookup_booking", action: "agent.lookup_booking", readOnly: true,
    description: "Find the person's own upcoming appointment or stay. On the website, ask for the phone or email used AND the date of the booking.",
    parameters: { type: "object", properties: { phone: { type: "string" }, email: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD of the booking" } } },
    run: lookupBooking,
    summary: (a) => `Look up a booking${a.date ? ` on ${str(a.date, 10)}` : ""}`,
  },
  {
    name: "report_issue", action: "agent.report_issue",
    description: "Report a problem (e.g. something broken at the property) to the team. Describe it clearly.",
    parameters: { type: "object", required: ["description"], properties: { description: { type: "string" }, phone: { type: "string" }, email: { type: "string" } } },
    run: reportIssue,
    summary: (a) => `Report an issue: ${str(a.description, 80)}`,
  },
  {
    name: "handover_to_human", action: "agent.handover",
    description: "Pass the conversation to a team member when the person asks for one or you can't help.",
    parameters: { type: "object", properties: { reason: { type: "string" } } },
    run: handover,
    summary: (a) => `Hand over to the team${a.reason ? `: ${str(a.reason, 80)}` : ""}`,
  },
];

const BY_NAME = new Map(TOOLS.map((t) => [t.name, t]));

/** The OpenAI tool definitions a chatbot gets now: switched on in its settings, and not forbidden by the rules. */
export async function toolsFor(ctx: ToolContext, enabled: string[]): Promise<Array<{ type: "function"; function: { name: string; description: string; parameters: unknown } }>> {
  const on = new Set(enabled.filter((n) => (CHAT_TOOL_NAMES as readonly string[]).includes(n)));
  const out = [];
  for (const t of TOOLS) {
    if (!on.has(t.with ?? t.name)) continue;
    if (t.name === "handover_to_human" && !ctx.conversationId) continue;
    if (t.action) {
      const ev = await checkAction({ userId: ctx.userId, actionKey: t.action, agentId: ctx.agentId });
      if (ev.decision === "deny" || (ev.decision !== "allow" && t.readOnly)) continue;
    }
    out.push({ type: "function" as const, function: { name: t.name, description: t.description, parameters: t.parameters } });
  }
  return out;
}

/** Logs a tool call in the conversation (a tool note in the Inbox; never sent to the person or the AI). */
async function logCall(ctx: ToolContext, name: string, summary: string, outcome: ToolOutcome | { pending: true; message: string }) {
  if (!ctx.conversationId) return;
  const status = "pending" in outcome ? "pending_approval" : outcome.ok ? "done" : "not_done";
  const body = `${summary} — ${"pending" in outcome ? "waiting for approval" : outcome.ok ? "done" : `not done: ${outcome.message}`}`.slice(0, 1000);
  await utcQuery(pool,
    `SELECT conv_add_message($1, $2, 'internal', 'system', NULL, 'tool', $3, '[]'::jsonb, NULL, NULL, NULL, NULL, NULL, $4::jsonb, 'tool_call', $5, NULL)`,
    [ctx.conversationId, ctx.userId, body, JSON.stringify({ tool: name, status, channel: ctx.channel, agentId: ctx.agentId, data: "data" in outcome ? outcome.data ?? null : null }), crypto.randomUUID()],
  ).catch((e) => console.warn("[Chat tools] call not logged:", e?.message ?? e));
}

/** Runs one tool call from the model: permission → run (or ask for approval) → log. Returns what the model is told. */
export async function runTool(ctx: ToolContext, name: string, rawArgs: string): Promise<string> {
  const t = BY_NAME.get(name as ChatToolName);
  if (!t) return JSON.stringify({ ok: false, message: "Unknown tool" });
  let args: Record<string, any>;
  try {
    args = rawArgs ? JSON.parse(rawArgs) : {};
    if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("not an object");
  } catch {
    return JSON.stringify({ ok: false, message: "The tool arguments were not valid JSON." });
  }
  const summary = t.summary(args);
  try {
    if (t.action) {
      // AGT-03: the agent's permission (off / needs approval / autonomous, daily limit), read now.
      const gate = await gateAgentAction({
        userId: ctx.userId, agentId: ctx.agentId, actionKey: t.action, title: summary, channel: ctx.channel,
        payload: { tool: t.name, args, ctx }, entity: ctx.conversationId ? { type: "conversation", id: ctx.conversationId } : null,
      });
      if (!gate.allowed && gate.outcome !== "approval") {
        const out = { ok: false, message: gate.message };
        await logCall(ctx, t.name, summary, out);
        return JSON.stringify(out);
      }
      if (!gate.allowed) {
        const message = "Sent to the team to confirm. Tell the person it will be confirmed shortly.";
        await logCall(ctx, t.name, summary, { pending: true, message });
        return JSON.stringify({ ok: true, pending: true, message });
      }
    }
    const out = await t.run(ctx, args);
    if (t.action) await logCall(ctx, t.name, summary, out); // reads without an action (availability) are not logged
    return JSON.stringify(out);
  } catch (e: any) {
    console.error(`[Chat tools] ${name} failed:`, e?.message ?? e);
    const out = { ok: false, message: "That didn't work just now; a team member will follow up." };
    await logCall(ctx, t.name, summary, out);
    return JSON.stringify(out);
  }
}

/**
 * Voice agents: the same approval rule as chat before their own booking runs. null = go ahead; otherwise what to
 * tell the caller (not allowed, or sent to a person to approve — the booking then runs when approved).
 */
export async function voiceBookingGate(userId: string, agentId: string, b: { name: string; phone: string; date: string; time: string; service?: string | null; notes?: string | null }) {
  const args = { name: b.name, phone: b.phone, date: b.date, time: b.time.slice(0, 5), service: b.service ?? "", notes: b.notes ?? "" };
  const ctx: ToolContext = { userId, agentId, channel: "voice", conversationId: null, contactPhone: b.phone };
  const gate = await gateAgentAction({
    userId, agentId, actionKey: "agent.book_appointment", title: BY_NAME.get("book_appointment")!.summary(args), channel: "voice",
    payload: { tool: "book_appointment", args, ctx },
  });
  if (gate.allowed) return null;
  if (gate.outcome === "approval") return { success: true, pending: true, message: `I've passed your request for ${args.date} at ${args.time} to the team. They'll confirm it shortly.` };
  return { success: false, message: "I can't book that on this call. A team member will contact you to arrange it." };
}

/** Approved tool requests run here (PLT-07 executor), with what was asked; the result is logged in the conversation. */
let registered = false;
export function registerToolExecutor() {
  if (registered) return;
  registered = true;
  registerExecutor((key) => key.startsWith("agent."), async (request) => {
    const p = request.payload as { tool?: string; args?: Record<string, any>; ctx?: ToolContext; kind?: string; toolName?: string };
    // AGT-03: an in-call action can't run after the call — approving it means "a team member follows up".
    if (p.kind === "voice_follow_up") return { ok: true, result: { followUp: true, note: `Approved: follow up with the caller (${String(p.toolName ?? "action").replace(/_/g, " ")})` } };
    const t = p.tool ? BY_NAME.get(p.tool as ChatToolName) : undefined;
    if (!t || !p.ctx || p.ctx.userId !== request.userId) return { ok: false, error: "Nothing to run" };
    const out = await t.run(p.ctx, p.args ?? {});
    await logCall(p.ctx, t.name, `${t.summary(p.args ?? {})} (approved)`, out);
    return out.ok ? { ok: true, result: out } : { ok: false, error: out.message };
  });
}
