/**
 * HHO-12: spend rules — when property spending goes ahead on its own, and who approves it otherwise.
 *
 *   - A rule applies to the whole account, one owner's properties, or one property, and to every
 *     category or one category. The most specific rule wins: property > owner > account, and at
 *     the same level a category rule beats an any-category rule (pickSpendRule, unit-tested).
 *   - autoApproveBelow: amounts under it go ahead and are recorded; NULL = always ask.
 *   - approvers in escalation order: the account owner, a team member, or the property's owner.
 *     With no rule at all the account owner approves everything.
 */
import { z } from "zod";
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import type { Approver, SpendApprover } from "@shared/schema";
import { HolidayHomesError } from "../properties";
import { ISSUE_CATEGORIES } from "../issues/classify";

export const SPEND_CATEGORIES = [...ISSUE_CATEGORIES, "supplies", "cleaning_service"] as const;

type Scoped = { id: string; propertyId: string | null; ownerId: string | null; category: string | null };

export function pickSpendRule<T extends Scoped>(rules: T[], at: { propertyId: string; ownerId: string | null; category: string }): T | null {
  let best: T | null = null;
  let bestScore = -1;
  for (const r of rules) {
    if (r.propertyId && r.propertyId !== at.propertyId) continue;
    if (r.ownerId && r.ownerId !== at.ownerId) continue;
    if (r.category && r.category !== at.category) continue;
    const score = (r.propertyId ? 4 : r.ownerId ? 2 : 0) + (r.category ? 1 : 0);
    if (score > bestScore) { best = r; bestScore = score; }
  }
  return best;
}

const approverSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("user") }),
  z.object({ type: z.literal("team_member"), id: z.string().min(1) }),
  z.object({ type: z.literal("property_owner") }),
]);

export const spendRuleInput = z.object({
  propertyId: z.string().uuid().nullable().optional(),
  ownerId: z.string().uuid().nullable().optional(),
  category: z.enum(SPEND_CATEGORIES).nullable().optional(),
  autoApproveBelow: z.number().min(0).max(1e9).nullable().optional(),
  approvers: z.array(approverSchema).max(5).default([]),
  escalateAfterMinutes: z.number().int().min(5).max(7 * 24 * 60).default(60),
}).refine((r) => !(r.propertyId && r.ownerId), { message: "A rule is for one property or one owner, not both", path: ["ownerId"] });

export type SpendRule = Scoped & { autoApproveBelow: number | null; approvers: SpendApprover[]; escalateAfterMinutes: number };

function ruleRow(r: any): SpendRule & { propertyName: string | null; ownerName: string | null } {
  return {
    id: r.id, propertyId: r.property_id, ownerId: r.owner_id, category: r.category,
    autoApproveBelow: r.auto_approve_below == null ? null : Number(r.auto_approve_below),
    approvers: r.approvers ?? [], escalateAfterMinutes: r.escalate_after_minutes,
    propertyName: r.property_name ?? null, ownerName: r.owner_name ?? null,
  };
}

export async function listSpendRules(userId: string) {
  const { rows } = await utcQuery(pool,
    `SELECT s.*, p.name AS property_name, o.name AS owner_name FROM spend_rules s
     LEFT JOIN properties p ON p.id = s.property_id LEFT JOIN property_owners o ON o.id = s.owner_id
     WHERE s.user_id = $1 ORDER BY (s.property_id IS NOT NULL), (s.owner_id IS NOT NULL), s.category NULLS FIRST, s.created_at`, [userId]);
  return rows.map(ruleRow);
}

async function assertScope(userId: string, r: z.infer<typeof spendRuleInput>) {
  if (r.propertyId) {
    const { rows } = await utcQuery(pool, `SELECT 1 FROM properties WHERE id = $1 AND user_id = $2`, [r.propertyId, userId]);
    if (!rows[0]) throw new HolidayHomesError(400, "That property is not in this account");
  }
  if (r.ownerId) {
    const { rows } = await utcQuery(pool, `SELECT 1 FROM property_owners WHERE id = $1 AND user_id = $2`, [r.ownerId, userId]);
    if (!rows[0]) throw new HolidayHomesError(400, "That owner is not in this account");
  }
  for (const a of r.approvers) {
    if (a.type !== "team_member") continue;
    const { rows } = await utcQuery(pool, `SELECT 1 FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE tm.id::text = $1 AND t.user_id = $2`, [a.id, userId]);
    if (!rows[0]) throw new HolidayHomesError(400, "That team member is not part of this account");
  }
}

export async function saveSpendRule(userId: string, id: string | null, raw: unknown) {
  const r = spendRuleInput.parse(raw);
  await assertScope(userId, r);
  const params = [r.propertyId ?? null, r.ownerId ?? null, r.category ?? null, r.autoApproveBelow ?? null, JSON.stringify(r.approvers), r.escalateAfterMinutes];
  try {
    const { rows } = id
      ? await utcQuery(pool,
          `UPDATE spend_rules SET property_id = $3, owner_id = $4, category = $5, auto_approve_below = $6, approvers = $7, escalate_after_minutes = $8, updated_at = now()
           WHERE id = $1 AND user_id = $2 RETURNING id`, [id, userId, ...params])
      : await utcQuery(pool,
          `INSERT INTO spend_rules (user_id, property_id, owner_id, category, auto_approve_below, approvers, escalate_after_minutes)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [userId, ...params]);
    if (!rows[0]) throw new HolidayHomesError(404, "Rule not found");
    return (await listSpendRules(userId)).find((x) => x.id === rows[0].id)!;
  } catch (e: any) {
    if (e?.code === "23505") throw new HolidayHomesError(409, "There is already a rule for this property / owner and category");
    throw e;
  }
}

export async function deleteSpendRule(userId: string, id: string) {
  const { rowCount } = await utcQuery(pool, `DELETE FROM spend_rules WHERE id = $1 AND user_id = $2`, [id, userId]);
  if (!rowCount) throw new HolidayHomesError(404, "Rule not found");
}

/** The rule for this spend, and its approvers turned into approval-engine approvers. */
export async function ruleFor(userId: string, at: { propertyId: string; ownerId: string | null; category: string }) {
  const rule = pickSpendRule(await listSpendRules(userId), at);
  const approvers: Approver[] = [];
  for (const a of rule?.approvers ?? []) {
    if (a.type === "user") approvers.push({ type: "user", id: userId });
    else if (a.type === "team_member") approvers.push({ type: "team_member", id: a.id });
    else if (at.ownerId) approvers.push({ type: "property_owner", id: at.ownerId }); // a property without an owner skips this step
  }
  return { rule, approvers, escalateAfterMinutes: rule?.escalateAfterMinutes ?? 60 };
}
