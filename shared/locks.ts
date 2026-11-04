/**
 * HHO-14: smart-lock door codes — pure rules shared by the server and the tests.
 *   stayWindow()     a reservation's code works from check-in to check-out (the guest's own
 *                    times, else the property's, else 15:00 / 11:00), in the property's zone
 *   visitWindow()    a supplier's code works from 30 min before the visit until 4 h after it
 *   newCode()        6 digits, not easy to guess (no runs, no repeats), different from codes in use
 *   codeOpens()      does this code open the lock at that moment
 */
import { zonedInstant } from "./maintenance-quotes";

export const LOCK_PROVIDERS = ["test"] as const;
export type LockProvider = (typeof LOCK_PROVIDERS)[number];
export const LOCK_PROVIDER_LABEL: Record<LockProvider, string> = { test: "Test lock (simulated)" };
export const LOW_BATTERY = 20;
export const VISIT_BEFORE_MINUTES = 30;
export const VISIT_AFTER_MINUTES = 240;

const at = (date: string, hhmm: string, zone: string) => {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = hhmm.split(":").map(Number);
  return zonedInstant(y, m, d, h, min, zone);
};
const hhmm = (v: string | null | undefined, fallback: string) => (v && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : fallback);

export function stayWindow(s: { checkIn: string; checkOut: string; arrivalTime?: string | null; departureTime?: string | null }, property: { checkInTime?: string | null; checkOutTime?: string | null; timezone: string }) {
  return {
    startsAt: at(s.checkIn, hhmm(s.arrivalTime, hhmm(property.checkInTime, "15:00")), property.timezone),
    endsAt: at(s.checkOut, hhmm(s.departureTime, hhmm(property.checkOutTime, "11:00")), property.timezone),
  };
}

export function visitWindow(visit: Date) {
  return { startsAt: new Date(visit.getTime() - VISIT_BEFORE_MINUTES * 60_000), endsAt: new Date(visit.getTime() + VISIT_AFTER_MINUTES * 60_000) };
}

/** Too easy to guess: one digit repeated a lot, or a straight run (123456, 987654). */
export function weakCode(code: string) {
  if (!/^\d{6}$/.test(code)) return true;
  if (new Set(code).size <= 2) return true;
  const d = [...code].map(Number);
  const steps = d.slice(1).map((x, i) => x - d[i]);
  return steps.every((s) => s === 1) || steps.every((s) => s === -1);
}

/** A fresh 6-digit code not already in use on the lock (`random` is injectable for tests). */
export function newCode(inUse: Iterable<string>, random: () => number = Math.random) {
  const taken = new Set(inUse);
  for (let i = 0; i < 200; i++) {
    const code = String(Math.floor(random() * 1_000_000)).padStart(6, "0");
    if (!taken.has(code) && !weakCode(code)) return code;
  }
  throw new Error("Could not find a free code");
}

export function codeOpens(c: { status: string; startsAt: Date | string; endsAt: Date | string }, when: Date) {
  return c.status === "active" && new Date(c.startsAt).getTime() <= when.getTime() && when.getTime() < new Date(c.endsAt).getTime();
}

/** How a code shows: scheduled (not yet), active, or its final state. */
export function codeState(c: { status: string; startsAt: Date | string; endsAt: Date | string }, now = new Date()) {
  if (c.status !== "active") return c.status;
  if (now < new Date(c.startsAt)) return "scheduled";
  if (now >= new Date(c.endsAt)) return "expired";
  return "active";
}
