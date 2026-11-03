/**
 * OPS-03 background work: tasks follow their assignment (sent to field staff, withdrawn when
 * reassigned or cancelled) and unconfirmed tasks get a reminder, then the coordinator (every minute).
 */
import { listenForTaskChanges, runDispatchReminders } from "./dispatch";

let timer: NodeJS.Timeout | null = null;

export function startStaffJobs() {
  listenForTaskChanges();
  if (timer) return;
  timer = setInterval(() => {
    runDispatchReminders()
      .then((n) => { if (n) console.log(`[Dispatch] ${n} reminder(s) / escalation(s)`); })
      .catch((e) => console.error("[Dispatch] reminders failed:", e?.message ?? e));
  }, 60_000);
  timer.unref?.();
}
