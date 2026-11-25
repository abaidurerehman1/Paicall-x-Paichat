/**
 * PRO-04: how a connector talks to its provider. Every request is metered (the source's rate limits and the
 * workspace's credits, see metering.ts), times out, waits and retries when the provider says "too many requests"
 * (honouring Retry-After), retries a server error once, and turns provider errors into readable messages.
 */
import type { ProspectCriteria } from "@shared/prospecting";
import { ProspectPolicyError, type Source } from "../policy";
import type { CaptureInput } from "../records";
import type { Meter } from "../metering";

export class ProviderError extends ProspectPolicyError {
  constructor(source: string, status: number, detail: string) {
    super(502, "provider_error", status === 401 || status === 403
      ? `${source} refused the API key (${status}). Check the key in Admin → Prospecting.`
      : status === 429 ? `${source} is limiting requests (429); the search stopped and can be run again later.`
      : `${source} answered ${status || "with an error"}${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }
}

export interface ConnectorContext {
  userId: string;
  source: Source;
  apiKey: string | null;
  config: Record<string, any>;
  criteria: ProspectCriteria;
  limit: number;
  meter: Meter;
  /** A metered request to the provider. */
  request(url: string, init?: RequestOptions): Promise<Response>;
}

/**
 * `billed: false` — a call the provider doesn't charge for (checking a run's status, reading its results): it counts
 * for the source's rate limits but costs no credits.
 */
export type RequestOptions = RequestInit & { timeoutMs?: number; billed?: boolean };

export interface Connector {
  key: string;
  label: string;
  /** Whether the platform has what the connector needs (an API key, a feed URL). */
  configured(source: Source, apiKey: string | null): boolean;
  /** Pages of prospects for the criteria. */
  search?(ctx: ConnectorContext): AsyncGenerator<CaptureInput[]>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function meteredRequest(source: Source, meter: Meter) {
  return async function request(url: string, init: RequestOptions = {}): Promise<Response> {
    const { timeoutMs, billed, ...fetchInit } = init;
    let serverRetry = false;
    for (let attempt = 0; ; attempt++) {
      await meter.beforeCall();
      if (billed === false) meter.notBilled();
      let res: Response;
      try {
        res = await fetch(url, { ...fetchInit, signal: AbortSignal.timeout(timeoutMs ?? 20_000) });
      } catch (e: any) {
        if (!serverRetry) { serverRetry = true; await sleep(1500); continue; }
        throw new ProviderError(source.name, 0, e?.name === "TimeoutError" ? "no answer in time" : String(e?.message ?? e));
      }
      if (res.status === 429 && attempt < 2) {
        const after = Number(res.headers.get("retry-after"));
        const wait = Number.isFinite(after) && after > 0 ? after * 1000 : 2000 * (attempt + 1);
        if (wait <= 30_000) { if (billed !== false) meter.notBilled(); await res.body?.cancel().catch(() => {}); await sleep(wait); continue; }
      }
      if (res.status >= 500 && !serverRetry) { serverRetry = true; await res.body?.cancel().catch(() => {}); await sleep(1500); continue; }
      return res;
    }
  };
}

export async function failOn(res: Response, sourceName: string, okStatuses: number[] = []) {
  if (res.ok || okStatuses.includes(res.status)) return;
  let detail = "";
  try {
    const t = await res.text();
    try { const j = JSON.parse(t); detail = j?.error?.message ?? j?.errors?.[0]?.details ?? j?.errors?.[0]?.error ?? j?.message ?? t; } catch { detail = t; }
  } catch { /* no body */ }
  throw new ProviderError(sourceName, res.status, String(detail).replace(/\s+/g, " "));
}

export const baseUrl = (env: string, fallback: string) => (process.env[env]?.trim() || fallback).replace(/\/+$/, "");
