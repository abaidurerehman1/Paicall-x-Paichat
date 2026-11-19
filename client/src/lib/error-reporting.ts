/**
 * PLT-13: sends browser errors to Admin → Monitoring (POST /api/monitoring/client-errors).
 *
 * Covers uncaught errors, unhandled promise rejections and React render errors (AppErrorBoundary).
 * The signed-in user is attached through the normal Authorization header. The same message is sent
 * at most once per page load and at most MAX_PER_PAGE reports in total, so a loop cannot flood the
 * server; reporting never throws and never shows anything to the user.
 */
import { AuthStorage } from "./auth-storage";

declare const __APP_RELEASE__: string;

const ENDPOINT = "/api/monitoring/client-errors";
const MAX_PER_PAGE = 10;
const sent = new Set<string>();

// Errors that say nothing about our code: browser extensions, cross-origin scripts, resize loops.
const IGNORED = [/^Script error\.?$/i, /ResizeObserver loop/i, /chrome-extension:|moz-extension:/i];

export interface ClientErrorReport {
  message: string;
  stack?: string | null;
  kind: "error" | "unhandledrejection" | "react";
  componentStack?: string | null;
}

export function reportClientError(report: ClientErrorReport): void {
  try {
    const message = (report.message || "Unknown error").slice(0, 1000);
    if (IGNORED.some((re) => re.test(message) || re.test(report.stack ?? ""))) return;
    if (sent.has(message) || sent.size >= MAX_PER_PAGE) return;
    sent.add(message);

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const auth = AuthStorage.getAuthHeader();
    if (auth) headers.Authorization = auth;
    const release = typeof __APP_RELEASE__ === "string" ? __APP_RELEASE__ : null;
    void fetch(ENDPOINT, {
      method: "POST",
      headers,
      keepalive: true, // still delivered when the error happens while leaving the page
      body: JSON.stringify({
        message,
        stack: report.stack?.slice(0, 8000) ?? null,
        url: window.location.href.slice(0, 500),
        release,
        kind: report.kind,
        componentStack: report.componentStack?.slice(0, 4000) ?? null,
      }),
    }).catch(() => undefined);
  } catch {
    // reporting must never cause an error of its own
  }
}

let installed = false;

export function installGlobalErrorReporting(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => {
    const err = event.error as Error | undefined;
    reportClientError({ kind: "error", message: err?.message || event.message, stack: err?.stack });
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason as unknown;
    const err = reason instanceof Error ? reason : null;
    reportClientError({ kind: "unhandledrejection", message: err?.message || String(reason), stack: err?.stack });
  });
}
