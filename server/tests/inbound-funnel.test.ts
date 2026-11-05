/**
 * INB-13: funnel settings (won / lost stages), lost reasons and report ranges.
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_FUNNEL_SETTINGS, FunnelInputError, lostReasonLabel, normalizeFunnelSettings, normalizeLostReason, parseRange, rate, stageKey,
} from "@shared/funnel";

describe("INB-13 funnel", () => {
  it("won / lost stages are stage keys and never overlap", () => {
    expect(normalizeFunnelSettings({ wonStages: ["Closed Won", "won"] })).toEqual({ wonStages: ["closed_won", "won"], lostStages: DEFAULT_FUNNEL_SETTINGS.lostStages });
    expect(() => normalizeFunnelSettings({ wonStages: ["lost"] })).toThrow(/both won and lost/);
    expect(() => normalizeFunnelSettings({ lostStages: "lost" })).toThrow(FunnelInputError);
    expect(stageKey(" Appointment  Booked ")).toBe("appointment_booked");
  });

  it("lost reasons: standard keys, custom text as a key, empty clears", () => {
    expect(normalizeLostReason("price")).toBe("price");
    expect(normalizeLostReason("Bought elsewhere!")).toBe("bought_elsewhere");
    expect(normalizeLostReason("")).toBeNull();
    expect(() => normalizeLostReason("!!!")).toThrow(FunnelInputError);
    expect(lostReasonLabel("no_response")).toBe("No response");
    expect(lostReasonLabel(null)).toBe("Not recorded");
    expect(lostReasonLabel("bought_elsewhere")).toBe("bought elsewhere");
  });

  it("ranges: inclusive days, daily up to 62 days then weekly, at most 366", () => {
    expect(parseRange("2026-11-01", "2026-11-30")).toEqual({ from: "2026-11-01", to: "2026-11-30", days: 30, bucket: "day" });
    expect(parseRange("2026-01-01", "2026-12-31").bucket).toBe("week");
    expect(() => parseRange("2026-11-30", "2026-11-01")).toThrow(/before the start/);
    expect(() => parseRange("2025-01-01", "2026-12-31")).toThrow(/366/);
    expect(() => parseRange("11/01/2026", "2026-11-30")).toThrow(FunnelInputError);
  });

  it("rates are percentages with one decimal, null without a base", () => {
    expect(rate(1, 3)).toBe(33.3);
    expect(rate(0, 0)).toBeNull();
  });
});
