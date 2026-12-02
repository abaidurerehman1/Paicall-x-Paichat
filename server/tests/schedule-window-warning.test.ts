import { describe, it, expect } from "vitest";
import { scheduleWindowWarning } from "@shared/campaign-schedule";

describe("calling window warning", () => {
  it("end before start: overnight, with an end two hours after the start offered", () => {
    expect(scheduleWindowWarning("18:14", "17:00")).toEqual({ kind: "overnight", suggestedEnd: "20:14" });
  });
  it("same start and end: never calls", () => {
    expect(scheduleWindowWarning("18:00", "18:00")).toEqual({ kind: "empty", suggestedEnd: "20:00" });
  });
  it("a normal window, or times not filled in: no warning", () => {
    expect(scheduleWindowWarning("09:00", "17:00")).toBeNull();
    expect(scheduleWindowWarning("", "17:00")).toBeNull();
  });
  it("the suggested end stays on the same day", () => {
    expect(scheduleWindowWarning("23:00", "08:00")?.suggestedEnd).toBe("23:59");
  });
});
