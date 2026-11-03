/**
 * FIN-01: the operational finance ledger (rules in shared/finance.ts).
 *
 *   createRecord()   any record; with a parent it continues that record (quote → expense →
 *                    invoice → payment → refund), inheriting its links, currency and category.
 *   setStatus()      what a person may do (approve / reject a quote, void, cancel, confirm).
 *   decideQuote()    approve / reject / expire a quote; approving creates the approved expense.
 *                    Used by setStatus and by the HHO-12 booking approvals.
 *   settleUp()       after a payment or refund: invoice → part paid / paid, expense → invoiced /
 *                    paid, up the chain.
 * Every change is written to audit_log (entity_type "finance_record"). Amounts never change after
 * a record is made: void it and make a new one.
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { audit, listAudit, type Actor as AuditActor } from "../approvals/service";
import { getWorkspaceSettings } from "../services/workspace";
import { CURRENCIES } from "@shared/modules";
import {
  DIRECTIONS, FINANCE_CATEGORIES, INITIAL_STATUS, PAYMENT_METHODS, RECORD_TYPES, RECORD_TYPE_LABEL, STATUS_LABEL, TAXABLE_TYPES,
  canFollow, canTransition, computeTotals, defaultDirection, round2, settlementStatus,
  type Direction, type RecordType,
} from "@shared/finance";
import type { FinanceAttachment } from "@shared/schema";

export class FinanceError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export type FinanceActor = { type: "system" | "ai" | "user" | "team_member"; id?: string | null };

const ENTITY = "finance_record";
const toAuditActor = (a: FinanceActor): AuditActor => ({ type: a.type === "ai" ? "ai_agent" : a.type, id: a.id ?? null });
const ID = /^[0-9a-f-]{36}$/i;

export type FinanceRecordView = ReturnType<typeof recordRow>;

export function recordRow(r: any) {
  return {
    id: r.id as string, number: r.number as number, type: r.type as RecordType, direction: r.direction as Direction, status: r.status as string,
    parentId: r.parent_id as string | null, category: r.category as string, description: r.description as string, reference: r.reference as string | null,
    amount: Number(r.amount), taxRate: Number(r.tax_rate), taxAmount: Number(r.tax_amount), total: Number(r.total), currency: r.currency as string,
    recordDate: r.record_date as string, dueDate: r.due_date as string | null, paymentMethod: r.payment_method as string | null,
    propertyId: r.property_id as string | null, propertyName: (r.property_name ?? null) as string | null,
    ownerId: r.owner_id as string | null, ownerName: (r.owner_name ?? null) as string | null,
    reservationId: r.reservation_id as string | null, contactId: r.contact_id as string | null, contactName: (r.contact_name ?? null) as string | null,
    ticketId: r.ticket_id as string | null, ticketNumber: (r.ticket_number ?? null) as number | null,
    supplierId: r.supplier_id as string | null, supplierName: (r.supplier_name ?? null) as string | null,
    campaignId: r.campaign_id as string | null, taskId: r.task_id as string | null, department: r.department as string | null,
    approvalRequestId: r.approval_request_id as string | null, approvedVia: r.approved_via as string | null, spendRuleId: r.spend_rule_id as string | null,
    attachments: (r.attachments ?? []) as FinanceAttachment[], notes: r.notes as string | null,
    createdByType: r.created_by_type as string, createdById: r.created_by_id as string | null,
    createdAt: r.created_at as Date, updatedAt: r.updated_at as Date,
  };
}

const SELECT = `SELECT f.*, p.name AS property_name, o.name AS owner_name, s.name AS supplier_name, t.number AS ticket_number,
       coalesce(c.display_name, nullif(btrim(concat_ws(' ', c.first_name, c.last_name)), ''), c.primary_email, c.primary_phone) AS contact_name
  FROM finance_records f
  LEFT JOIN properties p ON p.id = f.property_id
  LEFT JOIN property_owners o ON o.id = f.owner_id
  LEFT JOIN suppliers s ON s.id = f.supplier_id
  LEFT JOIN maintenance_tickets t ON t.id = f.ticket_id
  LEFT JOIN global_contacts c ON c.id = f.contact_id`;

const optId = z.string().regex(ID, "must be an id").nullable().optional();
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date (YYYY-MM-DD)").nullable().optional();

export const recordInput = z.object({
  type: z.enum(RECORD_TYPES),
  parentId: optId,
  direction: z.enum(DIRECTIONS).optional(),
  category: z.enum(FINANCE_CATEGORIES).optional(),
  description: z.string().trim().min(1).max(500).optional(),
  reference: z.string().trim().max(120).nullable().optional(),
  amount: z.number().min(0).max(1e11).optional(),
  taxRate: z.number().min(0).max(100).optional(),
  currency: z.enum(CURRENCIES).optional(),
  recordDate: optDate,
  dueDate: optDate,
  paymentMethod: z.enum(PAYMENT_METHODS).nullable().optional(),
  propertyId: optId,
  ownerId: optId,
  reservationId: optId,
  contactId: optId,
  ticketId: optId,
  supplierId: optId,
  campaignId: optId,
  taskId: z.string().trim().max(64).nullable().optional(),
  department: z.string().trim().max(80).nullable().optional(),
  notes: z.string().trim().max(4000).nullable().optional(),
});
export type RecordInput = z.infer<typeof recordInput>;

/** Set only by the ledger itself (approvals, bookings), never from a request body. */
export type InternalFields = { approvalRequestId?: string | null; approvedVia?: "auto_rule" | "approval" | "staff" | null; spendRuleId?: string | null };

const LINKS = {
  propertyId: { table: "properties", label: "property" },
  ownerId: { table: "property_owners", label: "owner" },
  reservationId: { table: "reservations", label: "reservation" },
  contactId: { table: "global_contacts", label: "customer" },
  ticketId: { table: "maintenance_tickets", label: "ticket" },
  supplierId: { table: "suppliers", label: "supplier" },
  campaignId: { table: "campaigns", label: "campaign" },
} as const;
type LinkKey = keyof typeof LINKS;
const LINK_COLUMN: Record<LinkKey, string> = {
  propertyId: "property_id", ownerId: "owner_id", reservationId: "reservation_id", contactId: "contact_id",
  ticketId: "ticket_id", supplierId: "supplier_id", campaignId: "campaign_id",
};

async function assertLinksOwned(userId: string, links: Partial<Record<LinkKey, string | null | undefined>>) {
  for (const key of Object.keys(LINKS) as LinkKey[]) {
    const id = links[key];
    if (!id) continue;
    const { rows } = await utcQuery(pool, `SELECT 1 FROM ${LINKS[key].table} WHERE id = $1 AND user_id = $2`, [id, userId]);
    if (!rows.length) throw new FinanceError(400, `That ${LINKS[key].label} was not found`);
  }
}

export async function getRecord(userId: string, id: string) {
  if (!ID.test(id)) throw new FinanceError(404, "Record not found");
  const { rows } = await utcQuery(pool, `${SELECT} WHERE f.id = $1 AND f.user_id = $2`, [id, userId]);
  if (!rows[0]) throw new FinanceError(404, "Record not found");
  return recordRow(rows[0]);
}

/** Confirmed payments on a record minus confirmed refunds of those payments. */
async function netPaid(recordId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT coalesce(sum(c.total - coalesce((SELECT sum(r.total) FROM finance_records r WHERE r.parent_id = c.id AND r.type = 'refund' AND r.status = 'confirmed'), 0)), 0) AS paid
     FROM finance_records c WHERE c.parent_id = $1 AND c.type = 'payment' AND c.status = 'confirmed'`, [recordId]);
  return round2(Number(rows[0]?.paid ?? 0));
}

/** What is still to pay on an invoice or expense, or to refund on a payment. */
export async function balanceOf(rec: { id: string; type: RecordType; total: number }) {
  if (rec.type === "payment") {
    const { rows } = await utcQuery(pool, `SELECT coalesce(sum(total), 0) AS refunded FROM finance_records WHERE parent_id = $1 AND type = 'refund' AND status = 'confirmed'`, [rec.id]);
    return round2(Math.max(rec.total - Number(rows[0].refunded), 0));
  }
  return round2(Math.max(rec.total - (await netPaid(rec.id)), 0));
}

async function insertWithNumber(cols: string[], values: unknown[], userId: string) {
  const placeholders = cols.map((_, i) => `$${i + 2}`);
  for (let attempt = 0; ; attempt++) {
    try {
      const { rows } = await utcQuery(pool,
        `INSERT INTO finance_records (user_id, number, ${cols.join(", ")})
         VALUES ($1::varchar, (SELECT coalesce(max(number), 0) + 1 FROM finance_records WHERE user_id = $1::varchar), ${placeholders.join(", ")})
         RETURNING id`, [userId, ...values]);
      return rows[0].id as string;
    } catch (e: any) {
      if (e?.code === "23505" && attempt < 4) continue; // another record took the number
      throw e;
    }
  }
}

export async function createRecord(userId: string, raw: unknown, actor: FinanceActor, internal: InternalFields = {}) {
  const input = recordInput.parse(raw);
  const parent = input.parentId ? await getRecord(userId, input.parentId) : null;
  if (parent) {
    const why = canFollow(parent, input.type);
    if (why) throw new FinanceError(409, why);
    if (input.type === "expense") {
      const { rows } = await utcQuery(pool, `SELECT 1 FROM finance_records WHERE parent_id = $1 AND type = 'expense' AND status <> 'cancelled'`, [parent.id]);
      if (rows.length) throw new FinanceError(409, "This quote already has an approved expense");
    }
  } else if (input.type === "refund") {
    throw new FinanceError(400, "A refund belongs to the payment it gives back");
  }

  const pick = <K extends keyof RecordInput>(k: K, fallback: any) => (input[k] !== undefined ? input[k] : fallback);
  const links = Object.fromEntries((Object.keys(LINKS) as LinkKey[]).map((k) => [k, pick(k, parent ? (parent as any)[k] : null) ?? null])) as Record<LinkKey, string | null>;
  await assertLinksOwned(userId, links);
  if (links.propertyId && !links.ownerId) {
    const { rows } = await utcQuery(pool, `SELECT owner_id FROM properties WHERE id = $1`, [links.propertyId]);
    links.ownerId = rows[0]?.owner_id ?? null;
  }

  const ws = await getWorkspaceSettings(userId);
  const currency = parent ? parent.currency : input.currency ?? ws.currency;
  if (parent && input.currency && input.currency !== parent.currency) throw new FinanceError(400, `Use the same currency as the ${RECORD_TYPE_LABEL[parent.type].toLowerCase()} (${parent.currency})`);

  // Amount and tax: given, else carried on from the record it follows.
  let amount = input.amount;
  let taxRate = input.taxRate;
  if (parent && amount === undefined) {
    if (input.type === "payment") amount = await balanceOf(parent);
    else if (input.type === "refund") amount = await balanceOf(parent);
    else { amount = parent.amount; taxRate ??= parent.taxRate; }
  }
  if (amount === undefined) throw new FinanceError(400, "amount is required");
  if (!TAXABLE_TYPES.includes(input.type)) taxRate = 0;
  taxRate ??= input.type === "invoice" || input.type === "revenue" ? ws.taxRate : 0;
  const totals = computeTotals(amount, taxRate);
  if (parent && input.type === "payment" && totals.total > (await balanceOf(parent)) + 0.005) {
    throw new FinanceError(409, `That is more than is left to pay (${currency} ${await balanceOf(parent)})`);
  }
  if (parent && input.type === "refund" && totals.total > (await balanceOf(parent)) + 0.005) {
    throw new FinanceError(409, `That is more than the payment (${currency} ${await balanceOf(parent)} can still be refunded)`);
  }

  const category = input.category ?? (parent?.category as typeof input.category) ?? (input.type === "revenue" ? "booking_income" : "other");
  const description = input.description ?? (parent ? parent.description : null);
  if (!description) throw new FinanceError(400, "description is required");
  const direction: Direction = parent ? parent.direction : input.direction ?? defaultDirection(input.type);

  const row: Record<string, unknown> = {
    type: input.type, direction, status: INITIAL_STATUS[input.type], parent_id: parent?.id ?? null, category, description,
    reference: input.reference ?? null, amount: totals.amount, tax_rate: taxRate, tax_amount: totals.taxAmount, total: totals.total, currency,
    record_date: input.recordDate ?? new Date().toISOString().slice(0, 10), due_date: input.dueDate ?? null,
    payment_method: input.type === "payment" || input.type === "refund" ? input.paymentMethod ?? null : null,
    ...Object.fromEntries((Object.keys(LINKS) as LinkKey[]).map((k) => [LINK_COLUMN[k], links[k]])),
    task_id: pick("taskId", parent?.taskId ?? null), department: pick("department", parent?.department ?? null), notes: input.notes ?? null,
    approval_request_id: internal.approvalRequestId ?? null, approved_via: internal.approvedVia ?? (input.type === "expense" ? "staff" : null),
    spend_rule_id: internal.spendRuleId ?? null, created_by_type: actor.type, created_by_id: actor.id ?? null,
  };
  const id = await insertWithNumber(Object.keys(row), Object.values(row), userId);
  await audit({ userId, actor: toAuditActor(actor), action: `finance.${input.type}.created`, outcome: "executed", entityType: ENTITY, entityId: id,
    data: { type: input.type, status: row.status, total: totals.total, currency, parentId: parent?.id ?? null } });
  if (parent) await settleUp(userId, parent.id);
  return getRecord(userId, id);
}

/** Recomputes invoice / expense statuses from their payments, from this record up the chain. */
export async function settleUp(userId: string, id: string | null) {
  for (let depth = 0; id && depth < 8; depth++) {
    const rec = await getRecord(userId, id);
    if (rec.type === "invoice" || rec.type === "expense") {
      const { rows } = await utcQuery(pool,
        `SELECT c.type, c.status, c.total,
                c.total - coalesce((SELECT sum(r.total) FROM finance_records r WHERE r.parent_id = c.id AND r.type = 'refund' AND r.status = 'confirmed'), 0) AS net_paid
         FROM finance_records c WHERE c.parent_id = $1`, [rec.id]);
      const next = settlementStatus(rec, rows.map((c) => ({ type: c.type, status: c.status, total: Number(c.total), netPaid: Number(c.net_paid) })));
      if (next !== rec.status) {
        await utcQuery(pool, `UPDATE finance_records SET status = $2, updated_at = now() WHERE id = $1`, [rec.id, next]);
        await audit({ userId, actor: { type: "system" }, action: `finance.${rec.type}.${next}`, outcome: "executed", entityType: ENTITY, entityId: rec.id,
          data: { from: rec.status, to: next } });
      }
    }
    id = rec.parentId;
  }
}

async function changeStatus(userId: string, rec: FinanceRecordView, to: string, actor: FinanceActor, note: string | null, extra: InternalFields = {}) {
  const { rowCount } = await utcQuery(pool,
    `UPDATE finance_records SET status = $3, approved_via = coalesce($4, approved_via), updated_at = now() WHERE id = $1 AND user_id = $2 AND status = $5`,
    [rec.id, userId, to, extra.approvedVia ?? null, rec.status]);
  if (!rowCount) throw new FinanceError(409, "The record changed meanwhile. Reload and try again.");
  await audit({ userId, actor: toAuditActor(actor), action: `finance.${rec.type}.${to}`, outcome: "executed", entityType: ENTITY, entityId: rec.id,
    data: { from: rec.status, to, ...(note ? { note } : {}), ...(extra.approvedVia ? { via: extra.approvedVia } : {}) } });
}

/**
 * Approve, reject or expire a quote / estimate. Approving makes the approved expense that follows
 * it (amount and links carried on). A quote waiting for an approval request is decided only by
 * the approval engine (fromPending).
 */
export async function decideQuote(
  userId: string, id: string, outcome: "approved" | "rejected" | "expired", actor: FinanceActor,
  opts: { via?: "auto_rule" | "approval" | "staff"; note?: string | null; fromPending?: boolean } = {},
) {
  const rec = await getRecord(userId, id);
  if (rec.type !== "quote" && rec.type !== "estimate") throw new FinanceError(400, "Only a quote or estimate is approved");
  const allowed = opts.fromPending ? rec.status === "pending_approval" || rec.status === "open" : canTransition(rec.type, rec.status, outcome);
  if (!allowed) {
    throw new FinanceError(409, rec.status === "pending_approval" ? "This quote is waiting for an approval request; decide it on the Approvals page" : `This ${RECORD_TYPE_LABEL[rec.type].toLowerCase()} is ${STATUS_LABEL[rec.status]?.toLowerCase() ?? rec.status}`);
  }
  await changeStatus(userId, rec, outcome, actor, opts.note ?? null, { approvedVia: outcome === "approved" ? opts.via ?? "staff" : null });
  if (outcome !== "approved") return { record: await getRecord(userId, id), expense: null };
  const expense = await createRecord(userId, { type: "expense", parentId: rec.id }, actor,
    { approvedVia: opts.via ?? "staff", approvalRequestId: rec.approvalRequestId, spendRuleId: rec.spendRuleId });
  return { record: await getRecord(userId, id), expense };
}

/** Marks open quotes as waiting for an approval request (HHO-12 bookings). */
export async function markPendingApproval(userId: string, ids: string[], approvalRequestId: string, actor: FinanceActor) {
  for (const id of ids) {
    const rec = await getRecord(userId, id);
    await utcQuery(pool, `UPDATE finance_records SET approval_request_id = $3, updated_at = now() WHERE id = $1 AND user_id = $2`, [id, userId, approvalRequestId]);
    await changeStatus(userId, rec, "pending_approval", actor, null);
  }
}

/** What a person does to a record (shared/finance.ts MANUAL_TRANSITIONS). */
export async function setStatus(userId: string, id: string, raw: unknown, actor: FinanceActor) {
  const { status: to, note } = z.object({ status: z.string().min(1).max(40), note: z.string().trim().max(500).nullable().optional() }).parse(raw);
  const rec = await getRecord(userId, id);
  if ((rec.type === "quote" || rec.type === "estimate") && (to === "approved" || to === "rejected")) {
    return (await decideQuote(userId, id, to, actor, { note: note ?? null })).record;
  }
  if (!canTransition(rec.type, rec.status, to)) {
    throw new FinanceError(409, `A ${STATUS_LABEL[rec.status]?.toLowerCase() ?? rec.status} ${RECORD_TYPE_LABEL[rec.type].toLowerCase()} cannot become ${STATUS_LABEL[to]?.toLowerCase() ?? to}`);
  }
  if (to === "void" || to === "cancelled") {
    const { rows } = await utcQuery(pool,
      `SELECT type FROM finance_records WHERE parent_id = $1 AND status NOT IN ('void', 'rejected', 'expired', 'cancelled')`, [rec.id]);
    if (rows.length) {
      const what = RECORD_TYPE_LABEL[rows[0].type as RecordType].toLowerCase();
      throw new FinanceError(409, `Void the ${what} that follows it first`);
    }
  }
  await changeStatus(userId, rec, to, actor, note ?? null);
  await settleUp(userId, rec.parentId);
  return getRecord(userId, id);
}

/** Wording only — amounts and links stay as recorded. */
export async function updateRecord(userId: string, id: string, raw: unknown, actor: FinanceActor) {
  const input = z.object({
    description: z.string().trim().min(1).max(500).optional(),
    reference: z.string().trim().max(120).nullable().optional(),
    notes: z.string().trim().max(4000).nullable().optional(),
    dueDate: optDate,
    category: z.enum(FINANCE_CATEGORIES).optional(),
    department: z.string().trim().max(80).nullable().optional(),
  }).strict().parse(raw);
  const rec = await getRecord(userId, id);
  const cols: Record<string, string> = { description: "description", reference: "reference", notes: "notes", dueDate: "due_date", category: "category", department: "department" };
  const sets: string[] = [];
  const params: unknown[] = [id, userId];
  const changed: Record<string, unknown> = {};
  for (const [k, col] of Object.entries(cols)) {
    const v = (input as any)[k];
    if (v === undefined || v === (rec as any)[k]) continue;
    params.push(v);
    sets.push(`${col} = $${params.length}`);
    changed[k] = v;
  }
  if (!sets.length) return rec;
  await utcQuery(pool, `UPDATE finance_records SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 AND user_id = $2`, params);
  await audit({ userId, actor: toAuditActor(actor), action: `finance.${rec.type}.updated`, outcome: "executed", entityType: ENTITY, entityId: id, data: { changed: Object.keys(changed) } });
  return getRecord(userId, id);
}

export type RecordFilters = {
  type?: string; status?: string; direction?: string; propertyId?: string; supplierId?: string; ownerId?: string; ticketId?: string;
  contactId?: string; category?: string; from?: string; to?: string; q?: string; limit?: number; offset?: number;
};

function filterSql(userId: string, f: RecordFilters) {
  const params: unknown[] = [userId];
  const where = ["f.user_id = $1"];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const isDate = (v?: string): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));
  if (f.type) where.push(`f.type = ANY(${p(f.type.split(",").filter((t) => (RECORD_TYPES as readonly string[]).includes(t)))}::text[])`);
  if (f.status) where.push(`f.status = ${p(f.status)}`);
  if (f.direction && (DIRECTIONS as readonly string[]).includes(f.direction)) where.push(`f.direction = ${p(f.direction)}`);
  for (const [k, col] of [["propertyId", "property_id"], ["supplierId", "supplier_id"], ["ownerId", "owner_id"], ["ticketId", "ticket_id"], ["contactId", "contact_id"]] as const) {
    const v = f[k];
    if (!v) continue;
    where.push(ID.test(v) ? `f.${col} = ${p(v)}` : "false"); // a malformed id matches nothing
  }
  if (f.category) where.push(`f.category = ${p(f.category)}`);
  if (isDate(f.from)) where.push(`f.record_date >= ${p(f.from)}::date`);
  if (isDate(f.to)) where.push(`f.record_date <= ${p(f.to)}::date`);
  const q = f.q?.trim();
  if (q) {
    const like = p(`%${q}%`);
    where.push(`(f.description ILIKE ${like} OR f.reference ILIKE ${like} OR f.number::text = ${p(q.replace(/^#/, ""))})`);
  }
  return { where: where.join(" AND "), params };
}

export async function listRecords(userId: string, f: RecordFilters = {}) {
  const { where, params } = filterSql(userId, f);
  const limit = Math.min(Math.max(Number(f.limit) || 100, 1), 500);
  const offset = Math.max(Number(f.offset) || 0, 0);
  const [list, totals] = await Promise.all([
    utcQuery(pool, `${SELECT} WHERE ${where} ORDER BY f.record_date DESC, f.number DESC LIMIT ${limit + 1} OFFSET ${offset}`, params),
    utcQuery(pool,
      `SELECT f.type, f.direction, f.currency, count(*)::int AS count, sum(f.total) AS total FROM finance_records f
       WHERE ${where} AND f.status NOT IN ('void', 'rejected', 'expired', 'cancelled') GROUP BY 1, 2, 3 ORDER BY 1`, params),
  ]);
  return {
    records: list.rows.slice(0, limit).map(recordRow),
    hasMore: list.rows.length > limit,
    totals: totals.rows.map((r) => ({ type: r.type as RecordType, direction: r.direction as Direction, currency: r.currency as string, count: r.count as number, total: round2(Number(r.total)) })),
  };
}

/** The whole chain a record belongs to (from its first record down), in order. */
export async function linkedRecords(userId: string, id: string) {
  await getRecord(userId, id);
  const { rows } = await utcQuery(pool,
    `WITH RECURSIVE up AS (
       SELECT id, parent_id FROM finance_records WHERE id = $1 AND user_id = $2
       UNION ALL SELECT f.id, f.parent_id FROM finance_records f JOIN up ON f.id = up.parent_id
     ), root AS (SELECT id FROM up WHERE parent_id IS NULL LIMIT 1),
     down AS (
       SELECT id, 0 AS depth FROM root
       UNION ALL SELECT f.id, down.depth + 1 FROM finance_records f JOIN down ON f.parent_id = down.id WHERE down.depth < 8
     )
     ${SELECT} JOIN down ON down.id = f.id WHERE f.user_id = $2 ORDER BY down.depth, f.number`, [id, userId]);
  return rows.map(recordRow);
}

/** Every record of a ticket (its quotes, approvals, invoices and payments). */
export async function ticketRecords(userId: string, ticketId: string) {
  const { rows } = await utcQuery(pool, `${SELECT} WHERE f.user_id = $1 AND f.ticket_id = $2 ORDER BY f.number`, [userId, ticketId]);
  return rows.map(recordRow);
}

/** Audit trail of one record, newest first. */
export async function recordHistory(userId: string, id: string) {
  await getRecord(userId, id);
  const { data } = await listAudit(userId, { entityId: id, limit: 100 });
  return data.filter((r) => r.entityType === ENTITY);
}
