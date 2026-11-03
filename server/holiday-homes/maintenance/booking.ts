/**
 * HHO-12: booking a supplier for a ticket, with the host's approval when the spend rules ask for it.
 *
 *   requestBooking()  staff (or later the AI, HHO-10/11) proposes 1–3 suppliers with prices, the
 *                     first one recommended. Each option is a quote in the finance ledger (FIN-01).
 *     - under the rule's auto-approve amount → approved by the rule, the supplier is booked now;
 *     - otherwise → an approval request (PLT-07): WhatsApp buttons / email link / app, with the
 *       issue, the options, the recommended choice, the cost and the deadline. No answer in time →
 *       the next approver in the rule (escalation); nobody → expired.
 *   On approval the engine runs the executor below exactly once: the chosen quote is approved (the
 *   ledger adds the approved expense), the supplier is booked — the job is sent to them (WhatsApp,
 *   else email), the ticket is scheduled and the guest told. The other quotes are rejected.
 *   Rejected / expired → the quotes are marked so and the ticket goes back to triaged.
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
import { addEvent, changeStatus, getTicket, guestUpdateText, updateGuest, type Actor, type Ticket } from "./tickets";
import { getSupplier, type Supplier } from "./suppliers";
import { ruleFor } from "./spend-rules";
import { createRecord, decideQuote, markPendingApproval, type FinanceActor } from "../../finance/records";

export const BOOK_ACTION = "maintenance.book_supplier";

export const bookingInput = z.object({
  options: z.array(z.object({
    supplierId: z.string().uuid(),
    amount: z.number().min(0).max(1e9),
    note: z.string().trim().max(300).nullable().optional(),
  })).min(1).max(3),
  etaNote: z.string().trim().max(200).nullable().optional(),
});

/** quoteId: the option's quote in the ledger (absent in requests made before FIN-01). */
type BookingOption = { id: string; supplierId: string; amount: number; note: string | null; quoteId?: string };
type BookingPayload = { kind?: string; ticketId: string; quoteIds?: string[]; expenseId?: string; etaNote: string | null; currency: string; options: BookingOption[] };

/** Ledger category of a repair, from the ticket's category. */
function financeCategory(ticketCategory: string) {
  return ticketCategory === "cleaning" ? "cleaning" : ticketCategory === "pest" ? "maintenance" : "repairs";
}

function money(amount: number, currency: string) {
  return `${currency} ${amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

/** WhatsApp reply buttons take at most 20 characters. */
function buttonLabel(name: string, amount: number) {
  const price = amount.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return `${name.slice(0, Math.max(3, 19 - price.length)).trim()} ${price}`;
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
  const { ticket: t } = await changeStatus(userId, ticketId, "scheduled", actor, { etaNote, supplierId, note: `${supplier.name} booked`, data: { supplierId } });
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

  // The ledger knows people (owner / team member), the AI and the system; anyone else books as the system.
  const finActor: FinanceActor = actor.type === "user" || actor.type === "team_member" || actor.type === "ai" ? { type: actor.type, id: actor.id ?? null } : { type: "system" };
  const quoteIds: string[] = [];
  for (const o of options) {
    const quote = await createRecord(userId, {
      type: "quote", category: financeCategory(ticket.category), description: `Repair: ${ticket.title} (ticket #${ticket.number})`,
      amount: o.amount, taxRate: 0, currency, propertyId: ticket.propertyId, ownerId, ticketId: ticket.id, supplierId: o.supplierId, notes: o.note,
    }, finActor, { spendRuleId: rule?.id ?? null });
    o.quoteId = quote.id;
    quoteIds.push(quote.id);
  }
  const auditActor = { type: (actor.type === "team_member" ? "team_member" : actor.type === "ai" ? "ai_agent" : "user") as any, id: actor.id ?? null };

  // Under the threshold: goes ahead, recorded.
  if (rule?.autoApproveBelow != null && rec.amount < rule.autoApproveBelow) {
    const { expense } = await decideQuote(userId, quoteIds[0], "approved", finActor, { via: "auto_rule", note: `Under the ${money(rule.autoApproveBelow, currency)} limit` });
    for (const id of quoteIds.slice(1)) await decideQuote(userId, id, "rejected", finActor, { note: "Another quote was booked" });
    await audit({ userId, actor: auditActor, action: BOOK_ACTION, outcome: "auto_approved", entityType: "maintenance_ticket", entityId: ticket.id,
      data: { amount: rec.amount, currency, supplier: recSupplier.name, ruleId: rule.id, limit: rule.autoApproveBelow, quoteId: quoteIds[0] } });
    await addEvent(userId, ticket.id, "expense", `${money(rec.amount, currency)} approved automatically (under the ${money(rule.autoApproveBelow, currency)} limit)`,
      { quoteId: quoteIds[0], expenseId: expense?.id ?? null, ruleId: rule.id }, actor);
    const booked = await bookSupplier(userId, ticket.id, rec.supplierId, rec.amount, currency, input.etaNote ?? null, actor);
    return { decision: "auto_approved" as const, quoteIds, expenseId: expense?.id ?? null, ticket: booked.ticket, jobSent: booked.jobSent };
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
    payload: { kind: "maintenance_booking", ticketId: ticket.id, quoteIds, etaNote: input.etaNote ?? null, currency, options } satisfies BookingPayload,
    entity: { type: "maintenance_ticket", id: ticket.id },
    approvers, escalateAfterMinutes,
  });
  await markPendingApproval(userId, quoteIds, request.id, finActor);
  await changeStatus(userId, ticket.id, "awaiting_approval", actor, { note: `approval requested for ${money(rec.amount, currency)}`, data: { requestId: request.id } });
  await addEvent(userId, ticket.id, "approval", `Approval requested for ${money(rec.amount, currency)} (${recSupplier.name}${options.length > 1 ? ` + ${options.length - 1} other option${options.length > 2 ? "s" : ""}` : ""})`,
    { requestId: request.id, quoteIds, approvers }, actor);
  return { decision: "pending" as const, quoteIds, approvalRequestId: request.id, ticket: await getTicket(userId, ticket.id) };
}

// ── After the decision (approval engine) ─────────────────────────────────────────────

/** The option's quote; a request made before FIN-01 had one record (the moved expense) for option 1. */
function quoteIdOf(p: BookingPayload, index: number) {
  return p.options[index]?.quoteId ?? (index === 0 ? p.expenseId : undefined);
}

/** Who decided an approval request, as the ticket's actor ("Owner: John (WhatsApp)"). */
async function deciderOf(r: ExecutableRequest): Promise<Actor> {
  const d = (await getRequest(r.userId, r.id)).decidedBy;
  const via = r.decidedVia ? ` (${r.decidedVia === "whatsapp" ? "WhatsApp" : r.decidedVia})` : "";
  if (!d) return { type: "system", label: `Approval${via}` };
  const type: Actor["type"] = d.type === "property_owner" ? "property_owner" : d.type === "team_member" ? "team_member" : "user";
  const name = d.name ?? (type === "property_owner" ? "Property owner" : type === "team_member" ? "Team member" : "Owner");
  return { type, id: d.id ?? null, label: `${type === "property_owner" && !name.startsWith("Owner") ? `Owner: ${name}` : name}${via}` };
}

async function onApproved(r: ExecutableRequest) {
  const p = r.payload as BookingPayload;
  if (p.kind !== "maintenance_booking") return { ok: true, result: { decision: "approved" } };
  const index = Math.max(r.chosenOption ? p.options.findIndex((o) => o.id === r.chosenOption) : 0, 0);
  const chosen = p.options[index];
  const system: FinanceActor = { type: "system" };
  let chosenQuote = quoteIdOf(p, index);
  if (!chosenQuote) {
    // Pre-FIN-01 request where the approver chose another option: give that option its quote.
    const { rows } = await utcQuery(pool, `SELECT property_id, owner_id, category, description FROM finance_records WHERE id = $1`, [p.expenseId]);
    chosenQuote = (await createRecord(r.userId, {
      type: "quote", category: rows[0]?.category ?? "repairs", description: rows[0]?.description ?? "Repair", amount: chosen.amount, taxRate: 0,
      currency: p.currency, propertyId: rows[0]?.property_id ?? null, ownerId: rows[0]?.owner_id ?? null, ticketId: p.ticketId, supplierId: chosen.supplierId,
    }, system, { approvalRequestId: r.id })).id;
  }
  const { expense } = await decideQuote(r.userId, chosenQuote, "approved", system, { via: "approval", fromPending: true });
  for (const i of p.options.keys()) {
    const other = quoteIdOf(p, i);
    if (other && other !== chosenQuote) await decideQuote(r.userId, other, "rejected", system, { note: "Another quote was chosen", fromPending: true });
  }
  const decided = (await getRequest(r.userId, r.id)).decidedBy;
  const by = decided?.name ?? (decided?.type === "property_owner" ? "the property owner" : decided?.type === "team_member" ? "a team member" : "the owner");
  const approver = await deciderOf(r);
  await addEvent(r.userId, p.ticketId, "approval", `Approved by ${by} via ${r.decidedVia ?? "app"}${r.chosenOption ? ` (option ${chosen.id})` : ""}`,
    { requestId: r.id, option: chosen.id, quoteId: chosenQuote, expenseId: expense?.id ?? null }, approver);
  const booked = await bookSupplier(r.userId, p.ticketId, chosen.supplierId, chosen.amount, p.currency, p.etaNote, approver);
  return { ok: true, result: { booked: true, supplierId: chosen.supplierId, amount: chosen.amount, jobSent: booked.jobSent, via: booked.via } };
}

async function onClosed(r: ExecutableRequest, outcome: "rejected" | "expired") {
  const p = r.payload as BookingPayload;
  if (p.kind !== "maintenance_booking") return;
  for (const i of p.options.keys()) {
    const id = quoteIdOf(p, i);
    if (id) await decideQuote(r.userId, id, outcome, { type: "system" }, { note: r.decisionNote ?? null, fromPending: true });
  }
  const actor: Actor = outcome === "rejected" ? await deciderOf(r) : { type: "system", label: "Approval expired" };
  await addEvent(r.userId, p.ticketId, "approval",
    outcome === "rejected" ? `Booking rejected${r.decisionNote ? `: ${r.decisionNote}` : ""}` : "Nobody approved the booking in time; it expired", { requestId: r.id, outcome }, actor);
  await changeStatus(r.userId, p.ticketId, "triaged", actor, { onlyFrom: ["awaiting_approval"], note: outcome === "rejected" ? "booking rejected" : "approval expired" });
}

let registered = false;
export function registerBookingApprovals() {
  if (registered) return;
  registered = true;
  registerExecutor((key) => key === BOOK_ACTION, onApproved);
  registerOutcomeListener((key) => key === BOOK_ACTION, onClosed);
}
