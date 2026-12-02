import { describe, it, expect, vi, afterEach } from "vitest";
import { BargeInGate, DEFAULT_BARGE_IN_CONFIRM_MS } from "../calling/barge-in";

describe("when the caller really interrupts the agent", () => {
  afterEach(() => vi.useRealTimers());

  it("speech that goes on interrupts once it has lasted long enough", () => {
    vi.useFakeTimers();
    const interrupt = vi.fn();
    const gate = new BargeInGate(DEFAULT_BARGE_IN_CONFIRM_MS, interrupt);
    gate.speechStarted();
    vi.advanceTimersByTime(DEFAULT_BARGE_IN_CONFIRM_MS - 1);
    expect(interrupt).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(interrupt).toHaveBeenCalledTimes(1);
    expect(gate.speechStopped()).toBe(false); // already counted as an interruption
  });

  it("a short sound (cough, click, line noise) is ignored and the agent carries on", () => {
    vi.useFakeTimers();
    const interrupt = vi.fn();
    const gate = new BargeInGate(500, interrupt);
    gate.speechStarted();
    vi.advanceTimersByTime(200);
    expect(gate.speechStopped()).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(interrupt).not.toHaveBeenCalled();
  });

  it("a new sound restarts the wait, and an ending call cancels it", () => {
    vi.useFakeTimers();
    const interrupt = vi.fn();
    const gate = new BargeInGate(500, interrupt);
    gate.speechStarted();
    vi.advanceTimersByTime(400);
    gate.speechStarted();
    vi.advanceTimersByTime(400);
    expect(interrupt).not.toHaveBeenCalled();
    gate.cancel();
    vi.advanceTimersByTime(1000);
    expect(interrupt).not.toHaveBeenCalled();
  });
});
