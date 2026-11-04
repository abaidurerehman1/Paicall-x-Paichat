/**
 * HHO-16: consumables kept at each property (toilet paper, coffee, towels …) with a par level
 * (a full stock) and a reorder level.
 *
 *   used        cleaners report what they used on their task page (/t/<token>), or the host
 *               on the property; stock goes down (never below zero)
 *   counted     the host (or a cleaner) sets the real count
 *   low stock   at or below the reorder level → one open "Restock supplies" task per property
 *               (OPS-01), one checklist line per item with how many to bring; items that run low
 *               later are added to the same task
 *   restocked   quantities added, the cost recorded as an expense on the property (FIN-01,
 *               category "consumables") — and the restock task completed once nothing is low
 * Every change is a movement (who, what, how many, stock after).
 */
import { z } from "zod";
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getWorkspaceSettings } from "../services/workspace";
import { addChecklistItem, createTask, getTask, setTaskStatus, TaskError, type TaskActor } from "../tasks/service";
import { createRecord, type FinanceActor } from "../finance/records";
import { HolidayHomesError, getProperty } from "./properties";

export const SUPPLY_CATEGORIES = ["toiletries", "linen", "kitchen", "cleaning", "other"] as const;
const ID = /^[0-9a-f-]{36}$/i;

export type SupplyActor = { type: "user" | "team_member" | "staff" | "ai" | "system"; id?: string | null; label?: string | null };

function supplyRow(r: any) {
  const onHand = Number(r.on_hand), reorder = Number(r.reorder_level), par = Number(r.par_level);
  return {
    id: r.id as string, propertyId: r.property_id as string, name: r.name as string, category: r.category as string, unit: r.unit as string | null,
    parLevel: par, reorderLevel: reorder, onHand, unitCost: r.unit_cost == null ? null : Number(r.unit_cost),
    low: onHand <= reorder, toBring: Math.max(0, par - onHand), updatedAt: r.updated_at as Date,
  };
}
export type Supply = ReturnType<typeof supplyRow>;

export const supplyInput = z.object({
  name: z.string().trim().min(1).max(120),
  category: z.enum(SUPPLY_CATEGORIES).default("other"),
  unit: z.string().trim().max(40).nullable().optional(),
  parLevel: z.number().int().min(1).max(100_000),
  reorderLevel: z.number().int().min(0).max(100_000),
  onHand: z.number().int().min(0).max(100_000).optional(),
  unitCost: z.number().min(0).max(1e7).nullable().optional(),
}).refine((s) => s.reorderLevel < s.parLevel, { message: "Restock below the par level", path: ["reorderLevel"] });

export async function listSupplies(userId: string, propertyId: string) {
  await getProperty(userId, propertyId);
  const { rows } = await utcQuery(pool, `SELECT * FROM property_supplies WHERE property_id = $1 AND user_id = $2 AND archived_at IS NULL ORDER BY category, name`, [propertyId, userId]);
  return rows.map(supplyRow);
}

async function getSupply(userId: string, id: string) {
  if (!ID.test(id)) throw new HolidayHomesError(404, "Supply not found");
  const { rows } = await utcQuery(pool, `SELECT * FROM property_supplies WHERE id = $1 AND user_id = $2 AND archived_at IS NULL`, [id, userId]);
  if (!rows[0]) throw new HolidayHomesError(404, "Supply not found");
  return supplyRow(rows[0]);
}

export async function saveSupply(userId: string, propertyId: string, id: string | null, raw: unknown, actor: SupplyActor) {
  const s = supplyInput.parse(raw);
  await getProperty(userId, propertyId);
  let saved: Supply;
  if (id) {
    const before = await getSupply(userId, id);
    if (before.propertyId !== propertyId) throw new HolidayHomesError(404, "Supply not found");
    const { rows } = await utcQuery(pool,
      `UPDATE property_supplies SET name = $3, category = $4, unit = $5, par_level = $6, reorder_level = $7, unit_cost = $8, updated_at = now()
       WHERE id = $1 AND user_id = $2 RETURNING *`, [id, userId, s.name, s.category, s.unit ?? null, s.parLevel, s.reorderLevel, s.unitCost ?? null]);
    saved = supplyRow(rows[0]);
    if (s.onHand != null && s.onHand !== before.onHand) saved = await setCount(userId, id, s.onHand, actor);
  } else {
    const { rows } = await utcQuery(pool,
      `INSERT INTO property_supplies (user_id, property_id, name, category, unit, par_level, reorder_level, on_hand, unit_cost)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [userId, propertyId, s.name, s.category, s.unit ?? null, s.parLevel, s.reorderLevel, s.onHand ?? s.parLevel, s.unitCost ?? null]);
    saved = supplyRow(rows[0]);
  }
  await checkLowStock(userId, propertyId);
  return saved;
}

export async function archiveSupply(userId: string, id: string) {
  const s = await getSupply(userId, id);
  await utcQuery(pool, `UPDATE property_supplies SET archived_at = now(), updated_at = now() WHERE id = $1`, [s.id]);
}

async function move(userId: string, supplyId: string, kind: "used" | "restocked" | "counted", change: number, onHandAfter: number, actor: SupplyActor,
  extra: { taskId?: string | null; financeRecordId?: string | null; note?: string | null } = {}) {
  await utcQuery(pool,
    `INSERT INTO supply_movements (user_id, supply_id, kind, change, on_hand_after, task_id, finance_record_id, note, actor_type, actor_id, actor_label)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [userId, supplyId, kind, change, onHandAfter, extra.taskId ?? null, extra.financeRecordId ?? null, extra.note?.slice(0, 500) ?? null, actor.type, actor.id ?? null, actor.label ?? null]);
}

async function setCount(userId: string, supplyId: string, onHand: number, actor: SupplyActor, note?: string | null) {
  const before = await getSupply(userId, supplyId);
  const { rows } = await utcQuery(pool, `UPDATE property_supplies SET on_hand = $2, updated_at = now() WHERE id = $1 RETURNING *`, [supplyId, onHand]);
  await move(userId, supplyId, "counted", onHand - before.onHand, onHand, actor, { note });
  return supplyRow(rows[0]);
}

/** The real count (host or cleaner). */
export async function countSupply(userId: string, supplyId: string, raw: unknown, actor: SupplyActor) {
  const { onHand, note } = z.object({ onHand: z.number().int().min(0).max(100_000), note: z.string().trim().max(500).nullable().optional() }).parse(raw);
  const s = await setCount(userId, supplyId, onHand, actor, note);
  await checkLowStock(userId, s.propertyId);
  return s;
}

export const usageInput = z.object({
  items: z.array(z.object({ supplyId: z.string().uuid(), quantity: z.number().int().min(1).max(10_000) })).min(1).max(100),
  note: z.string().trim().max(500).nullable().optional(),
});

/** What was used (a cleaner's report on their task, or the host). Stock never goes below zero. */
export async function recordUsage(userId: string, propertyId: string, raw: unknown, actor: SupplyActor, taskId: string | null = null) {
  const input = usageInput.parse(raw);
  for (const it of input.items) {
    const s = await getSupply(userId, it.supplyId);
    if (s.propertyId !== propertyId) throw new HolidayHomesError(400, `${s.name} is not at this property`);
    const { rows } = await utcQuery(pool, `UPDATE property_supplies SET on_hand = greatest(on_hand - $2, 0), updated_at = now() WHERE id = $1 RETURNING on_hand`, [s.id, it.quantity]);
    await move(userId, s.id, "used", -Math.min(it.quantity, s.onHand), Number(rows[0].on_hand), actor, { taskId, note: input.note });
  }
  return checkLowStock(userId, propertyId);
}

const lineFor = (s: Supply) => `${s.name}: bring ${s.toBring}${s.unit ? ` ${s.unit}` : ""} (${s.onHand} left, par ${s.parLevel})`;

/** Low items → the property's one open restock task (created, or the new items added to it). */
export async function checkLowStock(userId: string, propertyId: string) {
  const supplies = await listSupplies(userId, propertyId);
  const low = supplies.filter((s) => s.low);
  if (!low.length) return { low: [], taskId: null as string | null };
  const p = await getProperty(userId, propertyId);
  const { rows } = await utcQuery(pool, `SELECT restock_task_id FROM properties WHERE id = $1`, [propertyId]);
  const open = rows[0]?.restock_task_id ? await getTask(userId, rows[0].restock_task_id).catch(() => null) : null;
  const system: TaskActor = { type: "system", label: "Supplies" };
  if (open && !["completed", "cancelled"].includes(open.status)) {
    const listed = new Set(open.checklist.map((i) => i.text.split(":")[0]));
    for (const s of low) if (!listed.has(s.name)) await addChecklistItem(userId, open.id, { text: lineFor(s) }, system).catch((e) => { if (!(e instanceof TaskError)) throw e; });
    return { low, taskId: open.id };
  }
  const task = await createTask(userId, {
    type: "delivery", priority: low.some((s) => s.onHand === 0) ? "high" : "normal", propertyId,
    title: `Restock supplies: ${p.name}`,
    description: `Running low at ${p.name}. Bring what each line says, then record the restock (quantities and cost) on the property's Supplies.`,
    checklist: low.map(lineFor),
  }, system);
  await utcQuery(pool, `UPDATE properties SET restock_task_id = $2 WHERE id = $1`, [propertyId, task.id]);
  return { low, taskId: task.id };
}

export const restockInput = z.object({
  items: z.array(z.object({ supplyId: z.string().uuid(), quantity: z.number().int().min(1).max(100_000) })).min(1).max(100),
  totalCost: z.number().min(0).max(1e9).nullable().optional(),
  supplierId: z.string().uuid().nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

/** Supplies brought in: stock up, the cost as an expense on the property, the restock task done when nothing is low. */
export async function recordRestock(userId: string, propertyId: string, raw: unknown, actor: SupplyActor) {
  const input = restockInput.parse(raw);
  const p = await getProperty(userId, propertyId);
  const items = await Promise.all(input.items.map(async (it) => ({ ...it, s: await getSupply(userId, it.supplyId) })));
  if (items.some((x) => x.s.propertyId !== propertyId)) throw new HolidayHomesError(400, "Those supplies are not all at this property");
  const computed = items.reduce((sum, x) => sum + (x.s.unitCost ?? 0) * x.quantity, 0);
  const cost = Math.round((input.totalCost ?? computed) * 100) / 100;
  const { rows: t } = await utcQuery(pool, `SELECT restock_task_id FROM properties WHERE id = $1`, [propertyId]);
  const taskId: string | null = t[0]?.restock_task_id ?? null;

  let expenseId: string | null = null;
  if (cost > 0) {
    const finActor: FinanceActor = actor.type === "user" || actor.type === "team_member" || actor.type === "ai" ? { type: actor.type, id: actor.id ?? null } : { type: "system" };
    const what = items.map((x) => `${x.s.name} ×${x.quantity}`).join(", ");
    const expense = await createRecord(userId, {
      type: "expense", category: "consumables", description: `Restock supplies: ${p.name} (${what})`.slice(0, 500), amount: cost, taxRate: 0,
      currency: (await getWorkspaceSettings(userId)).currency || undefined, propertyId, supplierId: input.supplierId ?? undefined, taskId: taskId ?? undefined,
      notes: input.note ?? null,
    }, finActor);
    expenseId = expense.id;
  }
  for (const x of items) {
    const { rows } = await utcQuery(pool, `UPDATE property_supplies SET on_hand = on_hand + $2, updated_at = now() WHERE id = $1 RETURNING on_hand`, [x.s.id, x.quantity]);
    await move(userId, x.s.id, "restocked", x.quantity, Number(rows[0].on_hand), actor, { taskId, financeRecordId: expenseId, note: input.note });
  }
  // Nothing low any more → the restock task is done.
  const stillLow = (await listSupplies(userId, propertyId)).filter((s) => s.low);
  if (!stillLow.length && taskId) {
    const task = await getTask(userId, taskId).catch(() => null);
    if (task && !["completed", "cancelled"].includes(task.status)) {
      await setTaskStatus(userId, taskId, { status: "completed" }, { ...actor, label: actor.label ?? "Supplies" })
        .catch((e) => { if (!(e instanceof TaskError)) throw e; });
    }
    await utcQuery(pool, `UPDATE properties SET restock_task_id = NULL WHERE id = $1`, [propertyId]);
  } else if (stillLow.length) {
    await checkLowStock(userId, propertyId);
  }
  return { expenseId, cost, supplies: await listSupplies(userId, propertyId) };
}

export async function supplyHistory(userId: string, propertyId: string) {
  await getProperty(userId, propertyId);
  const { rows } = await utcQuery(pool,
    `SELECT m.id, m.kind, m.change, m.on_hand_after, m.note, m.actor_label, m.actor_type, m.task_id, m.finance_record_id, m.created_at, s.name
     FROM supply_movements m JOIN property_supplies s ON s.id = m.supply_id WHERE s.property_id = $1 AND m.user_id = $2 ORDER BY m.created_at DESC LIMIT 100`, [propertyId, userId]);
  return rows.map((m) => ({ id: m.id, kind: m.kind, change: m.change, onHandAfter: m.on_hand_after, note: m.note, by: m.actor_label ?? m.actor_type,
    taskId: m.task_id, financeRecordId: m.finance_record_id, supplyName: m.name, createdAt: m.created_at }));
}
