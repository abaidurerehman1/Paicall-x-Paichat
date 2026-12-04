/**
 * A time limit for one sync run. A run that hangs (a site that never finishes loading, a network that drops without an
 * error) would otherwise never end: later runs of the same connection wait behind it, and nothing tells the owner. Past
 * the limit the run's signal is aborted, so work that listens to it (a browser session closes its pages) stops, and the
 * run fails with SyncTimeoutError, which the framework logs and retries (never marking the connection broken).
 */
import { TemporarySyncError } from "./types";

/** The run took longer than its limit and was stopped. A slow site or server, not a broken connection. */
export class SyncTimeoutError extends TemporarySyncError {}

/** Default limit for one run, in minutes; a provider can set its own (IntegrationProvider.syncTimeoutMinutes). */
export const DEFAULT_SYNC_TIMEOUT_MINUTES = 15;

/** Whole minutes, or seconds below one minute, for messages. */
function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  return minutes >= 1 ? `${minutes} minute${minutes === 1 ? "" : "s"}` : `${Math.max(1, Math.round(ms / 1000))} seconds`;
}

/**
 * Runs work(signal) and settles with it, or rejects with SyncTimeoutError after limitMs and aborts the signal. The
 * work's own later result or failure is then ignored.
 */
export async function withTimeLimit<T>(name: string, limitMs: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new SyncTimeoutError(`The ${name} sync took longer than ${duration(limitMs)} and was stopped. The site or this server is slow right now; it will be retried.`));
      controller.abort();
    }, limitMs);
    timer.unref?.();
  });
  const running = work(controller.signal);
  running.catch(() => {}); // a failure after the limit has nobody waiting for it
  try {
    return await Promise.race([running, expired]);
  } finally {
    clearTimeout(timer);
  }
}
