import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: {} }));
vi.mock("../services/email-service", () => ({ emailService: {} }));

const { CampaignScheduler } = await import("../services/campaign-scheduler");
const { launchErrorMessage } = await import("../services/campaign-launch-errors");
const { isExcelScientificPhone, normalizePhone, mapRow } = await import("@shared/contact-import");

/** A campaign scheduled 13:55–17:00 Karachi time, every day. */
const karachi = (over: Record<string, unknown> = {}) => ({
  scheduleEnabled: true, scheduleTimezone: "Asia/Karachi", scheduleTimeStart: "13:55", scheduleTimeEnd: "17:00", scheduleDays: [], ...over,
}) as any;

describe("campaign schedule window", () => {
  afterEach(() => vi.useRealTimers());

  it("is open between the start and end time in the campaign's own time zone (Karachi = UTC+5)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T09:30:00Z")); // 14:30 in Karachi
    expect(CampaignScheduler.isWithinCallWindow(karachi())).toBe(true);
    vi.setSystemTime(new Date("2026-12-02T12:30:00Z")); // 17:30 in Karachi
    expect(CampaignScheduler.isWithinCallWindow(karachi())).toBe(false);
  });

  it("reads the day in the campaign's zone once: Thursday 19:34 in Karachi is still Thursday (it is 14:34 UTC)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-03T14:34:30Z")); // Thu 19:34 Karachi
    const thursdayEvening = karachi({ scheduleTimeStart: "19:34", scheduleTimeEnd: "21:00", scheduleDays: ["thursday"] });
    expect(CampaignScheduler.isWithinCallWindow(thursdayEvening)).toBe(true);
    vi.setSystemTime(new Date("2026-12-03T19:30:00Z")); // Fri 00:30 Karachi
    expect(CampaignScheduler.isWithinCallWindow(karachi({ scheduleTimeStart: "00:00", scheduleTimeEnd: "01:00", scheduleDays: ["friday"] }))).toBe(true);
    expect(CampaignScheduler.isWithinCallWindow(karachi({ scheduleTimeStart: "00:00", scheduleTimeEnd: "01:00", scheduleDays: ["thursday"] }))).toBe(false);
  });

  it("starts now when inside the window, not at the next day's start time", () => {
    vi.useFakeTimers();
    const now = new Date("2026-12-02T09:30:00Z"); // 14:30 Karachi, inside 13:55–17:00
    vi.setSystemTime(now);
    expect(CampaignScheduler.getNextCallWindow(karachi())!.getTime()).toBe(now.getTime());
  });

  it("starts at today's start time when it is still ahead", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T05:00:00Z")); // 10:00 Karachi
    expect(CampaignScheduler.getNextCallWindow(karachi())!.toISOString()).toBe("2026-12-02T08:55:00.000Z"); // 13:55 Karachi
  });

  it("waits for the next allowed day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T12:30:00Z")); // Wednesday 17:30 Karachi, after the window
    const next = CampaignScheduler.getNextCallWindow(karachi({ scheduleDays: ["friday"] }))!;
    expect(next.toISOString()).toBe("2026-12-04T08:55:00.000Z"); // Friday 13:55 Karachi
  });
});

describe("campaign start / resume errors", () => {
  const providerError = (message: string) => Object.assign(new Error(message), { code: "EXTERNAL_SERVICE_ERROR", serviceName: "ElevenLabs" });

  it("explains ElevenLabs' batch calling terms instead of 'try again'", () => {
    const r = launchErrorMessage(providerError("ElevenLabs Batch API error: 403 - Please accept the batch calling Terms & Conditions in the application to use this feature."), "Failed to resume campaign");
    expect(r.status).toBe(502);
    expect(r.message).toMatch(/batch calling terms accepted first: in your ElevenLabs account open Agents Platform → Batch calling/);
  });

  it("passes on other provider reasons and keeps internal errors generic", () => {
    expect(launchErrorMessage(providerError("ElevenLabs Batch API error: 422 - Invalid phone number"), "x").message).toBe("ElevenLabs refused the calls: Invalid phone number");
    expect(launchErrorMessage(new Error("relation does not exist"), "Failed to resume campaign")).toEqual({ status: 500, message: "Failed to resume campaign" });
  });
});

describe("phone numbers mangled by Excel", () => {
  it("are recognised and never turned into a (wrong) number", () => {
    expect(isExcelScientificPhone("9.23161E+11")).toBe(true);
    expect(isExcelScientificPhone("9.23161e11")).toBe(true);
    expect(isExcelScientificPhone("+923160698655")).toBe(false);
    expect(normalizePhone("9.23161E+11", "PK")).toBeNull();
  });

  it("keep the row out of an import with a clear issue", () => {
    const row = mapRow(["abaid", "9.23161E+11"], 2, { 0: "fullName", 1: "phone" } as any, "PK");
    expect(row.issues).toContain("phone_excel_format");
  });
});
