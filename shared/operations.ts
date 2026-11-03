/**
 * HHO-06: the operations calendar — what happens at each property on each day (arrivals,
 * departures, same-day turnovers, gaps, early check-in / late checkout) and how each turnover clean
 * stands. Pure: the API returns stays and tasks; these functions read them the same way on the
 * server, in the page and in tests. Dates are property-local YYYY-MM-DD, times HH:MM.
 */

export const PROPERTY_STATUS_LABEL: Record<string, string> = {
  occupied: "Occupied", vacant_dirty: "Needs cleaning", cleaning: "Cleaning", inspecting: "Inspecting", ready: "Ready",
  blocked: "Blocked", maintenance: "Maintenance",
};

export type OpsProperty = {
  id: string; name: string; city: string | null; status: string; statusChangedAt: string;
  checkInTime: string; checkOutTime: string; timeZone: string;
};

export type OpsStay = {
  id: string; propertyId: string; kind: "booking" | "block"; status: string; channel: string;
  guestName: string | null; guestsCount: number | null; checkIn: string; checkOut: string;
  arrivalTime: string | null; departureTime: string | null;
};

export type OpsPerson = { type: string; id: string; name: string } | null;

export type OpsTurnover = {
  taskId: string; number: number; propertyId: string; reservationId: string; checkOut: string; status: string;
  dueAt: string; deadlineAt: string | null; assignee: OpsPerson; checklistDone: number; checklistTotal: number; photos: number;
  inspection: { taskId: string; number: number; status: string; assignee: OpsPerson } | null;
};

export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

/** The guest's arrival / departure time, else the property's. */
export const arrivalTimeOf = (s: OpsStay, p: Pick<OpsProperty, "checkInTime">) => s.arrivalTime ?? p.checkInTime;
export const departureTimeOf = (s: OpsStay, p: Pick<OpsProperty, "checkOutTime">) => s.departureTime ?? p.checkOutTime;

export function stayFlags(s: OpsStay, p: Pick<OpsProperty, "checkInTime" | "checkOutTime">) {
  return {
    earlyCheckIn: Boolean(s.arrivalTime && s.arrivalTime < p.checkInTime),
    lateCheckOut: Boolean(s.departureTime && s.departureTime > p.checkOutTime),
  };
}

const active = (s: OpsStay) => s.status !== "cancelled" && s.status !== "inquiry";

/** One property's day: who leaves, who arrives, who stays the night, and whether it is a same-day turnover. */
export function dayAt(propertyId: string, stays: OpsStay[], day: string) {
  const mine = stays.filter((s) => s.propertyId === propertyId && active(s));
  const departures = mine.filter((s) => s.kind === "booking" && s.checkOut === day);
  const arrivals = mine.filter((s) => s.kind === "booking" && s.checkIn === day);
  const night = mine.find((s) => s.checkIn <= day && day < s.checkOut) ?? null;
  return { departures, arrivals, night, sameDay: departures.length > 0 && arrivals.length > 0 };
}

/** Free nights between one stay's checkout and the next check-in, that touch [from, to]. Short gaps (≤ 2 nights) are hard to sell. */
export function gapsAt(propertyId: string, stays: OpsStay[], from: string, to: string) {
  const mine = stays.filter((s) => s.propertyId === propertyId && active(s)).sort((a, b) => a.checkIn.localeCompare(b.checkIn));
  const out: Array<{ from: string; to: string; nights: number; short: boolean }> = [];
  for (let i = 1; i < mine.length; i++) {
    const start = mine.slice(0, i).reduce((m, s) => (s.checkOut > m ? s.checkOut : m), mine[i - 1].checkOut);
    const end = mine[i].checkIn;
    const nights = daysBetween(start, end);
    if (nights > 0 && start <= to && end > from) out.push({ from: start, to: end, nights, short: nights <= 2 });
  }
  return out;
}

export type TurnoverState = "done" | "inspecting" | "late" | "at_risk" | "in_progress" | "unassigned" | "planned";

/** How a turnover stands: done (inspected, or no inspection), being inspected, late / at risk before the next guests, … */
export function turnoverState(t: OpsTurnover, now: number, alertMinutes: number): TurnoverState {
  const cleaned = t.status === "completed";
  if (cleaned && (!t.inspection || t.inspection.status === "completed")) return "done";
  if (cleaned) return "inspecting";
  const deadline = t.deadlineAt ? Date.parse(t.deadlineAt) : null;
  if (deadline != null && now >= deadline) return "late";
  if (deadline != null && deadline - now <= alertMinutes * 60_000) return "at_risk";
  if (!t.assignee) return "unassigned";
  return t.status === "in_progress" ? "in_progress" : "planned";
}

export const TURNOVER_STATE_LABEL: Record<TurnoverState, string> = {
  done: "Ready", inspecting: "Cleaned, inspecting", late: "Late: guests due", at_risk: "At risk", in_progress: "Cleaning", unassigned: "No cleaner", planned: "Planned",
};

/** The next arrival at a property on or after `day` (for the status board). */
export function nextArrival(propertyId: string, stays: OpsStay[], day: string) {
  return stays.filter((s) => s.propertyId === propertyId && active(s) && s.kind === "booking" && s.checkIn >= day)
    .sort((a, b) => a.checkIn.localeCompare(b.checkIn))[0] ?? null;
}
