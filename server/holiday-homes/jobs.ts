/**
 * HHO-02 / HHO-04 background work: iCal links polled every 15 minutes, property occupancy
 * status kept in step with bookings every 5 minutes, supplier-booking approvals (HHO-12) wired to
 * the approvals engine, turnover-clean tasks (OPS-01) kept in step with bookings — right after a
 * booking changes and every 5 minutes. PMS sync runs on the integrations scheduler.
 */
import { startIcalPoller } from "./ical";
import { updateOccupancy } from "./reservations";
import { registerBookingApprovals } from "./maintenance/booking";
import { listenForBookingChanges, syncAllTurnovers } from "./turnovers";
import { listenForCleaningChanges } from "./cleaning";
import { runTicketEscalations } from "./maintenance/sla";

let occupancy: NodeJS.Timeout | null = null;
let escalations: NodeJS.Timeout | null = null;
let escalating = false;

export function startHolidayHomesJobs() {
  registerBookingApprovals(); // HHO-12: book the supplier once a booking is approved
  listenForBookingChanges(); // OPS-01: turnover tasks follow booking changes
  listenForCleaningChanges(); // HHO-06 / HHO-15: property status follows the clean and its inspection
  startIcalPoller();
  if (occupancy) return;
  const run = async () => {
    await updateOccupancy()
      .then((n) => { if (n) console.log(`[Holiday homes] ${n} property status(es) updated from bookings`); })
      .catch((e) => console.error("[Holiday homes] occupancy update failed:", e?.message ?? e));
    await syncAllTurnovers()
      .then((n) => { if (n) console.log(`[Holiday homes] ${n} turnover task(s) created`); })
      .catch((e) => console.error("[Holiday homes] turnover sync failed:", e?.message ?? e));
  };
  setTimeout(run, 25_000).unref?.();
  occupancy = setInterval(run, 5 * 60_000);
  occupancy.unref?.();
  // HHO-08: overdue maintenance tickets, every minute (a slow pass is not overlapped)
  escalations = setInterval(() => {
    if (escalating) return;
    escalating = true;
    runTicketEscalations()
      .then((n) => { if (n) console.log(`[Holiday homes] ${n} overdue ticket escalation(s)`); })
      .catch((e) => console.error("[Holiday homes] ticket escalations failed:", e?.message ?? e))
      .finally(() => { escalating = false; });
  }, 60_000);
  escalations.unref?.();
}
