import { describe, it, expect } from "vitest";
import { ScheduleInputError, scheduleUpdateFrom } from "@shared/campaign-schedule";

describe("campaign schedule update", () => {
  it("takes the edited window: times, days, time zone and on/off", () => {
    expect(scheduleUpdateFrom({
      scheduleEnabled: true, scheduleTimeStart: "15:05", scheduleTimeEnd: "17:00:00",
      scheduleDays: ["Wednesday", "monday", "monday"], scheduleTimezone: "Asia/Karachi", name: "ignored here",
    })).toEqual({
      scheduleEnabled: true, scheduleTimeStart: "15:05", scheduleTimeEnd: "17:00", scheduleDays: ["wednesday", "monday"], scheduleTimezone: "Asia/Karachi",
    });
  });

  it("leaves out fields that were not sent", () => {
    expect(scheduleUpdateFrom({ name: "x" })).toEqual({});
    expect(scheduleUpdateFrom({ scheduleTimeStart: "09:30" })).toEqual({ scheduleTimeStart: "09:30" });
  });

  it("refuses values that can't be a schedule", () => {
    expect(() => scheduleUpdateFrom({ scheduleTimeStart: "3:05 PM" })).toThrow(ScheduleInputError);
    expect(() => scheduleUpdateFrom({ scheduleTimeEnd: "25:00" })).toThrow("End time must be HH:MM (24-hour)");
    expect(() => scheduleUpdateFrom({ scheduleDays: ["funday"] })).toThrow("Unknown day: funday");
    expect(() => scheduleUpdateFrom({ scheduleTimezone: "Mars/Olympus" })).toThrow("Unknown time zone: Mars/Olympus");
    expect(() => scheduleUpdateFrom({ scheduleEnabled: "yes" })).toThrow(ScheduleInputError);
    expect(() => scheduleUpdateFrom({ scheduleTimeStart: "10:00", scheduleTimeEnd: "10:00" })).toThrow("can't be the same");
  });
});
