/**
 * HHO-07: what happens when a guest writes about a problem (called for each new guest message,
 * before the AI answers — PMS messages and WhatsApp messages from a guest with a current stay).
 *
 *   1. A reply to troubleshooting steps: "works now" closes the issue; "still not working" opens a ticket.
 *   2. A new problem (classify.ts):
 *      - Wi-Fi / AC: troubleshooting steps from the property's details first; a ticket only if they fail.
 *      - anything else: a ticket at once, with the guest's messages, photos and the property's
 *        appliance details; the guest is told it is reported.
 *      - an emergency (water leak, gas, fire, sparks, injury, locked out at night): the host is
 *        alerted at once (dashboard, email, WhatsApp) and the guest gets safety advice.
 *   3. The same problem again while its ticket is open: added to that ticket, no duplicate.
 *
 * Tickets and alerts happen even when the AI is off or staff handle the conversation; the guest is
 * only messaged automatically when replies are allowed (settings.issueTriage.replyToGuest and the
 * conversation not handled by staff). Returns handled = true when the guest was answered here,
 * so the AI doesn't answer the same message again.
 */
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { NotificationService } from "../../services/notification-service";
import { emailService } from "../../services/email-service";
import { button, callout, getEmailBrand, heading, html, multiline, paragraph, renderEmail } from "../../services/email-layout";
import { importPlugin } from "../../utils/plugin-import";
import { isAiPaused } from "../../handover/service";
import { getProperty } from "../properties";
import { getHolidayHomesSettings } from "../settings";
import { sendToGuest } from "../guest-channel";
import { CATEGORY_LABEL, SAFETY_LABEL, classifyFollowUp, classifyIssue, type IssueCategory } from "./classify";
import { troubleshootingSteps } from "./troubleshoot";
import { OPEN_STATUSES, addEvent, createTicket, type Ticket } from "../maintenance/tickets";
import { handleGuestFixReply } from "../maintenance/job";
import { guestDoorCode } from "../locks/service";
import { accessWindowOpen } from "../access-window";

export type TriageInput = {
  userId: string;
  conversationId: string;
  propertyId: string;
  reservationId: string | null;
  text: string;
};

const SAFETY_ADVICE: Record<string, string> = {
  gas: "Please don't use switches, flames or appliances, open the windows, leave the property and call the gas emergency number if the smell is strong.",
  fire: "If there is fire or smoke, leave the property now and call the fire service.",
  electrical_hazard: "Please don't touch it. If it is safe, switch the power off at the breaker.",
  water_leak: "If you can, turn off the water at the main valve or stop the appliance, and keep away from sockets and electrics near the water.",
  carbon_monoxide: "Please open the windows, leave the property and call the emergency services.",
  injury: "If someone is hurt, please call the emergency services first.",
  lockout_night: "We're arranging help to get you in as quickly as possible.",
};

function localHour(zone: string | null) {
  try {
    return Number(new Intl.DateTimeFormat("en-GB", { timeZone: zone || "UTC", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  } catch {
    return new Date().getUTCHours();
  }
}

async function mayReply(userId: string, conversationId: string, replyToGuest: boolean) {
  if (!replyToGuest) return false;
  const { rows } = await utcQuery(pool, `SELECT handled_by FROM conversations WHERE id = $1`, [conversationId]);
  return !isAiPaused(rows[0]);
}

async function reply(userId: string, conversationId: string, text: string, ticketId?: string | null) {
  try {
    await sendToGuest(userId, conversationId, text, { sender: "ai", metadata: { source: "guest_issue", ticketId: ticketId ?? null } });
    if (ticketId) await addEvent(userId, ticketId, "guest_update", text, {}, { type: "ai" });
    return true;
  } catch (e: any) {
    console.warn("[Guest issues] reply not sent:", e?.message ?? e);
    if (ticketId) await addEvent(userId, ticketId, "alert", `The guest could not be answered: ${e?.message ?? e}`);
    return false;
  }
}

/** The guest's recent messages and photos in this conversation, for the ticket. */
async function recentGuestMessages(conversationId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT body, attachments, occurred_at FROM conversation_messages
     WHERE conversation_id = $1 AND direction = 'inbound' AND occurred_at > now() - interval '6 hours'
     ORDER BY occurred_at DESC, id DESC LIMIT 6`, [conversationId]);
  const messages = rows.reverse().map((m: any) => ({ text: m.body, at: m.occurred_at }));
  const photos = rows.flatMap((m: any) => (Array.isArray(m.attachments) ? m.attachments : []))
    .filter((a: any) => a?.url && (a.type === "image" || /^image\//.test(String(a.mimeType ?? ""))))
    .slice(0, 10).map((a: any) => ({ url: String(a.url), caption: null }));
  return { messages, photos };
}

/** Emergency: dashboard, email and WhatsApp to the host at once, each best effort, logged on the ticket. */
export async function alertHost(userId: string, t: Ticket) {
  const flags = t.safetyFlags.map((f: string) => SAFETY_LABEL[f] ?? f).join(", ");
  const title = `EMERGENCY at ${t.propertyName}: ${flags || CATEGORY_LABEL[t.category as IssueCategory]}`;
  const message = `Ticket #${t.number}: ${t.title}${t.guestName ? ` (guest ${t.guestName})` : ""}`;
  const link = `/app/maintenance/${t.id}`;
  const started = Date.now();
  const channels: Record<string, string> = {};
  const { rows } = await utcQuery(pool, `SELECT u.email, w.approval_whatsapp FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]);
  await Promise.all([
    NotificationService.create({ userId, type: "maintenance_emergency", title: title.slice(0, 200), message, link, priority: 10, displayType: "both", dismissible: true })
      .then(() => { channels.dashboard = "sent"; }, (e) => { channels.dashboard = `failed: ${e?.message ?? e}`; }),
    (async () => {
      if (!rows[0]?.email) { channels.email = "no email"; return; }
      const brand = await getEmailBrand();
      const body = renderEmail(brand, {
        preheader: message,
        reason: "you are the host for this property.",
        body: [
          heading("Emergency reported"),
          callout(html`<strong>${title}</strong>`, "danger"),
          paragraph(message),
          t.description ? paragraph(multiline(t.description), { muted: true }) : null,
          button("Open the ticket", `${brand.baseUrl ?? ""}${link}`),
        ],
      });
      const r = await emailService.sendEmail(rows[0].email, title.slice(0, 150), body, undefined, { text: `${title}\n${message}\n${t.description ?? ""}` });
      channels.email = r.success ? "sent" : `failed: ${r.error}`;
    })().catch((e) => { channels.email = `failed: ${e?.message ?? e}`; }),
    (async () => {
      const to = rows[0]?.approval_whatsapp;
      if (!to) { channels.whatsapp = "no approval number set"; return; }
      const { metaWhatsAppService } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts");
      await metaWhatsAppService.sendText(userId, to, `${title}\n${message}\n${t.description ?? ""}`.slice(0, 1000));
      channels.whatsapp = "sent";
    })().catch((e) => { channels.whatsapp = `failed: ${e?.message ?? e}`; }),
  ]);
  await addEvent(userId, t.id, "alert", `Host alerted (${Math.round((Date.now() - started) / 100) / 10} s): ${Object.entries(channels).map(([k, v]) => `${k} ${v}`).join(", ")}`, { channels, ms: Date.now() - started });
}

async function openTicket(input: TriageInput, c: { category: IssueCategory; urgency: any; safetyFlags: string[]; appliance: string | null }, report: string) {
  const property = await getProperty(input.userId, input.propertyId);
  const { rows: res } = input.reservationId
    ? await utcQuery(pool, `SELECT guest_contact_id FROM reservations WHERE id = $1`, [input.reservationId])
    : { rows: [] as any[] };
  const appliance = c.appliance
    ? property.appliances.find((a: any) => a.name.toLowerCase().includes(c.appliance!) || c.appliance!.includes(a.name.toLowerCase())) ?? { name: c.appliance }
    : null;
  const { messages, photos } = await recentGuestMessages(input.conversationId);
  const what = appliance?.name ?? CATEGORY_LABEL[c.category];
  return createTicket(input.userId, {
    propertyId: input.propertyId, reservationId: input.reservationId, conversationId: input.conversationId, guestContactId: res[0]?.guest_contact_id ?? null,
    category: c.category, urgency: c.urgency, safetyFlags: c.safetyFlags, appliance,
    title: `${what.charAt(0).toUpperCase()}${what.slice(1)} problem${c.safetyFlags.length ? ` (${c.safetyFlags.map((f: string) => SAFETY_LABEL[f] ?? f).join(", ")})` : ""}`,
    description: report, photos, source: "ai", status: "triaged",
  }, { type: "ai" }, { guestMessages: messages });
}

async function afterTicket(input: TriageInput, t: Ticket, canReply: boolean) {
  if (t.urgency === "emergency") {
    await alertHost(input.userId, t);
    if (canReply) {
      const advice = t.safetyFlags.map((f: string) => SAFETY_ADVICE[f]).filter(Boolean).join(" ");
      await reply(input.userId, input.conversationId, `I'm sorry — I've alerted the host right away (ticket #${t.number}). ${advice}`.trim(), t.id);
    }
    return;
  }
  await NotificationService.create({
    userId: input.userId, type: "maintenance_ticket", title: `New ticket #${t.number} at ${t.propertyName}`,
    message: `${t.title}${t.urgency === "same_day" ? " — needs fixing today" : ""}`, link: `/app/maintenance/${t.id}`, priority: 1,
  }).catch((e) => console.warn("[Guest issues] notification failed:", e?.message ?? e));
  if (canReply) {
    const when = t.urgency === "same_day" ? "We'll arrange someone today" : "We'll arrange a fix";
    await reply(input.userId, input.conversationId, `Sorry about that! I've reported it to the team (ticket #${t.number}). ${when} and keep you updated here.`, t.id);
  }
}

export async function triageGuestMessage(input: TriageInput): Promise<{ handled: boolean; ticketId?: string; issueId?: string }> {
  if (!input.text.trim()) return { handled: false };
  // HHO-13: the guest answering "is it fixed now?" closes the ticket, or reopens it.
  const fix = await handleGuestFixReply(input.userId, input.conversationId, input.text);
  if (fix.handled) return { handled: true, ticketId: fix.ticketId };
  const settings = await getHolidayHomesSettings(input.userId);
  if (!settings.issueTriage.enabled) return { handled: false };
  const canReply = await mayReply(input.userId, input.conversationId, settings.issueTriage.replyToGuest);

  // 1. Follow-up to troubleshooting steps
  const { rows: open } = await utcQuery(pool,
    `SELECT * FROM guest_issues WHERE conversation_id = $1 AND status = 'troubleshooting' AND created_at > now() - interval '24 hours'
     ORDER BY created_at DESC LIMIT 1`, [input.conversationId]);
  if (open[0]) {
    const verdict = classifyFollowUp(input.text);
    if (verdict === "fixed") {
      await utcQuery(pool, `UPDATE guest_issues SET status = 'solved_by_guest', updated_at = now() WHERE id = $1`, [open[0].id]);
      if (canReply) await reply(input.userId, input.conversationId, "Great, glad it's working now! Let me know if you need anything else.");
      return { handled: canReply, issueId: open[0].id };
    }
    if (verdict === "failed") {
      const t = await openTicket(input, { category: open[0].category, urgency: open[0].urgency, safetyFlags: open[0].safety_flags ?? [], appliance: null },
        `${open[0].report}\n\nAfter the troubleshooting steps: ${input.text}`);
      await utcQuery(pool, `UPDATE guest_issues SET status = 'ticketed', ticket_id = $2, updated_at = now() WHERE id = $1`, [open[0].id, t.id]);
      await addEvent(input.userId, t.id, "note", "The guest tried the troubleshooting steps; they did not help.", {}, { type: "ai" });
      await afterTicket(input, t, canReply);
      return { handled: canReply, ticketId: t.id, issueId: open[0].id };
    }
  }

  // 2. A new problem?
  const property = await getProperty(input.userId, input.propertyId, { secrets: true });
  const c = classifyIssue(input.text, { applianceNames: property.appliances.map((a: any) => a.name), localHour: localHour(property.timezone) });
  if (!c.isIssue) return { handled: false };

  // 3. Already reported and still open: add to that ticket.
  const { rows: dup } = await utcQuery(pool,
    `SELECT id, number FROM maintenance_tickets WHERE conversation_id = $1 AND category = $2 AND status = ANY($3::text[])
       AND created_at > now() - interval '3 days' ORDER BY created_at DESC LIMIT 1`, [input.conversationId, c.category, OPEN_STATUSES]);
  if (dup[0]) {
    await addEvent(input.userId, dup[0].id, "note", `Guest wrote again: ${input.text.slice(0, 1500)}`, {}, { type: "ai" });
    if (c.urgency === "emergency") {
      await utcQuery(pool, `UPDATE maintenance_tickets SET urgency = 'emergency', safety_flags = (SELECT array(SELECT DISTINCT unnest(safety_flags || $2::text[]))), updated_at = now() WHERE id = $1 AND urgency <> 'emergency'`, [dup[0].id, c.safetyFlags]);
    }
    if (canReply) await reply(input.userId, input.conversationId, `Thanks — we're already on it (ticket #${dup[0].number}) and will update you here.`, dup[0].id);
    return { handled: canReply, ticketId: dup[0].id };
  }

  // HHO-14: locked out / lost key at a property with a smart lock → the guest's own door code first (no visit).
  const door = c.category === "lock_access" && canReply ? await guestDoorCode(input.reservationId ?? null).catch(() => null) : null;
  if (door) {
    await utcQuery(pool,
      `INSERT INTO guest_issues (user_id, conversation_id, property_id, reservation_id, category, urgency, safety_flags, report, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'troubleshooting')`,
      [input.userId, input.conversationId, input.propertyId, input.reservationId, c.category, c.urgency, c.safetyFlags, input.text.slice(0, 2000)]);
    await reply(input.userId, input.conversationId,
      `No key needed: the door has a keypad. Your door code is ${door.code} (works until ${door.until}). Enter it and press the lock button. If it doesn't open, reply here and we'll send someone right away.`);
    return { handled: true };
  }

  if (c.troubleshootFirst && canReply) {
    // The Wi-Fi password only for a guest whose stay is close (access-window.ts), like every other private detail.
    const mayShare = await accessWindowOpen(input.userId, input.reservationId, settings.shareAccessDays);
    const steps = troubleshootingSteps(c.category, { wifiName: property.wifiName, wifiPassword: mayShare ? property.wifiPassword ?? null : null, appliances: property.appliances });
    const { rows } = await utcQuery(pool,
      `INSERT INTO guest_issues (user_id, conversation_id, property_id, reservation_id, category, urgency, safety_flags, report, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'troubleshooting') RETURNING id`,
      [input.userId, input.conversationId, input.propertyId, input.reservationId, c.category, c.urgency, c.safetyFlags, input.text.slice(0, 2000)]);
    await reply(input.userId, input.conversationId, steps);
    return { handled: true, issueId: rows[0].id };
  }

  const t = await openTicket(input, c, input.text);
  await utcQuery(pool,
    `INSERT INTO guest_issues (user_id, conversation_id, property_id, reservation_id, category, urgency, safety_flags, report, status, ticket_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ticketed', $9)`,
    [input.userId, input.conversationId, input.propertyId, input.reservationId, c.category, c.urgency, c.safetyFlags, input.text.slice(0, 2000), t.id]);
  await afterTicket(input, t, canReply);
  return { handled: canReply, ticketId: t.id };
}
