/**
 * INB-12: email inbox rules shared by server and tests — which emails are enquiries (not newsletters, bounces or
 * auto-replies), the new text of a reply (without the quoted history), reply subjects and threading headers, and the
 * mailbox settings. Pure; unit-tested in server/tests/mail.test.ts.
 */

export const REPLY_MODES = ["off", "draft", "auto"] as const;
export type ReplyMode = (typeof REPLY_MODES)[number];
export const REPLY_MODE_LABEL: Record<ReplyMode, string> = {
  off: "Inbox only (no AI)", draft: "AI drafts, a person sends (one click)", auto: "AI replies on its own",
};

export interface MailboxSettings { replyMode: ReplyMode; chatbotId: string | null; signature: string | null; createLeads: boolean }

export class MailInputError extends Error {}

export function normalizeMailboxSettings(raw: unknown, base: MailboxSettings): MailboxSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const out = { ...base };
  if (r.replyMode !== undefined) {
    if (!(REPLY_MODES as readonly string[]).includes(r.replyMode)) throw new MailInputError(`Reply mode: ${REPLY_MODES.join(", ")}`);
    out.replyMode = r.replyMode;
  }
  if (r.chatbotId !== undefined) out.chatbotId = typeof r.chatbotId === "string" && r.chatbotId ? r.chatbotId : null;
  if (r.signature !== undefined) out.signature = typeof r.signature === "string" && r.signature.trim() ? r.signature.trim().slice(0, 1000) : null;
  if (r.createLeads !== undefined) out.createLeads = r.createLeads === true;
  if (out.replyMode !== "off" && !out.chatbotId) throw new MailInputError("Choose the chatbot that writes the replies");
  return out;
}

/**
 * Whether the address is a machine that sends mail nobody answers. The words can be anywhere in the
 * local part, as big senders put them last (google-gemini-noreply@, facebook-noreply@,
 * calendar-notification@), so the local part is split on - _ . + :
 *   - "noreply", "donotreply", "mailerdaemon" anywhere once the separators are removed
 *     (no-reply, do_not_reply, MAILER-DAEMON, googlenoreply …);
 *   - "bounce(s)", "notification(s)", "postmaster" as whole words, so ordinary names that only
 *     contain them are not caught.
 */
export function isAutomatedSender(address: string): boolean {
  const local = address.toLowerCase().split("@")[0] ?? "";
  if (!local) return false;
  const joined = local.replace(/[-_.+]/g, "");
  if (/noreply|donotreply|mailerdaemon/.test(joined)) return true;
  const words = local.split(/[-_.+]+/);
  return words.some((w) => /^(bounces?|notifications?|postmaster)$/.test(w));
}

/**
 * Whether an incoming email is a person's message worth a conversation, a lead and an answer.
 * Skipped: our own address, bounces / no-reply senders, auto-replies, bulk mail and newsletters.
 */
export function isEnquiry(m: { from: string | null; to: string; headers: Record<string, string | undefined> }): { ok: boolean; reason?: string } {
  const from = (m.from ?? "").toLowerCase();
  const h = (k: string) => (m.headers[k.toLowerCase()] ?? "").toLowerCase();
  if (!from || !from.includes("@")) return { ok: false, reason: "no sender" };
  if (from === m.to.toLowerCase()) return { ok: false, reason: "sent by this mailbox" };
  if (isAutomatedSender(from)) return { ok: false, reason: "automated sender" };
  if (h("auto-submitted") && h("auto-submitted") !== "no") return { ok: false, reason: "auto-reply" };
  if (h("x-autoreply") || h("x-autorespond") || /auto[- ]?reply|out of (the )?office/.test(h("subject"))) return { ok: false, reason: "auto-reply" };
  if (/^(bulk|list|junk)$/.test(h("precedence"))) return { ok: false, reason: "bulk mail" };
  if (h("list-id") || h("list-unsubscribe")) return { ok: false, reason: "newsletter" };
  return { ok: true };
}

/** A phone mail app's automatic footer ("Get Outlook for Android", "Sent from my iPhone"): the end of what they wrote. */
const MOBILE_SIGNATURE = /^(get outlook for (android|ios)\b|sent from my (iphone|ipad|android|samsung|galaxy|huawei|xiaomi|mobile|phone|smartphone|blackberry)\b|sent from (outlook|yahoo mail|mail) for (android|ios|windows)\b)/i;

/**
 * The new part of a reply: quoted history ("On … wrote:", "> …", "-----Original Message-----", Outlook headers, the
 * "_____" line Outlook puts above them) and a phone app's automatic footer cut off.
 */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*>/.test(l)) break;
    if (/^_{8,}\s*$/.test(l.trim())) break;
    if (MOBILE_SIGNATURE.test(l.trim())) break;
    if (/^-{2,}\s*(original message|forwarded message)\s*-{2,}/i.test(l.trim())) break;
    if (/^on .{3,200} wrote:\s*$/i.test(l.trim()) || (/^on .{3,200}$/i.test(l.trim()) && /wrote:\s*$/i.test(lines[i + 1] ?? ""))) break;
    if (/^from:\s.+/i.test(l.trim()) && /^(sent|date):\s/i.test((lines[i + 1] ?? "").trim())) break;
    out.push(l);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() || text.trim();
}

/** An email as stored in a conversation ("<subject>\n\n<text>") without its subject line: what the person wrote. */
export function withoutSubject(body: string, subject: string | null | undefined): string {
  const s = (subject ?? "").trim();
  return s && body.startsWith(s) ? body.slice(s.length).trim() || body : body;
}

/** "Re: <subject>" without stacking prefixes. */
export const replySubject = (subject: string | null | undefined) => {
  const s = (subject ?? "").trim() || "your message";
  return /^(re|aw|sv):/i.test(s) ? s : `Re: ${s}`;
};

/** References header for a reply: the original's references plus its Message-ID (kept to the last 20). */
export function replyReferences(references: string | string[] | null | undefined, messageId: string | null | undefined): string | null {
  const list = (Array.isArray(references) ? references : (references ?? "").split(/\s+/)).map((x) => x.trim()).filter(Boolean);
  if (messageId && !list.includes(messageId)) list.push(messageId);
  return list.length ? list.slice(-20).join(" ") : null;
}

/** Plain text → simple HTML paragraphs (escaped), with the signature below. */
export function textToHtml(text: string, signature?: string | null) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const paras = text.trim().split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  return `<div style="font-family:Arial,sans-serif;line-height:1.5">${paras}${signature ? `<p style="color:#555">${esc(signature).replace(/\n/g, "<br>")}</p>` : ""}</div>`;
}

export const withSignature = (text: string, signature?: string | null) => (signature ? `${text.trim()}\n\n${signature}` : text.trim());
