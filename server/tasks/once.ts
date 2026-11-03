/**
 * A follow-up on a task that must happen once (a reminder, an alert), even with two servers or a
 * retried job: task_followups (task, kind) is unique, so only the first caller gets true.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";

export async function firstFollowup(taskId: string, kind: string) {
  const { rowCount } = await utcQuery(pool, `INSERT INTO task_followups (task_id, kind) VALUES ($1, $2) ON CONFLICT (task_id, kind) DO NOTHING`, [taskId, kind]);
  return (rowCount ?? 0) > 0;
}
