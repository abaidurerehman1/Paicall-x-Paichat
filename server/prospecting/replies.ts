/**
 * PRO-07: replies from prospects. CMP-05 links and classifies every reply to a campaign (interested, question, not
 * now, not interested, unsubscribe, wrong person); for a contacted prospect this then:
 *   - updates the prospect: Interested, Lost (not interested / wrong person), Opted out (unsubscribe, honoured forever),
 *     and records the reply in its history;
 *   - picks a meeting: when the person answers an offer with one of the times ("2", "Tuesday 10am"), it is booked
 *     (checked against the calendar again, then on the staff calendar via INB-10) and confirmed in the same thread;
 *   - interested: answers at once with free meeting times (INB-10 availability, the staff member's calendar);
 *   - question: answers from the knowledge base (only what it says; no answer when it has nothing relevant), with
 *     meeting times — at once, after a person approves it (PLT-07, "Answer a prospect's reply"), or not at all;
 *   - hot replies (interested, question) and bookings notify the owner.
 * The workspace's policy (Prospecting → Reply handling) controls all of it. Runs in the reply job, so an interested
 * reply is answered within seconds (REPLY_JOB_MS, default 5 s).
 */
import crypto from "crypto";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOrCreateWorkspace } from "../services/workspace";
import { NotificationService } from "../services/notification-service";
import {
  chooseSlots, confirmText, DEFAULT_PROSPECT_REPLY_POLICY, HOT_INTENTS, normalizeProspectReplyPolicy, offerText, pickSlot, statusForIntent,
  type ProspectReplyPolicy, type Slot,
} from "@shared/prospect-replies";
import { addEvent } from "./records";
import { aiJson } from "./ai";
import { replySubject } from "@shared/mail";

export const ANSWER_ACTION = "prospect.reply";

export async function getReplyPolicy(userId: string): Promise<ProspectReplyPolicy> {
  const { rows } = await utcQuery(pool, `SELECT prospect_reply_policy FROM workspaces WHERE user_id = $1`, [userId]);
  return normalizeProspectReplyPolicy(rows[0]?.prospect_reply_policy ?? {}, DEFAULT_PROSPECT_REPLY_POLICY);
}

export async function saveReplyPolicy(userId: string, raw: unknown) {
  const p = normalizeProspectReplyPolicy(raw, await getReplyPolicy(userId));
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET prospect_reply_policy = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(p)]);
  return p;
}

interface Ctx {
  userId: string; prospect: { id: string; status: string; display_name: string; fields: Record<string, string>; search_id: string | null };
  contact: { id: string; first_name: string | null; display_name: string | null; primary_email: string | null; primary_phone: string | null; timezone: string | null };
  channel: string; conversationId: string | null; text: string; replyId: string; /** The subject an email answer goes out with ("Re: …"). */ subject: string;
}

const link = (c: Ctx) => (c.prospect.search_id ? `/app/prospecting/searches/${c.prospect.search_id}?prospect=${c.prospect.id}` : "/app/prospecting?tab=prospects");

async function notify(c: Ctx, title: string, message: string, priority = 1) {
  await NotificationService.create({ userId: c.userId, type: "prospect_reply", priority, title: title.slice(0, 200), message: message.slice(0, 500), link: link(c) })
    .catch((e: any) => console.warn("[Prospect replies] notification failed:", e?.message ?? e));
}

/** Sends an answer on the reply's channel (a reply the person asked for: transactional). */
async function send(c: Ctx, text: string, purpose: string): Promise<{ ok: boolean; detail: string }> {
  const meta = { source: "prospect_reply", purpose, prospectId: c.prospect.id, campaignReplyId: c.replyId };
  if (c.channel === "email") {
    if (!c.contact.primary_email) return { ok: false, detail: "No email address" };
    const { sendEmailTo } = await import("../outreach/channels");
    const html = `<div style="font-family:Arial,sans-serif;line-height:1.5">${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</div>`;
    const r = await sendEmailTo(c.userId, {
      to: c.contact.primary_email, subject: c.subject, html, text,
      category: "transactional", reference: `prospect-reply:${c.replyId}`, providerRef: `prospect-reply:${c.replyId}:${purpose}`, metadata: meta,
    });
    return { ok: r.status === "sent", detail: r.detail };
  }
  if (c.channel === "sms") {
    if (!c.contact.primary_phone) return { ok: false, detail: "No phone number" };
    const { sendSmsTo } = await import("../outreach/channels");
    const r = await sendSmsTo(c.userId, { to: c.contact.primary_phone, body: text.slice(0, 1500), fromPhoneNumberId: null, category: "transactional", metadata: meta });
    return { ok: r.status === "sent", detail: r.detail };
  }
  // WhatsApp and others: in the conversation (the person just wrote, so a free-text answer is allowed).
  if (!c.conversationId) return { ok: false, detail: "No conversation to answer in" };
  try {
    const { reply } = await import("../inbox/service");
    await reply(c.userId, c.conversationId, { type: "user", id: c.userId, name: "AI assistant" } as any, { text: text.slice(0, 4000) });
    return { ok: true, detail: `Sent by ${c.channel}` };
  } catch (e: any) {
    return { ok: false, detail: String(e?.message ?? e) };
  }
}

// ── Meetings ─────────────────────────────────────────────────────────────────────────

async function freeSlots(c: Ctx, policy: ProspectReplyPolicy): Promise<Slot[]> {
  const { nextAvailable } = await import("../scheduling/availability");
  const days = await nextAvailable(c.userId, null, policy.meetingMinutes, { globalContactId: c.contact.id, phone: c.contact.primary_phone ?? undefined } as any, 5);
  // Not within the next 2 hours (time to prepare).
  const soon = new Date(Date.now() + 2 * 3600_000);
  const { zoneOf } = await import("../scheduling/calendar");
  const zone = await zoneOf(c.userId);
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(soon);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return chooseSlots(days.filter((d) => d.slots.length), 3, { date: `${g("year")}-${g("month")}-${g("day")}`, time: `${g("hour")}:${g("minute")}` });
}

async function offerMeeting(c: Ctx, policy: ProspectReplyPolicy, intro?: string): Promise<string> {
  const slots = await freeSlots(c, policy);
  const { businessName } = await import("../bulk-email/send");
  if (!slots.length) {
    if (intro) { await send(c, `Hi ${c.contact.first_name || "there"},\n\n${intro}`, "answer"); }
    await notify(c, `${c.prospect.display_name}: no free meeting times`, "They are interested but the calendar has no free times in the next days: contact them yourself.");
    return "No free times to offer (owner told)";
  }
  const text = offerText({ firstName: c.contact.first_name, slots, minutes: policy.meetingMinutes, title: policy.meetingTitle, business: await businessName(c.userId), intro });
  const sent = await send(c, text, "offer");
  if (!sent.ok) return `Meeting times not sent: ${sent.detail}`;
  await utcQuery(pool, `UPDATE prospect_meeting_offers SET status = 'expired' WHERE user_id = $1 AND contact_id = $2 AND status = 'open'`, [c.userId, c.contact.id]);
  await utcQuery(pool,
    `INSERT INTO prospect_meeting_offers (user_id, prospect_id, contact_id, conversation_id, channel, slots, duration_min, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now() + interval '7 days')`,
    [c.userId, c.prospect.id, c.contact.id, c.conversationId, c.channel, JSON.stringify(slots), policy.meetingMinutes]);
  await addEvent(pool, c.userId, c.prospect.id, "meeting_offered", { slots: slots.map((s) => s.label), channel: c.channel });
  return `Offered ${slots.length} meeting times`;
}

/** Books the picked time (checked again inside a lock; the calendar job puts it on the staff calendar). */
async function book(c: Ctx, offer: any, slot: Slot, policy: ProspectReplyPolicy): Promise<string> {
  const { checkSlot } = await import("../scheduling/availability");
  const client = await pool.connect();
  let appointmentId: string | null = null;
  try {
    await client.query("BEGIN");
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [c.userId]);
    const ok = await checkSlot(c.userId, { date: slot.date, time: slot.time, durationMin: offer.duration_min, globalContactId: c.contact.id, phone: c.contact.primary_phone ?? undefined } as any);
    if (!ok.ok) {
      await client.query("ROLLBACK");
      await offerMeeting(c, policy, `${slot.label} was just taken, sorry.`);
      return `${slot.label} no longer free: new times offered`;
    }
    appointmentId = `appt_${crypto.randomUUID()}`;
    await client.query(
      `INSERT INTO appointments (id, user_id, contact_name, contact_phone, contact_email, appointment_date, appointment_time, duration, service_name, notes, status, metadata, global_contact_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'scheduled', $11::jsonb, $12)`,
      [appointmentId, c.userId, c.contact.display_name || c.prospect.display_name, c.contact.primary_phone ?? "", c.contact.primary_email, slot.date, slot.time,
        offer.duration_min, policy.meetingTitle, `Booked from a prospect's reply (${c.channel})`,
        JSON.stringify({ source: "prospect_reply", prospectId: c.prospect.id, conversationId: c.conversationId, channel: c.channel }), c.contact.id]);
    await client.query(`UPDATE prospect_meeting_offers SET status = 'booked', appointment_id = $2 WHERE id = $1`, [offer.id, appointmentId]);
    await client.query(`UPDATE appointments SET manage_token = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '') WHERE id = $1`, [appointmentId]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  const { rows } = await utcQuery(pool, `SELECT manage_token FROM appointments WHERE id = $1`, [appointmentId]);
  const [{ manageLink }, { businessName }] = await Promise.all([import("../scheduling/jobs"), import("../bulk-email/send")]);
  await send(c, confirmText({ firstName: c.contact.first_name, slot, minutes: offer.duration_min, title: policy.meetingTitle, business: await businessName(c.userId), manageUrl: rows[0]?.manage_token ? manageLink(rows[0].manage_token) : null }), "confirm");
  await utcQuery(pool, `UPDATE prospects SET status = 'meeting_booked', status_changed_at = now(), updated_at = now() WHERE id = $1 AND status <> 'opted_out'`, [c.prospect.id]);
  await addEvent(pool, c.userId, c.prospect.id, "meeting_booked", { appointmentId, when: slot.label });
  await notify(c, `${c.prospect.display_name} booked a meeting`, `${policy.meetingTitle}, ${slot.label}. It is on the calendar.`, 2);
  return `Booked ${slot.label}`;
}

// ── Answers from the knowledge base ──────────────────────────────────────────────────

/** An answer grounded in the knowledge base, or null when it has nothing that answers the question. */
export async function answerFromKnowledge(userId: string, question: string, firstName: string | null): Promise<string | null> {
  const { searchChunks } = await import("../modules/chat/chat-engine");
  // The whole knowledge base of the workspace (ready items only).
  const { rows: kb } = await utcQuery(pool, `SELECT id FROM chat_knowledge_base WHERE user_id = $1 AND status = 'ready'`, [userId]);
  if (!kb.length) return null;
  let chunks: Array<{ content: string }> = await searchChunks({ userId, queryText: question.slice(0, 1000), knowledgeIds: kb.map((k: any) => k.id), limit: 6 }).catch(() => []);
  if (!chunks.length) {
    // Without embeddings the shared search needs every word; here any of the question's words is enough (ranked).
    const { rows } = await utcQuery(pool,
      `SELECT kc.content FROM chat_knowledge_chunks kc JOIN chat_knowledge_base kb ON kb.id = kc.knowledge_id
       WHERE kc.user_id = $1 AND kb.status = 'ready' AND numnode(plainto_tsquery('english', $2)) > 0
         AND to_tsvector('english', kc.content) @@ to_tsquery('english', replace(plainto_tsquery('english', $2)::text, '&', '|'))
       ORDER BY ts_rank(to_tsvector('english', kc.content), to_tsquery('english', replace(plainto_tsquery('english', $2)::text, '&', '|'))) DESC LIMIT 6`,
      [userId, question.slice(0, 500)]);
    chunks = rows;
  }
  if (!chunks.length) return null;
  try {
    const j = await aiJson(
      `You answer a prospect's question for a business, using ONLY the knowledge below. If the knowledge does not answer it, return {"answer": null}.`
      + ` Otherwise return {"answer": "..."}: 2-5 short sentences, friendly and plain, no greeting or signature, no prices or promises that are not in the knowledge.`,
      { question: question.slice(0, 2000), knowledge: chunks.map((k) => String(k.content).slice(0, 1500)) },
      { model: process.env.PROSPECT_REPLY_MODEL || "gpt-4o-mini", maxTokens: 350, temperature: 0.2, timeoutMs: 30_000 });
    const answer = typeof j.answer === "string" ? j.answer.trim().slice(0, 1500) : "";
    return answer || null;
  } catch {
    return null;
  }
}

/**
 * The subject of an email answer, so it stays in the same thread: "Re: " + the person's own reply's subject (e.g.
 * "Re: Transform Your Hotel Operations"), else our last email's, else "Re: your message".
 */
export async function answerSubject(userId: string, contactId: string, replyMessageId: string): Promise<string> {
  const { rows } = await utcQuery(pool,
    `SELECT coalesce(
       (SELECT metadata ->> 'subject' FROM conversation_messages WHERE id = $3 AND user_id = $1),
       (SELECT o.metadata ->> 'subject' FROM conversation_messages o JOIN conversations c ON c.id = o.conversation_id
         WHERE c.user_id = $1 AND c.global_contact_id = $2 AND o.direction = 'outbound' AND o.metadata ? 'subject'
         ORDER BY o.occurred_at DESC LIMIT 1)) AS subject`, [userId, contactId, replyMessageId]);
  return replySubject(rows[0]?.subject);
}

// ── Entry (from the CMP-05 reply job) ────────────────────────────────────────────────

export async function onProspectReply(r: { id: string; user_id: string; global_contact_id: string | null; conversation_id: string | null; channel: string; message_id: string }, intent: string, text: string): Promise<string[]> {
  if (!r.global_contact_id) return [];
  const { rows } = await utcQuery(pool,
    `SELECT p.id, p.status, p.display_name, p.fields,
            (SELECT m.search_id FROM prospect_search_members m WHERE m.prospect_id = p.id ORDER BY m.added_at LIMIT 1) AS search_id
     FROM prospects p WHERE p.user_id = $1 AND p.contact_id = $2 AND p.status <> 'opted_out' ORDER BY p.status_changed_at DESC NULLS LAST LIMIT 1`,
    [r.user_id, r.global_contact_id]);
  const prospect = rows[0];
  if (!prospect) return [];
  const { rows: cr } = await utcQuery(pool,
    `SELECT id, first_name, display_name, primary_email, primary_phone, timezone FROM global_contacts WHERE id = $1`, [r.global_contact_id]);
  const c: Ctx = {
    userId: r.user_id, prospect, contact: cr[0], channel: r.channel, conversationId: r.conversation_id, text, replyId: r.id,
    subject: await answerSubject(r.user_id, r.global_contact_id, r.message_id),
  };
  const policy = await getReplyPolicy(r.user_id);
  const done: string[] = [];

  await addEvent(pool, r.user_id, prospect.id, "reply_classified", { intent, body: text.slice(0, 300) });
  const status = statusForIntent(intent);
  if (status && !(status === "interested" && ["meeting_booked", "won"].includes(prospect.status))) {
    await utcQuery(pool, `UPDATE prospects SET status = $2, status_changed_at = now(), updated_at = now() WHERE id = $1`, [prospect.id, status]);
    done.push(`Prospect: ${status === "lost" ? `Lost (${intent.replace("_", " ")})` : "Interested"}`);
  }
  if (intent === "unsubscribe") {
    // Suppressed forever from prospecting (CMP-05 already stopped that channel).
    const { suppress } = await import("./suppression");
    const ids = (["email", "phone"] as const).filter((k) => prospect.fields?.[k]).map((k) => ({ kind: k, value: prospect.fields[k] }));
    await suppress(r.user_id, ids, { source: "reply", reason: "Asked to be removed (reply)", keepRecords: true, prospectIds: [prospect.id] });
    done.push("Prospect opted out");
    return done;
  }
  if (!policy.enabled) {
    if (HOT_INTENTS.includes(intent)) await notify(c, `${prospect.display_name} replied (${intent})`, text);
    return done;
  }

  // The person picks one of the times we offered.
  const { rows: offers } = await utcQuery(pool,
    `SELECT * FROM prospect_meeting_offers WHERE user_id = $1 AND contact_id = $2 AND status = 'open' AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
    [r.user_id, r.global_contact_id]);
  if (offers[0] && policy.autoBook && ["interested", "question", "other", "not_now"].includes(intent)) {
    const i = pickSlot(text, offers[0].slots as Slot[]);
    if (i !== null) {
      done.push(await book(c, offers[0], (offers[0].slots as Slot[])[i], policy));
      return done;
    }
  }

  if (intent === "interested") {
    await notify(c, `Hot: ${prospect.display_name} is interested`, text, 2);
    done.push("Owner notified (hot)");
    if (policy.offerMeetings) done.push(await offerMeeting(c, policy));
  } else if (intent === "question") {
    // (The owner is told about questions by CMP-05's campaign reply alert.)
    if (policy.answerQuestions !== "off") {
      const answer = await answerFromKnowledge(r.user_id, text, c.contact.first_name);
      if (!answer) done.push("No answer in the knowledge base: left to you");
      else if (policy.answerQuestions === "approval") {
        const { guard } = await import("../approvals/service");
        const g = await guard({
          userId: r.user_id, actionKey: ANSWER_ACTION, actor: { type: "ai_agent", label: "Prospect replies" },
          title: `Answer ${prospect.display_name}'s question`, reason: `Q: ${text.slice(0, 300)}\nA: ${answer.slice(0, 600)}`,
          payload: { kind: "prospect_answer", replyId: r.id, answer, offer: policy.offerMeetings }, entity: { type: "prospect", id: prospect.id },
        });
        if (g.decision === "approved") done.push(await answerNow(c, policy, answer));
        else done.push(g.decision === "denied" ? "Answering is not allowed by the approval rules" : "Answer waiting for approval");
      } else done.push(await answerNow(c, policy, answer));
    }
  } else if (intent === "not_now") {
    done.push("Not now: kept as Replied");
  }
  return done;
}

async function answerNow(c: Ctx, policy: ProspectReplyPolicy, answer: string): Promise<string> {
  if (policy.offerMeetings) return `Answered from the knowledge base; ${(await offerMeeting(c, policy, answer)).toLowerCase()}`;
  const sent = await send(c, `Hi ${c.contact.first_name || "there"},\n\n${answer}`, "answer");
  if (sent.ok) await addEvent(pool, c.userId, c.prospect.id, "answered", { answer: answer.slice(0, 300) });
  return sent.ok ? "Answered from the knowledge base" : `Answer not sent: ${sent.detail}`;
}

let registered = false;
/** Registers the approval executor (an approved answer is sent then). */
export async function startProspectReplyHandling() {
  if (registered) return;
  registered = true;
  const { registerExecutor } = await import("../approvals/service");
  registerExecutor((key) => key === ANSWER_ACTION, async (req: any) => executeApprovedAnswer(req.payload ?? {}));
}

/** PLT-07: an approved answer is sent then. */
export async function executeApprovedAnswer(payload: { replyId?: string; answer?: string }) {
  if (!payload.replyId || !payload.answer) return { ok: false, error: "Nothing to send" };
  const { rows } = await utcQuery(pool,
    `SELECT r.*, m.body FROM campaign_replies r JOIN conversation_messages m ON m.id = r.message_id WHERE r.id = $1`, [payload.replyId]);
  const r = rows[0];
  if (!r?.global_contact_id) return { ok: false, error: "The reply is gone" };
  const { rows: p } = await utcQuery(pool,
    `SELECT p.id, p.status, p.display_name, p.fields, NULL AS search_id FROM prospects p WHERE p.user_id = $1 AND p.contact_id = $2 AND p.status <> 'opted_out' LIMIT 1`,
    [r.user_id, r.global_contact_id]);
  if (!p[0]) return { ok: false, error: "The prospect opted out or was removed" };
  const { rows: cr } = await utcQuery(pool, `SELECT id, first_name, display_name, primary_email, primary_phone, timezone FROM global_contacts WHERE id = $1`, [r.global_contact_id]);
  const c: Ctx = {
    userId: r.user_id, prospect: p[0], contact: cr[0], channel: r.channel, conversationId: r.conversation_id, text: r.body ?? "", replyId: r.id,
    subject: await answerSubject(r.user_id, r.global_contact_id, r.message_id),
  };
  const result = await answerNow(c, await getReplyPolicy(r.user_id), payload.answer);
  return { ok: true, result: { sent: result } };
}
