/**
 * HHO-10: quote rounds — the AI asks several suitable suppliers for a price and a time, reads their
 * answers, chases those who don't answer and closes the round at the deadline.
 * HHO-11: the quotes side by side, ranked, with a one-sentence recommendation; the decision goes
 * to the host as an approval request (PLT-07), and the host can pick another quote.
 *
 *   startQuoteRound()   the best-matching suppliers that can be reached (WhatsApp or email; HHO-09
 *                       matching: category + area, preferred / rating first), or the ones chosen.
 *                       They get the issue, category, appliance, area (not the address), timing,
 *                       photo count and the deadline — never the guest's name or contact details —
 *                       and a private link to quote on. Ticket → quoting. Automatic for new tickets
 *                       when Settings → supplierQuotes.auto is on.
 *   applyQuote()        a reply read into price, earliest time, inclusions, warranty, validity
 *                       (supplier-inbound.ts, the link, or staff typing what a supplier said on the
 *                       phone). Each quote is a FIN-01 quote record. A new price replaces the old.
 *   closeRound()        when everyone answered or at the deadline (non-responders: one reminder
 *                       half-way, then "no reply"). The quotes are ranked (shared/maintenance-quotes.ts
 *                       rankQuotes) and the top 3 go to requestBooking() — recommended first, with
 *                       the reason — so the spend rules decide: under the limit it is booked at once,
 *                       otherwise the host approves on WhatsApp / email / the app. No quotes → triaged.
 *   chooseQuote()       the host picks a quote: decides the waiting approval with that option, or
 *                       asks again with that quote first.
 */
import { z } from "zod";
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { NotificationService } from "../../services/notification-service";
import { getWorkspaceSettings } from "../../services/workspace";
import { decide, getRequest } from "../../approvals/service";
import { getProperty, HolidayHomesError } from "../properties";
import { getHolidayHomesSettings } from "../settings";
import { addEvent, changeStatus, getTicket, onTicketCreated, type Actor, type Ticket } from "./tickets";
import { getSupplier, listSuppliers, type Supplier } from "./suppliers";
import { matchSuppliers } from "./supplier-match";
import { businessName, hashToken, newToken, sendToSupplier, supplierActor, supplierLink } from "./supplier-messages";
import { financeCategory, requestBooking } from "./booking";
import { getSupplierRequest, type SupplierRequestRow } from "./job";
import { createRecord, getRecord, setStatus, type FinanceActor } from "../../finance/records";
import { formatWhen, QUOTE_REQUEST_STATUS_LABEL, rankQuotes, type QuoteRequestStatus } from "@shared/maintenance-quotes";
import { SUPPLIER_CATEGORY_LABEL, type SupplierCategory } from "@shared/suppliers";

const categoryLabel = (c: string) => SUPPLIER_CATEGORY_LABEL[c as SupplierCategory] ?? c;

const money = (amount: number, currency: string) => `${currency} ${amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const WHEN_NEEDED: Record<string, string> = { emergency: "as soon as possible (emergency)", same_day: "today", can_wait: "in the next few days" };
const joinAnd = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export const quoteRoundInput = z.object({
  /** Who to ask; default: the best-matching suppliers that can be reached. */
  supplierIds: z.array(z.string().uuid()).min(1).max(3).optional(),
  count: z.number().int().min(1).max(3).optional(),
  replyMinutes: z.number().int().min(10).max(7 * 24 * 60).optional(),
  timeWindow: z.string().trim().max(200).nullable().optional(),
});

export const quoteInput = z.object({
  decline: z.boolean().optional(),
  amount: z.number().positive().max(1e9).optional(),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).optional(),
  earliestAt: z.string().datetime({ offset: true }).nullable().optional(),
  earliestText: z.string().trim().max(120).nullable().optional(),
  inclusions: z.string().trim().max(300).nullable().optional(),
  warranty: z.string().trim().max(120).nullable().optional(),
  validDays: z.number().int().min(1).max(365).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
}).refine((q) => q.decline || q.amount != null, { message: "Enter the price, or mark it declined" });
export type QuoteInput = z.infer<typeof quoteInput>;

type RoundRow = {
  id: string; user_id: string; ticket_id: string; status: string; deadline_at: Date; time_window: string | null; closed_at: Date | null;
  close_reason: string | null; recommended_request_id: string | null; recommendation_reason: string | null; approval_request_id: string | null; created_at: Date;
};

async function getRound(id: string) {
  const { rows } = await utcQuery(pool, `SELECT * FROM maintenance_quote_rounds WHERE id = $1`, [id]);
  return (rows[0] as RoundRow | undefined) ?? null;
}

/** The guest's name, emails and phone numbers are taken out of what suppliers are sent. */
export function redactForSupplier(text: string, guestName: string | null) {
  let out = text.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email removed]").replace(/\+?\d[\d\s().-]{7,}\d/g, "[number removed]");
  for (const part of (guestName ?? "").split(/\s+/).filter((p) => p.length >= 3)) {
    out = out.replace(new RegExp(`\\b${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"), "the guest");
  }
  return out;
}

const canReach = (s: Pick<Supplier, "whatsapp" | "email">) => Boolean(s.whatsapp || s.email);

// ── Starting ─────────────────────────────────────────────────────────────────────────

export async function startQuoteRound(userId: string, ticketId: string, raw: unknown, actor: Actor) {
  const input = quoteRoundInput.parse(raw ?? {});
  const t = await getTicket(userId, ticketId);
  if (!["reported", "triaged", "quoting"].includes(t.status)) {
    throw new HolidayHomesError(409, t.status === "awaiting_approval" ? "A booking for this ticket is waiting for approval" : `This ticket is ${t.status.replace(/_/g, " ")}`);
  }
  const settings = (await getHolidayHomesSettings(userId)).supplierQuotes;
  const property = await getProperty(userId, t.propertyId);

  let chosen: Supplier[];
  if (input.supplierIds) {
    if (new Set(input.supplierIds).size !== input.supplierIds.length) throw new HolidayHomesError(400, "Each supplier can be asked once");
    chosen = await Promise.all(input.supplierIds.map((id) => getSupplier(userId, id)));
    if (chosen.some((s) => s.archivedAt)) throw new HolidayHomesError(400, "That supplier is archived");
    const unreachable = chosen.find((s) => !canReach(s));
    if (unreachable) throw new HolidayHomesError(400, `${unreachable.name} has no WhatsApp or email: call them, then type their quote on the ticket`);
  } else {
    const { matches } = await matchSuppliers(userId, { category: t.category, propertyId: t.propertyId });
    const ids = matches.filter((m) => canReach(m.supplier)).slice(0, input.count ?? settings.suppliers).map((m) => m.supplier.id);
    if (!ids.length) {
      throw new HolidayHomesError(409, `No supplier does ${categoryLabel(t.category)} in ${property.city || "this area"} with WhatsApp or email. Add one under Suppliers.`);
    }
    chosen = await Promise.all(ids.map((id) => getSupplier(userId, id)));
  }

  const minutes = input.replyMinutes ?? settings.replyMinutes[t.urgency as keyof typeof settings.replyMinutes] ?? 120;
  let round: RoundRow;
  try {
    const { rows } = await utcQuery(pool,
      `INSERT INTO maintenance_quote_rounds (user_id, ticket_id, deadline_at, time_window, created_by_type, created_by_id)
       VALUES ($1, $2, now() + make_interval(mins => $3), $4, $5, $6) RETURNING *`,
      [userId, t.id, minutes, input.timeWindow ?? null, actor.type, actor.id ?? null]);
    round = rows[0];
  } catch (e: any) {
    if (e?.code === "23505") throw new HolidayHomesError(409, "Quotes are already being collected for this ticket");
    throw e;
  }
  await changeStatus(userId, t.id, "quoting", actor, { onlyFrom: ["reported", "triaged"], note: `asking ${chosen.length} supplier${chosen.length === 1 ? "" : "s"} for quotes` });

  const zone = property.timezone || (await getWorkspaceSettings(userId)).timezone || "UTC";
  const deadline = formatWhen(new Date(round.deadline_at), new Date(), zone);
  const biz = await businessName(userId);
  const results: Array<{ supplier: string; sent: boolean }> = [];
  for (const s of chosen) {
    // Stopped meanwhile (cancelled or a quote chosen): ask nobody else.
    const { rows: still } = await utcQuery(pool, `SELECT 1 FROM maintenance_quote_rounds WHERE id = $1 AND status = 'open'`, [round.id]);
    if (!still[0]) break;
    const token = newToken();
    const { rows } = await utcQuery(pool,
      `INSERT INTO maintenance_supplier_requests (user_id, ticket_id, round_id, supplier_id, status, token_hash) VALUES ($1, $2, $3, $4, 'sent', $5) RETURNING id`,
      [userId, t.id, round.id, s.id, hashToken(token)]);
    const requestId = rows[0].id as string;
    const link = supplierLink(token);
    const text = rfqText(t, s, { business: biz, area: property.city, deadline, timeWindow: input.timeWindow ?? null, link });
    const sent = await sendToSupplier(userId, t.id, s, {
      text, subject: `Quote request: ${t.title} (job #${t.number})`, requestId, kind: "quote_request", link,
      buttons: [{ id: `sq:${requestId}:decline`, title: "Can't take it" }],
    }, actor.type === "ai" || actor.type === "system" ? { type: "ai" } : actor);
    await utcQuery(pool,
      `UPDATE maintenance_supplier_requests SET status = $2, channel = $3, to_address = $4, error = $5, sent_at = CASE WHEN $2 = 'sent' THEN now() END, updated_at = now() WHERE id = $1`,
      [requestId, sent.sent ? "sent" : "failed", sent.via, sent.to, sent.sent ? null : sent.error ?? null]);
    results.push({ supplier: s.name, sent: sent.sent });
  }
  const reached = results.filter((r) => r.sent).map((r) => r.supplier);
  const missed = results.filter((r) => !r.sent).map((r) => r.supplier);
  await addEvent(userId, t.id, "quote_round",
    `Asked ${joinAnd(reached) || "nobody"} for quotes${reached.length ? `; replies by ${deadline}` : ""}${missed.length ? `. Could not reach ${joinAnd(missed)}` : ""}.`,
    { roundId: round.id, deadline: round.deadline_at }, actor);
  if (!reached.length) await closeRound(userId, round.id, "deadline");
  return ticketQuotes(userId, t.id);
}

function rfqText(t: Ticket, s: Supplier, x: { business: string; area: string | null; deadline: string; timeWindow: string | null; link: string }) {
  const appliance = t.appliance && (t.appliance as any).name ? [(t.appliance as any).name, (t.appliance as any).brand, (t.appliance as any).model].filter(Boolean).join(" ") : null;
  const photos = t.photos.length;
  return [
    `Hi ${(s.contactName || s.name).split(" ")[0]}, ${x.business} needs a quote — job #${t.number}.`,
    `Job: ${t.title} (${categoryLabel(t.category)})`,
    t.description ? `Details: ${redactForSupplier(t.description, t.guestName).slice(0, 400)}` : null,
    appliance ? `Appliance: ${appliance}` : null,
    x.area ? `Area: ${x.area}` : null,
    `When: ${x.timeWindow || WHEN_NEEDED[t.urgency] || "soon"}`,
    photos ? `Photos: ${photos} (on the job page)` : null,
    `Please reply by ${x.deadline} with your price and when you can come, e.g. "350 AED, today 6pm" — or NO if you can't take it.`,
    `Or quote here: ${x.link}`,
  ].filter(Boolean).join("\n");
}

/** HHO-10 automatic: a new ticket's quote round, when the account switched it on. Never throws. */
export async function autoStartQuotes(userId: string, ticketId: string) {
  const settings = (await getHolidayHomesSettings(userId)).supplierQuotes;
  if (!settings.auto) return false;
  const t = await getTicket(userId, ticketId);
  if (!["reported", "triaged"].includes(t.status) || t.supplierId) return false;
  const { rows } = await utcQuery(pool, `SELECT 1 FROM maintenance_quote_rounds WHERE ticket_id = $1 LIMIT 1`, [t.id]);
  if (rows[0]) return false;
  try {
    await startQuoteRound(userId, t.id, {}, { type: "ai" });
    return true;
  } catch (e: any) {
    if (e instanceof HolidayHomesError && /already being collected/.test(e.message)) return false;
    await addEvent(userId, t.id, "quote_round", `Could not ask suppliers for quotes automatically: ${e?.message ?? e}`, { failed: true }, { type: "ai" });
    return false;
  }
}

let listening = false;
export function listenForNewTickets() {
  if (listening) return;
  listening = true;
  onTicketCreated((userId, t) => autoStartQuotes(userId, t.id));
}

// ── Answers ──────────────────────────────────────────────────────────────────────────

function quoteSummary(q: { earliestText?: string | null; inclusions?: string | null; warranty?: string | null; validDays?: number | null; notes?: string | null }) {
  return [
    q.earliestText ? `can come ${q.earliestText}` : null, q.inclusions, q.warranty ? `${q.warranty} warranty` : null,
    q.validDays ? `valid ${q.validDays} days` : null, q.notes,
  ].filter(Boolean).join("; ");
}

async function openRoundRequest(requestId: string) {
  const r = await getSupplierRequest(requestId);
  if (!r || !r.round_id) throw new HolidayHomesError(404, "Quote request not found");
  const round = await getRound(r.round_id);
  if (!round || round.status !== "open") throw new HolidayHomesError(409, "Quotes for this job are closed");
  if (!["sent", "quoted", "no_response", "failed"].includes(r.status)) throw new HolidayHomesError(409, "This quote request is closed");
  return { r, round };
}

/** A supplier's quote (or decline), however it arrived. `readBy`: rules | ai | link | staff. */
export async function applyQuote(requestId: string, raw: QuoteInput, readBy: "rules" | "ai" | "link" | "staff", actor?: Actor) {
  const q = quoteInput.parse(raw);
  const { r, round } = await openRoundRequest(requestId);
  const userId = r.user_id;
  const [t, s] = await Promise.all([getTicket(userId, r.ticket_id), getSupplier(userId, r.supplier_id)]);
  const who = actor ?? supplierActor(s);

  if (q.decline) {
    await utcQuery(pool, `UPDATE maintenance_supplier_requests SET status = 'declined', replied_at = now(), read_by = $2, quote_notes = $3, updated_at = now() WHERE id = $1`,
      [r.id, readBy, q.notes ?? null]);
    await addEvent(userId, t.id, "quote", `${s.name} declined${q.notes ? `: ${q.notes}` : ""}`, { requestId: r.id, roundId: round.id }, who);
    await maybeCloseRound(userId, round.id);
    return { status: "declined" as const };
  }

  const currency = (q.currency ?? s.currency ?? (await getWorkspaceSettings(userId)).currency ?? "USD").toUpperCase();
  const finActor: FinanceActor = readBy === "ai" ? { type: "ai" } : who.type === "user" || who.type === "team_member" ? { type: who.type, id: who.id ?? null } : { type: "system" };
  if (r.quote_id) {
    const old = await getRecord(userId, r.quote_id).catch(() => null);
    if (old?.status === "open") await setStatus(userId, old.id, { status: "void", note: "Replaced by the supplier's new quote" }, finActor);
  }
  const summary = quoteSummary(q);
  const quote = await createRecord(userId, {
    type: "quote", category: financeCategory(t.category), description: `Repair: ${t.title} (ticket #${t.number})`, amount: q.amount!, taxRate: 0, currency,
    propertyId: t.propertyId, ticketId: t.id, supplierId: s.id, notes: summary || null,
  }, finActor);
  const zone = (await getProperty(userId, t.propertyId)).timezone || "UTC";
  const validUntil = q.validDays ? new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date(Date.now() + q.validDays * 86_400_000)) : null;
  await utcQuery(pool,
    `UPDATE maintenance_supplier_requests SET status = 'quoted', amount = $2, currency = $3, earliest_at = $4::timestamptz::timestamp, earliest_text = $5, inclusions = $6,
       warranty = $7, valid_until = $8, quote_notes = $9, read_by = $10, quote_id = $11, replied_at = now(), updated_at = now() WHERE id = $1`,
    [r.id, q.amount, currency, q.earliestAt ?? null, q.earliestText ?? null, q.inclusions ?? null, q.warranty ?? null, validUntil, q.notes ?? null, readBy, quote.id]);
  await addEvent(userId, t.id, "quote", `${s.name} quoted ${money(q.amount!, currency)}${summary ? ` — ${summary}` : ""}${readBy === "ai" ? " (read by the AI)" : ""}`,
    { requestId: r.id, roundId: round.id, quoteId: quote.id, readBy }, who);
  await maybeCloseRound(userId, round.id);
  return { status: "quoted" as const, amount: q.amount!, currency, summary };
}

async function maybeCloseRound(userId: string, roundId: string) {
  const { rows } = await utcQuery(pool, `SELECT 1 FROM maintenance_supplier_requests WHERE round_id = $1 AND status = 'sent' LIMIT 1`, [roundId]);
  if (!rows[0]) await closeRound(userId, roundId, "all_answered");
}

/** Ends the round (once), ranks the quotes and sends the top 3 as the booking decision. */
export async function closeRound(userId: string, roundId: string, reason: "all_answered" | "deadline") {
  const { rows } = await utcQuery(pool,
    `UPDATE maintenance_quote_rounds SET status = 'closed', close_reason = $2, closed_at = now(), updated_at = now() WHERE id = $1 AND status = 'open' RETURNING *`,
    [roundId, reason]);
  const round = rows[0] as RoundRow | undefined;
  if (!round) return null;
  const { rows: silent } = await utcQuery(pool,
    `UPDATE maintenance_supplier_requests r SET status = 'no_response', updated_at = now() FROM suppliers s
     WHERE r.round_id = $1 AND r.status = 'sent' AND s.id = r.supplier_id RETURNING s.name`, [roundId]);
  const system: Actor = { type: "ai" };
  const view = await ticketQuotes(userId, round.ticket_id);
  const quoted = view.requests.filter((x) => x.status === "quoted" && x.quote);
  const t = await getTicket(userId, round.ticket_id);
  const lead = reason === "deadline" ? "Quote round closed at the deadline" : "Everyone answered";
  const noReply = silent.length ? ` No reply from ${joinAnd(silent.map((x: any) => x.name))}.` : "";

  if (!quoted.length) {
    await addEvent(userId, t.id, "quote_round", `${lead}: no quotes.${noReply} Book a supplier yourself or ask others.`, { roundId }, system);
    await changeStatus(userId, t.id, "triaged", system, { onlyFrom: ["quoting"], note: "no supplier quoted" });
    await NotificationService.create({ userId, type: "maintenance_ticket", title: `No quotes for #${t.number}`, message: `${t.title}: nobody quoted. Book a supplier yourself.`, link: `/app/maintenance/${t.id}`, priority: 1 }).catch(() => {});
    return round;
  }

  const best = quoted[0];
  await utcQuery(pool, `UPDATE maintenance_quote_rounds SET recommended_request_id = $2, recommendation_reason = $3, updated_at = now() WHERE id = $1`,
    [roundId, best.id, view.recommendation?.reason ?? null]);
  await addEvent(userId, t.id, "quote_round",
    `${lead}: ${quoted.length} quote${quoted.length === 1 ? "" : "s"}.${noReply} Recommended: ${view.recommendation?.reason ?? best.supplierName}`, { roundId, recommended: best.id }, system);
  try {
    const top = quoted.slice(0, 3);
    const result = await requestBooking(userId, t.id, {
      options: top.map((x) => ({
        supplierId: x.supplierId, amount: x.quote!.amount, quoteId: x.quote!.quoteId,
        note: quoteSummary({ earliestText: x.quote!.earliestText, inclusions: x.quote!.inclusions, warranty: x.quote!.warranty }).slice(0, 300) || null,
        scheduledFor: x.quote!.earliestAt, etaNote: x.quote!.earliestText,
      })),
      reason: view.recommendation?.reason ?? null,
    }, system);
    if (result.decision === "pending") await utcQuery(pool, `UPDATE maintenance_quote_rounds SET approval_request_id = $2 WHERE id = $1`, [roundId, result.approvalRequestId]);
  } catch (e: any) {
    await addEvent(userId, t.id, "alert", `The quotes could not be sent for a decision: ${e?.message ?? e}. Choose one on the ticket.`, { roundId }, system);
    await NotificationService.create({ userId, type: "maintenance_ticket", title: `Choose a quote for #${t.number}`, message: t.title, link: `/app/maintenance/${t.id}`, priority: 1 }).catch(() => {});
  }
  return round;
}

/** Stop asking: the round is cancelled and the ticket goes back to triaged. */
export async function cancelRound(userId: string, ticketId: string, actor: Actor) {
  const { rows } = await utcQuery(pool,
    `UPDATE maintenance_quote_rounds SET status = 'cancelled', close_reason = 'cancelled', closed_at = now(), updated_at = now()
     WHERE user_id = $1 AND ticket_id = $2 AND status = 'open' RETURNING id`, [userId, ticketId]);
  if (!rows[0]) throw new HolidayHomesError(409, "No quotes are being collected for this ticket");
  await utcQuery(pool, `UPDATE maintenance_supplier_requests SET status = 'withdrawn', updated_at = now() WHERE round_id = $1 AND status IN ('sent', 'failed')`, [rows[0].id]);
  await addEvent(userId, ticketId, "quote_round", "Stopped asking for quotes", { roundId: rows[0].id }, actor);
  await changeStatus(userId, ticketId, "triaged", actor, { onlyFrom: ["quoting"] });
  return ticketQuotes(userId, ticketId);
}

// ── Comparing and choosing (HHO-11) ──────────────────────────────────────────────────

/** The ticket's latest quote round: every supplier asked, the quotes ranked best first, the recommendation. */
export async function ticketQuotes(userId: string, ticketId: string) {
  const t = await getTicket(userId, ticketId);
  const { rows: rounds } = await utcQuery(pool, `SELECT * FROM maintenance_quote_rounds WHERE ticket_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 1`, [t.id, userId]);
  const round = rounds[0] as RoundRow | undefined;
  if (!round) return { round: null, requests: [], recommendation: null, canStart: ["reported", "triaged"].includes(t.status) };

  const [{ rows }, suppliers] = await Promise.all([
    utcQuery(pool, `SELECT r.*, f.status AS quote_status FROM maintenance_supplier_requests r LEFT JOIN finance_records f ON f.id = r.quote_id
                    WHERE r.round_id = $1 ORDER BY r.created_at`, [round.id]),
    listSuppliers(userId, { includeArchived: true }),
  ]);
  const byId = new Map(suppliers.map((s) => [s.id, s]));
  const zone = (await getProperty(userId, t.propertyId)).timezone || "UTC";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(new Date());
  const items = (rows as Array<SupplierRequestRow & { quote_status: string | null; valid_until: string | null; inclusions: string | null; warranty: string | null; quote_notes: string | null; read_by: string | null; replied_at: Date | null; error: string | null }>).map((r) => {
    const s = byId.get(r.supplier_id);
    const amount = r.amount == null ? null : Number(r.amount);
    return {
      id: r.id, supplierId: r.supplier_id, supplierName: s?.name ?? "Supplier", status: r.status as QuoteRequestStatus,
      statusLabel: QUOTE_REQUEST_STATUS_LABEL[r.status as QuoteRequestStatus] ?? r.status, channel: r.channel, error: r.error,
      sentAt: r.sent_at, remindedAt: r.reminded_at, repliedAt: r.replied_at, readBy: r.read_by,
      quote: amount == null ? null : {
        amount, currency: r.currency ?? "", earliestAt: r.earliest_at ? new Date(r.earliest_at).toISOString() : null, earliestText: r.earliest_text,
        inclusions: r.inclusions, warranty: r.warranty, validUntil: r.valid_until, expired: Boolean(r.valid_until && r.valid_until < today),
        notes: r.quote_notes, quoteId: r.quote_id, quoteStatus: r.quote_status,
      },
      supplier: {
        preferred: s?.preferred ?? false, rating: s?.stats.rating ?? null, ratings: s?.stats.ratings ?? 0, jobs: s?.stats.jobs ?? 0,
        completionRate: s?.stats.completionRate ?? null, avgArriveMinutes: s?.stats.avgArriveMinutes ?? null,
        documentAlerts: s?.documentAlerts ?? [],
      },
      score: null as number | null, recommended: false,
    };
  });
  const quotable = items.filter((x) => x.quote && (x.status === "quoted" || x.status === "booked" || x.status === "lost"));
  const { ranked, reason } = rankQuotes(quotable.map((x) => ({
    id: x.id, supplierName: x.supplierName, amount: x.quote!.amount, currency: x.quote!.currency, earliestAt: x.quote!.earliestAt, earliestText: x.quote!.earliestText,
    rating: x.supplier.rating, completionRate: x.supplier.completionRate, jobs: x.supplier.jobs, warranty: x.quote!.warranty, preferred: x.supplier.preferred,
    expiredDocuments: x.supplier.documentAlerts.some((d) => d.state === "expired"),
  })), t.urgency, new Date(round.created_at));
  const order = new Map(ranked.map((q, i) => [q.id, i]));
  for (const x of items) x.score = ranked.find((q) => q.id === x.id)?.score ?? null;
  const recommendedId = round.recommended_request_id ?? ranked[0]?.id ?? null;
  for (const x of items) x.recommended = x.id === recommendedId;
  items.sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99));

  let approval: { id: string; status: string } | null = null;
  if (round.approval_request_id) {
    const a = await getRequest(userId, round.approval_request_id).catch(() => null);
    if (a) approval = { id: a.id, status: a.status };
  }
  return {
    round: {
      id: round.id, status: round.status, deadlineAt: round.deadline_at, deadlineText: formatWhen(new Date(round.deadline_at), new Date(), zone),
      timeWindow: round.time_window, closedAt: round.closed_at, closeReason: round.close_reason, createdAt: round.created_at, approval,
    },
    requests: items,
    recommendation: recommendedId ? { requestId: recommendedId, reason: round.recommendation_reason ?? reason } : null,
    canStart: ["reported", "triaged"].includes(t.status) && round.status !== "open",
  };
}

/** The host picks a quote: approves the waiting decision with it, or asks for approval again with it first. */
export async function chooseQuote(userId: string, ticketId: string, requestId: string, actor: Actor) {
  const view = await ticketQuotes(userId, ticketId);
  const chosen = view.requests.find((x) => x.id === requestId);
  if (!chosen?.quote) throw new HolidayHomesError(404, "That quote is not on this ticket");
  if (chosen.status !== "quoted") throw new HolidayHomesError(409, "That quote is no longer open");
  if (chosen.quote.expired) throw new HolidayHomesError(409, `${chosen.supplierName}'s quote expired on ${chosen.quote.validUntil}; ask them again`);

  const pending = view.round?.approval?.status === "pending" ? view.round.approval.id : null;
  if (pending) {
    if (actor.type !== "user") throw new HolidayHomesError(403, "This booking is waiting for approval: an approver decides it on the Approvals page");
    const { rows } = await utcQuery(pool, `SELECT payload FROM approval_requests WHERE id = $1 AND user_id = $2`, [pending, userId]);
    const options: Array<{ id: string; quoteId?: string }> = rows[0]?.payload?.options ?? [];
    const option = options.find((o) => o.quoteId === chosen.quote!.quoteId);
    if (option) {
      await decide({ userId, requestId: pending, decision: "approve", optionId: options.length > 1 ? option.id : null, actor: { type: "user", id: userId }, via: "dashboard" });
      return { decision: "approved" as const };
    }
  }
  const others = view.requests.filter((x) => x.id !== chosen.id && x.status === "quoted" && x.quote && !x.quote.expired);
  const options = [chosen, ...others].slice(0, 3).map((x) => ({
    supplierId: x.supplierId, amount: x.quote!.amount, quoteId: x.quote!.quoteId, scheduledFor: x.quote!.earliestAt, etaNote: x.quote!.earliestText,
    note: quoteSummary({ earliestText: x.quote!.earliestText, inclusions: x.quote!.inclusions, warranty: x.quote!.warranty }).slice(0, 300) || null,
  }));
  const reason = chosen.recommended ? view.recommendation?.reason ?? null : `Chosen on the ticket over the recommended quote.`;
  if (view.round?.status === "open") await addEvent(userId, ticketId, "quote_round", `${chosen.supplierName}'s quote chosen before the deadline`, { requestId }, actor);
  return requestBooking(userId, ticketId, { options, reason }, actor);
}

// ── Background ───────────────────────────────────────────────────────────────────────

/** Closes rounds at their deadline, sends the half-way reminder, and starts rounds the new-ticket hook missed. */
export async function runQuoteRounds() {
  let done = 0;
  const { rows: due } = await utcQuery(pool, `SELECT id, user_id FROM maintenance_quote_rounds WHERE status = 'open' AND deadline_at <= now() ORDER BY deadline_at LIMIT 100`);
  for (const r of due) {
    try { if (await closeRound(r.user_id, r.id, "deadline")) done++; } catch (e: any) { console.error("[Quotes] closing a round failed:", e?.message ?? e); }
  }

  const { rows: chase } = await utcQuery(pool,
    `SELECT r.id, r.user_id, r.ticket_id, r.supplier_id, q.deadline_at FROM maintenance_supplier_requests r JOIN maintenance_quote_rounds q ON q.id = r.round_id
     WHERE q.status = 'open' AND r.status = 'sent' AND r.reminded_at IS NULL AND r.sent_at IS NOT NULL
       AND now() >= q.created_at + (q.deadline_at - q.created_at) / 2 LIMIT 100`);
  const remindFor = new Map<string, boolean>();
  for (const r of chase) {
    try {
      if (!remindFor.has(r.user_id)) remindFor.set(r.user_id, (await getHolidayHomesSettings(r.user_id)).supplierQuotes.remind);
      if (!remindFor.get(r.user_id)) continue;
      const { rowCount } = await utcQuery(pool, `UPDATE maintenance_supplier_requests SET reminded_at = now() WHERE id = $1 AND reminded_at IS NULL`, [r.id]);
      if (!rowCount) continue;
      const [t, s] = await Promise.all([getTicket(r.user_id, r.ticket_id), getSupplier(r.user_id, r.supplier_id)]);
      const zone = (await getProperty(r.user_id, t.propertyId)).timezone || "UTC";
      await sendToSupplier(r.user_id, t.id, s, {
        text: `Reminder: can you quote for job #${t.number} (${t.title})? Replies close ${formatWhen(new Date(r.deadline_at), new Date(), zone)}. Reply with your price and when you can come, or NO.`,
        subject: `Reminder: quote for job #${t.number}`, requestId: r.id, kind: "quote_reminder",
        buttons: [{ id: `sq:${r.id}:decline`, title: "Can't take it" }],
      }, { type: "ai" });
      done++;
    } catch (e: any) {
      console.error("[Quotes] reminder failed:", e?.message ?? e);
    }
  }

  const { rows: fresh } = await utcQuery(pool,
    `SELECT t.id, t.user_id FROM maintenance_tickets t
     WHERE t.status IN ('reported', 'triaged') AND t.supplier_id IS NULL AND t.created_at > now() - interval '30 minutes'
       AND NOT EXISTS (SELECT 1 FROM maintenance_quote_rounds q WHERE q.ticket_id = t.id)
       AND NOT EXISTS (SELECT 1 FROM maintenance_ticket_events e WHERE e.ticket_id = t.id AND e.type = 'quote_round')
     LIMIT 50`);
  for (const t of fresh) {
    try { if (await autoStartQuotes(t.user_id, t.id)) done++; } catch (e: any) { console.error("[Quotes] auto start failed:", e?.message ?? e); }
  }
  return done;
}
