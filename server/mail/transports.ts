/**
 * INB-12: reading new mail and sending replies, per kind of mailbox — one interface, three transports:
 *
 *   gmail      Gmail API: new mail from the history since the last check (INBOX, messageAdded), raw MIME; replies
 *              sent as MIME into the same Gmail thread (threadId + In-Reply-To / References).
 *   microsoft  Microsoft Graph: new mail from the inbox delta, MIME ($value); replies with /messages/{id}/reply
 *              (Outlook keeps the conversation).
 *   imap       any mailbox: IMAP for new mail (UIDs above the last one seen), SMTP for replies with threading headers.
 *
 * The first check only remembers where the mailbox is: mail already there is not imported or answered.
 * GMAIL_API_BASE / MS_GRAPH_API_BASE: development and tests only.
 */
import crypto from "crypto";
import type { ProviderContext } from "../integrations/types";
import { ConnectionBrokenError } from "../integrations/types";

export interface RawMail { raw: Buffer; providerId: string; threadId?: string | null }
export interface OutgoingMail {
  from: string; fromName?: string | null; to: string; subject: string; text: string; html: string;
  inReplyTo?: string | null; references?: string | null;
  /** Gmail thread / Graph message being answered. */
  threadId?: string | null; replyToProviderId?: string | null;
}
export interface MailTransport {
  fetchNew(cursor: Record<string, unknown> | null): Promise<{ messages: RawMail[]; cursor: Record<string, unknown> }>;
  send(m: OutgoingMail): Promise<{ messageId: string; providerId: string | null }>;
}

const devBase = (name: string, fallback: string) => (process.env.NODE_ENV !== "production" && process.env[name]) || fallback;
const newMessageId = (from: string) => `<${crypto.randomUUID()}@${from.split("@")[1] || "mail.local"}>`;
const MAX_PER_CHECK = 50;

/**
 * nodemailer's composer, by its file: the production build runs as an ES module, where Node doesn't resolve a
 * directory ("nodemailer/lib/mail-composer") and every reply from a connected mailbox failed.
 */
export const MAIL_COMPOSER_MODULE = "nodemailer/lib/mail-composer/index.js";

/** RFC 822 bytes for a reply (nodemailer's composer: encoding, threading headers, our Message-ID). */
async function compose(m: OutgoingMail, messageId: string): Promise<Buffer> {
  const MailComposer = (await import(MAIL_COMPOSER_MODULE)).default as any;
  const mail = new MailComposer({
    from: m.fromName ? { name: m.fromName, address: m.from } : m.from, to: m.to, subject: m.subject, text: m.text, html: m.html, messageId,
    ...(m.inReplyTo ? { inReplyTo: m.inReplyTo } : {}), ...(m.references ? { references: m.references } : {}),
  });
  return new Promise((resolve, reject) => mail.compile().build((err: Error | null, msg: Buffer) => (err ? reject(err) : resolve(msg))));
}

async function json(res: Response) {
  const t = await res.text();
  try { return t ? JSON.parse(t) : {}; } catch { return { raw: t.slice(0, 300) }; }
}

// ── Gmail ────────────────────────────────────────────────────────────────────────────

export function gmailTransport(ctx: ProviderContext): MailTransport {
  const base = () => `${devBase("GMAIL_API_BASE", "https://gmail.googleapis.com")}/gmail/v1/users/me`;
  const get = async (path: string) => {
    const res = await ctx.authorizedFetch(`${base()}${path}`);
    const data = await json(res);
    if (res.status === 401 || res.status === 403) throw new ConnectionBrokenError(`Gmail refused access (${res.status}): ${data?.error?.message || "reconnect the mailbox"}`);
    return { res, data };
  };
  return {
    async fetchNew(cursor) {
      const start = typeof cursor?.historyId === "string" ? cursor.historyId : null;
      const profile = async () => {
        const { res, data } = await get("/profile");
        if (!res.ok || !data.historyId) throw new Error(`Gmail profile failed (${res.status})`);
        return String(data.historyId);
      };
      if (!start) return { messages: [], cursor: { historyId: await profile() } };
      const ids: Array<{ id: string; threadId: string | null }> = [];
      let page: string | undefined;
      let latest = start;
      for (let i = 0; i < 10; i++) {
        const q = new URLSearchParams({ startHistoryId: start, historyTypes: "messageAdded", labelId: "INBOX", ...(page ? { pageToken: page } : {}) });
        const { res, data } = await get(`/history?${q}`);
        if (res.status === 404) return { messages: [], cursor: { historyId: await profile() } }; // history expired: start again from now
        if (!res.ok) throw new Error(`Gmail history failed (${res.status}): ${data?.error?.message ?? ""}`);
        for (const h of data.history ?? []) {
          for (const a of h.messagesAdded ?? []) {
            const labels: string[] = a.message?.labelIds ?? [];
            if (a.message?.id && labels.includes("INBOX") && !labels.includes("SENT") && !labels.includes("DRAFT")) ids.push({ id: a.message.id, threadId: a.message.threadId ?? null });
          }
        }
        if (data.historyId) latest = String(data.historyId);
        page = data.nextPageToken;
        if (!page) break;
      }
      const messages: RawMail[] = [];
      for (const m of ids.slice(0, MAX_PER_CHECK)) {
        const { res, data } = await get(`/messages/${encodeURIComponent(m.id)}?format=raw`);
        if (!res.ok || !data.raw) continue;
        messages.push({ raw: Buffer.from(String(data.raw), "base64url"), providerId: m.id, threadId: data.threadId ?? m.threadId });
      }
      return { messages, cursor: { historyId: latest } };
    },
    async send(m) {
      const messageId = newMessageId(m.from);
      const raw = (await compose(m, messageId)).toString("base64url");
      const res = await ctx.authorizedFetch(`${base()}/messages/send`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ raw, ...(m.threadId ? { threadId: m.threadId } : {}) }),
      });
      const data = await json(res);
      if (!res.ok) throw new Error(`Gmail did not send (${res.status}): ${data?.error?.message ?? ""}`);
      return { messageId, providerId: data.id ?? null };
    },
  };
}

// ── Microsoft 365 / Outlook ──────────────────────────────────────────────────────────

export function microsoftTransport(ctx: ProviderContext): MailTransport {
  const base = () => devBase("MS_GRAPH_API_BASE", "https://graph.microsoft.com/v1.0");
  const call = async (url: string, init?: RequestInit) => {
    const res = await ctx.authorizedFetch(url.startsWith("http") ? url : `${base()}${url}`, init);
    if (res.status === 401 || res.status === 403) throw new ConnectionBrokenError(`Microsoft refused access (${res.status}): reconnect the mailbox`);
    return res;
  };
  return {
    async fetchNew(cursor) {
      let url: string | null = typeof cursor?.deltaLink === "string" ? cursor.deltaLink : `/me/mailFolders/inbox/messages/delta?$select=id,conversationId,isDraft`;
      const first = typeof cursor?.deltaLink !== "string";
      const found: Array<{ id: string; conversationId: string | null }> = [];
      let deltaLink: string | null = null;
      for (let i = 0; url && i < 50; i++) {
        const res = await call(url);
        const data = await json(res);
        if (res.status === 410) return { messages: [], cursor: {} }; // delta expired: start again from now
        if (!res.ok) throw new Error(`Microsoft mail failed (${res.status}): ${data?.error?.message ?? ""}`);
        for (const v of data.value ?? []) if (!v["@removed"] && !v.isDraft && v.id) found.push({ id: v.id, conversationId: v.conversationId ?? null });
        url = data["@odata.nextLink"] ?? null;
        deltaLink = data["@odata.deltaLink"] ?? deltaLink;
      }
      if (first) return { messages: [], cursor: deltaLink ? { deltaLink } : {} };
      const messages: RawMail[] = [];
      for (const m of found.slice(0, MAX_PER_CHECK)) {
        const res = await call(`/me/messages/${encodeURIComponent(m.id)}/$value`);
        if (!res.ok) continue;
        messages.push({ raw: Buffer.from(await res.arrayBuffer()), providerId: m.id, threadId: m.conversationId });
      }
      return { messages, cursor: deltaLink ? { deltaLink } : (cursor ?? {}) };
    },
    async send(m) {
      // Outlook's reply keeps the thread; a new message only when there is nothing to reply to.
      if (m.replyToProviderId) {
        const res = await call(`/me/messages/${encodeURIComponent(m.replyToProviderId)}/reply`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ comment: m.html }),
        });
        if (!res.ok) throw new Error(`Microsoft did not send (${res.status}): ${(await json(res))?.error?.message ?? ""}`);
        return { messageId: `graph-reply:${crypto.randomUUID()}`, providerId: null };
      }
      const res = await call(`/me/sendMail`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: { subject: m.subject, body: { contentType: "HTML", content: m.html }, toRecipients: [{ emailAddress: { address: m.to } }] } }),
      });
      if (!res.ok) throw new Error(`Microsoft did not send (${res.status}): ${(await json(res))?.error?.message ?? ""}`);
      return { messageId: `graph-mail:${crypto.randomUUID()}`, providerId: null };
    },
  };
}

// ── IMAP / SMTP ──────────────────────────────────────────────────────────────────────

export interface ImapFields { email: string; password: string; imapHost: string; imapPort?: string; smtpHost: string; smtpPort?: string; username?: string }

export async function imapLoginTest(f: ImapFields) {
  const { ImapFlow } = await import("imapflow");
  const client = new ImapFlow({ host: f.imapHost, port: Number(f.imapPort || 993), secure: Number(f.imapPort || 993) === 993, auth: { user: f.username || f.email, pass: f.password }, logger: false });
  await client.connect();
  await client.logout().catch(() => {});
}

export function imapTransport(f: ImapFields): MailTransport {
  return {
    async fetchNew(cursor) {
      const { ImapFlow } = await import("imapflow");
      const port = Number(f.imapPort || 993);
      const client = new ImapFlow({ host: f.imapHost, port, secure: port === 993, auth: { user: f.username || f.email, pass: f.password }, logger: false });
      await client.connect();
      try {
        const box = await client.mailboxOpen("INBOX", { readOnly: true });
        const validity = String(box.uidValidity);
        const last = Number(cursor?.lastUid ?? 0);
        if (cursor?.uidValidity !== validity || !last) return { messages: [], cursor: { uidValidity: validity, lastUid: Math.max(0, Number(box.uidNext) - 1) } };
        const messages: RawMail[] = [];
        let max = last;
        for await (const m of client.fetch(`${last + 1}:*`, { uid: true, source: true }, { uid: true })) {
          if (m.uid <= last || !m.source) continue; // "N:*" also returns the newest message when nothing is newer
          messages.push({ raw: m.source, providerId: `uid:${validity}:${m.uid}` });
          max = Math.max(max, m.uid);
          if (messages.length >= MAX_PER_CHECK) break;
        }
        return { messages, cursor: { uidValidity: validity, lastUid: max } };
      } finally {
        await client.logout().catch(() => {});
      }
    },
    async send(m) {
      const nodemailer = (await import("nodemailer")).default;
      const port = Number(f.smtpPort || 465);
      const transport = nodemailer.createTransport({ host: f.smtpHost, port, secure: port === 465, auth: { user: f.username || f.email, pass: f.password } });
      const messageId = newMessageId(m.from);
      await transport.sendMail({
        from: m.fromName ? { name: m.fromName, address: m.from } : m.from, to: m.to, subject: m.subject, text: m.text, html: m.html, messageId,
        ...(m.inReplyTo ? { inReplyTo: m.inReplyTo } : {}), ...(m.references ? { references: m.references } : {}),
      });
      return { messageId, providerId: null };
    },
  };
}
