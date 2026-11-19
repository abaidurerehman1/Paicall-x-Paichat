import { EventEmitter } from "events";
import { beforeEach, describe, expect, it, vi } from "vitest";

// An in-memory stand-in for the tables the monitoring code writes to.
const db = vi.hoisted(() => ({
  errors: [] as unknown[][],
  alerts: [] as Array<{ id: string; rule: string; status: string; message: string }>,
  notifications: [] as unknown[][],
  admins: [{ id: "admin-1", email: "admin@example.com" }],
}));
const mail = vi.hoisted(() => ({ sent: [] as Array<{ to: string; subject: string }> }));

vi.mock("../db", () => ({
  db: {},
  pool: {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes("INSERT INTO monitoring_error_events")) { db.errors.push(params); return { rows: [], rowCount: 1 }; }
      if (sql.includes("FROM users WHERE role = 'admin'")) return { rows: db.admins, rowCount: db.admins.length };
      if (sql.includes("SELECT id, rule FROM monitoring_alerts")) return { rows: db.alerts.filter((a) => a.status === "firing"), rowCount: 0 };
      if (sql.includes("INSERT INTO monitoring_alerts")) {
        if (db.alerts.some((a) => a.rule === params[0] && a.status === "firing")) return { rows: [], rowCount: 0 };
        const row = { id: `a${db.alerts.length + 1}`, rule: String(params[0]), status: "firing", message: String(params[1]) };
        db.alerts.push(row);
        return { rows: [{ id: row.id }], rowCount: 1 };
      }
      if (sql.includes("UPDATE monitoring_alerts SET status = 'resolved'")) {
        const row = db.alerts.find((a) => a.id === params[0] && a.status === "firing");
        if (row) row.status = "resolved";
        return { rows: [], rowCount: row ? 1 : 0 };
      }
      if (sql.includes("INSERT INTO notifications")) { db.notifications.push(params); return { rows: [], rowCount: 1 }; }
      throw new Error(`unexpected SQL in test: ${sql.slice(0, 60)}`);
    }),
  },
}));
vi.mock("../storage", () => ({
  storage: { getGlobalSetting: vi.fn(async () => undefined), updateGlobalSetting: vi.fn(async () => undefined) },
}));
vi.mock("../services/email-service", () => ({
  emailService: { sendEmail: vi.fn(async (to: string, subject: string) => { mail.sent.push({ to, subject }); return { success: true }; }) },
}));

import { errorCaptureMiddleware, errorFingerprint, recordError } from "../observability/errors";
import { installProviderTiming, percentile, providerOf, recordProviderCall, takeProviderWindows } from "../observability/provider-latency";
import { evaluateAlerts, FIRE_AFTER, RULES, type RuleSettings } from "../observability/alerts";

beforeEach(() => {
  db.errors.length = 0;
  db.alerts.length = 0;
  db.notifications.length = 0;
  mail.sent.length = 0;
  takeProviderWindows();
});

describe("error grouping", () => {
  it("puts the same error with different ids and numbers in one group", () => {
    const a = errorFingerprint("server", 'Contact 7f3c2a10-1111-4222-8333-944445555666 not found in "list A" after 3 tries');
    const b = errorFingerprint("server", 'Contact 0a0b0c0d-1111-4222-8333-944445555666 not found in "list B" after 12 tries');
    expect(a).toBe(b);
  });

  it("separates different messages, sources and code locations", () => {
    const stackA = "Error: x\n    at saveContact (/app/server/crm.ts:10:5)";
    const stackB = "Error: x\n    at sendInvoice (/app/server/finance.ts:88:2)";
    expect(errorFingerprint("server", "x", stackA)).not.toBe(errorFingerprint("server", "x", stackB));
    expect(errorFingerprint("server", "x")).not.toBe(errorFingerprint("client", "x"));
    expect(errorFingerprint("server", "timeout")).not.toBe(errorFingerprint("server", "not found"));
  });

  it("ignores line numbers, so a redeploy does not split a group", () => {
    expect(errorFingerprint("server", "x", "Error: x\n    at f (/app/a.ts:10:5)"))
      .toBe(errorFingerprint("server", "x", "Error: x\n    at f (/app/a.ts:14:9)"));
  });
});

describe("recording errors", () => {
  it("caps a flood of the same error at 20 per minute", async () => {
    for (let i = 0; i < 50; i++) await recordError({ source: "server", message: "flood test" });
    expect(db.errors.length).toBe(20);
  });

  it("records a 5xx answer with route, user and correlation id, also when the route replied itself", async () => {
    const req: any = Object.assign(new EventEmitter(), {
      method: "POST", baseUrl: "/api/contacts", path: "/import", route: { path: "/import" },
      userId: "user-9", correlationId: "corr-1", get: () => "test-agent",
    });
    const res: any = Object.assign(new EventEmitter(), { statusCode: 200, locals: {}, json: vi.fn(function (this: any) { return this; }) });
    errorCaptureMiddleware()(req, res, () => undefined);
    res.statusCode = 500;
    res.json({ error: "Import failed: column missing" });
    res.emit("finish");
    await new Promise((r) => setTimeout(r, 0));
    expect(db.errors).toHaveLength(1);
    const [source, , message, , route, method, status, userId, correlationId] = db.errors[0] as unknown[];
    expect({ source, message, route, method, status, userId, correlationId }).toEqual({
      source: "server", message: "Import failed: column missing", route: "/api/contacts/import", method: "POST",
      status: 500, userId: "user-9", correlationId: "corr-1",
    });
  });

  it("does not record 4xx answers", async () => {
    const req: any = Object.assign(new EventEmitter(), { method: "GET", baseUrl: "", path: "/x", get: () => "" });
    const res: any = Object.assign(new EventEmitter(), { statusCode: 404, locals: {}, json: vi.fn() });
    errorCaptureMiddleware()(req, res, () => undefined);
    res.emit("finish");
    await new Promise((r) => setTimeout(r, 0));
    expect(db.errors).toHaveLength(0);
  });
});

describe("provider timing", () => {
  it("recognises provider hosts and ignores everything else", () => {
    expect(providerOf("https://api.openai.com/v1/chat/completions")).toBe("openai");
    expect(providerOf("https://api.elevenlabs.io/v1/voices")).toBe("elevenlabs");
    expect(providerOf("https://api.twilio.com/2010-04-01/Accounts")).toBe("twilio");
    expect(providerOf("https://graph.facebook.com/v21.0/me")).toBe("meta");
    expect(providerOf("https://example.com/openai.com")).toBeNull();
    expect(providerOf("not a url")).toBeNull();
  });

  it("computes percentiles", () => {
    expect(percentile([], 95)).toBeNull();
    expect(percentile([100, 200, 300, 400, 5000], 95)).toBe(5000);
    expect(percentile([10, 20, 30, 40], 50)).toBe(20);
  });

  it("times provider calls through fetch without changing the response, and counts failures", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: any) => new Response("ok", { status: String(input).includes("fail") ? 503 : 200 })) as any;
    try {
      installProviderTiming();
      const res = await fetch("https://api.openai.com/v1/models");
      expect(await res.text()).toBe("ok");
      await fetch("https://api.openai.com/fail");
      await fetch("https://example.com/not-a-provider");
      const w = takeProviderWindows().get("openai")!;
      expect(w.requests).toBe(2);
      expect(w.failures).toBe(1);
      expect(takeProviderWindows().size).toBe(0); // the window was reset
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("alert rules", () => {
  const rule = (id: string) => RULES.find((r) => r.id === id)!;
  const on = (r: ReturnType<typeof rule>, extra: Partial<RuleSettings> = {}) => ({ ...r.defaults, ...extra });

  it("call failures need both the rate and enough calls", () => {
    const r = rule("call_failures");
    expect(r.evaluate({ "calls.failure_rate_15m": 50, "calls.finished_15m": 20, "calls.failed_15m": 10 }, on(r))!.firing).toBe(true);
    expect(r.evaluate({ "calls.failure_rate_15m": 50, "calls.finished_15m": 4, "calls.failed_15m": 2 }, on(r))!.firing).toBe(false);
    expect(r.evaluate({ "calls.failure_rate_15m": 10, "calls.finished_15m": 100, "calls.failed_15m": 10 }, on(r))!.firing).toBe(false);
    expect(r.evaluate({}, on(r))).toBeNull(); // metrics missing this minute: no decision
  });

  it("queue stuck fires on overdue work or an old pending campaign call", () => {
    const r = rule("queue_stuck");
    const base = { "queue.automations_overdue": 0, "queue.notifications_overdue": 0, "queue.campaign_jobs_oldest_s": 0, "queue.campaign_jobs_pending": 0 };
    expect(r.evaluate(base, on(r))!.firing).toBe(false);
    expect(r.evaluate({ ...base, "queue.automations_overdue": 60 }, on(r))!.firing).toBe(true);
    expect(r.evaluate({ ...base, "queue.campaign_jobs_oldest_s": 900, "queue.campaign_jobs_pending": 3 }, on(r))!.firing).toBe(true);
  });

  it("provider degraded fires on slow p95 or a high failure share, naming the provider", () => {
    const r = rule("provider_degraded");
    const slow = r.evaluate({ "provider.openai.requests_1m": 5, "provider.openai.failures_1m": 0, "provider.openai.p95_ms": 25_000 }, on(r))!;
    expect(slow.firing).toBe(true);
    expect(slow.detail).toContain("openai");
    expect(r.evaluate({ "provider.twilio.requests_1m": 20, "provider.twilio.failures_1m": 10, "provider.twilio.p95_ms": 300 }, on(r))!.firing).toBe(true);
    expect(r.evaluate({ "provider.twilio.requests_1m": 5, "provider.twilio.failures_1m": 5, "provider.twilio.p95_ms": 300 }, on(r))!.firing).toBe(false);
    expect(r.evaluate({}, on(r))!.firing).toBe(false);
  });

  it("a rule switched off in the settings never fires", async () => {
    const { storage } = await import("../storage");
    vi.mocked(storage.getGlobalSetting).mockResolvedValue({ value: { error_spike: { enabled: false } } } as any);
    try {
      for (let i = 0; i < 3; i++) await evaluateAlerts({ "errors.server_5m": 500 });
      expect(db.alerts).toHaveLength(0);
      expect(mail.sent).toHaveLength(0);
    } finally {
      vi.mocked(storage.getGlobalSetting).mockResolvedValue(undefined);
    }
  });
});

describe("alert lifecycle", () => {
  const spike = { "errors.server_5m": 100 };
  const calm = { "errors.server_5m": 0 };

  it(`fires after ${FIRE_AFTER} bad minutes, notifies once, then resolves once`, async () => {
    await evaluateAlerts(spike);
    expect(db.alerts).toHaveLength(0); // one bad minute is not enough
    await evaluateAlerts(spike);
    expect(db.alerts.filter((a) => a.rule === "error_spike" && a.status === "firing")).toHaveLength(1);
    expect(mail.sent.map((m) => m.subject)).toEqual(["Alert: Server error spike"]);
    expect(db.notifications).toHaveLength(1);

    await evaluateAlerts(spike); // still bad: no repeat
    expect(mail.sent).toHaveLength(1);

    await evaluateAlerts(calm);
    expect(db.alerts[0].status).toBe("resolved");
    expect(mail.sent.map((m) => m.subject)).toEqual(["Alert: Server error spike", "Resolved: Server error spike"]);
    await evaluateAlerts(calm);
    expect(mail.sent).toHaveLength(2);
  });

  it("a single bad minute between good ones does not alert", async () => {
    await evaluateAlerts(spike);
    await evaluateAlerts(calm);
    await evaluateAlerts(spike);
    expect(db.alerts).toHaveLength(0);
    expect(mail.sent).toHaveLength(0);
  });
});

it("recordProviderCall keeps working after many samples", () => {
  for (let i = 0; i < 3000; i++) recordProviderCall("openai", i, false);
  const w = takeProviderWindows().get("openai")!;
  expect(w.requests).toBe(3000);
  expect(w.durationsMs.length).toBe(2000);
});
