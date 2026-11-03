import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ pool: { query: vi.fn() }, db: {} }));

import { EMPTY_COUNTS, formatMinutes, ratesOf, rollUp, type PerformanceCounts } from "@shared/task-reports";
import { endReasonFor } from "../tasks/assignments";
import { performanceCsv, reportQuery } from "../tasks/reports";

const counts = (c: Partial<PerformanceCounts>): PerformanceCounts => ({ ...EMPTY_COUNTS, ...c });

describe("performance rates", () => {
  it("counts an overdue open task as late, and ignores tasks not due yet", () => {
    // 10 tasks: 6 done on time, 2 done late, 1 overdue and open, 1 not due yet
    const r = ratesOf(counts({ tasks: 10, completed: 8, onTime: 6, late: 3, overdueOpen: 1 }));
    expect(r.onTimeRate).toBe(66.7);
    expect(r.completionRate).toBe(80);
  });

  it("averages response times and gives no rate without data", () => {
    const r = ratesOf(counts({ accepted: 4, acceptMinutes: 50, completeCount: 2, completeMinutes: 300 }));
    expect(r.avgAcceptMinutes).toBe(13);
    expect(r.avgCompleteMinutes).toBe(150);
    expect(ratesOf(EMPTY_COUNTS)).toEqual({ completionRate: null, onTimeRate: null, avgAcceptMinutes: null, avgCompleteMinutes: null, reworkRate: null, checklistRate: null, photoRate: null });
  });

  it("rolls people up into teams and a total (weighted, not averaged averages)", () => {
    const out = rollUp([
      { assignee: { type: "staff", id: "s1" }, name: "Sam", team: "Cleaners", counts: counts({ tasks: 10, completed: 10, onTime: 9, late: 1 }) },
      { assignee: { type: "staff", id: "s2" }, name: "Rita", team: "Cleaners", counts: counts({ tasks: 2, completed: 2, onTime: 0, late: 2 }) },
      { assignee: { type: "user", id: "u1" }, name: "Aisha", team: "Office", counts: counts({ tasks: 4, completed: 2, onTime: 2 }) },
    ]);
    expect(out.people.map((p) => `${p.team}/${p.name}/${p.onTimeRate}`)).toEqual(["Cleaners/Rita/0", "Cleaners/Sam/90", "Office/Aisha/100"]);
    expect(out.teams.find((t) => t.name === "Cleaners")).toMatchObject({ tasks: 12, onTime: 9, late: 3, onTimeRate: 75, kind: "team" });
    expect(out.total).toMatchObject({ tasks: 16, onTime: 11, late: 3, onTimeRate: 78.6, kind: "total" });
    expect(out.people[0].key).toBe("staff:s2");
  });

  it("formats durations", () => {
    expect(formatMinutes(null)).toBe("—");
    expect(formatMinutes(12)).toBe("12 min");
    expect(formatMinutes(85)).toBe("1 h 25 min");
    expect(formatMinutes(120)).toBe("2 h");
    expect(formatMinutes(3 * 1440 + 180)).toBe("3 d 3 h");
  });
});

describe("assignment stints", () => {
  const sam = { type: "staff" as const, id: "s1" };
  it("a person handing a task back declined it", () => {
    expect(endReasonFor(sam, null, { type: "staff", id: "s1" })).toBe("declined");
  });
  it("someone else moving it reassigned or unassigned it", () => {
    expect(endReasonFor(sam, { type: "staff", id: "s2" }, { type: "system" })).toBe("reassigned");
    expect(endReasonFor(sam, null, { type: "user", id: "owner" })).toBe("unassigned");
    expect(endReasonFor(sam, { type: "staff", id: "s2" }, { type: "staff", id: "s1" })).toBe("reassigned");
  });
});

describe("report input", () => {
  it("needs a valid period of at most a year", () => {
    expect(reportQuery.safeParse({ from: "2026-01-01", to: "2026-01-31" }).success).toBe(true);
    expect(reportQuery.safeParse({ from: "2026-02-01", to: "2026-01-31" }).success).toBe(false);
    expect(reportQuery.safeParse({ from: "2025-01-01", to: "2026-06-01" }).success).toBe(false);
    expect(reportQuery.safeParse({ from: "01/01/2026", to: "2026-01-31" }).success).toBe(false);
  });
  it("checks the person and task type", () => {
    expect(reportQuery.safeParse({ from: "2026-01-01", to: "2026-01-31", assignee: "staff:abc-123" }).success).toBe(true);
    expect(reportQuery.safeParse({ from: "2026-01-01", to: "2026-01-31", assignee: "robot:1" }).success).toBe(false);
    expect(reportQuery.safeParse({ from: "2026-01-01", to: "2026-01-31", type: "cleaning" }).success).toBe(true);
    expect(reportQuery.safeParse({ from: "2026-01-01", to: "2026-01-31", type: "x" }).success).toBe(false);
  });
});

describe("spreadsheet export", () => {
  it("lists people, teams and the total, safe to open in Excel", () => {
    const rolled = rollUp([{ assignee: { type: "staff", id: "s1" }, name: "=HYPERLINK(\"x\")", team: "Cleaners", counts: counts({ tasks: 2, completed: 2, onTime: 1, late: 1 }) }]);
    const csv = performanceCsv({ period: { from: "2026-10-01", to: "2026-10-31", timeZone: "Asia/Dubai" }, ...rolled });
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toContain("Team performance 2026-10-01 to 2026-10-31 (Asia/Dubai)");
    expect(lines[1].startsWith("Name,Team,Tasks,Completed,Completion %,On time,Late,On time %")).toBe(true);
    expect(lines[2].startsWith('"\t=HYPERLINK(""x"")",Cleaners,2,2,100,1,1,50')).toBe(true);
    expect(lines.some((l) => l.startsWith("Team: Cleaners,"))).toBe(true);
    expect(lines.at(-1)!.startsWith("Everyone,,2,2,100,1,1,50")).toBe(true);
  });
});
