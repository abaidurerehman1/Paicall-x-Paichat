/**
 * PLT-13: error tracking (docs/PLT-13_OBSERVABILITY.md).
 *
 * Server errors (5xx responses, errors passed to Express, background-job failures reported through
 * `captureError`) and browser errors (POST /api/monitoring/client-errors) are stored in
 * monitoring_error_events with the user, the request's correlation id and the release. Events are
 * grouped by a fingerprint (source + normalised message + first stack frame). A flood of the same
 * error is capped per fingerprint per minute so one bad loop cannot fill the table.
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { NextFunction, Request, Response } from "express";
import { pool } from "../db";
import { getCurrentCorrelationId } from "../middleware/correlation-id";

export type ErrorSource = "server" | "client";

export interface ErrorReport {
  source: ErrorSource;
  message: string;
  stack?: string | null;
  route?: string | null;
  method?: string | null;
  status?: number | null;
  userId?: string | null;
  correlationId?: string | null;
  release?: string | null;
  userAgent?: string | null;
  context?: Record<string, unknown> | null;
}

const MAX_MESSAGE = 1000;
const MAX_STACK = 8000;
const MAX_PER_FINGERPRINT_PER_MINUTE = 20;

/** VERSION file + BUILD_NUMBER, e.g. "5.3.5+42" (or "5.3.5" without a build number). */
export const APP_RELEASE = (() => {
  let version = "unknown";
  try {
    version = fs.readFileSync(path.join(process.cwd(), "VERSION"), "utf8").trim() || version;
  } catch {
    // VERSION missing (unusual install): keep "unknown"
  }
  const build = process.env.BUILD_NUMBER?.trim();
  return build && build !== "dev" ? `${version}+${build}` : version;
})();

/** Same error, same group: numbers, ids and quoted values in the message don't split groups. */
export function errorFingerprint(source: ErrorSource, message: string, stack?: string | null): string {
  const normalised = message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "<id>")
    .replace(/"[^"]*"|'[^']*'/g, "<str>")
    .replace(/\d+/g, "<n>")
    .trim()
    .slice(0, 300);
  const firstFrame = (stack ?? "")
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.startsWith("at ") || /@\S+:\d+/.test(l))
    ?.replace(/:\d+:\d+\)?$/, "")
    .replace(/\?[^\s)]*/, "") ?? "";
  return crypto.createHash("sha1").update(`${source}|${normalised}|${firstFrame}`).digest("hex").slice(0, 16);
}

// fingerprint -> { minute, count }: in-memory flood guard (per process, reset every minute).
const recent = new Map<string, { minute: number; count: number }>();

function allowed(fingerprint: string): boolean {
  const minute = Math.floor(Date.now() / 60_000);
  const entry = recent.get(fingerprint);
  if (!entry || entry.minute !== minute) {
    if (recent.size > 5000) recent.clear();
    recent.set(fingerprint, { minute, count: 1 });
    return true;
  }
  entry.count += 1;
  return entry.count <= MAX_PER_FINGERPRINT_PER_MINUTE;
}

const clip = (s: string | null | undefined, n: number) => (s == null ? null : String(s).slice(0, n));

/** Stores one error. Never throws: monitoring must not break the code that reports into it. */
export async function recordError(report: ErrorReport): Promise<void> {
  try {
    const message = clip(report.message || "Unknown error", MAX_MESSAGE)!;
    const fingerprint = errorFingerprint(report.source, message, report.stack);
    if (!allowed(fingerprint)) return;
    await pool.query(
      `INSERT INTO monitoring_error_events
         (source, fingerprint, message, stack, route, method, status, user_id, correlation_id, release, user_agent, context)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        report.source, fingerprint, message, clip(report.stack, MAX_STACK), clip(report.route, 500), clip(report.method, 10),
        report.status ?? null, clip(report.userId, 100), clip(report.correlationId, 100),
        clip(report.release ?? APP_RELEASE, 100), clip(report.userAgent, 300),
        report.context ? JSON.stringify(report.context).slice(0, 4000) : null,
      ],
    );
  } catch (err) {
    console.error("[Monitoring] Could not record an error:", (err as Error)?.message);
  }
}

/** For code outside a request (jobs, webhooks): `captureError(err, { job: "finance-sync" })`. */
export function captureError(error: unknown, context?: Record<string, unknown>): void {
  const err = error instanceof Error ? error : new Error(String(error));
  void recordError({ source: "server", message: err.message, stack: err.stack, correlationId: getCurrentCorrelationId(), context });
}

const userIdOf = (req: Request): string | null => {
  const r = req as Request & { userId?: string; user?: { id?: string; userId?: string } };
  return r.userId ?? r.user?.id ?? r.user?.userId ?? null;
};

/**
 * Records every 5xx answer, also from routes that catch their own error and reply with
 * res.status(500).json(...): the JSON body's error text and the Error passed to the error
 * handler (res.locals.monitoringError) are used when present. Mount early, before the routes.
 */
export function errorCaptureMiddleware() {
  return (req: Request, res: Response, next: NextFunction) => {
    const json = res.json.bind(res);
    res.json = (body?: unknown) => {
      if (res.statusCode >= 500 && body && typeof body === "object") {
        const b = body as { error?: unknown; message?: unknown };
        res.locals.monitoringBodyMessage = typeof b.error === "string" ? b.error : typeof b.message === "string" ? b.message : undefined;
      }
      return json(body);
    };
    res.on("finish", () => {
      if (res.statusCode < 500) return;
      const err = res.locals.monitoringError as Error | undefined;
      const generic = `HTTP ${res.statusCode} ${req.method} ${req.baseUrl}${req.route?.path ?? req.path}`;
      void recordError({
        source: "server",
        message: err?.message || res.locals.monitoringBodyMessage || generic,
        stack: err?.stack,
        route: `${req.baseUrl}${req.route?.path ?? req.path}`,
        method: req.method,
        status: res.statusCode,
        userId: userIdOf(req),
        correlationId: (req as Request & { correlationId?: string }).correlationId ?? getCurrentCorrelationId(),
        userAgent: req.get("user-agent") ?? null,
      });
    });
    next();
  };
}
