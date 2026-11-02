import { describe, it, expect, vi } from "vitest";

// settings.ts imports the database pool; these tests only use its pure parts.
vi.mock("../db", () => ({ pool: { query: vi.fn() }, db: {} }));

import { decideDial, campaignWindow, type DialFacts } from "../calling/decide";
import { DEFAULT_CALLING_RULES, resolveCallingRules, type CallingRules } from "../calling/settings";
import { composeGreeting, firstWords } from "../calling/greeting";
import { parseBasis, normalizeConsent, complianceFromRow } from "../calling/consent";

// Monday 2026-11-02 16:00 UTC = 11:00 New York, 08:00 Los Angeles, 20:00 Dubai, 16:00 London.
const NOW = new Date("2026-11-02T16:00:00Z");
const HOUR = 3_600_000;

function facts(over: Partial<DialFacts> = {}, rules: Partial<CallingRules> = {}): DialFacts {
  return {
    purpose: "campaign",
    now: NOW,
    rules: { ...DEFAULT_CALLING_RULES, ...rules },
    dnc: null,
    consent: { status: "granted", basis: "opt_in" },
    recentAttempts: [],
    contactZones: ["America/New_York"],
    country: "US",
    countryRule: { name: "United States", window: { days: [0, 1, 2, 3, 4, 5, 6], start: "08:00", end: "21:00" } },
    campaign: null,
    ...over,
  };
}

describe("do-not-call (CAL-01)", () => {
  it("blocks a number on the DNC list, for every kind of call", () => {
    for (const purpose of ["campaign", "automation", "test"] as const) {
      const d = decideDial(facts({ purpose, dnc: { source: "call_transcript", reason: "Asked not to be called again" } }));
      expect(d).toMatchObject({ allowed: false, decision: "blocked", reason: "dnc" });
    }
  });

  it("blocks a contact who opted out of calls", () => {
    expect(decideDial(facts({ consent: { status: "denied" } }))).toMatchObject({ decision: "blocked", reason: "no_consent" });
  });

  it("lets test calls through everything except DNC", () => {
    const d = decideDial(facts({ purpose: "test", consent: { status: "denied" }, recentAttempts: [NOW, NOW, NOW, NOW], contactZones: ["Asia/Tokyo"] }));
    expect(d.allowed).toBe(true);
  });
});

describe("consent policy (CAL-02)", () => {
  it("block: no consent basis → not called", () => {
    expect(decideDial(facts({ consent: null }, { consentPolicy: "block" }))).toMatchObject({ decision: "blocked", reason: "no_consent" });
    expect(decideDial(facts({ consent: { status: "granted" } }, { consentPolicy: "block" }))).toMatchObject({ reason: "no_consent" });
    expect(decideDial(facts({}, { consentPolicy: "block" })).allowed).toBe(true);
  });

  it("warn / off: calls without a recorded basis", () => {
    expect(decideDial(facts({ consent: null }, { consentPolicy: "warn" })).allowed).toBe(true);
    expect(decideDial(facts({ consent: null }, { consentPolicy: "off" })).allowed).toBe(true);
  });
});

describe("call cap across campaigns (CAL-02)", () => {
  it("postpones once the daily cap is reached, until the oldest call is a day old", () => {
    const attempts = [new Date(NOW.getTime() - 5 * HOUR), new Date(NOW.getTime() - 2 * HOUR), new Date(NOW.getTime() - 1 * HOUR)];
    const d = decideDial(facts({ recentAttempts: attempts }, { frequencyCap: { perDay: 3, perWeek: 10 } }));
    expect(d).toMatchObject({ allowed: false, decision: "deferred", reason: "frequency_cap" });
    expect(d.allowed === false && d.decision === "deferred" && d.retryAt.toISOString()).toBe(new Date(attempts[0].getTime() + 24 * HOUR).toISOString());
  });

  it("applies the weekly cap", () => {
    const attempts = [1, 2, 3].map((d) => new Date(NOW.getTime() - d * 24 * HOUR - HOUR));
    expect(decideDial(facts({ recentAttempts: attempts }, { frequencyCap: { perDay: 2, perWeek: 3 } }))).toMatchObject({ reason: "frequency_cap" });
    expect(decideDial(facts({ recentAttempts: attempts }, { frequencyCap: { perDay: 2, perWeek: null } })).allowed).toBe(true);
  });

  it("ignores calls older than the window", () => {
    const old = [new Date(NOW.getTime() - 30 * HOUR)];
    expect(decideDial(facts({ recentAttempts: old }, { frequencyCap: { perDay: 1, perWeek: null } })).allowed).toBe(true);
  });
});

describe("calling hours in the contact's time (CAL-02)", () => {
  const campaign = { scheduleEnabled: true, scheduleDays: ["monday", "tuesday", "wednesday", "thursday", "friday"], scheduleTimeStart: "09:00", scheduleTimeEnd: "17:00", scheduleTimezone: "America/New_York" };

  it("same campaign, two time zones: each contact only inside its own window", () => {
    expect(decideDial(facts({ campaign, contactZones: ["America/New_York"] })).allowed).toBe(true); // 11:00
    const la = decideDial(facts({ campaign, contactZones: ["America/Los_Angeles"] })); // 08:00
    expect(la).toMatchObject({ decision: "deferred", reason: "outside_hours" });
    expect(la.allowed === false && la.decision === "deferred" && la.retryAt.toISOString()).toBe("2026-11-02T17:00:00.000Z"); // 09:00 LA
  });

  it("uses the campaign's time zone when local hours are off", () => {
    expect(decideDial(facts({ campaign, contactZones: ["America/Los_Angeles"] }, { localHours: false })).allowed).toBe(true);
  });

  it("applies the country preset even without a campaign window", () => {
    const uae = { name: "UAE", window: { days: [0, 1, 2, 3, 4, 5, 6], start: "09:00", end: "18:00" } };
    expect(decideDial(facts({ contactZones: ["Asia/Dubai"], country: "AE", countryRule: uae }))).toMatchObject({ reason: "outside_hours" }); // 20:00 Dubai
    expect(decideDial(facts({ contactZones: ["Asia/Dubai"], country: "AE", countryRule: uae }, { countryRules: false })).allowed).toBe(true);
  });

  it("blocks when no allowed time exists", () => {
    const narrow = { ...campaign, scheduleDays: ["monday"], scheduleTimeStart: "09:00", scheduleTimeEnd: "09:30" };
    const d = decideDial(facts({ campaign: narrow, contactZones: ["America/New_York", "Asia/Tokyo"] }));
    expect(d).toMatchObject({ decision: "blocked", reason: "outside_hours" });
  });

  it("reads campaign days and falls back to every day", () => {
    expect(campaignWindow({ ...campaign, scheduleDays: ["Monday", "friday"] })?.days).toEqual([1, 5]);
    expect(campaignWindow({ ...campaign, scheduleDays: [] })?.days).toHaveLength(7);
    expect(campaignWindow({ ...campaign, scheduleEnabled: false })).toBeNull();
  });
});

describe("settings, greeting and consent input", () => {
  it("fills missing or invalid rules with defaults", () => {
    expect(resolveCallingRules(null)).toEqual(DEFAULT_CALLING_RULES);
    expect(resolveCallingRules({ consentPolicy: "block", frequencyCap: { perDay: 1 } })).toMatchObject({ consentPolicy: "block", frequencyCap: { perDay: 1, perWeek: 10 } });
    expect(resolveCallingRules({ consentPolicy: "nonsense" })).toEqual(DEFAULT_CALLING_RULES);
  });

  it("builds the opening notice", () => {
    const rules = { ...DEFAULT_CALLING_RULES, disclosure: { enabled: true, text: "This is an AI assistant calling on behalf of {business}." }, recordingNotice: { enabled: true, text: "This call may be recorded." } };
    expect(composeGreeting(rules, "Sunset Hotel")).toBe("This is an AI assistant calling on behalf of Sunset Hotel. This call may be recorded.");
    expect(composeGreeting(DEFAULT_CALLING_RULES, "X")).toBeNull();
    expect(firstWords("Notice.", "Hi Gina!")).toBe("Notice. Hi Gina!");
    expect(firstWords("Notice.", undefined)).toBe("Notice.");
    expect(firstWords(undefined, undefined)).toBeUndefined();
  });

  it("validates consent records", () => {
    expect(parseBasis("Existing customer")).toBe("existing_customer");
    expect(parseBasis("opt-in")).toBe("opt_in");
    expect(parseBasis("maybe")).toBeNull();
    expect(normalizeConsent({ status: "granted", basis: "b2b", proof: "form #12", at: "2026-01-05" }, { source: "manual" }))
      .toMatchObject({ status: "granted", basis: "b2b", proof: "form #12", source: "manual", at: "2026-01-05T00:00:00.000Z" });
    expect(() => normalizeConsent({ status: "granted", basis: "maybe" }, { source: "manual" })).toThrow(/basis/);
    expect(() => normalizeConsent({ status: "yes" }, { source: "manual" })).toThrow(/status/);
  });

  it("reads compliance columns from an upload row", () => {
    expect(complianceFromRow({ phone: "+1", consent_basis: "opt_in", consent_source: "web form", timezone: "America/Chicago" }))
      .toEqual({ basis: "opt_in", source: "web form", date: undefined, proof: undefined, timezone: "America/Chicago" });
    expect(complianceFromRow({ phone: "+1", city: "Austin" })).toBeNull();
  });
});
