/**
 * OPS-03 / OPS-04 background work, every minute: tasks follow their assignment (sent to field
 * staff, withdrawn when reassigned or cancelled); unaccepted tasks get a reminder, then go to the
 * next suitable person; reminders before due times, overdue and deadline escalations.
 */
import { listenForTaskChanges, runDispatchReminders } from "./dispatch";
import { runTaskFollowups } from "../tasks/followups";

let timer: NodeJS.Timeout | null = null;
let running = false;

export function startStaffJobs() {
  listenForTaskChanges();
  if (timer) return;
  timer = setInterval(() => {
    if (running) return; // a slow pass is not overlapped by the next one
    running = true;
    Promise.allSettled([runDispatchReminders(), runTaskFollowups()])
      .then(([accept, follow]) => {
        const n = (accept.status === "fulfilled" ? accept.value : 0) + (follow.status === "fulfilled" ? follow.value : 0);
        if (n) console.log(`[Follow-ups] ${n} reminder(s) / escalation(s)`);
        for (const r of [accept, follow]) if (r.status === "rejected") console.error("[Follow-ups] failed:", r.reason?.message ?? r.reason);
      })
      .finally(() => { running = false; });
  }, 60_000);
  timer.unref?.();
}
