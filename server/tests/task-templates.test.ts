import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ pool: { query: vi.fn() }, db: {} }));

import { addDays, todayIn, zonedToUtc } from "../utils/zoned-time";
import { previewRule, renderTemplateText, scheduleInput, templateInput } from "../tasks/templates";

const ID = "11111111-2222-3333-4444-555555555555";

describe("zoned time", () => {
  it("turns a local wall-clock time into UTC", () => {
    expect(zonedToUtc("2026-03-01", "10:00", "Asia/Dubai").toISOString()).toBe("2026-03-01T06:00:00.000Z");
    expect(zonedToUtc("2026-03-01", "10:00", "UTC").toISOString()).toBe("2026-03-01T10:00:00.000Z");
  });

  it("follows daylight saving", () => {
    expect(zonedToUtc("2026-01-15", "09:00", "Europe/London").toISOString()).toBe("2026-01-15T09:00:00.000Z");
    expect(zonedToUtc("2026-07-15", "09:00", "Europe/London").toISOString()).toBe("2026-07-15T08:00:00.000Z");
    expect(zonedToUtc("2026-07-15", "09:00", "America/New_York").toISOString()).toBe("2026-07-15T13:00:00.000Z");
  });

  it("gives today in a zone and adds days across months", () => {
    const now = new Date("2026-03-01T22:30:00Z");
    expect(todayIn("Asia/Dubai", now)).toBe("2026-03-02");
    expect(todayIn("UTC", now)).toBe("2026-03-01");
    expect(addDays("2026-02-27", 2)).toBe("2026-03-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("template text", () => {
  it("fills in the property or customer", () => {
    expect(renderTemplateText("AC service: {property}", { propertyId: "p1", name: "Palm Villa 4" })).toBe("AC service: Palm Villa 4");
    expect(renderTemplateText("Call {customer} about renewal", { contactId: "c1", name: "Sara Ali" })).toBe("Call Sara Ali about renewal");
  });

  it("drops the placeholder and trailing separator when there is no target", () => {
    expect(renderTemplateText("AC service: {property}", {})).toBe("AC service");
    expect(renderTemplateText("Pool clean - {property}", { contactId: "c1", name: "Sara" })).toBe("Pool clean");
  });
});

describe("template and schedule input", () => {
  it("needs a person for a fixed assignee", () => {
    expect(templateInput.safeParse({ name: "AC", title: "AC", assigneeRule: "fixed" }).success).toBe(false);
    expect(templateInput.safeParse({ name: "AC", title: "AC", assigneeRule: "fixed", assignee: { type: "staff", id: ID } }).success).toBe(true);
  });

  it("checks the due time", () => {
    expect(templateInput.safeParse({ name: "AC", title: "AC", dueTime: "25:00" }).success).toBe(false);
    expect(templateInput.parse({ name: "AC", title: "AC" })).toMatchObject({ dueTime: "10:00", assigneeRule: "none", checklist: [] });
  });

  it("rejects a bad rule and missing targets", () => {
    expect(scheduleInput.safeParse({ rrule: "FREQ=HOURLY", startsOn: "2026-03-01", scope: "none" }).success).toBe(false);
    expect(scheduleInput.safeParse({ rrule: "FREQ=MONTHLY;BYMONTHDAY=1", startsOn: "2026-03-01", scope: "properties" }).success).toBe(false);
    expect(scheduleInput.safeParse({ rrule: "FREQ=MONTHLY;BYMONTHDAY=1", startsOn: "2026-03-01", scope: "properties", propertyIds: [ID] }).success).toBe(true);
  });

  it("previews the next dates of a monthly rule", () => {
    const p = previewRule({ rrule: "FREQ=MONTHLY;BYMONTHDAY=1", startsOn: "2026-03-01" });
    expect(p.next).toEqual(["2026-03-01", "2026-04-01", "2026-05-01", "2026-06-01", "2026-07-01"]);
    expect(p.description.toLowerCase()).toContain("month");
  });
});
