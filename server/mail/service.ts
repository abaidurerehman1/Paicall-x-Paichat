/**
 * INB-12: connected mailboxes (Gmail, Microsoft 365, IMAP) as a channel.
 *
 *   Every minute (the mailbox's integration sync) new mail is read. An enquiry (not a newsletter, bounce or
 *   auto-reply — shared/mail.ts) becomes:
 *     - a message in the sender's email conversation (Inbox), with its subject, attachments and threading ids
 *     - a lead (source "Email inbox: <address>"), unless switched off — deduped by email like any lead
 *     - an AI answer by the mailbox's reply mode: auto = sent in the same thread; draft = kept on the conversation
 *       for a person to send with one click (or edit / discard); off = none
 *   Replies (AI, drafts, staff from the Inbox) go from the mailbox, in the same thread, with its signature.
 */
import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { recordMessage } from "../services/conversations";
import { contextForConnection, connectionFields } from "../integrations/service";
import { precheckRecipient } from "../messaging-compliance/precheck";
import { scheduleAnswer } from "../conversations-ai/answer";
import {
  isEnquiry, normalizeMailboxSettings, MailInputError, replyReferences, replySubject, stripQuoted, textToHtml, withSignature,
  type MailboxSettings,
} from "@shared/mail";
import { gmailTransport, imapTransport, microsoftTransport, type ImapFields, type MailTransport, type RawMail } from "./transports";

export class MailError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export type MailProvider = "gmail" | "microsoft_mail" | "imap_mail";
export const MAIL_PROVIDERS: MailProvider[] = ["gmail", "microsoft_mail", "imap_mail"];

const FILES_ROOT = path.resolve(process.env.MESSAGE_FILES_DIR || path.join(process.cwd(), "data", "message-files"));
const MAX_FILE = 15 * 1024 * 1024;
const EMAIL_STYLE = "You are replying by email. Greet the person by name if you know it, answer clearly in short paragraphs, plain text (no markdown, no subject line), and don't sign off with a name or signature: the signature is added automatically.";

// ── Mailboxes ────────────────────────────────────────────────────────────────────────

const mailboxRow = (r: any) => ({
  id: r.id as string, userId: r.user_id as string, connectionId: r.connection_id as string, address: r.address as string,
  displayName: (r.display_name as string | null) ?? null, provider: r.provider as MailProvider, status: r.status as string | undefined,
  replyMode: r.reply_mode, chatbotId: r.chatbot_id ?? null, signature: r.signature ?? null, createLeads: r.create_leads, sourceId: r.source_id ?? null,
  lastCheckedAt: r.last_checked_at ?? null, lastError: r.last_error ?? null,
});
export type Mailbox = ReturnType<typeof mailboxRow>;

/** The mailbox of a connection (created on its first check, with a lead source). */
export async function ensureMailbox(connectionId: string, userId: string, address: string): Promise<Mailbox> {
  const { rows } = await utcQuery(pool,
    `SELECT m.*, c.provider, c.status FROM mailboxes m JOIN integration_connections c ON c.id = m.connection_id WHERE m.connection_id = $1`, [connectionId]);
  if (rows[0]) return mailboxRow(rows[0]);
  const { rows: src } = await utcQuery(pool,
    `INSERT INTO lead_sources (user_id, name, kind, token, source_label) VALUES ($1, $2, 'email_inbox', $3, $4) RETURNING id`,
    [userId, `Email: ${address}`.slice(0, 100), crypto.randomBytes(18).toString("base64url"), `Email inbox: ${address}`.slice(0, 100)]);
  await utcQuery(pool,
    `INSERT INTO mailboxes (user_id, connection_id, address, source_id) VALUES ($1, $2, $3, $4) ON CONFLICT (connection_id) DO NOTHING`,
    [userId, connectionId, address.toLowerCase(), src[0].id]);
  return ensureMailbox(connectionId, userId, address);
}

export async function listMailboxes(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT m.*, c.provider, c.status, c.last_error AS connection_error FROM mailboxes m JOIN integration_connections c ON c.id = m.connection_id
     WHERE m.user_id = $1 AND c.status <> 'disconnected' ORDER BY m.created_at`, [userId]);
  return rows.map((r) => ({ ...mailboxRow(r), connectionError: r.connection_error ?? null }));
}

async function mailboxById(userId: string, id: string): Promise<Mailbox> {
  const { rows } = await utcQuery(pool,
    `SELECT m.*, c.provider, c.status FROM mailboxes m JOIN integration_connections c ON c.id = m.connection_id WHERE m.id = $1 AND m.user_id = $2`, [id, userId]);
  if (!rows[0]) throw new MailError(404, "Mailbox not found");
  return mailboxRow(rows[0]);
}

export async function saveMailbox(userId: string, id: string, raw: unknown) {
  const m = await mailboxById(userId, id);
  let next: MailboxSettings;
  try {
    next = normalizeMailboxSettings(raw, { replyMode: m.replyMode, chatbotId: m.chatbotId, signature: m.signature, createLeads: m.createLeads });
  } catch (e) {
    if (e instanceof MailInputError) throw new MailError(400, e.message);
    throw e;
  }
  if (next.chatbotId) {
    const { rows } = await utcQuery(pool, `SELECT 1 FROM chat_chatbots WHERE id = $1 AND user_id = $2`, [next.chatbotId, userId]);
    if (!rows[0]) throw new MailError(400, "That chatbot is not in this account");
  }
  await utcQuery(pool,
    `UPDATE mailboxes SET reply_mode = $3, chatbot_id = $4, signature = $5, create_leads = $6, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1 AND user_id = $2`,
    [id, userId, next.replyMode, next.chatbotId, next.signature, next.createLeads]);
  return mailboxById(userId, id);
}

/** The transport of a connection (OAuth context, or the IMAP account details). */
async function transportFor(connectionId: string, provider: MailProvider): Promise<MailTransport> {
  if (provider === "imap_mail") {
    const f = await connectionFields(connectionId);
    if (!f) throw new MailError(409, "The mailbox's login could not be read; reconnect it");
    return imapTransport(f as unknown as ImapFields);
  }
  const ctx = await contextForConnection(connectionId);
  if (!ctx) throw new MailError(409, "The mailbox is not connected; reconnect it in Integrations");
  return provider === "gmail" ? gmailTransport(ctx) : microsoftTransport(ctx);
}

// ── Reading ──────────────────────────────────────────────────────────────────────────

/** The sync of a mailbox connection: new mail since the cursor, each processed. Returns the next cursor. */
export async function pollMailbox(c: { connectionId: string; userId: string; address: string; provider: MailProvider; transport: MailTransport },
  cursor: Record<string, unknown> | null) {
  const mailbox = await ensureMailbox(c.connectionId, c.userId, c.address);
  const { messages, cursor: next } = await c.transport.fetchNew(cursor);
  let enquiries = 0, skipped = 0;
  for (const raw of messages) {
    try {
      if (await processIncoming(mailbox, raw)) enquiries++; else skipped++;
    } catch (e: any) {
      console.error(`[Mailbox ${mailbox.address}] message not processed:`, e?.message ?? e);
    }
  }
  await utcQuery(pool, `UPDATE mailboxes SET last_checked_at = now() AT TIME ZONE 'UTC', last_error = NULL WHERE id = $1`, [mailbox.id]);
  return { cursor: next, stats: { read: messages.length, enquiries, skipped } };
}

const headerMap = (headers: Map<string, unknown>) => {
  const out: Record<string, string> = {};
  for (const [k, v] of headers) out[k.toLowerCase()] = typeof v === "string" ? v : typeof v === "object" && v && "text" in (v as any) ? String((v as any).text) : String(v ?? "");
  return out;
};

async function saveFile(userId: string, name: string, mime: string, content: Buffer) {
  const id = crypto.randomUUID();
  const ext = path.extname(name).replace(/[^.\w]/g, "").slice(0, 10);
  const dir = path.join(FILES_ROOT, userId);
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, `${id}${ext}`);
  await fs.writeFile(file, content);
  await utcQuery(pool, `INSERT INTO message_files (id, user_id, path, name, mime, size) VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, userId, path.relative(FILES_ROOT, file), name.slice(0, 200), mime.slice(0, 100), content.length]);
  return id;
}

/** One incoming email. Returns false when it isn't an enquiry (or was seen before). */
export async function processIncoming(mailbox: Mailbox, mail: RawMail): Promise<boolean> {
  const { simpleParser } = await import("mailparser");
  const parsed = await simpleParser(mail.raw);
  const from = parsed.from?.value?.[0];
  const fromAddress = from?.address?.toLowerCase() ?? null;
  const headers = headerMap(parsed.headers as Map<string, unknown>);
  headers.subject = parsed.subject ?? "";
  // mailparser folds List-Id / List-Unsubscribe / List-Post … into one "list" header: mailing lists and newsletters.
  if ((parsed.headers as Map<string, unknown>).has("list")) headers["list-id"] = "list";
  const verdict = isEnquiry({ from: fromAddress, to: mailbox.address, headers });
  if (!verdict.ok || !fromAddress) return false;
  const messageId = parsed.messageId || `<${mail.providerId}@${mailbox.address.split("@")[1] ?? "mailbox"}>`;
  const { rows: seen } = await utcQuery(pool, `SELECT 1 FROM conversation_messages WHERE user_id = $1 AND provider_message_id = $2 LIMIT 1`, [mailbox.userId, messageId]);
  if (seen[0]) return false;

  const subject = (parsed.subject ?? "").trim().slice(0, 300) || "(no subject)";
  const fullText = parsed.text ?? (typeof parsed.html === "string" ? parsed.html.replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, " ").replace(/\s+/g, " ") : "");
  const body = stripQuoted(fullText).slice(0, 20_000);
  const attachments: Array<{ type: string; url: string; name: string }> = [];
  for (const a of parsed.attachments ?? []) {
    if (a.contentDisposition === "inline" && a.contentId && body) continue; // signature logos etc.
    if (!a.content || a.size > MAX_FILE) continue;
    const id = await saveFile(mailbox.userId, a.filename || "attachment", a.contentType || "application/octet-stream", a.content);
    attachments.push({ type: "file", url: `/api/conversations/files/${id}`, name: a.filename || "attachment" });
  }
  const references = Array.isArray(parsed.references) ? parsed.references.join(" ") : parsed.references ?? null;
  const recorded = await recordMessage({
    userId: mailbox.userId, channel: "email", threadKey: fromAddress, direction: "inbound", senderType: "contact", kind: "email",
    body: `${subject}\n\n${body}`, provider: mailbox.provider, providerMessageId: messageId, deliveryStatus: "received", attachments,
    // The sender's Date header, but never in the future (wrong clocks).
    occurredAt: parsed.date && parsed.date.getTime() < Date.now() ? parsed.date : new Date(), contact: { email: fromAddress, name: from?.name || null },
    metadata: { mailboxId: mailbox.id, subject, messageId, inReplyTo: parsed.inReplyTo ?? null, references, providerId: mail.providerId, threadId: mail.threadId ?? null },
  });
  await utcQuery(pool, `UPDATE conversations SET subject = coalesce(subject, $2) WHERE id = $1`, [recorded.conversationId, subject]);

  if (mailbox.createLeads && mailbox.sourceId) {
    const [{ getSource }, { ingestLead }] = await Promise.all([import("../inbound/sources"), import("../inbound/intake")]);
    // The mailbox answers by email itself (reply mode), so the lead gets no separate instant response.
    await ingestLead(mailbox.userId, await getSource(mailbox.userId, mailbox.sourceId), {
      name: from?.name || undefined, email: fromAddress, message: `${subject}\n\n${body}`.slice(0, 2000), form_name: `Email to ${mailbox.address}`,
    }, { conversationId: recorded.conversationId, respond: false }).catch((e) => console.warn(`[Mailbox ${mailbox.address}] lead not saved:`, e?.message ?? e));
  }

  if (mailbox.replyMode !== "off" && mailbox.chatbotId) {
    scheduleAnswer({
      userId: mailbox.userId, conversationId: recorded.conversationId, chatbotId: mailbox.chatbotId, channel: "email", style: EMAIL_STYLE,
      debounceMs: Number(process.env.MAIL_AI_DEBOUNCE_MS) || 2000,
      send: (text, kind, meta) => mailbox.replyMode === "auto"
        ? sendMailReply(mailbox.userId, recorded.conversationId, text, { senderType: kind, metadata: meta })
        : saveDraft(mailbox, recorded.conversationId, text, kind),
    });
  }
  return true;
}

// ── Replying ─────────────────────────────────────────────────────────────────────────

/** The email being answered: the latest one from the person that came through a mailbox. */
async function lastIncoming(userId: string, conversationId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT metadata FROM conversation_messages WHERE conversation_id = $1 AND user_id = $2 AND direction = 'inbound' AND metadata ? 'mailboxId'
     ORDER BY occurred_at DESC LIMIT 1`, [conversationId, userId]);
  return (rows[0]?.metadata ?? null) as null | { mailboxId: string; subject: string; messageId: string; references: string | null; providerId: string; threadId: string | null };
}

/** Whether this email conversation can be answered from a connected mailbox. */
export async function hasMailbox(userId: string, conversationId: string) {
  return Boolean(await lastIncoming(userId, conversationId));
}

/** Sends a reply in the same thread from the mailbox the email came to, and records it. */
export async function sendMailReply(userId: string, conversationId: string, text: string,
  opts: { senderType: "ai" | "staff" | "system"; senderId?: string | null; metadata?: Record<string, unknown>; subject?: string }) {
  const last = await lastIncoming(userId, conversationId);
  if (!last) throw new MailError(409, "This conversation has no email from a connected mailbox");
  const mailbox = await mailboxById(userId, last.mailboxId);
  const { rows } = await utcQuery(pool, `SELECT contact_address, source_id FROM conversations WHERE id = $1 AND user_id = $2`, [conversationId, userId]);
  const to = String(rows[0]?.contact_address || rows[0]?.source_id || "");
  if (!to.includes("@")) throw new MailError(409, "This conversation has no email address");
  const check = await precheckRecipient(userId, "email", to, "transactional");
  if (!check.allowed) throw new MailError(409, `Not sent: ${check.detail}`);
  const subject = opts.subject?.trim() || replySubject(last.subject);
  const full = withSignature(text, mailbox.signature);
  const transport = await transportFor(mailbox.connectionId, mailbox.provider);
  const sent = await transport.send({
    from: mailbox.address, fromName: mailbox.displayName, to, subject, text: full, html: textToHtml(text, mailbox.signature),
    inReplyTo: last.messageId, references: replyReferences(last.references, last.messageId), threadId: last.threadId, replyToProviderId: last.providerId,
  });
  await recordMessage({
    userId, channel: "email", threadKey: to, direction: "outbound", senderType: opts.senderType, senderId: opts.senderId ?? null, kind: "email",
    body: `${subject}\n\n${full}`, provider: mailbox.provider, providerMessageId: sent.messageId, deliveryStatus: "sent",
    metadata: { ...(opts.metadata ?? {}), mailboxId: mailbox.id, subject, inReplyTo: last.messageId },
  });
  return { messageId: sent.messageId };
}

/** Approval mode: the AI's answer waits on the conversation (one pending draft; a newer one replaces it). */
async function saveDraft(mailbox: Mailbox, conversationId: string, text: string, kind: "ai" | "system") {
  await utcQuery(pool,
    `UPDATE conversation_messages SET metadata = metadata || '{"status":"superseded"}'::jsonb
     WHERE conversation_id = $1 AND kind = 'draft' AND metadata->>'status' = 'pending'`, [conversationId]);
  await utcQuery(pool,
    `SELECT conv_add_message($1, $2, 'internal', 'ai', NULL, 'draft', $3, '[]'::jsonb, NULL, NULL, NULL, NULL, NULL, $4::jsonb, 'email_draft', $5, NULL)`,
    [conversationId, mailbox.userId, text, JSON.stringify({ status: "pending", mailboxId: mailbox.id, kind }), crypto.randomUUID()]);
}

async function draftOf(userId: string, conversationId: string, draftId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT id, body, metadata FROM conversation_messages WHERE id = $1 AND conversation_id = $2 AND user_id = $3 AND kind = 'draft'`, [draftId, conversationId, userId]);
  if (!rows[0]) throw new MailError(404, "Draft not found");
  if (rows[0].metadata?.status !== "pending") throw new MailError(409, "This draft was already sent or discarded");
  return rows[0];
}

/** One click: sends the draft (as written, or edited) in the thread. */
export async function sendDraft(userId: string, conversationId: string, draftId: string, edited: string | null, staff: { senderId: string | null; metadata: Record<string, unknown> }) {
  const d = await draftOf(userId, conversationId, draftId);
  const text = (edited ?? d.body ?? "").trim();
  if (!text) throw new MailError(400, "The draft is empty");
  await sendMailReply(userId, conversationId, text, { senderType: edited && edited.trim() !== d.body ? "staff" : "ai", senderId: staff.senderId, metadata: { ...staff.metadata, fromDraft: d.id } });
  await utcQuery(pool, `UPDATE conversation_messages SET metadata = metadata || '{"status":"sent"}'::jsonb WHERE id = $1`, [d.id]);
  return { sent: true };
}

export async function discardDraft(userId: string, conversationId: string, draftId: string) {
  const d = await draftOf(userId, conversationId, draftId);
  await utcQuery(pool, `UPDATE conversation_messages SET metadata = metadata || '{"status":"discarded"}'::jsonb WHERE id = $1`, [d.id]);
  return { discarded: true };
}

// ── Files ────────────────────────────────────────────────────────────────────────────

/** An attachment for signed-in staff of the account (always as a download: never rendered as a page). */
export async function fileFor(userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new MailError(404, "File not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM message_files WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rows[0]) throw new MailError(404, "File not found");
  const full = path.resolve(FILES_ROOT, rows[0].path);
  if (!full.startsWith(FILES_ROOT + path.sep)) throw new MailError(404, "File not found");
  return { path: full, name: rows[0].name as string, mime: rows[0].mime as string };
}
