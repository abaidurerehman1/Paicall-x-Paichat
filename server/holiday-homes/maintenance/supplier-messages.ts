/**
 * HHO-10 / HHO-13: talking to suppliers about a ticket. Every message — sent or received — is
 * kept on the ticket's timeline ("supplier_message"), so the ticket holds the whole conversation.
 *
 *   sendToSupplier()   WhatsApp first (kept in the supplier's WhatsApp thread too), else email.
 *                      WhatsApp only delivers free-form messages within 24 h of the supplier's last
 *                      message; outside it the email carries it, else the ticket says "call them".
 *   Each supplier request has a private link (/q/<token>, only its hash is stored) where the
 *   supplier can quote, decline, confirm and report the job done — for email-only suppliers too.
 *   Files they send (photos, quote / invoice PDFs) are private files on the ticket.
 */
import crypto from "crypto";
import type { Response } from "express";
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { getDomain } from "../../utils/domain";
import { importPlugin } from "../../utils/plugin-import";
import { emailService } from "../../services/email-service";
import { privateFiles, FileError } from "../../files/private-files";
import { HolidayHomesError } from "../properties";
import { addEvent, type Actor } from "./tickets";
import type { Supplier } from "./suppliers";

export const LINK_DAYS = 30;
export const newToken = () => crypto.randomBytes(24).toString("base64url");
export const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
export const supplierLink = (token: string) => `${getDomain().replace(/\/$/, "")}/q/${token}`;
export const digitsOf = (phone: string | null | undefined) => String(phone ?? "").replace(/\D/g, "");

export async function businessName(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT coalesce(nullif(w.legal_name, ''), nullif(u.company, ''), u.name) AS name FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]);
  return (rows[0]?.name as string) ?? "Your client";
}

const supplierActor = (s: Pick<Supplier, "id" | "name">): Actor => ({ type: "supplier", id: s.id, label: s.name });

type Meta = {
  metaWhatsAppService: {
    sendText: (u: string, to: string, text: string) => Promise<{ messageId: string }>;
    sendButtons: (u: string, to: string, text: string, b: Array<{ id: string; title: string }>) => Promise<{ messageId: string }>;
  };
};

/** Keeps a sent WhatsApp message in the supplier's thread: it shows in the inbox, and delivery updates land on it. */
async function keepInThread(userId: string, to: string, text: string, messageType: string, messageId: string, metadata: Record<string, unknown>) {
  try {
    const { whatsAppConversationService: store } = await importPlugin("plugins/messaging/services/whatsapp-conversation.service.ts");
    const conv = await store.getOrCreateConversation(userId, to, null);
    await store.addMessage({ conversationId: conv.id, userId, direction: "outbound", senderType: "system", messageType, content: text, metaMessageId: messageId, status: "sent", metadata });
  } catch (e: any) {
    console.warn("[Suppliers] message not kept in the WhatsApp thread:", e?.message ?? e);
  }
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export type SupplierSend = { sent: boolean; via: "whatsapp" | "email" | null; to: string | null; error?: string };

/**
 * One message to a supplier about a ticket, recorded on the ticket. `buttons` are WhatsApp reply
 * buttons (≤ 3, titles ≤ 20 characters); email gets the link instead.
 */
export async function sendToSupplier(userId: string, ticketId: string, s: Supplier, msg: {
  text: string; subject: string; requestId?: string | null; kind: string; buttons?: Array<{ id: string; title: string }>; link?: string | null;
}, actor: Actor = { type: "ai" }): Promise<SupplierSend> {
  const tried: string[] = [];
  let result: SupplierSend | null = null;
  if (s.whatsapp) {
    try {
      const { metaWhatsAppService: wa } = (await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts")) as Meta;
      const r = msg.buttons?.length ? await wa.sendButtons(userId, s.whatsapp, msg.text, msg.buttons) : await wa.sendText(userId, s.whatsapp, msg.text);
      await keepInThread(userId, s.whatsapp, msg.text, msg.buttons?.length ? "interactive" : "text", r.messageId, { source: "maintenance_supplier", ticketId, requestId: msg.requestId ?? null });
      result = { sent: true, via: "whatsapp", to: s.whatsapp };
    } catch (e: any) {
      tried.push(`WhatsApp: ${e?.message ?? e}`);
    }
  }
  if (!result && s.email) {
    const body = msg.link ? `${msg.text}\n\nOpen the job: ${msg.link}` : msg.text;
    const html = `<div style="font-family:Arial,sans-serif;white-space:pre-wrap;line-height:1.5">${escapeHtml(msg.text)}</div>`
      + (msg.link ? `<p><a href="${escapeHtml(msg.link)}" style="display:inline-block;padding:10px 16px;background:#111;color:#fff;border-radius:6px;text-decoration:none">Open the job</a></p>` : "");
    const r = await emailService.sendEmail(s.email, msg.subject, html, undefined, { text: body });
    if (r.success) result = { sent: true, via: "email", to: s.email };
    else tried.push(`email: ${r.error}`);
  }
  result ??= { sent: false, via: null, to: null, error: tried.join("; ") || "No WhatsApp or email for this supplier" };
  await addEvent(userId, ticketId, "supplier_message",
    result.sent ? `To ${s.name} (${result.via === "whatsapp" ? "WhatsApp" : "email"}): ${msg.text}` : `Not delivered to ${s.name} (${result.error}): ${msg.text}`,
    { direction: "out", supplierId: s.id, requestId: msg.requestId ?? null, kind: msg.kind, via: result.via, sent: result.sent }, actor);
  return result;
}

/** A message from the supplier, kept on the ticket. */
export async function recordFromSupplier(userId: string, ticketId: string, s: Pick<Supplier, "id" | "name">, text: string, data: Record<string, unknown>) {
  await addEvent(userId, ticketId, "supplier_message", `From ${s.name}: ${text || "(file)"}`, { direction: "in", supplierId: s.id, ...data }, supplierActor(s));
}

export { supplierActor };

// ── Files on the ticket ──────────────────────────────────────────────────────────────

export const ticketFiles = privateFiles("maintenance", "MAINTENANCE_FILES_DIR");
const MAX_TICKET_FILES = 40;

/** Keeps a file a supplier sent (WhatsApp media or link upload) on the ticket. */
export async function keepTicketFile(userId: string, ticketId: string, data: Buffer, mime: string, name: string, meta: { source: string; kind: "photo" | "document" }) {
  await assertTicketFileRoom(userId, ticketId);
  const file = await ticketFiles.adopt(userId, data, mime, name);
  await utcQuery(pool, `UPDATE maintenance_tickets SET files = files || $3::jsonb, updated_at = now() WHERE id = $1 AND user_id = $2`,
    [ticketId, userId, JSON.stringify([{ ...file, ...meta }])]);
  return { ...file, ...meta };
}

/** Room for one more file on the ticket (checked before an upload is accepted). */
export async function assertTicketFileRoom(userId: string, ticketId: string) {
  const { rows } = await utcQuery(pool, `SELECT jsonb_array_length(files) AS n FROM maintenance_tickets WHERE id = $1 AND user_id = $2`, [ticketId, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "Ticket not found");
  if (rows[0].n >= MAX_TICKET_FILES) throw new FileError(400, `A ticket keeps up to ${MAX_TICKET_FILES} files`);
}

/** A file uploaded on the supplier's link page, kept on the ticket. */
export async function addUploadedTicketFile(userId: string, ticketId: string, upload: Express.Multer.File | undefined, meta: { source: string; kind: "photo" | "document" }) {
  const file = ticketFiles.describe(upload);
  try {
    await utcQuery(pool, `UPDATE maintenance_tickets SET files = files || $3::jsonb, updated_at = now() WHERE id = $1 AND user_id = $2`,
      [ticketId, userId, JSON.stringify([{ ...file, ...meta, kind: file.mime === "application/pdf" ? "document" : meta.kind }])]);
  } catch (e) {
    ticketFiles.discardUpload(upload);
    throw e;
  }
  return file;
}

export async function sendTicketFile(userId: string, ticketId: string, fileId: string, res: Response) {
  const { rows } = await utcQuery(pool, `SELECT files FROM maintenance_tickets WHERE id = $1 AND user_id = $2`, [ticketId, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "Ticket not found");
  ticketFiles.send(userId, (rows[0].files ?? []).find((f: { id: string }) => f.id === fileId), res);
}
