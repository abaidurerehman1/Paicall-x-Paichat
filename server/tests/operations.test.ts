import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ pool: { query: vi.fn() }, db: {} }));

import { dayAt, gapsAt, nextArrival, stayFlags, turnoverState, type OpsStay, type OpsTurnover } from "@shared/operations";
import { DEFAULT_HOLIDAY_HOMES_SETTINGS, resolveHolidayHomesSettings } from "../holiday-homes/settings";
import { DAMAGE_REPORT } from "../holiday-homes/cleaning";

const P = "p1";
const stay = (id: string, checkIn: string, checkOut: string, extra: Partial<OpsStay> = {}): OpsStay => ({
  id, propertyId: P, kind: "booking", status: "confirmed", channel: "airbnb", guestName: id, guestsCount: 2, checkIn, checkOut, arrivalTime: null, departureTime: null, ...extra,
});
const prop = { checkInTime: "15:00", checkOutTime: "11:00" };

describe("a property's day", () => {
  const stays = [stay("A", "2026-03-01", "2026-03-04"), stay("B", "2026-03-04", "2026-03-06"), stay("C", "2026-03-09", "2026-03-10"), stay("X", "2026-03-06", "2026-03-07", { status: "cancelled" })];

  it("lists departures and arrivals, and spots a same-day turnover", () => {
    const d = dayAt(P, stays, "2026-03-04");
    expect(d.departures.map((s) => s.id)).toEqual(["A"]);
    expect(d.arrivals.map((s) => s.id)).toEqual(["B"]);
    expect(d.sameDay).toBe(true);
    expect(d.night?.id).toBe("B");
    expect(dayAt(P, stays, "2026-03-06").sameDay).toBe(false); // the cancelled one does not count
  });

  it("finds gaps between stays and flags short ones", () => {
    expect(gapsAt(P, stays, "2026-03-01", "2026-03-10")).toEqual([{ from: "2026-03-06", to: "2026-03-09", nights: 3, short: false }]);
    const tight = [stay("A", "2026-03-01", "2026-03-04"), stay("B", "2026-03-06", "2026-03-08")];
    expect(gapsAt(P, tight, "2026-03-01", "2026-03-08")).toEqual([{ from: "2026-03-04", to: "2026-03-06", nights: 2, short: true }]);
    expect(gapsAt(P, tight, "2026-03-07", "2026-03-08")).toEqual([]); // outside the period
  });

  it("flags early check-in and late checkout against the property's times", () => {
    expect(stayFlags(stay("E", "2026-03-01", "2026-03-02", { arrivalTime: "12:00", departureTime: "13:00" }), prop)).toEqual({ earlyCheckIn: true, lateCheckOut: true });
    expect(stayFlags(stay("N", "2026-03-01", "2026-03-02", { arrivalTime: "16:00", departureTime: "10:00" }), prop)).toEqual({ earlyCheckIn: false, lateCheckOut: false });
    expect(stayFlags(stay("D", "2026-03-01", "2026-03-02"), prop)).toEqual({ earlyCheckIn: false, lateCheckOut: false });
  });

  it("gives the next arrival", () => {
    expect(nextArrival(P, stays, "2026-03-05")?.id).toBe("C");
    expect(nextArrival(P, stays, "2026-03-11")).toBeNull();
  });
});

describe("turnover state", () => {
  const now = Date.parse("2026-03-04T10:00:00Z");
  const t = (o: Partial<OpsTurnover>): OpsTurnover => ({
    taskId: "t", number: 1, propertyId: P, reservationId: "r", checkOut: "2026-03-04", status: "pending", dueAt: "2026-03-04T07:00:00Z",
    deadlineAt: "2026-03-04T15:00:00Z", assignee: { type: "staff", id: "s", name: "Sam" }, checklistDone: 0, checklistTotal: 5, photos: 0, inspection: null, ...o,
  });
  it("is ready only when cleaned and inspected", () => {
    expect(turnoverState(t({ status: "completed", inspection: { taskId: "i", number: 2, status: "pending", assignee: null } }), now, 180)).toBe("inspecting");
    expect(turnoverState(t({ status: "completed", inspection: { taskId: "i", number: 2, status: "completed", assignee: null } }), now, 180)).toBe("done");
    expect(turnoverState(t({ status: "completed" }), now, 180)).toBe("done"); // inspection switched off
  });
  it("is at risk within the alert window and late once guests are due", () => {
    expect(turnoverState(t({}), now, 180)).toBe("planned"); // 5 h left
    expect(turnoverState(t({ status: "in_progress" }), now, 180)).toBe("in_progress");
    expect(turnoverState(t({}), Date.parse("2026-03-04T12:30:00Z"), 180)).toBe("at_risk");
    expect(turnoverState(t({}), Date.parse("2026-03-04T15:00:00Z"), 180)).toBe("late");
    expect(turnoverState(t({ assignee: null }), now, 180)).toBe("unassigned");
  });
});

describe("turnover settings", () => {
  it("defaults: auto-assign, 2 photos, inspection, alert 3 h before check-in", () => {
    expect(DEFAULT_HOLIDAY_HOMES_SETTINGS.turnoverTasks).toMatchObject({ autoAssign: true, photosRequired: 2, inspection: { required: true, assignee: null }, alertBeforeCheckInMinutes: 180 });
  });
  it("keeps older saved settings and fills the new fields", () => {
    const r = resolveHolidayHomesSettings({ turnoverTasks: { enabled: true, assignee: null, autoAssign: false, checklist: ["Kitchen"] } });
    expect(r.turnoverTasks).toMatchObject({ autoAssign: false, checklist: ["Kitchen"], photosRequired: 2, inspection: { required: true }, alertBeforeCheckInMinutes: 180 });
    expect(resolveHolidayHomesSettings({ turnoverTasks: { inspection: { required: false } } }).turnoverTasks.inspection).toEqual({ required: false, assignee: null });
  });
});

describe("damage reports from staff", () => {
  it("recognises damage / missing messages", () => {
    for (const m of ["Broken lamp in the bedroom", "missing: 2 towels", "Damaged sofa", "damage - mirror cracked", "stolen TV remote"]) expect(DAMAGE_REPORT.test(m)).toBe(true);
    for (const m of ["Done", "running 20 min late", "the lamp is broken", "Missed the bus"]) expect(DAMAGE_REPORT.test(m)).toBe(false);
  });
});
