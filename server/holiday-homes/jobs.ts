/**
 * HHO-02 / HHO-04 background work: iCal links polled every 15 minutes, property occupancy
 * status kept in step with bookings every 5 minutes, supplier-booking approvals (HHO-12) wired to
 * the approvals engine. PMS sync runs on the integrations scheduler.
 */
import { startIcalPoller } from "./ical";
import { updateOccupancy } from "./reservations";
import { registerBookingApprovals } from "./maintenance/booking";

let occupancy: NodeJS.Timeout | null = null;

export function startHolidayHomesJobs() {
  registerBookingApprovals(); // HHO-12: book the supplier once a booking is approved
  startIcalPoller();
  if (occupancy) return;
  const run = () => updateOccupancy()
    .then((n) => { if (n) console.log(`[Holiday homes] ${n} property status(es) updated from bookings`); })
    .catch((e) => console.error("[Holiday homes] occupancy update failed:", e?.message ?? e));
  setTimeout(run, 25_000).unref?.();
  occupancy = setInterval(run, 5 * 60_000);
  occupancy.unref?.();
}
