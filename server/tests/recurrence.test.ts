/** OPS-06: recurrence rules (shared/recurrence.ts). */
import { describe, expect, it } from "vitest";
import { RecurrenceError, describeRule, formatRRule, occurrences, parseRRule } from "@shared/recurrence";

const occ = (rule: string, start: string, from: string, to: string) => occurrences(parseRRule(rule), start, from, to);

describe("parseRRule / formatRRule", () => {
  it("reads and writes the supported parts", () => {
    const r = parseRRule("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;UNTIL=20271231");
    expect(r).toEqual({ freq: "WEEKLY", interval: 2, byDay: ["MO", "TH"], until: "2027-12-31" });
    expect(formatRRule(r)).toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;UNTIL=20271231");
    expect(parseRRule("freq=monthly;bymonthday=1,-1").byMonthDay).toEqual([1, -1]);
  });
  it("refuses what it does not support", () => {
    for (const bad of ["FREQ=HOURLY", "FREQ=WEEKLY;BYDAY=XX", "FREQ=MONTHLY;BYMONTHDAY=0", "FREQ=MONTHLY;BYSETPOS=1", "FREQ=DAILY;INTERVAL=0", "FREQ"]) {
      expect(() => parseRRule(bad), bad).toThrow(RecurrenceError);
    }
  });
});

describe("occurrences", () => {
  it("monthly on the 1st (the card's AC service)", () => {
    expect(occ("FREQ=MONTHLY;BYMONTHDAY=1", "2026-11-03", "2026-11-01", "2027-02-28")).toEqual(["2026-12-01", "2027-01-01", "2027-02-01"]);
  });
  it("monthly without a day keeps the start's day; a missing day is skipped; -1 is the last day", () => {
    expect(occ("FREQ=MONTHLY", "2027-01-31", "2027-01-01", "2027-05-31")).toEqual(["2027-01-31", "2027-03-31", "2027-05-31"]);
    expect(occ("FREQ=MONTHLY;BYMONTHDAY=-1", "2027-01-15", "2027-01-01", "2027-03-31")).toEqual(["2027-01-31", "2027-02-28", "2027-03-31"]);
  });
  it("every 3 months", () => {
    expect(occ("FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=10", "2026-11-03", "2026-11-01", "2027-11-30")).toEqual(["2026-11-10", "2027-02-10", "2027-05-10", "2027-08-10", "2027-11-10"]);
  });
  it("weekly on given days, every other week (weeks start Monday)", () => {
    // 2026-11-02 is a Monday.
    expect(occ("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH", "2026-11-02", "2026-11-01", "2026-11-30")).toEqual(["2026-11-02", "2026-11-05", "2026-11-16", "2026-11-19", "2026-11-30"]);
    expect(occ("FREQ=WEEKLY", "2026-11-04", "2026-11-01", "2026-11-20")).toEqual(["2026-11-04", "2026-11-11", "2026-11-18"]);
  });
  it("daily, and daily on weekdays", () => {
    expect(occ("FREQ=DAILY;INTERVAL=3", "2026-11-03", "2026-11-03", "2026-11-12")).toEqual(["2026-11-03", "2026-11-06", "2026-11-09", "2026-11-12"]);
    expect(occ("FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR", "2026-11-06", "2026-11-06", "2026-11-10")).toEqual(["2026-11-06", "2026-11-09", "2026-11-10"]);
  });
  it("yearly, in given months", () => {
    expect(occ("FREQ=YEARLY;BYMONTH=3,9;BYMONTHDAY=15", "2026-11-03", "2026-01-01", "2028-12-31")).toEqual(["2027-03-15", "2027-09-15", "2028-03-15", "2028-09-15"]);
  });
  it("COUNT counts from the start even when the window starts later; UNTIL is inclusive", () => {
    expect(occ("FREQ=MONTHLY;BYMONTHDAY=1;COUNT=3", "2026-11-01", "2027-01-01", "2027-12-31")).toEqual(["2027-01-01"]);
    expect(occ("FREQ=WEEKLY;UNTIL=20261118", "2026-11-04", "2026-11-01", "2026-12-31")).toEqual(["2026-11-04", "2026-11-11", "2026-11-18"]);
  });
  it("nothing before the start", () => {
    expect(occ("FREQ=MONTHLY;BYMONTHDAY=1", "2026-11-15", "2026-11-01", "2026-11-30")).toEqual([]);
  });
});

describe("describeRule", () => {
  it("reads like a person would say it", () => {
    expect(describeRule(parseRRule("FREQ=MONTHLY;BYMONTHDAY=1"))).toBe("Every month on the 1st");
    expect(describeRule(parseRRule("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH"))).toBe("Every 2 weeks on Mon, Thu");
    expect(describeRule(parseRRule("FREQ=MONTHLY;BYMONTHDAY=-1;COUNT=6"))).toBe("Every month on the last day, 6 times");
    expect(describeRule(parseRRule("FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=15"))).toBe("Every year on the 15th of Mar");
    expect(describeRule(parseRRule("FREQ=MONTHLY"), "2026-11-22")).toBe("Every month on the 22nd");
  });
});
