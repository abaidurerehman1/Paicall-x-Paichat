/**
 * OPS-03 / OPS-04 background work, every minute: tasks follow their assignment (sent to field
 * staff, withdrawn when reassigned or cancelled); unaccepted tasks get a reminder, then go to the
 * next suitable person; reminders before due times, overdue and deadline escalations.
 * OPS-06: repeating schedules make their upcoming tasks every 10 minutes (and soon after start).
 */
import { listenForTaskChanges, runDispatchReminders } from "./dispatch";
import { runTaskFollowups } from "../tasks/followups";
import { runAllSchedules } from "../tasks/templates";

let timer: NodeJS.Timeout | null = null;
let schedules: NodeJS.Timeout | null = null;
let running = false;

function runSchedulesNow() {
  runAllSchedules()
    .then((n) => { if (n) console.log(`[Schedules] ${n} task(s) made`); })
    .catch((e) => console.error("[Schedules] failed:", e?.message ?? e));
}

export function startStaffJobs() {
  listenForTaskChanges();
  if (timer) return;
  setTimeout(runSchedulesNow, 30_000).unref?.();
  schedules = setInterval(runSchedulesNow, 10 * 60_000);
  schedules.unref?.();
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
