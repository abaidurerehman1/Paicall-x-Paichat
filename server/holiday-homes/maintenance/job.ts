/**
 * HHO-13: from "supplier booked" to "fixed and closed".
 *
 *   confirmBooking()     the supplier gets the job: what, where, when, the agreed price and access —
 *                        the guest lets them in when someone is staying; otherwise the property's
 *                        access details (only when the host allows it, else the host is asked to
 *                        arrange access). WhatsApp buttons Confirm / Can't make it, and their link.
 *                        Other suppliers who quoted are thanked; a supplier booked before is stood down.
 *   applyJobReply()      what the supplier says (WhatsApp or link): confirmed, can't make it (host
 *                        alerted), on the way (guest told), arrived (in progress), done (resolved) —
 *                        with photos and the final cost, recorded as their invoice (FIN-01).
 *   HHO-14: at a property with a smart lock the supplier gets a door code for the visit window
 *   (revoked when they report the job done, or when the job goes to someone else).
 *   Done → the guest is asked whether it is fixed. YES closes the ticket; "still broken" reopens it
 *   and alerts the host. With no guest to ask, the host confirms on the ticket. Nobody complains →
 *   it closes after supplierQuotes.closeAfterHours.
 *   runJobFollowUps()    visit reminders (2 h before) to supplier and guest; closing after the timeout.
 */
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { NotificationService } from "../../services/notification-service";
import { getWorkspaceSettings } from "../../services/workspace";
import { getProperty, HolidayHomesError } from "../properties";
import { getHolidayHomesSettings } from "../settings";
import { CATEGORY_LABEL, classifyFollowUp, type IssueCategory } from "../issues/classify";
import { addEvent, changeStatus, getTicket, guestUpdateText, updateGuest, type Actor, type Ticket } from "./tickets";
import { getSupplier, type Supplier } from "./suppliers";
import { businessName, hashToken, newToken, sendToSupplier, supplierActor, supplierLink } from "./supplier-messages";
import { createRecord } from "../../finance/records";
import { formatWhen, parseAmount, type JobReply } from "@shared/maintenance-quotes";
import { issueSupplierCode, revokeTicketCodes } from "../locks/service";

const money = (amount: number, currency: string) => `${currency} ${amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const REMIND_BEFORE_MINUTES = 120;

export type SupplierRequestRow = {
  id: string; user_id: string; ticket_id: string; round_id: string | null; supplier_id: string; status: string;
  channel: string | null; to_address: string | null; amount: string | null; currency: string | null;
  earliest_at: Date | null; earliest_text: string | null; quote_id: string | null;
  booked_at: Date | null; confirmed_at: Date | null; visit_reminded_at: Date | null; completed_at: Date | null;
  final_amount: string | null; invoice_id: string | null; sent_at: Date | null; reminded_at: Date | null; created_at: Date;
};

export async function getSupplierRequest(id: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM maintenance_supplier_requests WHERE id = $1`, [id]);
  return (rows[0] as SupplierRequestRow | undefined) ?? null;
}

/** Guest messages and the job text mention the problem by its appliance or category. */
const what = (t: Ticket) => (t.appliance && typeof (t.appliance as any).name === "string" ? (t.appliance as any).name : CATEGORY_LABEL[t.category as IssueCategory] ?? "issue");

/** Is a guest staying at the property on that (local) day? Conservative: arrival and departure days count. */
async function guestStayingOn(userId: string, propertyId: string, at: Date, zone: string) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(at);
  const { rows } = await utcQuery(pool,
    `SELECT id FROM reservations WHERE user_id = $1 AND property_id = $2 AND status NOT IN ('cancelled', 'inquiry')
       AND check_in <= $3::date AND check_out >= $3::date LIMIT 1`, [userId, propertyId, day]);
  return Boolean(rows[0]);
}

async function zoneOf(userId: string, propertyZone: string | null | undefined) {
  return propertyZone || (await getWorkspaceSettings(userId)).timezone || "UTC";
}

async function visitText(userId: string, t: Ticket, zone?: string) {
  if (!t.scheduledFor) return t.etaNote ?? null;
  const z = zone ?? (await zoneOf(userId, (await getProperty(userId, t.propertyId)).timezone));
  return formatWhen(new Date(t.scheduledFor), new Date(), z);
}

// ── Booking ──────────────────────────────────────────────────────────────────────────

/**
 * The booked supplier's request (the one from the quote round, else a new one) gets a fresh link;
 * the others are closed. Returns the job message's delivery and whether a guest is staying then.
 */
export async function confirmBooking(userId: string, t: Ticket, s: Supplier, price: { amount: number; currency: string }, actor: Actor) {
  const settings = (await getHolidayHomesSettings(userId)).supplierQuotes;
  const p = await getProperty(userId, t.propertyId, { secrets: true });
  const zone = await zoneOf(userId, p.timezone);
  const visitAt = t.scheduledFor ? new Date(t.scheduledFor) : new Date();
  const staying = await guestStayingOn(userId, t.propertyId, visitAt, zone);
  const token = newToken();

  const { rows: mine } = await utcQuery(pool,
    `UPDATE maintenance_supplier_requests SET status = 'booked', booked_at = now(), token_hash = $3, confirmed_at = NULL, completed_at = NULL,
       visit_reminded_at = NULL, final_amount = NULL, invoice_id = NULL, amount = $4, currency = $5, updated_at = now()
     WHERE id = (SELECT id FROM maintenance_supplier_requests WHERE ticket_id = $1 AND supplier_id = $2 ORDER BY created_at DESC LIMIT 1)
     RETURNING id`, [t.id, s.id, hashToken(token), price.amount, price.currency]);
  const requestId: string = mine[0]?.id ?? (await utcQuery(pool,
    `INSERT INTO maintenance_supplier_requests (user_id, ticket_id, supplier_id, status, token_hash, booked_at, amount, currency)
     VALUES ($1, $2, $3, 'booked', $4, now(), $5, $6) RETURNING id`, [userId, t.id, s.id, hashToken(token), price.amount, price.currency])).rows[0].id;

  // The others: quotes not chosen are thanked; a supplier booked earlier (not yet done) is stood down.
  const { rows: others } = await utcQuery(pool,
    `UPDATE maintenance_supplier_requests o SET status = CASE WHEN o.status = 'booked' THEN 'withdrawn' ELSE 'lost' END, updated_at = now()
     FROM maintenance_supplier_requests before
     WHERE before.id = o.id AND o.ticket_id = $1 AND o.id <> $2
       AND (o.status IN ('quoted', 'sent', 'no_response') OR (o.status = 'booked' AND o.completed_at IS NULL))
     RETURNING o.id, o.supplier_id, before.status AS was`, [t.id, requestId]);
  const biz = await businessName(userId);
  for (const o of others) {
    if (o.was !== "quoted" && o.was !== "booked") continue;
    const other = await getSupplier(userId, o.supplier_id).catch(() => null);
    if (!other) continue;
    const text = o.was === "booked"
      ? `Job #${t.number} (${t.title}) for ${biz} is cancelled — you don't need to go. Sorry for the change.`
      : `Thank you for your quote for job #${t.number} (${t.title}). ${biz} has chosen another supplier this time.`;
    await sendToSupplier(userId, t.id, other, { text, subject: `Job #${t.number}: ${o.was === "booked" ? "cancelled" : "not chosen"}`, requestId: o.id, kind: o.was === "booked" ? "withdrawn" : "not_chosen" }, actor)
      .catch((e) => console.warn("[Maintenance] supplier not told:", e?.message ?? e));
  }

  // Access: the guest when someone is staying; otherwise the property's details only if allowed.
  // HHO-14: with a smart lock, the supplier gets their own code for the visit window.
  const doorCode = await issueSupplierCode(userId, t, s.name, requestId)
    .catch((e) => { console.error("[Maintenance] supplier door code failed:", e?.message ?? e); return null; });
  let access: string;
  if (doorCode) access = `door code ${doorCode.code} — works from ${doorCode.from} until ${doorCode.until}${staying ? " (a guest is staying)" : ""}.`;
  else if (staying) access = "The guest staying there will let you in.";
  else if (settings.shareAccess && p.accessDetails) access = `${p.accessMethod ? `${String(p.accessMethod).replace(/_/g, " ")}: ` : ""}${p.accessDetails}`;
  else {
    access = "We'll send you the access details before your visit.";
    await addEvent(userId, t.id, "alert", `Nobody is staying at the visit time: arrange access for ${s.name}.`, { supplierId: s.id }, { type: "system", label: "Job coordination" });
    await NotificationService.create({ userId, type: "maintenance_ticket", title: `Arrange access for ${s.name}`, message: `Ticket #${t.number}: nobody is staying at the visit time.`, link: `/app/maintenance/${t.id}`, priority: 1 }).catch(() => {});
  }
  if (doorCode) await addEvent(userId, t.id, "note", `Door code for ${s.name}: works from ${doorCode.from} until ${doorCode.until}; revoked when the job is done.`, {}, { type: "system", label: "Smart lock" });
  if (staying) await addEvent(userId, t.id, "note", "A guest is staying at the visit time; they are told when the technician comes.", {}, { type: "system", label: "Job coordination" });

  const when = await visitText(userId, t, zone);
  const link = supplierLink(token);
  const text = [
    `Job confirmed — ${biz}, ticket #${t.number}`,
    `${t.title} (${what(t)})`,
    t.description ? `Details: ${t.description.slice(0, 300)}` : null,
    `Where: ${[p.name, p.addressLine, p.city].filter(Boolean).join(", ")}`,
    `When: ${when ?? "please reply with your arrival time"}`,
    `Agreed price: ${money(price.amount, price.currency)}`,
    `Access: ${access}`,
    "Reply OK to confirm. When you finish, reply DONE with photos and the final amount.",
    `Job page: ${link}`,
  ].filter(Boolean).join("\n");
  const sent = await sendToSupplier(userId, t.id, s, {
    text, subject: `Job confirmed: ${t.title} (ticket #${t.number})`, requestId, kind: "job", link,
    buttons: [{ id: `sj:${requestId}:confirm`, title: "Confirm" }, { id: `sj:${requestId}:cant`, title: "Can't make it" }],
  }, actor);
  await utcQuery(pool, `UPDATE maintenance_supplier_requests SET channel = $2, to_address = $3, error = $4, sent_at = coalesce(sent_at, now()), updated_at = now() WHERE id = $1`,
    [requestId, sent.via, sent.to, sent.sent ? null : sent.error ?? null]);
  if (!sent.sent) {
    await NotificationService.create({ userId, type: "maintenance_ticket", title: `Call ${s.name}: job not delivered`, message: `Ticket #${t.number}: ${sent.error}`, link: `/app/maintenance/${t.id}`, priority: 1 }).catch(() => {});
  }
  return { ...sent, requestId, guestStaying: staying };
}

/** The ticket's booked job, for the ticket page: who, delivered how, confirmed, reminded, done, final cost. */
export async function ticketJob(userId: string, ticketId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT r.*, s.name AS supplier_name FROM maintenance_supplier_requests r JOIN suppliers s ON s.id = r.supplier_id
     WHERE r.user_id = $1 AND r.ticket_id = $2 AND r.status = 'booked' ORDER BY r.booked_at DESC LIMIT 1`, [userId, ticketId]);
  const r = rows[0];
  if (!r) return null;
  return {
    requestId: r.id as string, supplierId: r.supplier_id as string, supplierName: r.supplier_name as string, channel: r.channel as string | null,
    error: r.error as string | null, bookedAt: r.booked_at as Date, confirmedAt: r.confirmed_at as Date | null, visitRemindedAt: r.visit_reminded_at as Date | null,
    completedAt: r.completed_at as Date | null, amount: r.amount == null ? null : Number(r.amount), currency: r.currency as string | null,
    finalAmount: r.final_amount == null ? null : Number(r.final_amount), invoiceId: r.invoice_id as string | null,
  };
}

// ── The supplier's replies ───────────────────────────────────────────────────────────

/** A price in a job message counts only when it is clearly one ("final 380", "AED 380", "380"). */
function finalAmountIn(text: string) {
  const a = parseAmount(text);
  if (!a) return null;
  return a.currency || /\b(final|total|cost|price|amount|invoice|charge|bill)\b/i.test(text) || /^\s*[\d.,]+\s*$/.test(text) ? a.amount : null;
}

/** The supplier's final cost becomes their invoice on the approved expense (once). */
async function recordFinalCost(userId: string, r: SupplierRequestRow, t: Ticket, s: Pick<Supplier, "id" | "name">, amount: number) {
  if (r.invoice_id) {
    await addEvent(userId, t.id, "note", `${s.name} says the final cost is ${money(amount, r.currency ?? "")}; an invoice is already recorded.`, {}, supplierActor(s));
    return null;
  }
  const { rows } = await utcQuery(pool,
    `SELECT id, amount, currency FROM finance_records WHERE user_id = $1 AND ticket_id = $2 AND supplier_id = $3 AND type = 'expense'
       AND status IN ('approved', 'invoiced', 'paid') ORDER BY created_at DESC LIMIT 1`, [userId, t.id, s.id]);
  if (!rows[0]) {
    await addEvent(userId, t.id, "alert", `${s.name} says the final cost is ${amount}, but there is no approved expense for them. Add their invoice on the Costs card.`, {}, supplierActor(s));
    return null;
  }
  const expense = rows[0];
  const invoice = await createRecord(userId, {
    type: "invoice", parentId: expense.id, amount, taxRate: 0, reference: `From ${s.name}`.slice(0, 120), notes: "Final cost reported by the supplier",
  }, { type: "system" });
  await utcQuery(pool, `UPDATE maintenance_supplier_requests SET final_amount = $2, invoice_id = $3, updated_at = now() WHERE id = $1`, [r.id, amount, invoice.id]);
  const diff = Math.round((amount - Number(expense.amount)) * 100) / 100;
  if (diff > 0) {
    await addEvent(userId, t.id, "alert", `Final cost ${money(amount, expense.currency)} is ${money(diff, expense.currency)} more than approved (${money(Number(expense.amount), expense.currency)}).`,
      { invoiceId: invoice.id }, supplierActor(s));
    await NotificationService.create({ userId, type: "maintenance_ticket", title: `Ticket #${t.number}: final cost above the approved amount`, message: `${s.name}: ${money(amount, expense.currency)} (approved ${money(Number(expense.amount), expense.currency)})`, link: `/app/maintenance/${t.id}`, priority: 1 }).catch(() => {});
  } else if (diff < 0) {
    await addEvent(userId, t.id, "note", `Final cost ${money(amount, expense.currency)}, ${money(-diff, expense.currency)} less than approved.`, { invoiceId: invoice.id }, supplierActor(s));
  }
  return invoice;
}

/** The guest is asked whether it is fixed; with no guest conversation, the host is. */
async function askIfFixed(userId: string, t: Ticket, s: Pick<Supplier, "name">) {
  const hours = (await getHolidayHomesSettings(userId)).supplierQuotes.closeAfterHours;
  if (t.conversationId) {
    const asked = await updateGuest(userId, t, `The technician says the ${what(t)} is fixed. Is everything working now? Reply YES, or tell us what's still wrong.`, { type: "system", label: "Job coordination" });
    if (asked) {
      await utcQuery(pool, `UPDATE maintenance_tickets SET fix_check_at = now() WHERE id = $1`, [t.id]);
      return;
    }
  }
  await addEvent(userId, t.id, "note", `${s.name} says it is done. Confirm it is fixed on this ticket (it closes by itself after ${hours} h if nobody reports a problem).`, {}, { type: "system", label: "Job coordination" });
  await NotificationService.create({ userId, type: "maintenance_ticket", title: `#${t.number}: is it fixed?`, message: `${s.name} says the job is done. Please confirm.`, link: `/app/maintenance/${t.id}` }).catch(() => {});
}

/**
 * One reply from the booked supplier. Returns what to answer them (null = nothing). `photos` is
 * how many files came with it (already kept on the ticket).
 */
export async function applyJobReply(r: SupplierRequestRow, input: { action: JobReply | null; text: string; amount?: number | null; photos?: number }) {
  const userId = r.user_id;
  if (r.status !== "booked") throw new HolidayHomesError(409, "This job is no longer yours");
  const s = await getSupplier(userId, r.supplier_id);
  const actor = supplierActor(s);
  let t = await getTicket(userId, r.ticket_id);
  const when = await visitText(userId, t);
  const amount = input.amount ?? finalAmountIn(input.text);

  switch (input.action) {
    case "confirm": {
      const { rowCount } = await utcQuery(pool, `UPDATE maintenance_supplier_requests SET confirmed_at = now(), updated_at = now() WHERE id = $1 AND confirmed_at IS NULL`, [r.id]);
      if (rowCount) await addEvent(userId, t.id, "note", `${s.name} confirmed the visit${when ? ` (${when})` : ""}.`, { requestId: r.id }, actor);
      return `Thanks! ${when ? `See you ${when}.` : "Please let us know your arrival time."}`;
    }
    case "cant_make_it": {
      await utcQuery(pool, `UPDATE maintenance_supplier_requests SET confirmed_at = NULL, updated_at = now() WHERE id = $1`, [r.id]);
      await addEvent(userId, t.id, "alert", `${s.name} can't make it${input.text ? `: ${input.text.slice(0, 300)}` : ""}. Book another supplier or agree a new time.`, { requestId: r.id }, actor);
      await NotificationService.create({ userId, type: "maintenance_ticket", title: `${s.name} can't make it (#${t.number})`, message: input.text.slice(0, 300) || "Book another supplier or agree a new time.", link: `/app/maintenance/${t.id}`, priority: 1, displayType: "both" }).catch(() => {});
      return "Thanks for letting us know — we'll arrange something else.";
    }
    case "on_way": {
      await addEvent(userId, t.id, "note", `${s.name} is on the way.`, { requestId: r.id }, actor);
      if (t.status === "scheduled") await updateGuest(userId, t, `The technician is on the way for the ${what(t)}.`, actor);
      return "Thanks!";
    }
    case "started": {
      const { changed, ticket } = await changeStatus(userId, t.id, "in_progress", actor, { onlyFrom: ["scheduled"], note: `${s.name} arrived` });
      if (changed) {
        const text = guestUpdateText(ticket, "in_progress");
        if (text) await updateGuest(userId, ticket, text, actor);
      }
      return "Thanks — reply DONE with photos and the final amount when you finish.";
    }
    case "done": {
      await utcQuery(pool, `UPDATE maintenance_supplier_requests SET completed_at = coalesce(completed_at, now()), confirmed_at = coalesce(confirmed_at, now()), updated_at = now() WHERE id = $1`, [r.id]);
      const { changed, ticket } = await changeStatus(userId, t.id, "resolved", actor, { onlyFrom: ["scheduled", "in_progress"], note: `${s.name} reported it done${input.photos ? ` with ${input.photos} photo${input.photos === 1 ? "" : "s"}` : ""}` });
      t = ticket;
      if (await revokeTicketCodes(userId, t.id, "job done")) await addEvent(userId, t.id, "note", `${s.name}'s door code was revoked (job done).`, {}, { type: "system", label: "Smart lock" });
      const invoice = amount != null ? await recordFinalCost(userId, r, t, s, amount) : null;
      if (changed) await askIfFixed(userId, t, s);
      if (invoice) return `Thanks! Final cost ${money(invoice.total, invoice.currency)} is recorded. We'll check with the guest.`;
      return r.amount ? `Thanks! Please reply with the final amount if it differs from the agreed ${money(Number(r.amount), r.currency ?? "")}, and send your invoice.` : "Thanks! Please reply with the final amount and send your invoice.";
    }
    default: {
      if (r.completed_at && amount != null) {
        const invoice = await recordFinalCost(userId, r, t, s, amount);
        return invoice ? `Thanks, final cost ${money(invoice.total, invoice.currency)} is recorded.` : null;
      }
      return input.photos ? "Thanks, the photos are on the job." : null;
    }
  }
}

// ── Fixed? ───────────────────────────────────────────────────────────────────────────

const YES = /^\s*(yes|yep|yeah|yup|y|all good|ok|okay|perfect|great|it works|working|fixed|thanks?|thank you)\b/i;

/** Closes the ticket (fixed) or reopens it (still broken) — from the guest's answer or the host's button. */
export async function settleFix(userId: string, ticketId: string, fixed: boolean, actor: Actor, detail?: string | null) {
  const t = await getTicket(userId, ticketId);
  if (!["resolved", "verified"].includes(t.status)) throw new HolidayHomesError(409, "Only a resolved ticket can be confirmed");
  if (fixed) {
    return (await changeStatus(userId, t.id, "closed", actor, { onlyFrom: ["resolved", "verified"], note: actor.type === "guest" ? "the guest confirmed it is fixed" : "confirmed fixed" })).ticket;
  }
  const { ticket } = await changeStatus(userId, t.id, "triaged", actor, { onlyFrom: ["resolved", "verified"], note: `still not fixed${detail ? `: ${detail.slice(0, 300)}` : ""}` });
  await utcQuery(pool, `UPDATE maintenance_tickets SET fix_check_at = NULL WHERE id = $1`, [t.id]);
  await NotificationService.create({ userId, type: "maintenance_ticket", title: `#${t.number} is still not fixed`, message: detail?.slice(0, 300) || "Reopened.", link: `/app/maintenance/${t.id}`, priority: 1, displayType: "both" }).catch(() => {});
  return ticket;
}

/**
 * HHO-13: the guest's answer to "is it fixed?" (called before issue triage). Handled only when a
 * resolved ticket in this conversation asked them, within the close-after time.
 */
export async function handleGuestFixReply(userId: string, conversationId: string, text: string): Promise<{ handled: boolean; ticketId?: string }> {
  const hours = (await getHolidayHomesSettings(userId)).supplierQuotes.closeAfterHours;
  const { rows } = await utcQuery(pool,
    `SELECT t.id, r.guest_name FROM maintenance_tickets t LEFT JOIN reservations r ON r.id = t.reservation_id
     WHERE t.user_id = $1 AND t.conversation_id = $2 AND t.status = 'resolved' AND t.fix_check_at > now() - make_interval(hours => $3)
     ORDER BY t.fix_check_at DESC LIMIT 1`, [userId, conversationId, hours]);
  if (!rows[0]) return { handled: false };
  const verdict = classifyFollowUp(text);
  const fixed = verdict === "fixed" || (verdict === "unclear" && YES.test(text));
  if (!fixed && verdict !== "failed") return { handled: false };
  const guest: Actor = { type: "guest", label: rows[0].guest_name ? `Guest: ${rows[0].guest_name}` : "Guest" };
  const t = await settleFix(userId, rows[0].id, fixed, guest, fixed ? null : text);
  await updateGuest(userId, t, fixed ? "Great, thanks for confirming!" : `Sorry it's still not right — we've reopened the report (ticket #${t.number}) and will update you here.`, { type: "system", label: "Job coordination" });
  return { handled: true, ticketId: t.id };
}

// ── Background ───────────────────────────────────────────────────────────────────────

/** Visit reminders 2 h before (to the supplier, and the guest when staying) and closing after the timeout. */
export async function runJobFollowUps() {
  let done = 0;
  const { rows: due } = await utcQuery(pool,
    `SELECT r.* FROM maintenance_supplier_requests r JOIN maintenance_tickets t ON t.id = r.ticket_id
     WHERE r.status = 'booked' AND r.visit_reminded_at IS NULL AND t.status = 'scheduled' AND t.scheduled_for IS NOT NULL
       AND t.scheduled_for > now() AND t.scheduled_for <= now() + make_interval(mins => $1)
       AND r.booked_at < t.scheduled_for - make_interval(mins => $1)
     LIMIT 100`, [REMIND_BEFORE_MINUTES]);
  for (const r of due as SupplierRequestRow[]) {
    try {
      const { rowCount } = await utcQuery(pool, `UPDATE maintenance_supplier_requests SET visit_reminded_at = now() WHERE id = $1 AND visit_reminded_at IS NULL`, [r.id]);
      if (!rowCount) continue;
      const t = await getTicket(r.user_id, r.ticket_id);
      const s = await getSupplier(r.user_id, r.supplier_id);
      const p = await getProperty(r.user_id, t.propertyId);
      const when = await visitText(r.user_id, t, await zoneOf(r.user_id, p.timezone));
      await sendToSupplier(r.user_id, t.id, s, {
        text: `Reminder: job #${t.number} (${t.title}) ${when} at ${[p.name, p.addressLine, p.city].filter(Boolean).join(", ")}. Reply OK to confirm, or tell us if you can't make it.`,
        subject: `Reminder: job #${t.number} ${when}`, requestId: r.id, kind: "visit_reminder",
      }, { type: "system", label: "Visit reminder" });
      if (t.conversationId) await updateGuest(r.user_id, t, `Reminder: the technician is coming ${when} for the ${what(t)}.`, { type: "system", label: "Visit reminder" });
      done++;
    } catch (e: any) {
      console.error("[Maintenance] visit reminder failed:", e?.message ?? e);
    }
  }

  const { rows: resolved } = await utcQuery(pool,
    `SELECT id, user_id, resolved_at FROM maintenance_tickets WHERE status = 'resolved' AND resolved_at < now() - interval '1 hour' ORDER BY resolved_at LIMIT 200`);
  const hoursFor = new Map<string, number>();
  for (const t of resolved) {
    try {
      if (!hoursFor.has(t.user_id)) hoursFor.set(t.user_id, (await getHolidayHomesSettings(t.user_id)).supplierQuotes.closeAfterHours);
      const hours = hoursFor.get(t.user_id)!;
      if (Date.now() - new Date(t.resolved_at).getTime() < hours * 3_600_000) continue;
      const { changed } = await changeStatus(t.user_id, t.id, "closed", { type: "system", label: "Auto-close" },
        { onlyFrom: ["resolved"], note: `nobody reported a problem within ${hours} h` });
      if (changed) done++;
    } catch (e: any) {
      console.error("[Maintenance] auto-close failed:", e?.message ?? e);
    }
  }
  return done;
}
