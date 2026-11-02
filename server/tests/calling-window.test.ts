import { describe, it, expect } from "vitest";
import { locatePhone, toInternationalDigits } from "@shared/phone-timezone";
import { allowedAt, inWindowLocal, localTime, nextAllowedAt, type CallingWindow } from "../calling/window";

const weekdays9to20: CallingWindow = { days: [1, 2, 3, 4, 5], start: "09:00", end: "20:00" };

describe("phone location (CAL-02)", () => {
  it("reads international numbers in any common format", () => {
    expect(toInternationalDigits("+1 (415) 555-0100")).toBe("14155550100");
    expect(toInternationalDigits("0044 7911 123456")).toBe("447911123456");
    expect(toInternationalDigits("971501234567")).toBe("971501234567");
  });

  it("reads national numbers with the workspace country", () => {
    expect(toInternationalDigits("(415) 555-0100", "US")).toBe("14155550100");
    expect(toInternationalDigits("07911 123456", "GB")).toBe("447911123456");
    expect(toInternationalDigits("050 123 4567", "AE")).toBe("971501234567");
    expect(toInternationalDigits("4155550100")).toBeNull(); // national, no country known
  });

  it("finds country and time zones", () => {
    expect(locatePhone("+12125550100")).toMatchObject({ country: "US", zones: ["America/New_York"] });
    expect(locatePhone("+13105550100")).toMatchObject({ country: "US", zones: ["America/Los_Angeles"] });
    expect(locatePhone("+14165550100")).toMatchObject({ country: "CA", zones: ["America/Toronto"] });
    expect(locatePhone("+971501234567")).toMatchObject({ country: "AE", zones: ["Asia/Dubai"] });
    expect(locatePhone("+442071234567").country).toBe("GB");
    expect(locatePhone("+442071234567").zones).toContain("Europe/London");
  });

  it("keeps every zone of an area code that spans two", () => {
    const idaho = locatePhone("+12085550100");
    expect(idaho.zones).toEqual(expect.arrayContaining(["America/Boise", "America/Los_Angeles"]));
  });

  it("returns nothing for unreadable numbers", () => {
    expect(locatePhone("abc")).toEqual({ e164: null, country: null, zones: [] });
  });
});

describe("calling window in local time (CAL-02)", () => {
  // Monday 2026-11-02 14:00 UTC = 09:00 New York, 06:00 Los Angeles, 18:00 Dubai.
  const mon14utc = new Date("2026-11-02T14:00:00Z");

  it("computes local time per zone", () => {
    expect(localTime(mon14utc, "America/New_York")).toEqual({ date: "2026-11-02", day: 1, minutes: 9 * 60 });
    expect(localTime(mon14utc, "Asia/Dubai")).toEqual({ date: "2026-11-02", day: 1, minutes: 18 * 60 });
  });

  it("allows each contact only inside their own window", () => {
    expect(allowedAt(mon14utc, ["America/New_York"], [weekdays9to20])).toBe(true);
    expect(allowedAt(mon14utc, ["America/Los_Angeles"], [weekdays9to20])).toBe(false);
  });

  it("needs every possible zone to be inside the window", () => {
    // 17:00 UTC: 12:00 New York but 09:00 Los Angeles → allowed in both
    expect(allowedAt(new Date("2026-11-02T17:00:00Z"), ["America/New_York", "America/Los_Angeles"], [weekdays9to20])).toBe(true);
    // 15:00 UTC: 07:00 Los Angeles → not allowed
    expect(allowedAt(new Date("2026-11-02T15:00:00Z"), ["America/New_York", "America/Los_Angeles"], [weekdays9to20])).toBe(false);
  });

  it("applies every window (campaign and country rules)", () => {
    const countryRule: CallingWindow = { days: [1, 2, 3, 4, 5, 6], start: "10:00", end: "19:00" };
    expect(allowedAt(mon14utc, ["America/New_York"], [weekdays9to20, countryRule])).toBe(false); // 09:00 < 10:00
  });

  it("blocks days off and holidays", () => {
    const sat = new Date("2026-11-07T15:00:00Z");
    expect(allowedAt(sat, ["America/New_York"], [weekdays9to20])).toBe(false);
    const holiday = { ...weekdays9to20, holidays: ["2026-11-02"] };
    expect(allowedAt(new Date("2026-11-02T16:00:00Z"), ["America/New_York"], [holiday])).toBe(false);
  });

  it("handles windows that cross midnight", () => {
    const night: CallingWindow = { days: [1], start: "22:00", end: "02:00" };
    expect(inWindowLocal({ date: "2026-11-02", day: 1, minutes: 23 * 60 }, night)).toBe(true);
    expect(inWindowLocal({ date: "2026-11-03", day: 2, minutes: 60 }, night)).toBe(true);
    expect(inWindowLocal({ date: "2026-11-03", day: 2, minutes: 23 * 60 }, night)).toBe(false);
  });

  it("finds the next allowed time", () => {
    const next = nextAllowedAt(mon14utc, ["America/Los_Angeles"], [weekdays9to20]);
    expect(next?.toISOString()).toBe("2026-11-02T17:00:00.000Z"); // 09:00 Los Angeles
    const fri21ny = new Date("2026-11-07T02:00:00Z"); // Friday 21:00 New York
    expect(nextAllowedAt(fri21ny, ["America/New_York"], [weekdays9to20])?.toISOString()).toBe("2026-11-09T14:00:00.000Z"); // Monday 09:00
  });

  it("returns null when zones never share a window", () => {
    const short: CallingWindow = { days: [0, 1, 2, 3, 4, 5, 6], start: "09:00", end: "10:00" };
    expect(nextAllowedAt(mon14utc, ["America/New_York", "Asia/Tokyo"], [short])).toBeNull();
    expect(allowedAt(mon14utc, [], [weekdays9to20])).toBe(false);
  });
});
