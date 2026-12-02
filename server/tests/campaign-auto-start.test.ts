import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: {} }));
vi.mock("../services/email-service", () => ({ emailService: {} }));

const { autoStartFields } = await import("../services/campaign-auto-start");

/** Not started, calling 15:57–17:00 Karachi time (UTC+5), every day. */
const campaign = (over: Record<string, unknown> = {}) => ({
  status: "pending", scheduledFor: null, scheduleEnabled: true, scheduleTimeStart: "15:57", scheduleTimeEnd: "17:00",
  scheduleDays: [], scheduleTimezone: "Asia/Karachi", ...over,
}) as any;

describe("a campaign with a schedule starts on its own", () => {
  afterEach(() => vi.useRealTimers());

  it("before the window: scheduled for when it opens today", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T10:55:00Z")); // 15:55 Karachi
    const out = autoStartFields(campaign());
    expect(out.status).toBe("scheduled");
    expect(out.scheduledFor!.toISOString()).toBe("2026-12-02T10:57:00.000Z"); // 15:57 Karachi
  });

  it("inside the window: due now", () => {
    vi.useFakeTimers();
    const now = new Date("2026-12-02T11:30:00Z"); // 16:30 Karachi
    vi.setSystemTime(now);
    expect(autoStartFields(campaign())).toEqual({ status: "scheduled", scheduledFor: now });
  });

  it("a start date the user chose wins over the window", () => {
    const at = new Date("2026-12-05T06:00:00Z");
    expect(autoStartFields(campaign(), at)).toEqual({ status: "scheduled", scheduledFor: at });
  });

  it("schedule turned off: back to pending (started by hand)", () => {
    expect(autoStartFields(campaign({ status: "scheduled", scheduleEnabled: false, scheduledFor: new Date() }))).toEqual({ status: "pending", scheduledFor: null });
  });

  it("no schedule on a pending campaign, or a campaign already started: left alone", () => {
    expect(autoStartFields(campaign({ scheduleEnabled: false }))).toEqual({});
    for (const status of ["running", "paused", "completed", "failed"]) expect(autoStartFields(campaign({ status }))).toEqual({});
  });
});
