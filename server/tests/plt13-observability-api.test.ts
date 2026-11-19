import express from "express";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Database: pool.query (writes) and utcQuery (reads) are recorded and answered per SQL text.
const q = vi.hoisted(() => ({
  writes: [] as Array<{ sql: string; params: unknown[] }>,
  reads: new Map<RegExp, () => unknown[]>(),
  failReads: new Set<string>(),
}));
vi.mock("../db", () => ({
  db: {},
  pool: {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      q.writes.push({ sql, params });
      if (sql.includes("SELECT id, rule FROM monitoring_alerts")) return { rows: [], rowCount: 0 };
      if (sql.includes("FROM users WHERE role = 'admin'")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 0 };
    }),
  },
}));
vi.mock("../utils/utc-query", () => ({
  utcQuery: vi.fn(async (_db: unknown, sql: string) => {
    for (const key of q.failReads) if (sql.includes(key)) throw new Error("relation does not exist");
    for (const [re, rows] of q.reads) if (re.test(sql)) return { rows: rows(), rowCount: 1 };
    return { rows: [], rowCount: 0 };
  }),
}));
vi.mock("../storage", () => ({
  storage: { getGlobalSetting: vi.fn(async () => undefined), updateGlobalSetting: vi.fn(async () => undefined) },
}));
vi.mock("../services/email-service", () => ({ emailService: { sendEmail: vi.fn(async () => ({ success: true })) } }));
vi.mock("../middleware/auth", () => ({
  verifyAccessToken: (token: string) => (token === "good-token" ? { userId: "user-1", role: "user" } : null),
}));
// Admin access: a request with header x-test-admin passes, others get 403.
vi.mock("../middleware/admin-auth", () => ({
  checkAdminOrTeamMember: (req: any, res: any, next: any) => (req.get("x-test-admin") ? next() : res.status(403).json({ error: "Admin access required" })),
  requireAdminPermission: () => (_req: any, _res: any, next: any) => next(),
}));

import { createAdminMonitoringRoutes, createMonitoringRoutes } from "../observability/routes";
import { collectMetrics, storeMetrics } from "../observability/metrics";
import { applyRetention, runMonitoringOnce } from "../observability/service";
import { recordProviderCall, takeProviderWindows } from "../observability/provider-latency";

let base = "";
let server: ReturnType<express.Express["listen"]>;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(createMonitoringRoutes());
  app.use("/api/admin/monitoring", createAdminMonitoringRoutes());
  await new Promise<void>((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  q.writes.length = 0;
  q.reads.clear();
  q.failReads.clear();
  takeProviderWindows();
});

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const admin = { "x-test-admin": "1" };
const errorInserts = () => q.writes.filter((w) => w.sql.includes("INSERT INTO monitoring_error_events"));

describe("POST /api/monitoring/client-errors", () => {
  it("stores a browser error with the signed-in user, page and release", async () => {
    const res = await post("/api/monitoring/client-errors",
      { message: "TypeError: x is undefined", stack: "at App (app.js:1:2)", url: "https://app.example.com/app", release: "5.3.5", kind: "react", componentStack: "in Dashboard" },
      { Authorization: "Bearer good-token" });
    expect(res.status).toBe(202);
    const [params] = errorInserts().map((w) => w.params);
    expect(params[0]).toBe("client");
    expect(params[2]).toBe("TypeError: x is undefined");
    expect(params[4]).toBe("https://app.example.com/app");
    expect(params[7]).toBe("user-1");
    expect(params[9]).toBe("5.3.5");
    expect(JSON.parse(String(params[11]))).toEqual({ kind: "react", componentStack: "in Dashboard" });
  });

  it("stores errors from signed-out visitors without a user", async () => {
    expect((await post("/api/monitoring/client-errors", { message: "signed-out error" }, { Authorization: "Bearer bad" })).status).toBe(202);
    expect(errorInserts()[0].params[7]).toBeNull();
  });

  it("refuses empty or oversized reports", async () => {
    expect((await post("/api/monitoring/client-errors", { message: "" })).status).toBe(400);
    expect((await post("/api/monitoring/client-errors", { message: "x".repeat(1001) })).status).toBe(400);
    expect((await post("/api/monitoring/client-errors", { message: "ok", kind: "weird" })).status).toBe(400);
    expect(errorInserts()).toHaveLength(0);
  });

  it("limits a flood from one address", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 40; i++) statuses.push((await post("/api/monitoring/client-errors", { message: `flood ${i}` })).status);
    expect(statuses).toContain(429);
  });
});

describe("admin monitoring API", () => {
  it("is closed to non-admins", async () => {
    expect((await fetch(`${base}/api/admin/monitoring/overview`)).status).toBe(403);
  });

  it("returns the latest value and series of each metric, and firing alerts", async () => {
    q.reads.set(/FROM monitoring_metric_samples/, () => [
      { name: "calls.failure_rate_15m", sampled_at: new Date("2026-11-19T10:00:00Z"), value: 5 },
      { name: "calls.failure_rate_15m", sampled_at: new Date("2026-11-19T10:01:00Z"), value: 40 },
    ]);
    q.reads.set(/WHERE status = 'firing' ORDER BY/, () => [{ rule: "call_failures", message: "8 of 20 calls failed", started_at: new Date() }]);
    const body = await (await fetch(`${base}/api/admin/monitoring/overview`, { headers: admin })).json();
    expect(body.data.latest["calls.failure_rate_15m"].v).toBe(40);
    expect(body.data.series["calls.failure_rate_15m"]).toHaveLength(2);
    expect(body.data.firing[0].rule).toBe("call_failures");
    expect(typeof body.data.release).toBe("string");
  });

  it("lists error groups and the events of one group", async () => {
    q.reads.set(/GROUP BY fingerprint, source/, () => [{ fingerprint: "abc", source: "server", message: "boom", count: 3, users: 1 }]);
    q.reads.set(/WHERE fingerprint = \$1/, () => [{ id: "e1", message: "boom", stack: "at x" }]);
    const groups = await (await fetch(`${base}/api/admin/monitoring/errors?source=server&days=99`, { headers: admin })).json();
    expect(groups.data[0]).toMatchObject({ fingerprint: "abc", count: 3 });
    const events = await (await fetch(`${base}/api/admin/monitoring/errors/abc`, { headers: admin })).json();
    expect(events.data[0].stack).toBe("at x");
  });

  it("shows every rule with its settings and saves valid changes only", async () => {
    const rules = await (await fetch(`${base}/api/admin/monitoring/alerts`, { headers: admin })).json();
    expect(rules.data.rules.map((r: { id: string }) => r.id)).toEqual(
      ["call_failures", "queue_stuck", "error_spike", "message_failures", "provider_degraded", "webhook_failures"]);
    const put = (body: unknown) => fetch(`${base}/api/admin/monitoring/alerts/rules`,
      { method: "PUT", headers: { "Content-Type": "application/json", ...admin }, body: JSON.stringify(body) });
    const ok = await put({ error_spike: { threshold: 40, enabled: false } });
    expect(ok.status).toBe(200);
    expect((await ok.json()).data.error_spike).toMatchObject({ threshold: 40, enabled: false });
    expect((await put({ nope: { threshold: 1 } })).status).toBe(400);
    expect((await put({ error_spike: { threshold: -1 } })).status).toBe(400);
    expect((await put({ error_spike: { colour: "red" } })).status).toBe(400);
  });
});

describe("metrics collection", () => {
  it("turns counts into failure rates and adds provider timings", async () => {
    q.reads.set(/FROM calls WHERE/, () => [{ finished_15m: "20", failed_15m: "5" }]);
    q.reads.set(/FROM conversation_messages/, () => [{ outbound_15m: "0", failed_15m: "0" }]);
    q.reads.set(/FROM webhook_logs/, () => [{ total_15m: "4", failed_15m: "1" }]);
    recordProviderCall("openai", 1200, false);
    recordProviderCall("openai", 3000, true);
    const { values, failedGroups } = await collectMetrics();
    expect(failedGroups).toEqual([]);
    expect(values["calls.failure_rate_15m"]).toBe(25);
    expect(values["messages.failure_rate_15m"]).toBe(0); // no messages: 0, not NaN
    expect(values["webhooks.failure_rate_15m"]).toBe(25);
    expect(values["provider.openai.requests_1m"]).toBe(2);
    expect(values["provider.openai.failures_1m"]).toBe(1);
    expect(values["provider.openai.p95_ms"]).toBe(3000);
  });

  it("keeps the other metrics when one group fails", async () => {
    q.reads.set(/FROM monitoring_error_events WHERE created_at/, () => [{ server_5m: "0", client_5m: "0" }]);
    q.failReads.add("FROM webhook_logs");
    const { values, failedGroups } = await collectMetrics();
    expect(failedGroups).toEqual(["webhooks"]);
    expect(values["webhooks.failed_15m"]).toBeUndefined();
    expect(values["errors.server_5m"]).toBe(0);
  });

  it("stores all values in one insert, and nothing when empty", async () => {
    await storeMetrics({});
    expect(q.writes).toHaveLength(0);
    await storeMetrics({ "a.b": 1, "c.d": 2.5 });
    expect(q.writes).toHaveLength(1);
    expect(q.writes[0].params).toEqual([["a.b", "c.d"], [1, 2.5]]);
  });
});

describe("monitoring job", () => {
  // A quiet system: every metric query answers with zero counts.
  beforeEach(() => {
    q.reads.set(/FROM calls WHERE/, () => [{ finished_15m: "0", failed_15m: "0" }]);
    q.reads.set(/FROM monitoring_error_events WHERE created_at/, () => [{ server_5m: "0", client_5m: "0" }]);
  });

  it("collects, stores, evaluates and applies retention", async () => {
    await runMonitoringOnce();
    expect(q.writes.some((w) => w.sql.includes("INSERT INTO monitoring_metric_samples"))).toBe(true);
    expect(q.writes.some((w) => w.sql.includes("SELECT id, rule FROM monitoring_alerts"))).toBe(true);
    expect(q.writes.some((w) => w.sql.includes("DELETE FROM monitoring_error_events"))).toBe(true);
  });

  it("does not run two minutes at once", async () => {
    await Promise.all([runMonitoringOnce(), runMonitoringOnce()]);
    expect(q.writes.filter((w) => w.sql.includes("INSERT INTO monitoring_metric_samples"))).toHaveLength(1);
  });

  it("retention keeps errors 30 days, samples 14 days and resolved alerts 180 days", async () => {
    await applyRetention();
    const sql = q.writes.map((w) => w.sql).join("\n");
    expect(sql).toContain("monitoring_error_events WHERE created_at < now() - interval '30 days'");
    expect(sql).toContain("monitoring_metric_samples WHERE sampled_at < now() - interval '14 days'");
    expect(sql).toContain("status = 'resolved' AND resolved_at < now() - interval '180 days'");
  });
});
