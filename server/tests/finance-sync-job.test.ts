import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: {} }));
vi.mock("../utils/utc-query", () => ({ utcQuery: vi.fn(async () => { throw new Error("Connection terminated due to connection timeout"); }) }));

const { startFinanceSyncJob } = await import("../finance-sync/service");

describe("finance sync job", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("logs a database error instead of letting it escape (an unhandled rejection shuts the app down)", async () => {
    vi.useFakeTimers();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      startFinanceSyncJob();
      await vi.advanceTimersByTimeAsync(61_000);
      await Promise.resolve();

      expect(errors).toHaveBeenCalledWith("[Finance sync]", "Connection terminated due to connection timeout");
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});
