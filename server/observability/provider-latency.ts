/**
 * PLT-13: latency and failures of calls to AI and telephony providers, measured in one place.
 *
 * `installProviderTiming()` wraps the global fetch once. For requests to a known provider host it
 * records the time until the response headers arrive (so streamed answers count their time to
 * first byte) and whether the call failed (network error or 5xx/429). The response itself is
 * returned untouched. The metrics job reads and resets the counters every minute.
 */

const PROVIDERS: Array<{ name: string; hosts: RegExp }> = [
  { name: "openai", hosts: /(^|\.)openai\.com$/ },
  { name: "elevenlabs", hosts: /(^|\.)elevenlabs\.io$/ },
  { name: "twilio", hosts: /(^|\.)twilio\.com$/ },
  { name: "plivo", hosts: /(^|\.)plivo\.com$/ },
  { name: "meta", hosts: /(^|\.)(facebook|instagram)\.com$/ },
  { name: "resend", hosts: /(^|\.)resend\.com$/ },
];

export interface ProviderWindow {
  requests: number;
  failures: number;
  durationsMs: number[];
}

const MAX_SAMPLES_PER_WINDOW = 2000;
let windows = new Map<string, ProviderWindow>();
let installed = false;

export function providerOf(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  // A custom OPENAI_API_URL (proxy / gateway) still counts as OpenAI.
  const custom = process.env.OPENAI_API_URL;
  if (custom) {
    try {
      if (new URL(custom).hostname.toLowerCase() === host) return "openai";
    } catch {
      // malformed OPENAI_API_URL: ignore
    }
  }
  return PROVIDERS.find((p) => p.hosts.test(host))?.name ?? null;
}

export function recordProviderCall(provider: string, durationMs: number, failed: boolean): void {
  let w = windows.get(provider);
  if (!w) windows.set(provider, (w = { requests: 0, failures: 0, durationsMs: [] }));
  w.requests += 1;
  if (failed) w.failures += 1;
  if (w.durationsMs.length < MAX_SAMPLES_PER_WINDOW) w.durationsMs.push(durationMs);
}

/** Returns the counters gathered since the last call and starts a new window. */
export function takeProviderWindows(): Map<string, ProviderWindow> {
  const done = windows;
  windows = new Map();
  return done;
}

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i];
}

function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return (input as Request).url;
}

export function installProviderTiming(): void {
  if (installed || typeof globalThis.fetch !== "function") return;
  installed = true;
  const original = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const provider = providerOf(urlOf(input));
    if (!provider) return original(input, init);
    const started = performance.now();
    try {
      const res = await original(input, init);
      recordProviderCall(provider, performance.now() - started, res.status >= 500 || res.status === 429);
      return res;
    } catch (err) {
      recordProviderCall(provider, performance.now() - started, true);
      throw err;
    }
  }) as typeof fetch;
}
