/**
 * FIN-03: expense approvals in one place — what needs approving, and what is approved, invoiced
 * and paid. Built on the PLT-07 approval engine and the FIN-01 ledger; nothing is stored twice.
 *
 *   Needs approval   pending approval requests about money (they have an amount: supplier
 *                    bookings, expense approvals …) and ledger quotes / estimates still open
 *                    with nobody asked (approved here directly)
 *   Approved         approved expenses not invoiced yet
 *   Invoiced         expenses with an unpaid invoice
 *   Paid             expenses paid in the last 30 days
 *
 *   Bulk approve: each selected item up to the account's bulk limit (Settings on the page; none =
 *   no limit) is approved — a request with options gets its recommended (first) option. Anything
 *   above the limit, or that changed meanwhile, is skipped with the reason: approve it on its own.
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getOrCreateWorkspace } from "../services/workspace";
import { ApprovalError, decide, requestRow } from "../approvals/service";
import { FinanceError, decideQuote, recordRow, type FinanceActor } from "./records";

const PAID_DAYS = 30;
const COLUMN_LIMIT = 100;

const RECORD_SELECT = `SELECT f.*, p.name AS property_name, o.name AS owner_name, s.name AS supplier_name, t.number AS ticket_number
  FROM finance_records f LEFT JOIN properties p ON p.id = f.property_id LEFT JOIN property_owners o ON o.id = f.owner_id
  LEFT JOIN suppliers s ON s.id = f.supplier_id LEFT JOIN maintenance_tickets t ON t.id = f.ticket_id`;

export async function getBulkLimit(userId: string) {
  const { rows } = await utcQuery(pool, `SELECT bulk_approve_limit FROM workspaces WHERE user_id = $1`, [userId]);
  return rows[0]?.bulk_approve_limit == null ? null : Number(rows[0].bulk_approve_limit);
}

export async function saveBulkLimit(userId: string, raw: unknown) {
  const { bulkApproveLimit } = z.object({ bulkApproveLimit: z.number().min(0).max(1e9).nullable() }).parse(raw ?? {});
  await getOrCreateWorkspace(userId);
  await utcQuery(pool, `UPDATE workspaces SET bulk_approve_limit = $2, updated_at = now() WHERE user_id = $1`, [userId, bulkApproveLimit]);
  return { bulkApproveLimit };
}

/** The four columns. Each card says what it is, for whom, how much, and links to its record / ticket. */
export async function approvalsBoard(userId: string) {
  const [requests, quotes, expenses, limit] = await Promise.all([
    utcQuery(pool,
      `SELECT r.*, t.number AS ticket_number, t.id AS ticket_ref, p.name AS property_name
       FROM approval_requests r
         LEFT JOIN maintenance_tickets t ON r.entity_type = 'maintenance_ticket' AND t.id = r.entity_id AND t.user_id = r.user_id
         LEFT JOIN properties p ON p.id = t.property_id
       WHERE r.user_id = $1 AND r.status = 'pending' AND r.amount IS NOT NULL ORDER BY r.created_at LIMIT ${COLUMN_LIMIT}`, [userId]),
    utcQuery(pool,
      `${RECORD_SELECT} WHERE f.user_id = $1 AND f.type IN ('quote', 'estimate') AND f.status = 'open' AND f.direction = 'cost'
       ORDER BY f.created_at LIMIT ${COLUMN_LIMIT}`, [userId]),
    utcQuery(pool,
      `${RECORD_SELECT} WHERE f.user_id = $1 AND f.type = 'expense'
         AND (f.status IN ('approved', 'invoiced') OR (f.status = 'paid' AND f.updated_at > now() - interval '${PAID_DAYS} days'))
       ORDER BY f.updated_at DESC LIMIT ${COLUMN_LIMIT * 3}`, [userId]),
    getBulkLimit(userId),
  ]);

  const needsApproval = [
    ...requests.rows.map((r: any) => {
      const req = requestRow(r);
      return {
        kind: "request" as const, id: req.id, title: req.title, reason: req.reason, amount: req.amount ?? 0, currency: req.currency ?? "",
        options: req.options as Array<{ id: string; label: string }>, actionLabel: req.actionLabel, expiresAt: req.expiresAt, createdAt: req.createdAt,
        approver: (req.approvers ?? [])[req.approverIndex] ?? null,
        ticket: r.ticket_ref ? { id: r.ticket_ref as string, number: r.ticket_number as number } : null, propertyName: (r.property_name ?? null) as string | null,
        withinLimit: limit == null || (req.amount ?? 0) <= limit,
      };
    }),
    ...quotes.rows.map((q: any) => {
      const rec = recordRow(q);
      return {
        kind: "quote" as const, id: rec.id, title: `${rec.type === "estimate" ? "Estimate" : "Quote"} #${rec.number}${rec.supplierName ? ` from ${rec.supplierName}` : ""}: ${rec.description}`,
        reason: rec.notes, amount: rec.total, currency: rec.currency, options: [], actionLabel: "Approve quote", expiresAt: null, createdAt: rec.createdAt,
        approver: null, ticket: rec.ticketId ? { id: rec.ticketId, number: rec.ticketNumber } : null, propertyName: rec.propertyName,
        withinLimit: limit == null || rec.total <= limit,
      };
    }),
  ];
  const card = (e: any) => {
    const rec = recordRow(e);
    return {
      id: rec.id, number: rec.number, description: rec.description, amount: rec.total, currency: rec.currency, status: rec.status,
      supplierName: rec.supplierName, propertyName: rec.propertyName, ticket: rec.ticketId ? { id: rec.ticketId, number: rec.ticketNumber } : null,
      approvedVia: rec.approvedVia, updatedAt: rec.updatedAt,
    };
  };
  const expenseCards = expenses.rows.map(card);
  const columns = {
    needsApproval,
    approved: expenseCards.filter((e) => e.status === "approved").slice(0, COLUMN_LIMIT),
    invoiced: expenseCards.filter((e) => e.status === "invoiced").slice(0, COLUMN_LIMIT),
    paid: expenseCards.filter((e) => e.status === "paid").slice(0, COLUMN_LIMIT),
  };
  const totals = Object.fromEntries(Object.entries(columns).map(([k, list]) => {
    const byCurrency: Record<string, number> = {};
    for (const x of list as Array<{ amount: number; currency: string }>) byCurrency[x.currency] = Math.round(((byCurrency[x.currency] ?? 0) + x.amount) * 100) / 100;
    return [k, { count: list.length, byCurrency }];
  }));
  return { columns, totals, bulkApproveLimit: limit };
}

export type ApproverActor = { type: "user" | "team_member"; id: string };

/** Approve one item: a pending request (its chosen option, default the recommended first one) or an open quote. */
export async function approveItem(userId: string, item: { kind: "request" | "quote"; id: string; optionId?: string | null }, actor: ApproverActor) {
  if (item.kind === "request") {
    const { rows } = await utcQuery(pool, `SELECT options, amount FROM approval_requests WHERE id = $1 AND user_id = $2 AND status = 'pending'`, [item.id, userId]);
    if (!rows[0]) throw new FinanceError(409, "This request was already decided");
    if (rows[0].amount == null) throw new FinanceError(400, "Only expense approvals are decided here");
    const options: Array<{ id: string }> = rows[0].options ?? [];
    const optionId = options.length ? item.optionId ?? options[0].id : null;
    await decide({ userId, requestId: item.id, decision: "approve", optionId, actor, via: "dashboard" });
    return;
  }
  const finActor: FinanceActor = { type: actor.type, id: actor.id };
  await decideQuote(userId, item.id, "approved", finActor, { via: "staff", note: "Approved from expense approvals" });
}

/** Approve several at once, each within the bulk limit; the rest are skipped with why. */
export async function bulkApprove(userId: string, raw: unknown, actor: ApproverActor) {
  const { items } = z.object({ items: z.array(z.object({ kind: z.enum(["request", "quote"]), id: z.string().uuid() })).min(1).max(50) }).parse(raw ?? {});
  const limit = await getBulkLimit(userId);
  const results: Array<{ kind: string; id: string; approved: boolean; reason?: string }> = [];
  for (const item of items) {
    try {
      const { rows } = item.kind === "request"
        ? await utcQuery(pool, `SELECT amount, currency FROM approval_requests WHERE id = $1 AND user_id = $2 AND status = 'pending'`, [item.id, userId])
        : await utcQuery(pool, `SELECT total AS amount, currency FROM finance_records WHERE id = $1 AND user_id = $2 AND type IN ('quote', 'estimate') AND status = 'open'`, [item.id, userId]);
      if (!rows[0]) { results.push({ ...item, approved: false, reason: "Already decided" }); continue; }
      const amount = Number(rows[0].amount ?? 0);
      if (limit != null && amount > limit) {
        results.push({ ...item, approved: false, reason: `${rows[0].currency ?? ""} ${amount} is above the bulk limit (${limit}): approve it on its own` });
        continue;
      }
      await approveItem(userId, item, actor);
      results.push({ ...item, approved: true });
    } catch (e: any) {
      if (!(e instanceof FinanceError || e instanceof ApprovalError)) throw e;
      results.push({ ...item, approved: false, reason: e.message });
    }
  }
  return { approved: results.filter((r) => r.approved).length, skipped: results.filter((r) => !r.approved), results };
}
