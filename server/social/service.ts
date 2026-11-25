/**
 * CHT-03: Facebook Messenger and Instagram DMs with the same AI employee, through the Facebook & Instagram
 * connection (INB-03 pages and their page tokens).
 *
 *   Switch on      per page (Settings → Messaging → Messenger & Instagram); the page's webhook subscription gets
 *                  `messages`. Instagram DMs arrive for the Instagram account linked to the page — or, without a
 *                  page, for an account connected with "Connect Instagram" (Unified Login, server/instagram/service.ts), which then
 *                  takes that account's DMs instead of the page.
 *   Incoming       Meta posts to /api/webhooks/messaging/meta (object "page" = Messenger, "instagram" = Instagram).
 *                  Each sender is a contact, matched by their Messenger / Instagram id (a contact identity), with
 *                  their profile name; the message goes into the unified Inbox.
 *   AI             with AI replies on, the chatbot answers (conversations-ai/answer.ts: handover, memory,
 *                  qualification, its actions). Staff can take over and reply from the Inbox.
 *   24 hours       Meta allows replies within 24 hours of the person's last message; a later reply is refused
 *                  with that reason.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOrCreateWorkspace } from "../services/workspace";
import { recordMessage } from "../services/conversations";
import { graph, MetaTokenError, pageToken, syncPageSubscription, tokenFailed } from "../meta-leads/service";
import { scheduleAnswer } from "../conversations-ai/answer";
import { INSTAGRAM_MESSAGES_OFF, isInstagramAccessError } from "@shared/instagram-messaging";

export type Platform = "messenger" | "instagram";

export class SocialError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export interface SocialSettings { aiEnabled: boolean; chatbotId: string | null }
const DEFAULT_SETTINGS: SocialSettings = { aiEnabled: false, chatbotId: null };
const MAX_TEXT: Record<Platform, number> = { messenger: 2000, instagram: 1000 };
const DEBOUNCE_MS = Number(process.env.SOCIAL_AI_DEBOUNCE_MS) || 1500;
const STYLE: Record<Platform, string> = {
  messenger: "You are replying in Facebook Messenger: friendly and short (2–4 sentences), plain text, no markdown.",
  instagram: "You are replying to an Instagram DM: friendly and short (1–3 sentences), plain text, no markdown.",
};

export async function getSocialSettings(userId: string): Promise<SocialSettings> {
  const { rows } = await utcQuery(pool, `SELECT social_settings FROM workspaces WHERE user_id = $1`, [userId]);
  const r = rows[0]?.social_settings ?? {};
  return { aiEnabled: r.aiEnabled === true, chatbotId: typeof r.chatbotId === "string" ? r.chatbotId : null };
}

export async function saveSocialSettings(userId: string, raw: any) {
  const cur = await getSocialSettings(userId);
  const next: SocialSettings = {
    aiEnabled: typeof raw?.aiEnabled === "boolean" ? raw.aiEnabled : cur.aiEnabled,
    chatbotId: raw?.chatbotId === undefined ? cur.chatbotId : (typeof raw.chatbotId === "string" && raw.chatbotId) || null,
  };
  if (next.aiEnabled && !next.chatbotId) throw new SocialError(400, "Choose the chatbot that answers DMs");
  if (next.chatbotId) {
    const { rows } = await utcQuery(pool, `SELECT 1 FROM chat_chatbots WHERE id = $1 AND user_id = $2`, [next.chatbotId, userId]);
    if (!rows[0]) throw new SocialError(400, "That chatbot is not in this account");
  }
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET social_settings = $2::jsonb, updated_at = now() WHERE user_id = $1`, [userId, JSON.stringify(next)]);
  return next;
}

/** A Graph permission error means the connection lacks the messaging permissions (connected before CHT-03). */
const isPermissionError = (e: unknown) => /\(#(10|200|230|3)\)|permission/i.test(e instanceof Error ? e.message : String(e));

/** Turns Messenger + Instagram DMs on or off for a page. */
export async function setPageMessaging(userId: string, pageRowId: string, enabled: boolean) {
  const { rows } = await utcQuery(pool, `SELECT id, connection_id FROM meta_lead_pages WHERE id = $1 AND user_id = $2`, [pageRowId, userId]);
  const page = rows[0];
  if (!page) throw new SocialError(404, "Page not found");
  await utcQuery(pool, `UPDATE meta_lead_pages SET messaging_enabled = $2, updated_at = now() AT TIME ZONE 'UTC' WHERE id = $1`, [page.id, enabled]);
  try {
    await syncPageSubscription(page.id);
  } catch (e) {
    await utcQuery(pool, `UPDATE meta_lead_pages SET messaging_enabled = $2 WHERE id = $1`, [page.id, !enabled]);
    if (e instanceof MetaTokenError) {
      await tokenFailed(page.connection_id, page.id, e);
      throw new SocialError(409, "Facebook access expired or was revoked. Reconnect Facebook in Integrations.");
    }
    if (isPermissionError(e)) throw new SocialError(409, "Facebook didn't allow messages for this page. Reconnect Facebook and allow Messenger and Instagram messages.");
    throw new SocialError(502, e instanceof Error ? e.message : String(e));
  }
  return { enabled };
}

// ── Where a conversation is received and answered ────────────────────────────────────

/**
 * A Facebook Page (Messenger, and the Instagram account linked to it) or an Instagram account connected with
 * "Connect Instagram" (Unified Login). Each inbound message keeps it in its metadata, so replies leave from the same place.
 */
type Via = { kind: "page"; row: any } | { kind: "instagram"; row: any };
/** How a stored message names its Via: { pageRowId } or { igAccountRowId }. */
export type ViaRef = { pageRowId: string } | { igAccountRowId: string };

const viaMetadata = (via: Via) => via.kind === "page"
  ? { pageRowId: via.row.id, pageId: via.row.page_id }
  : { igAccountRowId: via.row.id, igUserId: via.row.ig_user_id };
const viaRef = (via: Via): ViaRef => (via.kind === "page" ? { pageRowId: via.row.id } : { igAccountRowId: via.row.id });

/**
 * Who receives a DM sent to a Page ID (Messenger) or an Instagram account ID. An Instagram account connected with
 * "Connect Instagram" takes its DMs; the same account linked to one of that workspace's Pages doesn't take them too.
 */
async function receiversFor(platform: Platform, accountId: string): Promise<Via[]> {
  const { rows: pages } = await utcQuery(pool,
    `SELECT p.*, c.status AS connection_status FROM meta_lead_pages p JOIN integration_connections c ON c.id = p.connection_id
     WHERE p.messaging_enabled AND c.status <> 'disconnected' AND ${platform === "messenger" ? "p.page_id" : "p.ig_account_id"} = $1`, [accountId]);
  if (platform === "messenger") return pages.map((row) => ({ kind: "page" as const, row }));
  const { accountsReceiving } = await import("../instagram/service");
  const direct = await accountsReceiving(accountId);
  const directUsers = new Set(direct.map((a: any) => a.user_id));
  return [
    ...direct.map((row: any) => ({ kind: "instagram" as const, row })),
    ...pages.filter((p) => !directUsers.has(p.user_id)).map((row) => ({ kind: "page" as const, row })),
  ];
}

// ── Contacts ─────────────────────────────────────────────────────────────────────────

/** A sender's profile as the Page (Facebook Graph) or the Instagram connection (the business's token) can read it. */
async function senderProfileVia(via: Via, platform: Platform, senderId: string): Promise<{ name: string | null; username: string | null } | null> {
  if (via.kind === "instagram") {
    const { senderProfile } = await import("../instagram/service");
    return senderProfile(via.row, senderId);
  }
  try {
    const p = await graph(senderId, pageToken(via.row), { params: { fields: platform === "messenger" ? "first_name,last_name" : "name,username" } });
    return { name: (platform === "messenger" ? [p.first_name, p.last_name].filter(Boolean).join(" ") : p.name || p.username) || null, username: p.username ?? null };
  } catch {
    return null; // profile not readable: the contact gets a generic name
  }
}

/** The contact behind a Messenger / Instagram id (created with their profile name the first time). */
async function contactFor(userId: string, platform: Platform, senderId: string, via: Via): Promise<{ id: string; name: string | null }> {
  const type = platform === "messenger" ? "facebook" : "instagram";
  const { rows } = await utcQuery(pool,
    `SELECT i.contact_id, g.display_name FROM global_contact_identities i JOIN global_contacts g ON g.id = i.contact_id
     WHERE i.user_id = $1 AND i.type = $2 AND i.match_key = $3 LIMIT 1`, [userId, type, senderId]).catch(() => ({ rows: [] as any[] }));
  if (rows[0]) return { id: rows[0].contact_id, name: rows[0].display_name ?? null };
  const profile = await senderProfileVia(via, platform, senderId);
  const name = profile?.name ?? null;
  const handle = profile?.username ? `@${profile.username}` : null;
  const label = name ?? (platform === "messenger" ? "Messenger user" : "Instagram user");
  const { rows: made } = await utcQuery(pool, `SELECT gc_resolve($1, NULL, NULL, NULL, NULL, $2, NULL, $3, true) AS id`, [userId, label, platform]);
  const id = made[0].id as string;
  await utcQuery(pool,
    `INSERT INTO global_contact_identities (contact_id, user_id, type, value, match_key, source) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (user_id, type, match_key) DO NOTHING`, [id, userId, type, handle ?? senderId, senderId, platform]);
  return { id, name };
}

// ── Incoming ─────────────────────────────────────────────────────────────────────────

const describeAttachments = (atts: any[] | undefined) =>
  (atts ?? []).map((a) => `[${a?.type === "image" ? "photo" : a?.type ?? "attachment"}]`).join(" ");

/** One webhook entry of object "page" (Messenger) or "instagram". Returns how many messages were taken in. */
export async function handleMessagingEntry(object: "page" | "instagram", entry: any) {
  const platform: Platform = object === "page" ? "messenger" : "instagram";
  let n = 0;
  for (const ev of Array.isArray(entry?.messaging) ? entry.messaging : []) {
    const msg = ev?.message;
    // Our own replies come back as echoes; is_self marks a test message to the account itself.
    if (!msg || msg.is_echo || msg.is_self || !ev.sender?.id || !msg.mid) continue;
    const body = String(msg.text ?? "").trim() || describeAttachments(msg.attachments);
    if (!body) continue;
    const accountId = String(ev.recipient?.id ?? entry?.id ?? "");
    for (const via of await receiversFor(platform, accountId)) {
      try {
        await takeIn(via, platform, String(ev.sender.id), String(msg.mid), body, ev.timestamp ? new Date(Number(ev.timestamp)) : new Date());
        n++;
      } catch (e: any) {
        if (via.kind === "page" && e instanceof MetaTokenError) await tokenFailed(via.row.connection_id, via.row.id, e);
        else console.error(`[${platform}] message not taken in:`, e?.message ?? e);
      }
    }
  }
  return n;
}

async function takeIn(via: Via, platform: Platform, senderId: string, mid: string, body: string, at: Date) {
  const userId = via.row.user_id as string;
  const contact = await contactFor(userId, platform, senderId, via);
  const recorded = await recordMessage({
    userId, channel: platform, threadKey: senderId, direction: "inbound", senderType: "contact", body, occurredAt: at,
    provider: "meta", providerMessageId: mid, deliveryStatus: "received", contactId: contact.id, contact: { name: contact.name },
    metadata: { ...viaMetadata(via), platform },
  });
  const s = await getSocialSettings(userId);
  if (!s.aiEnabled || !s.chatbotId) return;
  scheduleAnswer({
    userId, conversationId: recorded.conversationId, chatbotId: s.chatbotId, channel: platform, style: STYLE[platform], debounceMs: DEBOUNCE_MS,
    send: (text, kind, meta) => sendSocial(userId, viaRef(via), platform, senderId, text, { senderType: kind, metadata: meta }),
  });
}

// ── Sending ──────────────────────────────────────────────────────────────────────────

/** Sends a DM from the page or the Instagram account and records it in the conversation. */
export async function sendSocial(userId: string, via: ViaRef, platform: Platform, recipientId: string, text: string,
  opts: { senderType: "ai" | "staff" | "system"; senderId?: string | null; metadata?: Record<string, unknown> }) {
  const body = text.length > MAX_TEXT[platform] ? `${text.slice(0, MAX_TEXT[platform] - 1)}…` : text;
  const messageId = "igAccountRowId" in via
    ? await sendFromInstagramAccount(userId, via.igAccountRowId, recipientId, body)
    : await sendFromPage(userId, via.pageRowId, platform, recipientId, body);
  await recordMessage({
    userId, channel: platform, threadKey: recipientId, direction: "outbound", senderType: opts.senderType, senderId: opts.senderId ?? null, body,
    provider: "meta", providerMessageId: messageId, deliveryStatus: "sent",
    metadata: { ...(opts.metadata ?? {}), ...via, platform },
  });
}

/** "Connect Instagram": from the account, with the business's token. */
async function sendFromInstagramAccount(userId: string, accountRowId: string, recipientId: string, text: string): Promise<string> {
  const { InstagramError, sendDirect } = await import("../instagram/service");
  try {
    return await sendDirect(accountRowId, userId, recipientId, text);
  } catch (e) {
    if (e instanceof InstagramError) throw new SocialError(e.status, e.message);
    throw e;
  }
}

/** A Facebook Page (Messenger, or its linked Instagram account): the Graph API with the page token. */
async function sendFromPage(userId: string, pageRowId: string, platform: Platform, recipientId: string, text: string): Promise<string> {
  const { rows } = await utcQuery(pool, `SELECT * FROM meta_lead_pages WHERE id = $1 AND user_id = $2`, [pageRowId, userId]);
  const page = rows[0];
  if (!page) throw new SocialError(404, "The page is no longer connected");
  try {
    const sent = await graph(`${page.page_id}/messages`, pageToken(page), {
      method: "POST",
      params: { recipient: JSON.stringify({ id: recipientId }), messaging_type: "RESPONSE", message: JSON.stringify({ text }) },
    });
    return String(sent?.message_id ?? `${Date.now()}`);
  } catch (e) {
    if (e instanceof MetaTokenError) {
      await tokenFailed(page.connection_id, page.id, e);
      throw new SocialError(409, "Facebook access expired or was revoked. Reconnect Facebook in Integrations.");
    }
    const msg = e instanceof Error ? e.message : String(e);
    if (platform === "instagram" && isInstagramAccessError(msg)) {
      // Shown on the page in Settings → Messaging until "Check again" (or reconnecting) clears it.
      await utcQuery(pool, `UPDATE meta_lead_pages SET last_error = $2 WHERE id = $1`, [page.id, INSTAGRAM_MESSAGES_OFF]);
      throw new SocialError(409, INSTAGRAM_MESSAGES_OFF);
    }
    if (/outside of allowed window|\(#10\)|24 hour/i.test(msg)) {
      throw new SocialError(409, `${platform === "messenger" ? "Messenger" : "Instagram"} only allows replies within 24 hours of the person's last message.`);
    }
    throw new SocialError(502, msg);
  }
}

/** Inbox reply on a Messenger / Instagram conversation: from the page or Instagram account the person wrote to. */
export async function replySocial(userId: string, conv: { id: string; channel: string; source_id: string }, text: string, staff: { senderId: string | null; metadata: Record<string, unknown> }) {
  const platform = conv.channel as Platform;
  const { rows } = await utcQuery(pool,
    `SELECT metadata->>'pageRowId' AS page, metadata->>'igAccountRowId' AS ig FROM conversation_messages
     WHERE conversation_id = $1 AND direction = 'inbound' AND (metadata ? 'pageRowId' OR metadata ? 'igAccountRowId')
     ORDER BY created_at DESC LIMIT 1`, [conv.id]);
  const via: ViaRef | null = rows[0]?.ig ? { igAccountRowId: rows[0].ig } : rows[0]?.page ? { pageRowId: rows[0].page } : null;
  if (!via) throw new SocialError(409, "This conversation's page or Instagram account is not connected");
  await sendSocial(userId, via, platform, conv.source_id, text, { senderType: "staff", senderId: staff.senderId, metadata: staff.metadata });
}
