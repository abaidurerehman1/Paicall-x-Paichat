/**
 * OPS-01: the task rules in shared/tasks.ts, the automation step's settings and the turnover
 * defaults. (Database behaviour — history, links, turnovers, MCP, permissions — is covered by the
 * e2e run in docs/OPS-01_TASK_ENGINE.md.)
 */
import { describe, expect, it, vi } from "vitest";

// settings.ts and definition.ts's neighbours import the database pool; these tests only use pure parts.
vi.mock("../db", () => ({ pool: { query: vi.fn() }, db: {} }));

import { TASK_STATUSES, TASK_TRANSITIONS, canMoveTask, isOpen, isOverdue, needsReason } from "@shared/tasks";
import { nodeConfigSchemas } from "../automations/definition";
import { DEFAULT_HOLIDAY_HOMES_SETTINGS, resolveHolidayHomesSettings } from "../holiday-homes/settings";

describe("task statuses", () => {
  it("follows pending → accepted → in progress → completed", () => {
    expect(canMoveTask("pending", "accepted")).toBe(true);
    expect(canMoveTask("accepted", "in_progress")).toBe(true);
    expect(canMoveTask("in_progress", "completed")).toBe(true);
  });
  it("can be delayed, blocked or cancelled while open, and picked up again", () => {
    for (const from of ["pending", "accepted", "in_progress"]) {
      for (const to of ["delayed", "blocked", "cancelled"]) expect(canMoveTask(from, to)).toBe(to !== "delayed" || from !== "blocked");
    }
    expect(canMoveTask("delayed", "in_progress")).toBe(true);
    expect(canMoveTask("blocked", "in_progress")).toBe(true);
  });
  it("only reopens finished tasks (completed → in progress, cancelled → pending)", () => {
    expect(TASK_TRANSITIONS.completed).toEqual(["in_progress"]);
    expect(TASK_TRANSITIONS.cancelled).toEqual(["pending"]);
    expect(canMoveTask("completed", "cancelled")).toBe(false);
    expect(canMoveTask("in_progress", "pending")).toBe(false);
  });
  it("never moves to the same status or an unknown one", () => {
    for (const s of TASK_STATUSES) expect(canMoveTask(s, s)).toBe(false);
    expect(canMoveTask("pending", "done")).toBe(false);
  });
  it("asks for a reason to delay, block, cancel or reopen", () => {
    expect(needsReason("in_progress", "delayed")).toBe(true);
    expect(needsReason("pending", "blocked")).toBe(true);
    expect(needsReason("accepted", "cancelled")).toBe(true);
    expect(needsReason("completed", "in_progress")).toBe(true);
    expect(needsReason("cancelled", "pending")).toBe(true);
    expect(needsReason("pending", "accepted")).toBe(false);
    expect(needsReason("in_progress", "completed")).toBe(false);
  });
  it("open and overdue", () => {
    const now = new Date("2026-11-03T12:00:00Z");
    expect(isOpen("delayed")).toBe(true);
    expect(isOpen("completed")).toBe(false);
    expect(isOverdue({ status: "pending", dueAt: "2026-11-03T11:00:00Z" }, now)).toBe(true);
    expect(isOverdue({ status: "completed", dueAt: "2026-11-03T11:00:00Z" }, now)).toBe(false);
    expect(isOverdue({ status: "pending", dueAt: null }, now)).toBe(false);
    expect(isOverdue({ status: "pending", dueAt: "2026-11-03T13:00:00Z" }, now)).toBe(false);
  });
});

describe("automation step: create task", () => {
  it("defaults to a normal-priority sales follow-up, unassigned", () => {
    const c = nodeConfigSchemas.create_task.parse({ title: "Call {{contact.firstName}} back", dueInHours: 24 });
    expect(c).toMatchObject({ type: "follow_up", priority: "normal" });
    expect(c.assignee).toBeUndefined();
  });
  it("takes a type, priority and assignee; refuses unknown ones", () => {
    expect(nodeConfigSchemas.create_task.parse({ title: "Visit", type: "inspection", priority: "high", assignee: { type: "team_member", id: "m1" } }).assignee).toEqual({ type: "team_member", id: "m1" });
    expect(nodeConfigSchemas.create_task.safeParse({ title: "x", type: "party" }).success).toBe(false);
    expect(nodeConfigSchemas.create_task.safeParse({ title: "x", assignee: { type: "robot", id: "1" } }).success).toBe(false);
  });
});

describe("turnover settings", () => {
  it("are on by default, unassigned, with the standard checklist", () => {
    expect(DEFAULT_HOLIDAY_HOMES_SETTINGS.turnoverTasks.enabled).toBe(true);
    expect(DEFAULT_HOLIDAY_HOMES_SETTINGS.turnoverTasks.assignee).toBeNull();
    expect(DEFAULT_HOLIDAY_HOMES_SETTINGS.turnoverTasks.checklist.length).toBeGreaterThan(3);
  });
  it("keep saved values and fill in what older settings lack", () => {
    const old = resolveHolidayHomesSettings({ shareAccessDays: 2 });
    expect(old.turnoverTasks).toEqual(DEFAULT_HOLIDAY_HOMES_SETTINGS.turnoverTasks);
    const saved = resolveHolidayHomesSettings({ turnoverTasks: { enabled: false, assignee: { type: "staff", id: "s1" }, checklist: ["Mop"] } });
    // HHO-15 defaults fill what older saved settings lack: auto-assign, 2 photos, inspection, alert 3 h before check-in
    expect(saved.turnoverTasks).toEqual({
      enabled: false, assignee: { type: "staff", id: "s1" }, autoAssign: true, checklist: ["Mop"],
      photosRequired: 2, inspection: { required: true, assignee: null }, alertBeforeCheckInMinutes: 180,
    });
  });
});
