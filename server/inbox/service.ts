/**
 * CHT-05: what the unified inbox does on top of the conversation model (PLT-06).
 *
 *   reply()      answers on the channel the customer used (WhatsApp, SMS, email, website chat)
 *   addNote()    internal note with @mentions (never sent to the customer)
 *   snooze()     hide until a time; a new customer message wakes it (database trigger)
 *   panel()      the contact side panel: person, lead, bookings, open tasks, other conversations
 *   suggest()    an AI-drafted reply for staff to edit
 *   canned replies, people (who can be assigned or mentioned)
 *
 * Every outgoing message ends up in conversation_messages through the channel's own table or
 * recordMessage(), so the inbox, the contact history and the automations see it like any other.
 */
import { precheckRecipient } from "../messaging-compliance/precheck";
import { GuestMessageError, sendGuestMessage } from "../holiday-homes/guest-messages";
import crypto from "crypto";
import OpenAI from "openai";
import { createOpenAIClient } from "../utils/openai-client";
import { openAiKey } from "../services/platform-keys";
import { openSecret } from "../integrations/crypto";
import pg from "pg";
import { pool } from "../db";
import { emailService } from "../services/email-service";
import { button, getEmailBrand, heading, html, multiline, paragraph, renderEmail } from "../services/email-layout";
import { NotificationService } from "../services/notification-service";
import { recordMessage } from "../services/conversations";
import { importPlugin } from "../utils/plugin-import";

export class InboxError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export interface Actor { type: "user" | "team_member"; id: string; name: string }

const ID = /^[0-9a-f-]{36}$/i;
const utcTypes = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    oid === pg.types.builtins.TIMESTAMP
      ? (v: string) => new Date(`${v.replace(" ", "T")}Z`)
      : pg.types.getTypeParser(oid, format as "text")) as typeof pg.types.getTypeParser,
};
const query = (text: string, values?: unknown[]) => pool.query({ text, values, types: utcTypes });

async function loadConversation(userId: string, id: string) {
  if (!ID.test(id)) throw new InboxError(404, "Conversation not found");
  const { rows } = await pool.query(`SELECT * FROM conversations WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new InboxError(404, "Conversation not found");
  return rows[0];
}

/** Who is acting: the owner, or a team member of this account (name used in notes and replies). */
export async function resolveActor(userId: string, memberId: string | null | undefined): Promise<Actor> {
  if (memberId) {
    const { rows } = await pool.query(
      `SELECT tm.id, coalesce(nullif(btrim(concat_ws(' ', tm.first_name, tm.last_name)), ''), tm.email) AS name
       FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.id::text = $1 AND t.user_id = $2`,
      [memberId, userId],
    );
    if (rows[0]) return { type: "team_member", id: String(rows[0].id), name: rows[0].name };
  }
  const { rows } = await pool.query(`SELECT coalesce(name, email) AS name FROM users WHERE id = $1`, [userId]);
  return { type: "user", id: userId, name: rows[0]?.name ?? "Owner" };
}

/** The owner's id goes in sender_id (it auto-assigns the owner); a team member is recorded in metadata and assigned below. */
const senderIdOf = (actor: Actor, userId: string) => (actor.type === "user" ? userId : null);
const senderMeta = (actor: Actor) => ({ source: "inbox", senderName: actor.name, ...(actor.type === "team_member" ? { memberId: actor.id } : {}) });
/** Who sent a staff message (for channels that record it themselves, e.g. a mailbox draft sent with one click). */
export const senderInfo = (actor: Actor, userId: string) => ({ senderId: senderIdOf(actor, userId), metadata: senderMeta(actor) });

async function afterStaffMessage(userId: string, conv: any, actor: Actor) {
  await pool.query(
    `UPDATE conversations SET unread_count = 0,
       assignee_type = CASE WHEN $3 = 'team_member' AND (assignee_id IS NULL OR (assignee_type = 'user' AND $4::boolean)) THEN 'team_member' ELSE assignee_type END,
       assignee_id = CASE WHEN $3 = 'team_member' AND (assignee_id IS NULL OR (assignee_type = 'user' AND $4::boolean)) THEN $5 ELSE assignee_id END,
       updated_at = now()
     WHERE id = $1 AND user_id = $2`,
    // $4: the conversation was unassigned before this reply (the owner id may have just been filled in by the reply itself).
    [conv.id, userId, actor.type, conv.assignee_id == null, actor.id],
  );
}

// ── Reply on the customer's channel ──────────────────────────────────────────────────

export interface ReplyInput { text?: string; subject?: string; template?: { name: string; language?: string } }

export async function reply(userId: string, conversationId: string, actor: Actor, input: ReplyInput) {
  const conv = await loadConversation(userId, conversationId);
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text && !input.template) throw new InboxError(400, "Write a message");
  if (text.length > 4000) throw new InboxError(400, "Message is too long (max 4000 characters)");

  switch (conv.channel) {
    case "whatsapp": await replyWhatsApp(userId, conv, actor, text, input.template); break;
    case "sms": await replySms(userId, conv, actor, text); break;
    case "email": await replyEmail(userId, conv, actor, text, input.subject); break;
    case "web_chat": await replyWebChat(userId, conv, actor, text); break;
    case "pms": await replyGuest(userId, conv, actor, text); break;
    case "messenger":
    case "instagram": await replyDm(userId, conv, actor, text); break;
    case "call": throw new InboxError(400, "Calls cannot be answered with a message. Open the contact to call back.", "NOT_REPLYABLE");
    default: throw new InboxError(400, `Replies on ${conv.channel} are not available yet`, "NOT_REPLYABLE");
  }
  await afterStaffMessage(userId, conv, actor);
  return { ok: true };
}

async function replyWhatsApp(userId: string, conv: any, actor: Actor, text: string, template?: ReplyInput["template"]) {
  if (conv.source_type !== "messaging_conversation") throw new InboxError(400, "This WhatsApp thread cannot be answered from here");
  if (conv.contact_address) await assertReplyAllowed(userId, "whatsapp", conv.contact_address);
  let svc: any, store: any;
  try {
    ({ metaWhatsAppService: svc } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts"));
    ({ whatsAppConversationService: store } = await importPlugin("plugins/messaging/services/whatsapp-conversation.service.ts"));
  } catch {
    throw new InboxError(503, "WhatsApp is not installed");
  }
  const { rows } = await pool.query(`SELECT id, contact_phone FROM messaging_conversations WHERE id = $1::uuid AND user_id = $2`, [conv.source_id, userId]);
  if (!rows[0]) throw new InboxError(404, "WhatsApp thread not found");
  let sent: { messageId: string };
  try {
    sent = template
      ? await svc.sendTemplate(userId, rows[0].contact_phone, template.name, template.language || "en_US", [])
      : await svc.sendText(userId, rows[0].contact_phone, text);
  } catch (e: any) {
    // 131047: more than 24 h since the customer's last message; only templates may be sent.
    if (e?.code === 131047 || /24 ?hours|re-engagement/i.test(String(e?.message))) {
      throw new InboxError(409, "More than 24 hours since the customer's last message: WhatsApp only allows an approved template now.", "WHATSAPP_WINDOW_CLOSED");
    }
    if (e?.code === 470) throw new InboxError(409, "This contact opted out of WhatsApp (sent STOP)", "WHATSAPP_OPTED_OUT");
    throw new InboxError(502, `WhatsApp did not send it: ${e?.message ?? e}`);
  }
  await store.addMessage({
    conversationId: rows[0].id, userId, direction: "outbound", senderType: "user",
    messageType: template ? "template" : "text", content: template ? `[Template: ${template.name}]` : text,
    templateName: template?.name ?? null, metaMessageId: sent.messageId, status: "sent", metadata: senderMeta(actor),
  });
}

/** CHT-03: Messenger / Instagram, from the page the person wrote to (within Meta's 24-hour window). */
async function replyDm(userId: string, conv: any, actor: Actor, text: string) {
  const { replySocial, SocialError } = await import("../social/service");
  try {
    await replySocial(userId, conv, text, { senderId: senderIdOf(actor, userId), metadata: senderMeta(actor) });
  } catch (e) {
    if (e instanceof SocialError) throw new InboxError(e.status, e.message);
    throw e;
  }
}

/** CMP-02: replies are transactional; STOP, bounces, complaints and manual suppressions still block them. */
async function assertReplyAllowed(userId: string, channel: "email" | "sms" | "whatsapp", to: string) {
  const check = await precheckRecipient(userId, channel, to, "transactional");
  if (!check.allowed) throw new InboxError(409, `Not sent: ${check.detail}`, "SUPPRESSED");
}

/** CHT-02: from the number this person texted (else the account default), Twilio or Plivo; metered. */
async function replySms(userId: string, conv: any, actor: Actor, text: string) {
  const to = conv.contact_address || conv.source_id;
  await assertReplyAllowed(userId, "sms", to);
  const { sendSms } = await import("../sms/send");
  const r = await sendSms(userId, { to, body: text, category: "transactional", senderType: "staff", senderId: senderIdOf(actor, userId), metadata: senderMeta(actor) });
  if (r.status === "sent") return;
  if (r.status === "skipped") throw new InboxError(409, r.detail, "SUPPRESSED");
  throw new InboxError(/number/i.test(r.detail) ? 409 : 502, r.detail);
}

async function replyEmail(userId: string, conv: any, actor: Actor, text: string, subject?: string) {
  // INB-12: email that came through a connected mailbox is answered from that mailbox, in the same thread.
  const mail = await import("../mail/service");
  if (await mail.hasMailbox(userId, conv.id)) {
    try {
      await mail.sendMailReply(userId, conv.id, text, { senderType: "staff", senderId: senderIdOf(actor, userId), metadata: senderMeta(actor), subject });
    } catch (e) {
      if (e instanceof mail.MailError) throw new InboxError(e.status, e.message);
      throw e;
    }
    return;
  }
  const to = conv.contact_address || conv.source_id;
  if (!to || !to.includes("@")) throw new InboxError(400, "This conversation has no email address");
  await assertReplyAllowed(userId, "email", to);
  const subj = (subject?.trim() || conv.subject || "Re: your message").slice(0, 200);
  const html = `<div style="font-family:Arial,sans-serif;line-height:1.5">${text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!).replace(/\n/g, "<br>")}</div>`;
  const res = await emailService.sendEmail(to, subj, html, undefined, { text });
  if (!res.success) throw new InboxError(502, `Email not sent: ${res.error}`);
  await recordMessage({
    userId, channel: "email", threadKey: conv.source_id, direction: "outbound", senderType: "staff", senderId: senderIdOf(actor, userId),
    kind: "email", body: `${subj}\n\n${text}`, provider: "email", providerMessageId: res.messageId ?? crypto.randomUUID(), deliveryStatus: "sent",
    metadata: { ...senderMeta(actor), subject: subj },
  });
}

/** Website chat: the visitor's chat page picks staff replies up within a few seconds. */
async function replyWebChat(userId: string, conv: any, actor: Actor, text: string) {
  const sep = String(conv.source_id).indexOf(":");
  const chatbotId = String(conv.source_id).slice(0, sep);
  const sessionId = String(conv.source_id).slice(sep + 1);
  const { rows } = await pool.query(`SELECT 1 FROM chat_chatbots WHERE id = $1 AND user_id = $2`, [chatbotId, userId]);
  if (!rows[0] || !sessionId) throw new InboxError(404, "Chat not found");
  await pool.query(
    `INSERT INTO chat_messages (chatbot_id, user_id, session_id, role, content, sources) VALUES ($1, $2, $3, 'assistant', $4, $5::jsonb)`,
    [chatbotId, userId, sessionId, text, JSON.stringify([{ type: "staff", senderId: senderIdOf(actor, userId), memberId: actor.type === "team_member" ? actor.id : undefined, name: actor.name }])],
  );
}

/** HHO-03: booking guest (Airbnb, Booking.com … through the PMS): the reply goes back through the PMS. */
async function replyGuest(userId: string, conv: any, actor: Actor, text: string) {
  try {
    await sendGuestMessage(userId, conv.id, text, { senderType: "staff", senderId: senderIdOf(actor, userId), metadata: senderMeta(actor) });
  } catch (e: any) {
    if (e instanceof GuestMessageError) throw new InboxError(e.status, e.message);
    throw e;
  }
}

// ── Internal notes & @mentions ───────────────────────────────────────────────────────

export async function addNote(userId: string, conversationId: string, actor: Actor, input: { text?: unknown; mentions?: unknown }) {
  const conv = await loadConversation(userId, conversationId);
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text) throw new InboxError(400, "Write a note");
  if (text.length > 4000) throw new InboxError(400, "Note is too long (max 4000 characters)");
  const people = await listPeople(userId);
  const wanted = Array.isArray(input.mentions) ? input.mentions : [];
  const mentions = people.filter((p) => wanted.some((m: any) => m?.type === p.type && m?.id === p.id));

  // Notes skip conv_add_message on purpose: they do not change the preview, status or unread count.
  await pool.query(
    `INSERT INTO conversation_messages (conversation_id, user_id, direction, sender_type, sender_id, kind, body, metadata, source_type, source_id)
     VALUES ($1, $2, 'internal', 'staff', $3, 'note', $4, $5, 'inbox_note', $6)`,
    [conv.id, userId, actor.id, text, JSON.stringify({ senderName: actor.name, actorType: actor.type, mentions }), crypto.randomUUID()],
  );

  const who = conv.contact_name || conv.contact_address || "a conversation";
  for (const m of mentions) {
    if (m.type === actor.type && m.id === actor.id) continue;
    if (m.type === "user") {
      await NotificationService.create({ userId, type: "mention", title: `${actor.name} mentioned you`, message: `${who}: ${text.slice(0, 300)}`, link: `/app/inbox?c=${conv.id}`, priority: 1 });
    } else if (m.email) {
      const brand = await getEmailBrand();
      const body = renderEmail(brand, {
        preheader: text.slice(0, 140),
        reason: "a teammate mentioned you in a note.",
        body: [
          heading(`${actor.name} mentioned you`),
          paragraph(html`${actor.name} mentioned you in a note about <strong>${who}</strong>:`),
          paragraph(html`<span style="display:block;border-left:3px solid #cbd5e1;padding-left:12px">${multiline(text)}</span>`),
          button("Open the conversation", `${brand.baseUrl ?? ""}/app/inbox?c=${encodeURIComponent(conv.id)}`),
        ],
      });
      await emailService.sendEmail(m.email, `${actor.name} mentioned you`, body, undefined, { text: `${actor.name} mentioned you in a note about ${who}:\n\n${text}` })
        .catch((e) => console.warn("[Inbox] mention email failed:", e?.message));
    }
  }
  return { ok: true, mentioned: mentions.length };
}

export async function listPeople(userId: string) {
  const { rows } = await pool.query(
    `SELECT 'user' AS type, id::text AS id, coalesce(name, email) AS name, email FROM users WHERE id = $1
     UNION ALL
     SELECT 'team_member', tm.id::text, coalesce(nullif(btrim(concat_ws(' ', tm.first_name, tm.last_name)), ''), tm.email), tm.email
     FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE t.user_id = $1 AND tm.status = 'active'`,
    [userId],
  );
  return rows as Array<{ type: "user" | "team_member"; id: string; name: string; email: string | null }>;
}

// ── Snooze ───────────────────────────────────────────────────────────────────────────

export async function snooze(userId: string, conversationId: string, until: unknown) {
  await loadConversation(userId, conversationId);
  let at: Date | null = null;
  if (until != null) {
    at = new Date(String(until));
    if (Number.isNaN(at.getTime()) || at.getTime() <= Date.now()) throw new InboxError(400, "Choose a time in the future");
    if (at.getTime() > Date.now() + 90 * 86400_000) throw new InboxError(400, "Snooze for at most 90 days");
  }
  await pool.query(`UPDATE conversations SET snoozed_until = $3::timestamptz::timestamp, updated_at = now() WHERE id = $1 AND user_id = $2`, [conversationId, userId, at]);
  return { snoozedUntil: at };
}

// ── Contact panel ────────────────────────────────────────────────────────────────────

export async function panel(userId: string, conversationId: string) {
  const conv = await loadConversation(userId, conversationId);
  if (!conv.global_contact_id) return { contact: null, lead: null, bookings: [], tasks: [], conversations: [] };
  const gc = conv.global_contact_id;
  const [contact, lead, bookings, tasks, convs] = await Promise.all([
    query(`SELECT id, display_name, first_name, last_name, company, primary_phone, primary_email, tags, consent, created_at, last_activity_at FROM global_contacts WHERE id = $1 AND user_id = $2`, [gc, userId]),
    query(`SELECT id, stage, source_type, lead_score, ai_summary, ai_next_action, created_at FROM leads WHERE global_contact_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`, [gc, userId]),
    // The day and time as written (a DATE column would otherwise arrive as a UTC timestamp).
    query(`SELECT id, to_char(appointment_date, 'YYYY-MM-DD') AS date, to_char(appointment_time, 'HH24:MI') AS time, service_name, status FROM appointments WHERE global_contact_id = $1 AND user_id = $2 ORDER BY appointment_date DESC, appointment_time DESC LIMIT 5`, [gc, userId]),
    query(`SELECT id, number, title, status, due_at FROM tasks
           WHERE contact_id = $1 AND user_id = $2 AND status IN ('pending', 'accepted', 'in_progress', 'delayed', 'blocked')
           ORDER BY due_at ASC NULLS LAST, number DESC LIMIT 10`, [gc, userId]),
    query(`SELECT id, channel, status, last_message_at, last_message_preview FROM conversations WHERE global_contact_id = $1 AND user_id = $2 ORDER BY last_message_at DESC LIMIT 20`, [gc, userId]),
  ]);
  const c = contact.rows[0];
  return {
    contact: c ? {
      id: c.id, name: c.display_name || [c.first_name, c.last_name].filter(Boolean).join(" ") || c.primary_phone || c.primary_email || "Contact",
      company: c.company, phone: c.primary_phone, email: c.primary_email, tags: c.tags ?? [], consent: c.consent ?? {}, since: c.created_at, lastActivityAt: c.last_activity_at,
    } : null,
    lead: lead.rows[0] ? { id: lead.rows[0].id, stage: lead.rows[0].stage, source: lead.rows[0].source_type, score: lead.rows[0].lead_score, summary: lead.rows[0].ai_summary, nextAction: lead.rows[0].ai_next_action } : null,
    bookings: bookings.rows.map((b) => ({ id: b.id, date: b.date, time: b.time, service: b.service_name, status: b.status })),
    tasks: tasks.rows.map((t) => ({ id: t.id, number: t.number, title: t.title, status: t.status, dueAt: t.due_at })),
    conversations: convs.rows.map((x) => ({ id: x.id, channel: x.channel, status: x.status, lastMessageAt: x.last_message_at, preview: x.last_message_preview })),
  };
}

// ── AI suggested reply ───────────────────────────────────────────────────────────────

/** The platform key (Admin → Settings, else OPENAI_API_KEY); a calling-pool key only when neither is set. */
async function openAiClient(): Promise<OpenAI | null> {
  let key = openAiKey();
  if (!key) {
    const { rows } = await pool.query(`SELECT api_key FROM openai_credentials WHERE is_active = true ORDER BY created_at LIMIT 1`).catch(() => ({ rows: [] as any[] }));
    key = openSecret(rows[0]?.api_key); // raw SQL: the pool's key is stored encrypted
  }
  return key ? createOpenAIClient(key) : null;
}

export async function suggest(userId: string, conversationId: string) {
  const conv = await loadConversation(userId, conversationId);
  const client = await openAiClient();
  if (!client) throw new InboxError(503, "AI suggestions need an OpenAI key (admin settings or OPENAI_API_KEY)", "NO_AI");
  const { rows } = await pool.query(
    `SELECT direction, sender_type, body FROM (
       SELECT direction, sender_type, body, occurred_at, id FROM conversation_messages
       WHERE conversation_id = $1 AND direction <> 'internal' AND body IS NOT NULL ORDER BY occurred_at DESC, id DESC LIMIT 20) m
     ORDER BY occurred_at, id`,
    [conv.id],
  );
  if (!rows.length) throw new InboxError(409, "Nothing to reply to yet");
  const transcript = rows.map((m) => `${m.direction === "inbound" ? "Customer" : m.sender_type === "ai" ? "AI agent" : "Staff"}: ${String(m.body).slice(0, 1000)}`).join("\n");
  const { rows: biz } = await pool.query(`SELECT coalesce(w.legal_name, u.name) AS name FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]);
  try {
    const r = await client.chat.completions.create({
      model: process.env.INBOX_SUGGEST_MODEL || "gpt-4o-mini",
      temperature: 0.4,
      max_tokens: 300,
      messages: [
        { role: "system", content: `You draft replies for staff of ${biz[0]?.name || "the business"} on ${conv.channel}. Write only the reply text: short, friendly, in the customer's language, no placeholders, no promises you cannot know are true.` },
        { role: "user", content: `Conversation so far:\n${transcript}\n\nDraft the next staff reply.` },
      ],
    });
    const text = r.choices[0]?.message?.content?.trim();
    if (!text) throw new Error("empty");
    return { suggestion: text };
  } catch (e: any) {
    throw new InboxError(502, `AI could not draft a reply: ${e?.message ?? e}`);
  }
}

// ── Canned replies ───────────────────────────────────────────────────────────────────

const cannedRow = (r: any) => ({ id: r.id, title: r.title, shortcut: r.shortcut, body: r.body });

function cannedInput(input: any) {
  const title = String(input?.title ?? "").trim();
  const body = String(input?.body ?? "").trim();
  const shortcut = input?.shortcut ? String(input.shortcut).trim().replace(/^\//, "").toLowerCase() : null;
  if (!title || title.length > 100) throw new InboxError(400, "Title is required (up to 100 characters)");
  if (!body || body.length > 4000) throw new InboxError(400, "Text is required (up to 4000 characters)");
  if (shortcut && !/^[a-z0-9_-]{1,30}$/.test(shortcut)) throw new InboxError(400, "Shortcut: letters, numbers, - and _ only");
  return { title, body, shortcut };
}

export async function listCanned(userId: string) {
  const { rows } = await pool.query(`SELECT * FROM canned_replies WHERE user_id = $1 ORDER BY title`, [userId]);
  return rows.map(cannedRow);
}

export async function createCanned(userId: string, input: any) {
  const v = cannedInput(input);
  const { rows } = await pool.query(`INSERT INTO canned_replies (user_id, title, shortcut, body) VALUES ($1, $2, $3, $4) RETURNING *`, [userId, v.title, v.shortcut, v.body]);
  return cannedRow(rows[0]);
}

export async function updateCanned(userId: string, id: string, input: any) {
  if (!ID.test(id)) throw new InboxError(404, "Not found");
  const v = cannedInput(input);
  const { rows } = await pool.query(
    `UPDATE canned_replies SET title = $3, shortcut = $4, body = $5, updated_at = now() WHERE id = $1 AND user_id = $2 RETURNING *`, [id, userId, v.title, v.shortcut, v.body],
  );
  if (!rows[0]) throw new InboxError(404, "Not found");
  return cannedRow(rows[0]);
}

export async function deleteCanned(userId: string, id: string) {
  if (!ID.test(id)) throw new InboxError(404, "Not found");
  const { rowCount } = await pool.query(`DELETE FROM canned_replies WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rowCount) throw new InboxError(404, "Not found");
}
