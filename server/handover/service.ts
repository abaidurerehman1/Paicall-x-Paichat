/**
 * CHT-04: human handover between the AI and staff.
 *
 *   startHandover()  the customer asked / a rule matched: conversation goes to "waiting on staff",
 *                    handled by a person, the AI stops answering; staff are alerted
 *                    (inbox toast in real time, bell notification, email when nobody is online)
 *   takeOver()       a staff member takes the conversation from the AI
 *   returnToAi()     the AI answers again (it gets the whole conversation, staff replies included)
 *   chatState()      what the website chat shows: "connecting you to a team member" + expected wait
 *
 * "AI paused" is simply conversations.handled_by = 'human'; every AI channel checks isAiPaused()
 * before answering (website chat today, WhatsApp AI in CHT-01).
 */
import { pool } from "../db";
import { emailService } from "../services/email-service";
import { button, getEmailBrand, heading, paragraph, renderEmail } from "../services/email-layout";
import { NotificationService } from "../services/notification-service";
import { getOrCreateWorkspace } from "../services/workspace";
import { DEFAULT_HANDOVER_SETTINGS, REASON_LABEL, type HandoverReason, type HandoverSettings } from "./detect";

export class HandoverError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const ID = /^[0-9a-f-]{36}$/i;

// ── Settings ─────────────────────────────────────────────────────────────────────────

export async function getHandoverSettings(userId: string): Promise<HandoverSettings> {
  const { rows } = await pool.query(`SELECT handover_settings FROM workspaces WHERE user_id = $1`, [userId]);
  return { ...DEFAULT_HANDOVER_SETTINGS, ...(rows[0]?.handover_settings ?? {}) };
}

export async function saveHandoverSettings(userId: string, input: any): Promise<HandoverSettings> {
  const cur = await getHandoverSettings(userId);
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  const next: HandoverSettings = {
    enabled: bool(input?.enabled, cur.enabled),
    onHumanRequest: bool(input?.onHumanRequest, cur.onHumanRequest),
    onNegativeSentiment: bool(input?.onNegativeSentiment, cur.onNegativeSentiment),
    onLowConfidence: bool(input?.onLowConfidence, cur.onLowConfidence),
    lowConfidenceAfter: input?.lowConfidenceAfter === undefined ? cur.lowConfidenceAfter : Number(input.lowConfidenceAfter),
    keywords: input?.keywords === undefined ? cur.keywords : input.keywords,
    message: input?.message === undefined ? cur.message : String(input.message ?? "").trim(),
  };
  if (!Number.isInteger(next.lowConfidenceAfter) || next.lowConfidenceAfter < 1 || next.lowConfidenceAfter > 5) {
    throw new HandoverError(400, "lowConfidenceAfter must be 1 to 5");
  }
  if (!Array.isArray(next.keywords) || next.keywords.length > 30 || next.keywords.some((k) => typeof k !== "string" || !k.trim() || k.length > 50)) {
    throw new HandoverError(400, "keywords: up to 30 words or phrases of up to 50 characters");
  }
  next.keywords = [...new Set(next.keywords.map((k) => k.trim()))];
  if (!next.message || next.message.length > 300) throw new HandoverError(400, "The message to customers is required (up to 300 characters)");
  await getOrCreateWorkspace(userId);
  await pool.query(`UPDATE workspaces SET handover_settings = $2, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(next)]);
  return next;
}

// ── State ────────────────────────────────────────────────────────────────────────────

/** The conversation of a website-chat session (created by the database when its first message is saved). */
export async function chatConversation(ownerId: string, chatbotId: string, sessionId: string) {
  const { rows } = await pool.query(
    `SELECT id, user_id, handled_by, handover_at, handover_reason, status, contact_name, last_message_preview
     FROM conversations WHERE user_id = $1 AND source_type = 'chat_session' AND source_id = $2`,
    [ownerId, `${chatbotId}:${sessionId}`],
  );
  return rows[0] ?? null;
}

export const isAiPaused = (conv: { handled_by?: string } | null) => conv?.handled_by === "human";

/** Typical time to the first staff reply after a handover (median of the last 30 days), and who is online. */
export async function estimateWait(userId: string): Promise<{ minutes: number | null; staffOnline: number }> {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n, percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM answered_at - requested_at)) AS p50
     FROM (SELECT answered_at, requested_at FROM handover_events
           WHERE user_id = $1 AND answered_at IS NOT NULL AND requested_at > now() - interval '30 days'
           ORDER BY requested_at DESC LIMIT 50) h`,
    [userId],
  );
  const { onlineStaff } = await import("../inbox/realtime");
  const n = rows[0]?.n ?? 0;
  const minutes = n >= 3 && rows[0].p50 != null ? Math.max(1, Math.ceil(Number(rows[0].p50) / 60)) : null;
  return { minutes, staffOnline: onlineStaff(userId) };
}

export function waitText(w: { minutes: number | null; staffOnline: number }) {
  if (!w.staffOnline) return "Our team is not online right now. Leave your message here and we will reply as soon as we can.";
  if (w.minutes) return `A team member usually replies in about ${w.minutes} minute${w.minutes === 1 ? "" : "s"}.`;
  return "A team member will reply shortly.";
}

/** What the website chat page shows for a session. */
export async function chatState(ownerId: string, chatbotId: string, sessionId: string) {
  const conv = await chatConversation(ownerId, chatbotId, sessionId);
  if (!isAiPaused(conv)) return { state: "ai" as const };
  const answered = conv.handover_at
    ? (await pool.query(`SELECT 1 FROM handover_events WHERE conversation_id = $1 AND ended_at IS NULL AND answered_at IS NOT NULL LIMIT 1`, [conv.id])).rows.length > 0
    : true;
  const wait = answered ? null : await estimateWait(ownerId);
  return { state: "human" as const, waiting: !answered, waitMinutes: wait?.minutes ?? null, staffOnline: wait?.staffOnline ?? null, waitText: wait ? waitText(wait) : null };
}

// ── Changes ──────────────────────────────────────────────────────────────────────────

/** Moves a conversation to staff. Idempotent: a conversation already waiting is not handed over twice. */
export async function startHandover(input: { userId: string; conversationId: string; reason: HandoverReason; detail?: string | null }) {
  const { rows } = await pool.query(
    `UPDATE conversations SET handled_by = 'human', status = 'waiting_staff', closed_at = NULL, snoozed_until = NULL,
       handover_at = now(), handover_reason = $3, updated_at = now()
     WHERE id = $1 AND user_id = $2 AND handover_at IS NULL
     RETURNING id, contact_name, contact_address, last_message_preview, assignee_type, assignee_id, channel`,
    [input.conversationId, input.userId, input.reason],
  );
  const wait = await estimateWait(input.userId);
  if (!rows[0]) return { started: false, wait };
  const c = rows[0];
  await pool.query(`INSERT INTO handover_events (user_id, conversation_id, reason, detail) VALUES ($1, $2, $3, $4)`, [input.userId, c.id, input.reason, input.detail ?? null]);
  await pool.query(`SELECT pg_notify('inbox_events', $1)`, [JSON.stringify({ u: input.userId, c: c.id, k: "handover", r: input.reason })]);
  alertStaff(input.userId, c, input.reason, input.detail ?? null, wait.staffOnline).catch((e) => console.warn("[Handover] alert failed:", e?.message ?? e));
  // INB-08: if this is a lead, their sales rep is alerted on their own channels (once a day per lead and reason).
  import("../inbound/alerts")
    .then(({ alertForConversation }) => alertForConversation(input.userId, c.id, input.reason, input.detail ?? null))
    .catch((e) => console.warn("[Handover] lead alert failed:", e?.message ?? e));
  return { started: true, wait };
}

async function alertStaff(userId: string, c: any, reason: HandoverReason, detail: string | null, staffOnline: number) {
  const who = c.contact_name || c.contact_address || "A customer";
  const title = `${who} wants to talk to a person`.slice(0, 200);
  const message = `${detail ?? REASON_LABEL[reason]}${c.last_message_preview ? `: "${String(c.last_message_preview).slice(0, 200)}"` : ""}`;
  await NotificationService.create({ userId, type: "handover", title, message, link: `/app/inbox?c=${c.id}`, priority: 2 });
  if (staffOnline > 0) return; // someone has the inbox open and sees it live
  // Nobody online: email the owner, and the assigned team member if there is one.
  const { rows } = await pool.query(
    `SELECT email FROM users WHERE id = $1
     UNION SELECT tm.email FROM team_members tm WHERE $2::text = 'team_member' AND tm.id::text = $3 AND tm.status = 'active'`,
    [userId, c.assignee_type, c.assignee_id],
  );
  const { getDomain } = await import("../utils/domain");
  const link = `${getDomain().replace(/\/+$/, "")}/app/inbox?c=${c.id}`;
  const body = renderEmail(await getEmailBrand(), {
    preheader: message.slice(0, 140),
    reason: "nobody on your team had the inbox open when this customer asked for a person.",
    body: [heading(title), paragraph(message), button("Open the conversation", link)],
  });
  for (const r of rows) {
    if (!r.email) continue;
    await emailService.sendEmail(r.email, title, body, undefined, { text: `${title}\n${message}\n${link}` })
      .catch((e) => console.warn("[Handover] email failed:", e?.message));
  }
}

async function loadConversation(userId: string, id: string) {
  if (!ID.test(id)) throw new HandoverError(404, "Conversation not found");
  const { rows } = await pool.query(`SELECT * FROM conversations WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new HandoverError(404, "Conversation not found");
  return rows[0];
}

/** A staff member takes the conversation: the AI stops, it is assigned to them. */
export async function takeOver(userId: string, conversationId: string, actor: { type: "user" | "team_member"; id: string }) {
  await loadConversation(userId, conversationId);
  await pool.query(
    `UPDATE conversations SET handled_by = 'human', assignee_type = $3, assignee_id = $4, updated_at = now() WHERE id = $1 AND user_id = $2`,
    [conversationId, userId, actor.type, actor.id],
  );
}

/**
 * The AI answers again. Website chat visitors see a short notice. The AI gets the whole
 * conversation (the chat page sends the full history, staff replies included).
 */
export async function returnToAi(userId: string, conversationId: string) {
  const conv = await loadConversation(userId, conversationId);
  await pool.query(
    `UPDATE conversations SET handled_by = 'ai', handover_at = NULL, handover_reason = NULL,
       status = CASE WHEN status = 'closed' THEN status WHEN last_direction = 'inbound' THEN 'open' ELSE 'waiting_customer' END, updated_at = now()
     WHERE id = $1 AND user_id = $2`,
    [conversationId, userId],
  );
  await pool.query(`UPDATE handover_events SET ended_at = now() WHERE conversation_id = $1 AND ended_at IS NULL`, [conversationId]);
  if (conv.channel === "web_chat" && conv.handled_by === "human") {
    const sep = String(conv.source_id).indexOf(":");
    await pool.query(
      `INSERT INTO chat_messages (chatbot_id, user_id, session_id, role, content, sources) VALUES ($1, $2, $3, 'assistant', $4, $5::jsonb)`,
      [String(conv.source_id).slice(0, sep), userId, String(conv.source_id).slice(sep + 1), "You are chatting with our assistant again.", JSON.stringify([{ type: "handover", event: "ended" }])],
    );
  }
}
