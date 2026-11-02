/**
 * HHO-12: booking a supplier for a ticket, with the host's approval when the spend rules ask for it.
 *
 *   requestBooking()  staff (or later the AI, HHO-10/11) proposes 1–3 suppliers with prices, the
 *                     first one recommended. An expense is recorded at once.
 *     - under the rule's auto-approve amount → approved by the rule, the supplier is booked now;
 *     - otherwise → an approval request (PLT-07): WhatsApp buttons / email link / app, with the
 *       issue, the options, the recommended choice, the cost and the deadline. No answer in time →
 *       the next approver in the rule (escalation); nobody → expired.
 *   On approval the engine runs the executor below exactly once: the chosen supplier is booked —
 *   the job is sent to them (WhatsApp, else email), the ticket is scheduled and the guest told.
 *   Rejected / expired → the expense is marked so and the ticket goes back to triaged.
 */
import { z } from "zod";
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { emailService } from "../../services/email-service";
import { NotificationService } from "../../services/notification-service";
import { importPlugin } from "../../utils/plugin-import";
import { getWorkspaceSettings } from "../../services/workspace";
import { audit, createRequest, getRequest, registerExecutor, registerOutcomeListener, type ExecutableRequest } from "../../approvals/service";
import { HolidayHomesError } from "../properties";
import { addEvent, getTicket, guestUpdateText, updateGuest, type Actor, type Ticket } from "./tickets";
import { getSupplier, type Supplier } from "./suppliers";
import { ruleFor } from "./spend-rules";

export const BOOK_ACTION = "maintenance.book_supplier";

export const bookingInput = z.object({
  options: z.array(z.object({
    supplierId: z.string().uuid(),
    amount: z.number().min(0).max(1e9),
    note: z.string().trim().max(300).nullable().optional(),
  })).min(1).max(3),
  etaNote: z.string().trim().max(200).nullable().optional(),
});

type BookingOption = { id: string; supplierId: string; amount: number; note: string | null };

function money(amount: number, currency: string) {
  return `${currency} ${amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

/** WhatsApp reply buttons take at most 20 characters. */
function buttonLabel(name: string, amount: number) {
  const price = amount.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return `${name.slice(0, Math.max(3, 19 - price.length)).trim()} ${price}`;
}

export function expenseRow(r: any) {
  return {
    id: r.id, propertyId: r.property_id, propertyName: r.property_name ?? null, ownerId: r.owner_id, ticketId: r.ticket_id, ticketNumber: r.ticket_number ?? null,
    supplierId: r.supplier_id, supplierName: r.supplier_name ?? null, category: r.category, description: r.description,
    amount: Number(r.amount), currency: r.currency, status: r.status, approvalRequestId: r.approval_request_id, approvedVia: r.approved_via,
    spendRuleId: r.spend_rule_id, incurredOn: r.incurred_on, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

export async function listExpenses(userId: string, f: { ticketId?: string; propertyId?: string; limit?: number } = {}) {
  const params: unknown[] = [userId];
  const where = ["e.user_id = $1"];
  if (f.ticketId) { params.push(f.ticketId); where.push(`e.ticket_id = $${params.length}`); }
  if (f.propertyId) { params.push(f.propertyId); where.push(`e.property_id = $${params.length}`); }
  const { rows } = await utcQuery(pool,
    `SELECT e.*, p.name AS property_name, s.name AS supplier_name, t.number AS ticket_number FROM expenses e
     LEFT JOIN properties p ON p.id = e.property_id LEFT JOIN suppliers s ON s.id = e.supplier_id LEFT JOIN maintenance_tickets t ON t.id = e.ticket_id
     WHERE ${where.join(" AND ")} ORDER BY e.created_at DESC LIMIT ${Math.min(Math.max(f.limit ?? 200, 1), 500)}`, params);
  return rows.map(expenseRow);
}

async function businessName(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT coalesce(nullif(w.legal_name, ''), nullif(u.company, ''), u.name) AS name FROM users u LEFT JOIN workspaces w ON w.user_id = u.id WHERE u.id = $1`, [userId]);
  return rows[0]?.name ?? "Your client";
}

/** Sends the job to the supplier (WhatsApp, else email). Returns how it went, for the timeline. */
async function sendJob(userId: string, t: Ticket, s: Supplier, amount: number, currency: string, etaNote: string | null) {
  const { rows } = await utcQuery(pool, `SELECT name, address_line, city FROM properties WHERE id = $1`, [t.propertyId]);
  const where = [rows[0]?.name, rows[0]?.address_line, rows[0]?.city].filter(Boolean).join(", ");
  const text = [
    `New job from ${await businessName(userId)} — ticket #${t.number}`,
    `${t.title} at ${where}`,
    t.description ? `Reported: ${t.description.slice(0, 500)}` : null,
    t.appliance && (t.appliance as any).name ? `Appliance: ${[(t.appliance as any).name, (t.appliance as any).brand, (t.appliance as any).model].filter(Boolean).join(" ")}` : null,
    `Agreed price: ${money(amount, currency)}`,
    etaNote ? `Timing: ${etaNote}` : null,
    "Please reply to confirm your arrival time.",
  ].filter(Boolean).join("\n");
  const tried: string[] = [];
  if (s.whatsapp) {
    try {
      const { metaWhatsAppService } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts");
      await metaWhatsAppService.sendText(userId, s.whatsapp, text);
      return { sent: true, via: "whatsapp", text };
    } catch (e: any) {
      tried.push(`WhatsApp: ${e?.message ?? e}`);
    }
  }
  if (s.email) {
    const r = await emailService.sendEmail(s.email, `New job: ${t.title} (ticket #${t.number})`, `<pre style="font-family:Arial,sans-serif;white-space:pre-wrap">${text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</pre>`, undefined, { text });
    if (r.success) return { sent: true, via: "email", text };
    tried.push(`email: ${r.error}`);
  }
  return { sent: false, via: null, text, error: tried.join("; ") || "No WhatsApp or email for this supplier" };
}

/** Books the supplier on the ticket: job sent, ticket scheduled, guest told. */
async function bookSupplier(userId: string, ticketId: string, supplierId: string, amount: number, currency: string, etaNote: string | null, actor: Actor) {
  const supplier = await getSupplier(userId, supplierId);
  await utcQuery(pool,
    `UPDATE maintenance_tickets SET supplier_id = $3, status = 'scheduled', eta_note = coalesce($4, eta_note), updated_at = now() WHERE id = $1 AND user_id = $2`,
    [ticketId, userId, supplierId, etaNote]);
  const t = await getTicket(userId, ticketId);
  const job = await sendJob(userId, t, supplier, amount, currency, t.etaNote);
  await addEvent(userId, ticketId, "supplier_booked",
    job.sent ? `${supplier.name} booked for ${money(amount, currency)}; job sent by ${job.via}` : `${supplier.name} booked for ${money(amount, currency)}, but the job could not be sent (${job.error}). Call them.`,
    { supplierId, amount, currency, via: job.via, sent: job.sent }, actor);
  if (!job.sent) {
    await NotificationService.create({ userId, type: "maintenance_ticket", title: `Call ${supplier.name}: job not delivered`, message: `Ticket #${t.number}: ${job.error}`, link: `/app/maintenance/${t.id}`, priority: 1 }).catch(() => {});
  }
  const text = guestUpdateText(t, "scheduled");
  if (text) await updateGuest(userId, t, text, actor);
  return { ticket: t, jobSent: job.sent, via: job.via };
}

export async function requestBooking(userId: string, ticketId: string, raw: unknown, actor: Actor) {
  const input = bookingInput.parse(raw);
  const ticket = await getTicket(userId, ticketId);
  if (["resolved", "verified", "closed", "cancelled"].includes(ticket.status)) throw new HolidayHomesError(409, `This ticket is ${ticket.status}`);
  if (ticket.status === "awaiting_approval") throw new HolidayHomesError(409, "A booking for this ticket is already waiting for approval");
  const suppliers = await Promise.all(input.options.map((o) => getSupplier(userId, o.supplierId)));
  if (suppliers.some((s) => s.archivedAt)) throw new HolidayHomesError(400, "That supplier is archived");
  if (new Set(input.options.map((o) => o.supplierId)).size !== input.options.length) throw new HolidayHomesError(400, "Each supplier can be offered once");

  const { rows: p } = await utcQuery(pool, `SELECT name, owner_id FROM properties WHERE id = $1`, [ticket.propertyId]);
  const ownerId: string | null = p[0]?.owner_id ?? null;
  const currency = (await getWorkspaceSettings(userId)).currency || "USD";
  const options: BookingOption[] = input.options.map((o, i) => ({ id: `s${i + 1}`, supplierId: o.supplierId, amount: o.amount, note: o.note ?? null }));
  const rec = options[0];
  const recSupplier = suppliers[0];
  const { rule, approvers, escalateAfterMinutes } = await ruleFor(userId, { propertyId: ticket.propertyId, ownerId, category: ticket.category });

  const { rows: ex } = await utcQuery(pool,
    `INSERT INTO expenses (user_id, property_id, owner_id, ticket_id, supplier_id, category, description, amount, currency, status, spend_rule_id, incurred_on)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending_approval', $10, current_date) RETURNING id`,
    [userId, ticket.propertyId, ownerId, ticket.id, rec.supplierId, ticket.category, `Repair: ${ticket.title} (ticket #${ticket.number})`, rec.amount, currency, rule?.id ?? null]);
  const expenseId: string = ex[0].id;
  const auditActor = { type: (actor.type === "team_member" ? "team_member" : actor.type === "ai" ? "ai_agent" : "user") as any, id: actor.id ?? null };

  // Under the threshold: goes ahead, recorded.
  if (rule?.autoApproveBelow != null && rec.amount < rule.autoApproveBelow) {
    await utcQuery(pool, `UPDATE expenses SET status = 'approved', approved_via = 'auto_rule', updated_at = now() WHERE id = $1`, [expenseId]);
    await audit({ userId, actor: auditActor, action: BOOK_ACTION, outcome: "auto_approved", entityType: "maintenance_ticket", entityId: ticket.id,
      data: { amount: rec.amount, currency, supplier: recSupplier.name, ruleId: rule.id, limit: rule.autoApproveBelow } });
    await addEvent(userId, ticket.id, "expense", `${money(rec.amount, currency)} approved automatically (under the ${money(rule.autoApproveBelow, currency)} limit)`, { expenseId, ruleId: rule.id }, actor);
    const booked = await bookSupplier(userId, ticket.id, rec.supplierId, rec.amount, currency, input.etaNote ?? null, actor);
    return { decision: "auto_approved" as const, expenseId, ticket: booked.ticket, jobSent: booked.jobSent };
  }

  // Ask the host.
  const lines = [
    `${ticket.title} at ${p[0]?.name}${ticket.urgency === "emergency" ? " (EMERGENCY)" : ticket.urgency === "same_day" ? " (needs fixing today)" : ""}.`,
    ticket.description ? `Reported: ${ticket.description.slice(0, 300)}` : null,
    `Recommended: ${recSupplier.name}, ${money(rec.amount, currency)}${recSupplier.preferred ? " (preferred supplier)" : ""}${rec.note ? ` — ${rec.note}` : ""}.`,
    ...options.slice(1).map((o, i) => `Other: ${suppliers[i + 1].name}, ${money(o.amount, currency)}${o.note ? ` — ${o.note}` : ""}.`),
    `Please answer within ${escalateAfterMinutes} minutes.`,
  ].filter(Boolean);
  const request = await createRequest({
    userId, actionKey: BOOK_ACTION, actor: auditActor,
    title: `Approve repair at ${p[0]?.name}: ${ticket.title} — ${money(rec.amount, currency)}`,
    reason: lines.join("\n"),
    options: options.length > 1 ? options.map((o, i) => ({ id: o.id, label: buttonLabel(suppliers[i].name, o.amount) })) : [],
    amount: rec.amount, currency,
    payload: { kind: "maintenance_booking", ticketId: ticket.id, expenseId, etaNote: input.etaNote ?? null, currency, options },
    entity: { type: "maintenance_ticket", id: ticket.id },
    approvers, escalateAfterMinutes,
  });
  await utcQuery(pool, `UPDATE expenses SET approval_request_id = $2, updated_at = now() WHERE id = $1`, [expenseId, request.id]);
  await utcQuery(pool, `UPDATE maintenance_tickets SET status = 'awaiting_approval', updated_at = now() WHERE id = $1`, [ticket.id]);
  await addEvent(userId, ticket.id, "approval", `Approval requested for ${money(rec.amount, currency)} (${recSupplier.name}${options.length > 1 ? ` + ${options.length - 1} other option${options.length > 2 ? "s" : ""}` : ""})`,
    { requestId: request.id, expenseId, approvers }, actor);
  return { decision: "pending" as const, expenseId, approvalRequestId: request.id, ticket: await getTicket(userId, ticket.id) };
}

// ── After the decision (approval engine) ─────────────────────────────────────────────

async function onApproved(r: ExecutableRequest) {
  const p = r.payload as { kind?: string; ticketId: string; expenseId: string; etaNote: string | null; currency: string; options: BookingOption[] };
  if (p.kind !== "maintenance_booking") return { ok: true, result: { decision: "approved" } };
  const chosen = (r.chosenOption ? p.options.find((o) => o.id === r.chosenOption) : null) ?? p.options[0];
  await utcQuery(pool,
    `UPDATE expenses SET status = 'approved', approved_via = 'approval', supplier_id = $2, amount = $3, updated_at = now() WHERE id = $1 AND status = 'pending_approval'`,
    [p.expenseId, chosen.supplierId, chosen.amount]);
  const decided = (await getRequest(r.userId, r.id)).decidedBy;
  const by = decided?.name ?? (decided?.type === "property_owner" ? "the property owner" : decided?.type === "team_member" ? "a team member" : "the owner");
  await addEvent(r.userId, p.ticketId, "approval", `Approved by ${by} via ${r.decidedVia ?? "app"}${r.chosenOption ? ` (option ${chosen.id})` : ""}`, { requestId: r.id, option: chosen.id });
  const booked = await bookSupplier(r.userId, p.ticketId, chosen.supplierId, chosen.amount, p.currency, p.etaNote, { type: "system" });
  return { ok: true, result: { booked: true, supplierId: chosen.supplierId, amount: chosen.amount, jobSent: booked.jobSent, via: booked.via } };
}

async function onClosed(r: ExecutableRequest, outcome: "rejected" | "expired") {
  const p = r.payload as { kind?: string; ticketId: string; expenseId: string };
  if (p.kind !== "maintenance_booking") return;
  await utcQuery(pool, `UPDATE expenses SET status = $2, updated_at = now() WHERE id = $1 AND status = 'pending_approval'`, [p.expenseId, outcome]);
  await utcQuery(pool, `UPDATE maintenance_tickets SET status = 'triaged', updated_at = now() WHERE id = $1 AND status = 'awaiting_approval'`, [p.ticketId]);
  await addEvent(r.userId, p.ticketId, "approval",
    outcome === "rejected" ? `Booking rejected${r.decisionNote ? `: ${r.decisionNote}` : ""}` : "Nobody approved the booking in time; it expired", { requestId: r.id, outcome });
}

let registered = false;
export function registerBookingApprovals() {
  if (registered) return;
  registered = true;
  registerExecutor((key) => key === BOOK_ACTION, onApproved);
  registerOutcomeListener((key) => key === BOOK_ACTION, onClosed);
}
