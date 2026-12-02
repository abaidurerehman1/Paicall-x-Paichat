/**
 * When the caller really interrupts the agent.
 *
 * The voice activity detector reports "speech started" for any sound on the line: a word, but also a cough, a click,
 * background noise or the line's own echo. Treating each of those as an interruption stopped the agent and threw
 * away the rest of its sentence (Twilio's queued audio is cleared), so callers heard it fall silent mid-sentence.
 * A sound now counts as an interruption only once it has lasted `confirmMs`; one that stops sooner is ignored and
 * the agent carries on.
 */
export const DEFAULT_BARGE_IN_CONFIRM_MS = 500;

export class BargeInGate {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly confirmMs: number, private readonly onInterrupt: () => void) {}

  /** The caller started making sound: it interrupts if it is still going after `confirmMs`. */
  speechStarted(): void {
    this.cancel();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.onInterrupt();
    }, this.confirmMs);
  }

  /** The sound ended. True when it was too short to count as an interruption (and so was ignored). */
  speechStopped(): boolean {
    if (!this.timer) return false;
    this.cancel();
    return true;
  }

  /** Forget a pending interruption (the call is ending). */
  cancel(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
