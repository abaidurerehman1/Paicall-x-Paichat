/**
 * OPS-04: when the person a task was given to declines it or does not accept it in time, the task
 * is offered to the next suitable staff member (OPS-02 suggestions: right skill, covers the area,
 * available — never someone it was already sent to). Nobody suitable → the coordinator decides,
 * with the best alternatives listed (the current person keeps it meanwhile, if they still have it). Every step is an "escalation" entry in the task's history.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { addEvent, getTask, updateTask, type TaskActor } from "../tasks/service";
import { suggestAssignees } from "./service";
import { getDispatchSettings } from "./settings";
import { alertCoordinator } from "./coordinator";

const ESCALATION: TaskActor = { type: "system", label: "Escalation" };

/** Field staff the task was already sent to (they are not asked again). */
async function alreadyAsked(taskId: string) {
  const { rows } = await utcQuery(pool, `SELECT DISTINCT staff_id FROM task_dispatches WHERE task_id = $1`, [taskId]);
  return new Set(rows.map((r) => r.staff_id as string));
}

const why = (s: { reasons: { skill: string; area: string; availability: string } }) => [s.reasons.skill, s.reasons.area, s.reasons.availability].filter(Boolean).join(", ");

/** The best people the task could go to instead (for alerts), excluding those already asked. */
export async function alternativesFor(userId: string, taskId: string, limit = 3) {
  const asked = await alreadyAsked(taskId);
  const task = await getTask(userId, taskId);
  const { suggestions } = await suggestAssignees(userId, { taskId });
  return suggestions
    .filter((s) => s.type === "staff" && !asked.has(s.id) && !(task.assignee?.type === "staff" && task.assignee.id === s.id))
    .slice(0, limit)
    .map((s) => ({ id: s.id, name: s.name, strong: s.strong, why: why(s) }));
}

export const describeAlternatives = (alts: Array<{ name: string; why: string }>) =>
  alts.length ? `Could do it: ${alts.map((a) => `${a.name} (${a.why})`).join("; ")}.` : "No other field staff are free for it.";

/**
 * Passes the task on after `reason` ("Sam declined", "Not accepted by Sam within 30 min").
 * Returns who it went to, or null when the coordinator was asked instead.
 */
export async function reassignNext(userId: string, taskId: string, reason: string) {
  const settings = await getDispatchSettings(userId);
  const task = await getTask(userId, taskId);
  const alts = await alternativesFor(userId, taskId, 3);
  const next = settings.autoReassign ? alts.find((a) => a.strong) : undefined;
  if (next) {
    await addEvent(userId, taskId, { kind: "escalation", message: `${reason} → offered to ${next.name} (${next.why})`, data: { reason, to: next.id } }, ESCALATION);
    await updateTask(userId, taskId, { assignee: { type: "staff", id: next.id } }, ESCALATION);
    return next;
  }
  // Nobody to pass it to: a late acceptance is still welcome, so the assignee (if any) stays.
  await alertCoordinator(userId, task, `Task #${task.number} needs someone`, `${reason}. ${settings.autoReassign ? "Nobody else suitable is free." : "Reassigning automatically is off."} ${describeAlternatives(alts)}`,
    { reason, alternatives: alts });
  return null;
}
