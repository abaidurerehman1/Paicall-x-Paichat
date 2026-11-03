/**
 * OPS-07: who held a task, and how they handled it (task_assignments). One row per stint:
 *
 *   assigned_at        when the task was given to them
 *   accepted_at        their first accept / start / done while they held it
 *   accept_missed_at   the accept-time limit passed without an answer (OPS-04)
 *   ended_at / end_reason
 *                      declined   they handed it back themselves
 *                      reassigned someone else gave it to another person
 *                      unassigned someone else took it off them
 *
 * Kept by the task service as it saves each change, so team reports can attribute response times,
 * declines and missed acceptances to the right person even after a task moved on.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import type { Assignee, TaskActor } from "./service";

export type AssignmentEnd = "declined" | "reassigned" | "unassigned";

const same = (a: { type: string; id?: string | null } | null | undefined, b: { type: string; id?: string | null } | null | undefined) =>
  Boolean(a && b && a.type === b.type && a.id && a.id === b.id);

/** How a stint ends when the assignee changes from `from` to `to`, by `actor`. */
export function endReasonFor(from: Assignee, to: Assignee | null, actor: TaskActor): AssignmentEnd {
  if (!to && same(from, actor)) return "declined";
  return to ? "reassigned" : "unassigned";
}

export async function startAssignment(userId: string, taskId: string, a: Assignee) {
  await utcQuery(pool,
    `INSERT INTO task_assignments (user_id, task_id, assignee_type, assignee_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (task_id) WHERE ended_at IS NULL DO NOTHING`, [userId, taskId, a.type, a.id]);
}

/** The assignee changed: closes the previous stint and opens the next one. */
export async function moveAssignment(userId: string, taskId: string, from: Assignee | null, to: Assignee | null, actor: TaskActor) {
  if (from) {
    await utcQuery(pool, `UPDATE task_assignments SET ended_at = now(), end_reason = $2 WHERE task_id = $1 AND ended_at IS NULL`,
      [taskId, endReasonFor(from, to, actor)]);
  }
  if (to) await startAssignment(userId, taskId, to);
}

/** They accepted (or started / finished) while holding the task; the first time counts. */
export async function markAccepted(taskId: string) {
  await utcQuery(pool, `UPDATE task_assignments SET accepted_at = now() WHERE task_id = $1 AND ended_at IS NULL AND accepted_at IS NULL`, [taskId]);
}

/** OPS-04: the accept-time limit passed while this staff member held the task unanswered. */
export async function markAcceptMissed(taskId: string, staffId: string) {
  await utcQuery(pool,
    `UPDATE task_assignments SET accept_missed_at = coalesce(accept_missed_at, now())
     WHERE task_id = $1 AND assignee_type = 'staff' AND assignee_id = $2 AND ended_at IS NULL AND accepted_at IS NULL`, [taskId, staffId]);
}
