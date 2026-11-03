import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ pool: { query: vi.fn() }, db: {} }));

import { DEFAULT_MAINTENANCE_SLA, lateText, slaFor } from "@shared/maintenance-sla";
import { costOf } from "../holiday-homes/maintenance/history";
import { resolveHolidayHomesSettings } from "../holiday-homes/settings";

const opened = "2026-03-01T08:00:00.000Z";
const at = (minutes: number) => Date.parse(opened) + minutes * 60_000;
const ticket = (o: Partial<{ status: string; urgency: string; scheduledFor: string | null; resolvedAt: string | null }> = {}) =>
  ({ status: "reported", urgency: "emergency", createdAt: opened, scheduledFor: null, resolvedAt: null, ...o });

describe("response-time limits", () => {
  it("an emergency must be arranged within 1 h and resolved within 6 h", () => {
    const s = slaFor(ticket(), DEFAULT_MAINTENANCE_SLA, at(30));
    expect(s.scheduleBy).toBe("2026-03-01T09:00:00.000Z");
    expect(s.resolveBy).toBe("2026-03-01T14:00:00.000Z");
    expect(s.state).toBe("due_soon");
    expect(s.open.map((d) => d.stage)).toEqual(["schedule", "resolve"]);
  });

  it("is overdue past a limit — level 1, then level 2 one more limit later", () => {
    expect(slaFor(ticket(), DEFAULT_MAINTENANCE_SLA, at(75)).overdue).toEqual([{ stage: "schedule", deadline: "2026-03-01T09:00:00.000Z", windowMinutes: 60, minutesLate: 15, level: 1 }]);
    expect(slaFor(ticket(), DEFAULT_MAINTENANCE_SLA, at(125)).overdue[0]).toMatchObject({ stage: "schedule", level: 2, minutesLate: 65 });
    const both = slaFor(ticket(), DEFAULT_MAINTENANCE_SLA, at(7 * 60));
    expect(both.overdue.map((o) => `${o.stage}:${o.level}`)).toEqual(["schedule:2", "resolve:1"]);
  });

  it("arranging the fix stops the first clock; a booked visit gets its own grace period", () => {
    const booked = ticket({ status: "scheduled", scheduledFor: new Date(at(90)).toISOString() });
    expect(slaFor(booked, DEFAULT_MAINTENANCE_SLA, at(100)).open.map((d) => d.stage)).toEqual(["visit", "resolve"]);
    expect(slaFor(booked, DEFAULT_MAINTENANCE_SLA, at(100)).state).toBe("on_track");
    const missed = slaFor(booked, DEFAULT_MAINTENANCE_SLA, at(90 + 121));
    expect(missed.overdue.map((o) => o.stage)).toEqual(["visit"]);
    expect(slaFor({ ...booked, status: "in_progress" }, DEFAULT_MAINTENANCE_SLA, at(90 + 121)).overdue).toEqual([]);
  });

  it("a resolved ticket met or missed its limit; cancelled or switched off means no clock", () => {
    expect(slaFor(ticket({ status: "resolved", resolvedAt: new Date(at(300)).toISOString() }), DEFAULT_MAINTENANCE_SLA, at(900)).state).toBe("met");
    expect(slaFor(ticket({ status: "closed", resolvedAt: new Date(at(400)).toISOString() }), DEFAULT_MAINTENANCE_SLA, at(900)).state).toBe("missed");
    expect(slaFor(ticket({ status: "cancelled" }), DEFAULT_MAINTENANCE_SLA, at(900)).state).toBe("off");
    expect(slaFor(ticket(), { ...DEFAULT_MAINTENANCE_SLA, enabled: false }, at(900)).overdue).toEqual([]);
  });

  it("can-wait tickets have days, same-day hours", () => {
    expect(slaFor(ticket({ urgency: "can_wait" }), DEFAULT_MAINTENANCE_SLA, at(0)).resolveBy).toBe("2026-03-08T08:00:00.000Z");
    expect(slaFor(ticket({ urgency: "same_day" }), DEFAULT_MAINTENANCE_SLA, at(0)).scheduleBy).toBe("2026-03-01T12:00:00.000Z");
    expect(lateText(45)).toBe("45 min");
    expect(lateText(200)).toBe("3 h 20 min");
    expect(lateText(3000)).toBe("2 d 2 h");
  });

  it("settings: defaults, and older saved settings keep their values", () => {
    expect(resolveHolidayHomesSettings({}).maintenanceSla).toEqual(DEFAULT_MAINTENANCE_SLA);
    const r = resolveHolidayHomesSettings({ maintenanceSla: { limits: { emergency: { scheduleMinutes: 30 } } } });
    expect(r.maintenanceSla.limits.emergency).toEqual({ scheduleMinutes: 30, resolveMinutes: 360 });
    expect(r.maintenanceSla.limits.same_day).toEqual(DEFAULT_MAINTENANCE_SLA.limits.same_day);
  });
});

describe("repair cost", () => {
  const rec = (type: string, status: string, total: number, currency = "AED") => ({ type, status, total, currency }) as any;
  it("final cost is what was invoiced, else what was approved; rejected quotes do not count", () => {
    const quoted = costOf([rec("quote", "approved", 450), rec("quote", "rejected", 600), rec("expense", "approved", 450)])!;
    expect(quoted[0]).toMatchObject({ quotes: 2, lowestQuote: 450, highestQuote: 600, approved: 450, invoiced: 0, finalCost: 450, settled: false });
    const paid = costOf([rec("expense", "paid", 450), rec("invoice", "paid", 472.5), rec("payment", "confirmed", 472.5)])!;
    expect(paid[0]).toMatchObject({ finalCost: 472.5, paid: 472.5, outstanding: 0, settled: true });
    const part = costOf([rec("invoice", "part_paid", 500), rec("payment", "confirmed", 200), rec("payment", "void", 300)])!;
    expect(part[0]).toMatchObject({ invoiced: 500, paid: 200, outstanding: 300, settled: false });
    expect(costOf([])).toBeNull();
  });
});
