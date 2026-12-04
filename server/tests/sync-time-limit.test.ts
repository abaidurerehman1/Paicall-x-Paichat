import { describe, expect, it } from "vitest";
import { SyncTimeoutError, withTimeLimit } from "../integrations/time-limit";

describe("a sync's time limit", () => {
  it("returns the work's result when it finishes in time, and leaves the signal alone", async () => {
    let seen: AbortSignal | null = null;
    const result = await withTimeLimit("Airbnb", 1_000, async (signal) => {
      seen = signal;
      return "synced";
    });
    expect(result).toBe("synced");
    expect(seen!.aborted).toBe(false);
  });

  it("passes the work's own failure through", async () => {
    await expect(withTimeLimit("Airbnb", 1_000, async () => { throw new Error("Airbnb said no"); })).rejects.toThrow("Airbnb said no");
  });

  it("stops a run that hangs: fails with a clear message and aborts the signal", async () => {
    let seen: AbortSignal | null = null;
    const run = withTimeLimit("Airbnb", 50, (signal) => {
      seen = signal;
      return new Promise<never>(() => {}); // never settles, like a page that never finishes loading
    });
    await expect(run).rejects.toBeInstanceOf(SyncTimeoutError);
    await expect(run).rejects.toThrow(/The Airbnb sync took longer than \d+ seconds and was stopped/);
    expect(seen!.aborted).toBe(true);
  });

  it("ignores a failure that comes after the limit (nobody is waiting for it)", async () => {
    let fail!: (e: Error) => void;
    const run = withTimeLimit("Airbnb", 20, () => new Promise<never>((_, reject) => { fail = reject; }));
    await expect(run).rejects.toBeInstanceOf(SyncTimeoutError);
    fail(new Error("closed page")); // would be an unhandled rejection if nothing caught it
    await new Promise((r) => setTimeout(r, 10));
  });
});
