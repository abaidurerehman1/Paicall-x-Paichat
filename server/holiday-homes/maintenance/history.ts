/**
 * HHO-08: a ticket's full history in one list, oldest first — what happened, when and who (or what)
 * did it:
 *   ticket events      opened, every status change, notes, guest updates, approvals, bookings,
 *                      escalations (maintenance_ticket_events)
 *   guest messages     the guest's conversation around the ticket (updates the ticket itself sent are
 *                      already events, so they are not repeated)
 *   money (FIN-01)     each quote, approved expense, invoice and payment, and their changes (audit_log)
 *   tasks (OPS-01)     work linked to the ticket: made / completed
 *   the visit          the booked technician visit
 * plus the cost: quotes, approved, invoiced, paid, final cost and what is still owed.
 */
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { RECORD_TYPE_LABEL, STATUS_LABEL, isDead, type RecordType } from "@shared/finance";
import { ticketRecords, type FinanceRecordView } from "../../finance/records";
import { actorLabel, ticketTimeline, type Actor, type Ticket } from "./tickets";

export type HistoryKind =
  | "created" | "status" | "note" | "guest_message" | "reply" | "guest_update" | "approval" | "booking" | "visit"
  | "quote" | "expense" | "invoice" | "payment" | "money" | "task" | "alert" | "escalation" | "rating"
  | "quote_round" | "supplier_message";

export type HistoryItem = {
  id: string; at: string; kind: HistoryKind; title: string; detail?: string | null;
  actor: { type: string; label: string }; link?: string | null;
};

const EVENT_KIND: Record<string, HistoryKind> = {
  created: "created", status: "status", note: "note", guest_update: "guest_update", approval: "approval",
  supplier_booked: "booking", expense: "expense", alert: "alert", escalation: "escalation", rating: "rating",
  quote_round: "quote_round", quote: "quote", supplier_message: "supplier_message",
};
const iso = (v: unknown) => new Date(v as string).toISOString();
const money = (n: number, currency: string) => `${currency} ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Audit actors (finance) → a name for the history. */
async function auditActorLabel(userId: string, type: string, id: string | null, label: string | null) {
  if (label) return label;
  const mapped: Actor["type"] = type === "ai_agent" ? "ai" : type === "team_member" ? "team_member" : type === "user" ? "user" : type === "property_owner" ? "property_owner" : "system";
  return actorLabel(userId, { type: mapped, id });
}

function recordTitle(r: FinanceRecordView, action: string) {
  const what = `${RECORD_TYPE_LABEL[r.type as RecordType] ?? r.type} #${r.number}`;
  const amount = money(r.total, r.currency);
  if (action === "created") return `${what}${r.supplierName ? ` from ${r.supplierName}` : ""}: ${amount}`;
  if (action === "updated") return `${what} changed`;
  return `${what} ${(STATUS_LABEL[action] ?? action.replace(/_/g, " ")).toLowerCase()}: ${amount}`;
}

const RECORD_KIND: Partial<Record<string, HistoryKind>> = { estimate: "quote", quote: "quote", expense: "expense", invoice: "invoice", payment: "payment", refund: "payment" };

export async function ticketHistory(userId: string, t: Ticket) {
  const items: HistoryItem[] = [];

  for (const e of await ticketTimeline(userId, t.id)) {
    items.push({ id: `e:${e.id}`, at: iso(e.createdAt), kind: EVENT_KIND[e.type] ?? "note", title: e.message, actor: { type: e.actorType, label: e.actorLabel } });
  }

  if (t.conversationId) {
    const { rows } = await utcQuery(pool,
      `SELECT id, direction, sender_type, body, occurred_at FROM conversation_messages
       WHERE conversation_id = $1 AND user_id = $2 AND direction IN ('inbound', 'outbound') AND coalesce(body, '') <> ''
         AND occurred_at >= $3::timestamp - interval '30 minutes' AND ($4::timestamp IS NULL OR occurred_at <= $4::timestamp + interval '1 day')
         AND coalesce(metadata->>'ticketId', '') <> $5
       ORDER BY occurred_at LIMIT 200`, [t.conversationId, userId, t.createdAt, t.closedAt, t.id]);
    for (const m of rows) {
      const guest = m.direction === "inbound";
      items.push({
        id: `m:${m.id}`, at: iso(m.occurred_at), kind: guest ? "guest_message" : "reply", title: String(m.body).slice(0, 1000),
        actor: guest ? { type: "guest", label: t.guestName ?? "Guest" } : { type: m.sender_type, label: m.sender_type === "ai" ? "AI" : m.sender_type === "staff" ? "Staff" : "Automatic" },
      });
    }
  }

  const records = await ticketRecords(userId, t.id);
  if (records.length) {
    const byId = new Map(records.map((r) => [r.id, r]));
    const { rows: audits } = await utcQuery(pool,
      `SELECT id, action, actor_type, actor_id, actor_label, entity_id, created_at FROM audit_log
       WHERE user_id = $1 AND entity_type = 'finance_record' AND entity_id = ANY($2::varchar[]) AND action LIKE 'finance.%'
       ORDER BY created_at`, [userId, records.map((r) => r.id)]);
    for (const a of audits) {
      const r = byId.get(a.entity_id);
      const action = String(a.action).split(".").pop() ?? "";
      if (!r || action === "updated" || String(a.action).startsWith("finance.attachment")) continue;
      items.push({
        id: `a:${a.id}`, at: iso(a.created_at), kind: RECORD_KIND[r.type] ?? "money", title: recordTitle(r, action),
        actor: { type: a.actor_type, label: await auditActorLabel(userId, a.actor_type, a.actor_id, a.actor_label) }, link: `/app/finance/${r.id}`,
      });
    }
  }

  const { rows: tasks } = await utcQuery(pool,
    `SELECT id, number, title, status, created_at, completed_at, created_by_type FROM tasks WHERE user_id = $1 AND ticket_id = $2 ORDER BY created_at`, [userId, t.id]);
  for (const k of tasks) {
    const link = `/app/tasks/${k.id}`;
    items.push({ id: `t:${k.id}`, at: iso(k.created_at), kind: "task", title: `Task #${k.number} made: ${k.title}`, actor: { type: k.created_by_type, label: k.created_by_type === "system" ? "Automatic" : k.created_by_type === "ai" ? "AI" : "Team" }, link });
    if (k.completed_at) items.push({ id: `tc:${k.id}`, at: iso(k.completed_at), kind: "task", title: `Task #${k.number} completed`, actor: { type: "system", label: "Tasks" }, link });
  }

  if (t.scheduledFor) {
    const due = Date.parse(iso(t.scheduledFor));
    items.push({
      id: "visit", at: iso(t.scheduledFor), kind: "visit",
      title: `${due > Date.now() ? "Technician visit planned" : "Technician visit"}${t.supplierName ? `: ${t.supplierName}` : ""}${t.etaNote ? ` (${t.etaNote})` : ""}`,
      actor: { type: "supplier", label: t.supplierName ?? "Supplier" },
    });
  }

  items.sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
  return { items, cost: costOf(records) };
}

/** What the repair cost: quotes, approved, invoiced, paid; final = invoiced, else approved. Per currency (normally one). */
export function costOf(records: Array<Pick<FinanceRecordView, "type" | "status" | "total" | "currency">>) {
  const live = records.filter((r) => !isDead(r.status));
  if (!records.length) return null;
  const currencies = [...new Set(records.map((r) => r.currency))];
  return currencies.map((currency) => {
    const mine = live.filter((r) => r.currency === currency);
    const sum = (types: string[], statuses?: string[]) => round(mine.filter((r) => types.includes(r.type) && (!statuses || statuses.includes(r.status))).reduce((s, r) => s + r.total, 0));
    const quotes = records.filter((r) => r.currency === currency && (r.type === "quote" || r.type === "estimate")).map((r) => r.total);
    const approved = sum(["expense"]);
    const invoiced = sum(["invoice"]);
    const paid = sum(["payment"], ["confirmed"]) - sum(["refund"], ["confirmed"]);
    const finalCost = invoiced > 0 ? invoiced : approved;
    return {
      currency, quotes: quotes.length, lowestQuote: quotes.length ? Math.min(...quotes) : null, highestQuote: quotes.length ? Math.max(...quotes) : null,
      approved, invoiced, paid: round(paid), finalCost, outstanding: round(Math.max(0, invoiced - paid)), settled: invoiced > 0 && paid >= invoiced,
    };
  });
}
const round = (n: number) => Math.round(n * 100) / 100;
