import { describe, expect, it } from "vitest";
import { inAccessWindow } from "../holiday-homes/access-window";

// When a guest may be told a property's private details (address, Wi-Fi, instructions, codes): access-window.ts.
describe("the access window", () => {
  const today = "2026-11-26";
  const stay = (status: string, checkIn: string, checkOut: string) => ({ status, check_in: checkIn, check_out: checkOut });

  it("opens for a confirmed stay from shareAccessDays before check-in until check-out", () => {
    expect(inAccessWindow(stay("confirmed", "2026-11-28", "2026-11-30"), today, 2)).toBe(true);
    expect(inAccessWindow(stay("confirmed", "2026-11-26", "2026-11-27"), today, 0)).toBe(true);
    expect(inAccessWindow(stay("confirmed", "2026-11-20", "2026-11-26"), today, 1)).toBe(true); // departure day
  });

  it("stays closed further ahead and after check-out", () => {
    expect(inAccessWindow(stay("confirmed", "2026-11-29", "2026-12-01"), today, 2)).toBe(false);
    expect(inAccessWindow(stay("confirmed", "2026-11-20", "2026-11-25"), today, 1)).toBe(false);
  });

  it("stays closed for anything not confirmed: an inquiry, a pending or a cancelled booking", () => {
    for (const status of ["inquiry", "pending", "cancelled"]) {
      expect(inAccessWindow(stay(status, "2026-11-26", "2026-11-28"), today, 1)).toBe(false);
    }
  });
});
