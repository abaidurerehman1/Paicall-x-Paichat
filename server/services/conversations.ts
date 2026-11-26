/**
 * PLT-06: one conversation model for every channel (calls, web chat, WhatsApp, SMS, email,
 * Messenger, Instagram).
 *
 * Existing channels are mirrored by database triggers (migrations/0007_conversations_sync.sql),
 * so this service reads, updates status / handling / assignee, and gives new channels one
 * entry point: recordMessage(). Everything is scoped to the account owner (userId).
 */
import pg from "pg";
import { pool } from "../db";
import { getOrCreateWorkspace } from "./workspace";

// `timestamp` columns hold UTC wall time (the database runs in UTC), the same way drizzle reads
// them. node-pg would parse them as server-local time, so reads here parse them as UTC.
const utcTypes = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    oid === pg.types.builtins.TIMESTAMP
      ? (v: string) => new Date(`${v.replace(" ", "T")}Z`)
      : pg.types.getTypeParser(oid, format as "text")) as typeof pg.types.getTypeParser,
};
const query = (text: string, values?: unknown[]) => pool.query({ text, values, types: utcTypes });

export class ConversationError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// "pms": booking guests writing through a property-management system (HHO-03, server/holiday-homes/guest-messages.ts).
export const CHANNELS = ["call", "web_chat", "whatsapp", "sms", "email", "messenger", "instagram", "pms"] as const;
export const STATUSES = ["open", "waiting_customer", "waiting_staff", "closed"] as const;
export const HANDLERS = ["ai", "human"] as const;
export const RETENTION_CHOICES = [30, 90, 180, 365, 730] as const;
export type Channel = (typeof CHANNELS)[number];

const ID = /^[0-9a-f-]{36}$/i;

function oneOf<T extends readonly string[]>(list: T, v: unknown): v is T[number] {
  return typeof v === "string" && (list as readonly string[]).includes(v);
}

function conversationRow(r: any) {
  return {
    id: r.id,
    channel: r.channel,
    status: r.status,
    handledBy: r.handled_by,
    handler: r.handled_by === "human"
      ? { type: "staff" as const, id: r.assignee_id, name: r.assignee_name ?? null, assigneeType: r.assignee_type }
      : { type: "ai" as const, id: r.agent_id, name: r.agent_name ?? null, agentType: r.agent_type },
    contact: {
      globalContactId: r.global_contact_id,
      name: r.contact_display_name || r.contact_name || r.contact_address || "Unknown",
      address: r.contact_address,
    },
    agent: r.agent_id ? { type: r.agent_type, id: r.agent_id, name: r.agent_name ?? null } : null,
    assignee: r.assignee_id ? { type: r.assignee_type, id: r.assignee_id, name: r.assignee_name ?? null } : null,
    subject: r.subject,
    lastMessageAt: r.last_message_at,
    lastMessagePreview: r.last_message_preview,
    lastDirection: r.last_direction,
    messageCount: r.message_count,
    unreadCount: r.unread_count,
    closedAt: r.closed_at,
    snoozedUntil: r.snoozed_until ?? null,
    handoverAt: r.handover_at ?? null,
    handoverReason: r.handover_reason ?? null,
    createdAt: r.created_at,
  };
}

function messageRow(r: any) {
  return {
    id: r.id,
    direction: r.direction,
    senderType: r.sender_type,
    senderId: r.sender_id,
    kind: r.kind,
    body: r.body,
    attachments: r.attachments,
    transcript: r.transcript,
    provider: r.provider,
    providerMessageId: r.provider_message_id,
    deliveryStatus: r.delivery_status,
    error: r.error,
    metadata: r.metadata,
    occurredAt: r.occurred_at,
  };
}

// Names for contact, agent (voice agent / legacy incoming agent / chatbot / widget) and assignee, resolved in one query.
const NAMES_SQL = `
  gc.display_name AS contact_display_name,
  CASE c.agent_type
    WHEN 'chatbot' THEN (SELECT name FROM chat_chatbots WHERE id = c.agent_id AND user_id = c.user_id)
    WHEN 'voice_widget' THEN (SELECT name FROM website_widgets WHERE id = c.agent_id AND user_id = c.user_id)
    WHEN 'incoming_agent' THEN (SELECT name FROM incoming_agents WHERE id = c.agent_id AND user_id = c.user_id)
    ELSE (SELECT name FROM agents WHERE id = c.agent_id AND user_id = c.user_id)
  END AS agent_name,
  CASE c.assignee_type
    WHEN 'team_member' THEN (SELECT nullif(btrim(concat_ws(' ', tm.first_name, tm.last_name)), '') FROM team_members tm WHERE tm.id::text = c.assignee_id)
    WHEN 'user' THEN (SELECT coalesce(u.name, u.email) FROM users u WHERE u.id = c.assignee_id)
  END AS assignee_name`;

export interface ListOptions {
  status?: string; // one status, "active" (everything not closed), "snoozed" or "all"
  channel?: string;
  handledBy?: string;
  contactId?: string;
  assigneeId?: string; // an id, or "unassigned"
  agentId?: string; // a voice agent, incoming agent or chatbot
  employeeId?: string; // an AI employee: any of its parts handled the conversation (see listConversations)
  unread?: boolean;
  search?: string; // contact name or address
  limit?: number;
  before?: string; // cursor from the previous page
}

/** Newest first, keyset paginated (cursor = "<lastMessageAt ISO>|<id>"). */
export async function listConversations(userId: string, opts: ListOptions = {}) {
  const where = ["c.user_id = $1"];
  const params: unknown[] = [userId];
  const add = (cond: string, value: unknown) => {
    params.push(value);
    where.push(cond.replace("?", `$${params.length}`));
  };
  const status = opts.status ?? "active";
  // Snoozed conversations (CHT-05) stay out of the working lists until they wake up.
  const awake = "(c.snoozed_until IS NULL OR c.snoozed_until <= now())";
  if (status === "active") where.push("c.status <> 'closed'", awake);
  else if (status === "snoozed") where.push("c.snoozed_until > now()");
  else if (status !== "all") {
    if (!oneOf(STATUSES, status)) throw new ConversationError(400, "Unknown status");
    add("c.status = ?", status);
    if (status !== "closed") where.push(awake);
  }
  if (opts.channel) {
    if (!oneOf(CHANNELS, opts.channel)) throw new ConversationError(400, "Unknown channel");
    add("c.channel = ?", opts.channel);
  }
  if (opts.handledBy) {
    if (!oneOf(HANDLERS, opts.handledBy)) throw new ConversationError(400, "handledBy must be ai or human");
    add("c.handled_by = ?", opts.handledBy);
  }
  if (opts.contactId) {
    if (!ID.test(opts.contactId)) throw new ConversationError(400, "Invalid contact id");
    add("c.global_contact_id = ?", opts.contactId);
  }
  if (opts.assigneeId === "unassigned") where.push("c.assignee_id IS NULL");
  else if (opts.assigneeId) add("c.assignee_id = ?", opts.assigneeId);
  if (opts.agentId) add("c.agent_id = ?", opts.agentId);
  if (opts.employeeId) {
    if (!ID.test(opts.employeeId)) throw new ConversationError(400, "Invalid employee id");
    // The employee's voice agent, incoming agent or chatbot is the conversation's agent, or its chatbot replied in it
    // (a thread another employee took over later records the latest one as its agent).
    add(
      `EXISTS (SELECT 1 FROM ai_employees e WHERE e.id = ? AND e.user_id = c.user_id AND (
         c.agent_id IN (e.agent_id, e.incoming_agent_id, e.chatbot_id)
         OR EXISTS (SELECT 1 FROM conversation_messages m
                    WHERE m.conversation_id = c.id AND m.sender_type = 'ai' AND m.metadata->>'chatbotId' = e.chatbot_id)))`,
      opts.employeeId,
    );
  }
  if (opts.unread) where.push("c.unread_count > 0");
  if (opts.search?.trim()) {
    // Escape LIKE wildcards so the text is matched literally.
    params.push(`%${opts.search.trim().slice(0, 100).replace(/[\\%_]/g, (m) => "\\" + m)}%`);
    const p = `$${params.length}`;
    where.push(`(gc.display_name ILIKE ${p} OR c.contact_name ILIKE ${p} OR c.contact_address ILIKE ${p})`);
  }
  if (opts.before) {
    const [at, id] = opts.before.split("|");
    if (!at || !id || Number.isNaN(Date.parse(at))) throw new ConversationError(400, "Invalid cursor");
    params.push(at, id);
    where.push(`(c.last_message_at, c.id) < ($${params.length - 1}::timestamp, $${params.length})`);
  }
  const limit = Math.min(Math.max(Number(opts.limit) || 50, 1), 100);
  params.push(limit + 1);

  const { rows } = await query(
    `SELECT c.*, ${NAMES_SQL}, to_char(c.last_message_at, 'YYYY-MM-DD"T"HH24:MI:SS.US') AS cursor_at
     FROM conversations c
     LEFT JOIN global_contacts gc ON gc.id = c.global_contact_id
     WHERE ${where.join(" AND ")}
     ORDER BY c.last_message_at DESC NULLS LAST, c.id DESC NULLS LAST -- matches idx_conversations_open_inbox / _user_last
     LIMIT $${params.length}`,
    params,
  );
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    data: page.map(conversationRow),
    nextCursor: rows.length > limit && last ? `${last.cursor_at}|${last.id}` : null,
  };
}

async function loadConversation(userId: string, id: string) {
  if (!ID.test(id)) throw new ConversationError(404, "Conversation not found");
  const { rows } = await query(
    `SELECT c.*, ${NAMES_SQL}
     FROM conversations c LEFT JOIN global_contacts gc ON gc.id = c.global_contact_id
     WHERE c.id = $1 AND c.user_id = $2`,
    [id, userId],
  );
  if (!rows[0]) throw new ConversationError(404, "Conversation not found");
  return rows[0];
}

/** One conversation with its messages in time order (all channels) and participants. */
export async function getConversation(userId: string, id: string, opts: { limit?: number } = {}) {
  const conv = await loadConversation(userId, id);
  const limit = Math.min(Math.max(Number(opts.limit) || 500, 1), 2000);
  const [messages, participants] = await Promise.all([
    query(
      `SELECT * FROM (
         SELECT * FROM conversation_messages WHERE conversation_id = $1 ORDER BY occurred_at DESC, id DESC LIMIT $2
       ) m ORDER BY occurred_at, id`,
      [id, limit],
    ),
    query(`SELECT type, ref_id, display_name, joined_at FROM conversation_participants WHERE conversation_id = $1 ORDER BY joined_at`, [id]),
  ]);
  return {
    ...conversationRow(conv),
    messages: messages.rows.map(messageRow),
    hasOlderMessages: conv.message_count > messages.rows.length,
    participants: participants.rows.map((p) => ({ type: p.type, refId: p.ref_id, displayName: p.display_name, joinedAt: p.joined_at })),
  };
}

export interface ConversationUpdate {
  status?: unknown;
  handledBy?: unknown;
  assignee?: unknown; // null | { type: "user" | "team_member", id }
}

export async function updateConversation(userId: string, id: string, input: ConversationUpdate) {
  await loadConversation(userId, id);
  const sets: string[] = [];
  const params: unknown[] = [id, userId];
  const set = (col: string, v: unknown) => {
    params.push(v);
    sets.push(`${col} = $${params.length}`);
  };

  if (input.status !== undefined) {
    if (!oneOf(STATUSES, input.status)) throw new ConversationError(400, "status must be open, waiting_customer, waiting_staff or closed");
    set("status", input.status);
    sets.push(input.status === "closed" ? "closed_at = coalesce(closed_at, now())" : "closed_at = NULL");
  }
  if (input.handledBy !== undefined) {
    if (!oneOf(HANDLERS, input.handledBy)) throw new ConversationError(400, "handledBy must be ai or human");
    set("handled_by", input.handledBy);
  }
  let staffParticipant: { type: string; id: string } | null = null;
  if (input.assignee !== undefined) {
    if (input.assignee === null) {
      sets.push("assignee_type = NULL", "assignee_id = NULL");
    } else {
      const a = input.assignee as { type?: unknown; id?: unknown };
      if (!a || typeof a !== "object" || typeof a.id !== "string" || !oneOf(["user", "team_member"] as const, a.type)) {
        throw new ConversationError(400, "assignee must be { type: 'user' | 'team_member', id }");
      }
      if (a.type === "user" && a.id !== userId) throw new ConversationError(400, "Only the account owner or a team member can be assigned");
      if (a.type === "team_member") {
        const { rows } = await pool.query(
          `SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.id::text = $1 AND t.user_id = $2`,
          [a.id, userId],
        );
        if (!rows[0]) throw new ConversationError(400, "That team member is not part of this account");
      }
      set("assignee_type", a.type);
      set("assignee_id", a.id);
      // Assigning someone means a person handles it, unless the caller says otherwise.
      if (input.handledBy === undefined) sets.push("handled_by = 'human'");
      staffParticipant = { type: a.type, id: a.id };
    }
  }
  if (!sets.length) throw new ConversationError(400, "Nothing to update");

  await pool.query(`UPDATE conversations SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 AND user_id = $2`, params);
  // CHT-04: handing back to the AI ends a handover the same way as "Return to AI".
  if (input.handledBy === "ai") {
    const { returnToAi } = await import("../handover/service");
    await returnToAi(userId, id);
  }
  if (staffParticipant) {
    await pool.query(
      `INSERT INTO conversation_participants (conversation_id, type, ref_id) VALUES ($1, 'staff', $2) ON CONFLICT DO NOTHING`,
      [id, staffParticipant.id],
    );
  }
  return getConversation(userId, id, { limit: 1 }).then(({ messages: _m, ...c }) => c);
}

export async function markRead(userId: string, id: string) {
  const { rowCount } = await pool.query(`UPDATE conversations SET unread_count = 0 WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rowCount) throw new ConversationError(404, "Conversation not found");
}

export async function countsByStatus(userId: string) {
  const { rows } = await pool.query(
    `SELECT status, count(*)::int AS n, coalesce(sum(unread_count), 0)::int AS unread
     FROM conversations WHERE user_id = $1 AND status <> 'closed' GROUP BY status`,
    [userId],
  );
  const out: Record<string, { count: number; unread: number }> = {};
  for (const r of rows) out[r.status] = { count: r.n, unread: r.unread };
  return out;
}

// ── Entry point for channels without their own table (SMS, email inbox, Messenger, ...) ──

export interface RecordMessageInput {
  userId: string;
  channel: Channel;
  /** Thread key on that channel, e.g. the other party's phone (SMS) or a mail thread id. */
  threadKey: string;
  direction: "inbound" | "outbound" | "internal";
  senderType: "contact" | "ai" | "staff" | "system";
  senderId?: string | null;
  body?: string | null;
  kind?: string;
  attachments?: Array<{ type: string; url?: string; name?: string }>;
  provider?: string | null;
  /** Unique per provider; repeated deliveries of the same id update instead of duplicating. */
  providerMessageId?: string | null;
  deliveryStatus?: string | null;
  error?: string | null;
  metadata?: Record<string, unknown>;
  occurredAt?: Date;
  contact?: { phone?: string | null; email?: string | null; name?: string | null };
  /** An already-known contact (e.g. matched by Messenger / Instagram id), used instead of phone / email matching. */
  contactId?: string | null;
  agent?: { type: string; id: string } | null;
}

/** Records one message and returns { conversationId, messageId }. Idempotent per providerMessageId. */
export async function recordMessage(input: RecordMessageInput) {
  if (!oneOf(CHANNELS, input.channel)) throw new ConversationError(400, "Unknown channel");
  if (!input.threadKey) throw new ConversationError(400, "threadKey is required");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let gcId: string | null = input.contactId ?? null;
    const c = input.contact;
    if (!gcId && c && (c.phone || c.email)) {
      const { rows } = await client.query(
        `SELECT gc_resolve($1, $2, $3, NULL, NULL, $4, NULL, $5, false) AS id`,
        [input.userId, c.phone ?? null, c.email ?? null, c.name ?? null, input.channel],
      );
      gcId = rows[0]?.id ?? null;
    }
    const at = input.occurredAt ?? new Date();
    // Email threads share their key with agent-sent emails (migrations/0007: one thread per address).
    const sourceType = input.channel === "email" ? "email_address" : `${input.channel}_thread`;
    const threadKey = input.channel === "email" ? input.threadKey.trim().toLowerCase() : input.threadKey;
    const conv = await client.query(
      `SELECT conv_upsert($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz::timestamp) AS id`,
      [input.userId, input.channel, sourceType, threadKey, gcId, c?.name ?? null, c?.phone ?? c?.email ?? null,
        input.agent?.type ?? null, input.agent?.id ?? null, at],
    );
    const conversationId: string = conv.rows[0].id;
    const sourceId = input.providerMessageId
      ? `${input.provider ?? input.channel}:${input.providerMessageId}`
      : `${conversationId}:${at.getTime()}:${Math.random().toString(36).slice(2)}`;
    const msg = await client.query(
      `SELECT conv_add_message($1, $2, $3, $4, $5, $6, $7, $8::jsonb, NULL, $9, $10, $11, $12, $13::jsonb, $14, $15, $16::timestamptz::timestamp) AS id`,
      [conversationId, input.userId, input.direction, input.senderType, input.senderId ?? null, input.kind ?? "text",
        input.body ?? null, JSON.stringify(input.attachments ?? []), input.provider ?? null, input.providerMessageId ?? null,
        input.deliveryStatus ?? null, input.error ?? null, JSON.stringify(input.metadata ?? {}), `${input.channel}_message`, sourceId, at],
    );
    await client.query("COMMIT");
    return { conversationId, messageId: msg.rows[0].id as string };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// ── Retention + housekeeping ─────────────────────────────────────────────────────────────

export async function getRetention(userId: string) {
  const ws = await getOrCreateWorkspace(userId);
  return { retentionDays: (ws.conversation_retention_days as number | null) ?? null, choices: RETENTION_CHOICES };
}

export async function setRetention(userId: string, days: unknown) {
  if (days !== null && !(RETENTION_CHOICES as readonly number[]).includes(days as number)) {
    throw new ConversationError(400, `retentionDays must be null (keep forever) or one of ${RETENTION_CHOICES.join(", ")}`);
  }
  await getOrCreateWorkspace(userId);
  await pool.query(`UPDATE workspaces SET conversation_retention_days = $1, updated_at = now() WHERE user_id = $2`, [days, userId]);
  return getRetention(userId);
}

const MAINTENANCE_LOCK = 0x504c5406; // "PLT\x06": one instance runs housekeeping at a time
const BATCH = 1000;

/**
 * Closes finished threads (chats idle a day, calls stuck "live" for 6 hours) and deletes
 * conversations older than each account's retention setting. The channel tables keep their
 * own data; retention applies to the unified history.
 */
export async function runConversationMaintenance(): Promise<{ closed: number; deleted: number }> {
  const client = await pool.connect();
  try {
    const lock = await client.query(`SELECT pg_try_advisory_lock($1) AS ok`, [MAINTENANCE_LOCK]);
    if (!lock.rows[0].ok) return { closed: 0, deleted: 0 };
    try {
      const closed = await client.query(
        `UPDATE conversations SET status = 'closed', closed_at = coalesce(closed_at, last_message_at), updated_at = now()
         WHERE status <> 'closed'
           AND ((channel = 'call' AND last_message_at < now() - interval '6 hours')
             OR (channel = 'web_chat' AND last_message_at < now() - interval '1 day'))`,
      );
      let deleted = 0;
      for (;;) {
        const r = await client.query(
          `DELETE FROM conversations WHERE id IN (
             SELECT c.id FROM conversations c JOIN workspaces w ON w.user_id = c.user_id
             WHERE w.conversation_retention_days IS NOT NULL
               AND c.last_message_at < now() - make_interval(days => w.conversation_retention_days)
             LIMIT ${BATCH})`,
        );
        deleted += r.rowCount ?? 0;
        if ((r.rowCount ?? 0) < BATCH) break;
      }
      return { closed: closed.rowCount ?? 0, deleted };
    } finally {
      await client.query(`SELECT pg_advisory_unlock($1)`, [MAINTENANCE_LOCK]);
    }
  } finally {
    client.release();
  }
}

let maintenanceTimer: NodeJS.Timeout | null = null;

export function startConversationMaintenance(intervalMs = 60 * 60 * 1000) {
  if (maintenanceTimer) return;
  const run = () =>
    runConversationMaintenance()
      .then((r) => { if (r.closed || r.deleted) console.log(`[Conversations] housekeeping: closed ${r.closed}, deleted ${r.deleted}`); })
      .catch((e) => console.warn("[Conversations] housekeeping failed:", e instanceof Error ? e.message : e));
  setTimeout(run, 60_000).unref();
  maintenanceTimer = setInterval(run, intervalMs);
  maintenanceTimer.unref();
}
