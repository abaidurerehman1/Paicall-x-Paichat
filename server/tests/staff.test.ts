/**
 * OPS-02 / OPS-03: the pure parts — reading staff replies, skills for a task, availability,
 * area match, phone numbers and dispatch settings defaults. (Sending, buttons, the link page,
 * suggestions against the database: e2e run in docs/OPS-02-03_FIELD_STAFF_AND_DISPATCH.md.)
 */
import { describe, expect, it, vi } from "vitest";

// service.ts / settings.ts import the database pool; these tests only use their pure parts.
vi.mock("../db", () => ({ pool: { query: vi.fn() }, db: {} }));

import { classifyStaffReply, coversArea, deadlinePriority, isAvailable, isHigherPriority, skillsForTask } from "@shared/staff";
import { normalizePhone } from "../staff/service";
import { resolveDispatchSettings } from "../staff/settings";

describe("classifyStaffReply", () => {
  const intent = (t: string) => classifyStaffReply(t).intent;
  it("reads the card's examples", () => {
    expect(classifyStaffReply("running 30 min late")).toEqual({ intent: "delayed", minutesLate: 30 });
    expect(intent("I'm stuck, no key")).toBe("blocked");
  });
  it("reads problems before anything else", () => {
    expect(intent("ok but the door is locked")).toBe("blocked");
    expect(intent("No water in the flat")).toBe("blocked");
    expect(intent("need help, the AC is broken")).toBe("blocked");
  });
  it("does not take 'no problem' or traffic as a problem", () => {
    expect(intent("no problem, will do")).toBe("accept");
    expect(classifyStaffReply("stuck in traffic, 15 mins")).toEqual({ intent: "delayed", minutesLate: 15 });
    expect(classifyStaffReply("be there in 1 hour")).toEqual({ intent: "delayed", minutesLate: 60 });
  });
  it("accept, start, done, decline", () => {
    for (const t of ["ok", "Yes", "sure", "Got it 👍", "accepted"]) expect(intent(t)).toBe("accept");
    for (const t of ["on my way", "Arrived", "starting now", "I'm here"]) expect(intent(t)).toBe("start");
    for (const t of ["Done", "all clean, ready for check-in", "finished ✅"]) expect(intent(t)).toBe("done");
    for (const t of ["sorry I can't make it", "not available today", "I'm sick"]) expect(intent(t)).toBe("decline");
  });
  it("anything else is a comment (the AI may read it)", () => {
    expect(intent("The guests left towels on the balcony")).toBe("comment");
    expect(classifyStaffReply("hello").minutesLate).toBeNull();
  });
});

describe("skillsForTask", () => {
  it("maps task types and ticket categories to skills", () => {
    expect(skillsForTask("turnover")).toEqual(["cleaning"]);
    expect(skillsForTask("maintenance", "plumbing")).toEqual(["plumbing", "maintenance"]);
    expect(skillsForTask("maintenance", null)).toEqual(["maintenance"]);
    expect(skillsForTask("follow_up")).toEqual(["sales"]);
    expect(skillsForTask("general")).toEqual([]);
  });
});

describe("isAvailable", () => {
  const hours = { days: [1, 2, 3, 4, 5], start: "08:00", end: "17:00" };
  it("checks leave, working days and hours", () => {
    expect(isAvailable(hours, [], { date: "2026-11-04", day: 3, time: "10:00" })).toEqual({ available: true, why: "Available" });
    expect(isAvailable(hours, [], { date: "2026-11-08", day: 0, time: "10:00" }).why).toBe("Day off");
    expect(isAvailable(hours, [], { date: "2026-11-04", day: 3, time: "18:30" }).why).toBe("Works 08:00–17:00");
    expect(isAvailable(hours, [{ startsOn: "2026-11-03", endsOn: "2026-11-05" }], { date: "2026-11-04", day: 3, time: "10:00" }).why).toBe("On leave");
  });
  it("no working hours = any day, 08:00–20:00", () => {
    expect(isAvailable(null, [], { date: "2026-11-08", day: 0, time: "19:00" }).available).toBe(true);
  });
});

describe("coversArea", () => {
  it("matches the city or a place in the address, case-insensitively", () => {
    expect(coversArea(["Dubai"], { city: "dubai", address: "12 Frond B" })).toBe(true);
    expect(coversArea(["Palm Jumeirah"], { city: "Dubai", address: "Villa 12, Palm Jumeirah" })).toBe(true);
    expect(coversArea(["Abu Dhabi"], { city: "Dubai", address: "Marina" })).toBe(false);
    expect(coversArea([], { city: "Dubai" })).toBe(false);
  });
});

describe("normalizePhone", () => {
  it("keeps international numbers, drops the rest", () => {
    expect(normalizePhone("+971 50 123-4567")).toBe("+971501234567");
    expect(normalizePhone("971501234567")).toBe("+971501234567");
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("call me")).toBeNull();
  });
});

describe("dispatch settings", () => {
  it("default to WhatsApp, accepted within 30 min then reassigned, reminders 1 h before, alerts", () => {
    expect(resolveDispatchSettings(null)).toMatchObject({
      enabled: true, channel: "whatsapp", whatsappTemplate: null, confirmWithinMinutes: 30, autoReassign: true,
      remindBeforeMinutes: [60], overdueGraceMinutes: 15, deadlineAlertMinutes: 120,
    });
  });
  it("keep saved values and fill the rest (older saved settings get the new defaults)", () => {
    expect(resolveDispatchSettings({ confirmWithinMinutes: 15 }).confirmWithinMinutes).toBe(15);
    expect(resolveDispatchSettings({ confirmWithinMinutes: -3 }).confirmWithinMinutes).toBe(30);
    expect(resolveDispatchSettings({ enabled: true, channel: "whatsapp", confirmWithinMinutes: 45 }).autoReassign).toBe(true);
  });
  it("reminder times: unique, latest first", () => {
    expect(resolveDispatchSettings({ remindBeforeMinutes: [60, 1440, 60] }).remindBeforeMinutes).toEqual([1440, 60]);
  });
});

describe("deadlines (OPS-04)", () => {
  const h = 3_600_000;
  it("priority rises as a hard deadline nears", () => {
    expect(deadlinePriority(30 * h)).toBeNull();
    expect(deadlinePriority(23 * h)).toBe("high");
    expect(deadlinePriority(2 * h)).toBe("urgent");
    expect(deadlinePriority(-1 * h)).toBe("urgent");
  });
  it("is only ever raised", () => {
    expect(isHigherPriority("urgent", "high")).toBe(true);
    expect(isHigherPriority("high", "urgent")).toBe(false);
    expect(isHigherPriority("high", "high")).toBe(false);
    expect(isHigherPriority("high", "low")).toBe(true);
  });
});
