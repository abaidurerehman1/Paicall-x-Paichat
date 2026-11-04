/**
 * HHO-02 / HHO-04 background work: iCal links polled every 15 minutes, property occupancy
 * status kept in step with bookings every 5 minutes, supplier-booking approvals (HHO-12) wired to
 * the approvals engine, turnover-clean tasks (OPS-01) kept in step with bookings — right after a
 * booking changes and every 5 minutes. PMS sync runs on the integrations scheduler.
 * Every minute (MAINTENANCE_JOB_MS): overdue tickets (HHO-08), quote rounds — deadlines, reminders,
 * automatic rounds for new tickets (HHO-10) — and booked jobs: visit reminders, closing resolved
 * tickets nobody complained about (HHO-13).
 */
import { startIcalPoller } from "./ical";
import { updateOccupancy } from "./reservations";
import { registerBookingApprovals } from "./maintenance/booking";
import { listenForBookingChanges, syncAllTurnovers } from "./turnovers";
import { listenForCleaningChanges } from "./cleaning";
import { runTicketEscalations } from "./maintenance/sla";
import { listenForNewTickets, runQuoteRounds } from "./maintenance/quotes";
import { runJobFollowUps } from "./maintenance/job";
import { listenForBookingRevenue, sweepBookingRevenue } from "../finance/booking-revenue";
import { expireCodes, listenForLockBookings, sweepLockCodes } from "./locks/service";
import { runScheduledGuestMessages } from "./concierge";

let occupancy: NodeJS.Timeout | null = null;
let escalations: NodeJS.Timeout | null = null;
let escalating = false;

export function startHolidayHomesJobs() {
  registerBookingApprovals(); // HHO-12: book the supplier once a booking is approved
  listenForBookingChanges(); // OPS-01: turnover tasks follow booking changes
  listenForCleaningChanges(); // HHO-06 / HHO-15: property status follows the clean and its inspection
  listenForNewTickets(); // HHO-10: ask suppliers for quotes as soon as a ticket opens (when switched on)
  listenForBookingRevenue(); // FIN-04: bookings become revenue in the ledger
  listenForLockBookings(); // HHO-14: each booking gets its door code
  startIcalPoller();
  if (occupancy) return;
  const run = async () => {
    await updateOccupancy()
      .then((n) => { if (n) console.log(`[Holiday homes] ${n} property status(es) updated from bookings`); })
      .catch((e) => console.error("[Holiday homes] occupancy update failed:", e?.message ?? e));
    await syncAllTurnovers()
      .then((n) => { if (n) console.log(`[Holiday homes] ${n} turnover task(s) created`); })
      .catch((e) => console.error("[Holiday homes] turnover sync failed:", e?.message ?? e));
    await sweepLockCodes().catch((e) => console.error("[Locks] code sweep failed:", e?.message ?? e));
    await sweepBookingRevenue()
      .then((n) => { if (n) console.log(`[Finance] ${n} booking revenue record(s) updated`); })
      .catch((e) => console.error("[Finance] booking revenue sweep failed:", e?.message ?? e));
  };
  setTimeout(run, 25_000).unref?.();
  occupancy = setInterval(run, 5 * 60_000);
  occupancy.unref?.();
  // Every minute: overdue tickets (HHO-08), quote rounds (HHO-10), booked jobs (HHO-13). A slow pass is not overlapped.
  escalations = setInterval(() => {
    if (escalating) return;
    escalating = true;
    (async () => {
      await runTicketEscalations()
        .then((n) => { if (n) console.log(`[Holiday homes] ${n} overdue ticket escalation(s)`); })
        .catch((e) => console.error("[Holiday homes] ticket escalations failed:", e?.message ?? e));
      await runQuoteRounds()
        .then((n) => { if (n) console.log(`[Holiday homes] ${n} quote round step(s)`); })
        .catch((e) => console.error("[Holiday homes] quote rounds failed:", e?.message ?? e));
      await runJobFollowUps()
        .then((n) => { if (n) console.log(`[Holiday homes] ${n} job follow-up(s)`); })
        .catch((e) => console.error("[Holiday homes] job follow-ups failed:", e?.message ?? e));
      await runScheduledGuestMessages()
        .then((n) => { if (n) console.log(`[Concierge] ${n} scheduled guest message(s)`); })
        .catch((e) => console.error("[Concierge] scheduled messages failed:", e?.message ?? e));
      await expireCodes()
        .then((n) => { if (n) console.log(`[Locks] ${n} door code(s) expired`); })
        .catch((e) => console.error("[Locks] code expiry failed:", e?.message ?? e));
    })().finally(() => { escalating = false; });
  }, Number(process.env.MAINTENANCE_JOB_MS) || 60_000);
  escalations.unref?.();
}
