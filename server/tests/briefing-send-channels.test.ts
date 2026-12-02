import express from "express";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// "Send now" on /app/briefing: each chosen channel says what happened to it (and why not), never a combined error.
const s = vi.hoisted(() => ({
  schedule: {} as Record<string, unknown>,
  notifications: {} as Record<string, unknown>,
  owner: { email: "owner@example.com", approval_whatsapp: "+971500000001" } as { email: string | null; approval_whatsapp: string | null },
  email: { success: true } as { success: boolean; error?: string },
  wa: null as null | { sendText: (...a: any[]) => Promise<unknown>; sendTemplate: (...a: any[]) => Promise<unknown> },
}));

vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } }));
vi.mock("../utils/utc-query", () => ({
  utcQuery: vi.fn(async (_db: unknown, sql: string) => {
    if (sql.includes("SELECT briefing_settings")) return { rows: [{ briefing_settings: s.schedule }] };
    if (sql.includes("SELECT notification_settings")) return { rows: [{ notification_settings: s.notifications }] };
    if (sql.includes("FROM users u")) return { rows: [s.owner] };
    return { rows: [], rowCount: 0 };
  }),
}));
vi.mock("../dashboard/briefing", () => ({ briefing: vi.fn(async () => ({ date: "2026-12-02" })), campaignPerformance: vi.fn(), DATE: /^\d{4}-\d{2}-\d{2}$/ }));
vi.mock("../dashboard/briefing-email", () => ({ briefingEmail: () => ({ html: "<p>Briefing</p>", text: "Your briefing" }) }));
vi.mock("../dashboard/attention", () => ({ attentionList: vi.fn() }));
vi.mock("../dashboard/widgets", () => ({ getLayout: vi.fn(), resetLayout: vi.fn(), saveLayout: vi.fn(), widgetData: vi.fn() }));
vi.mock("../services/email-service", () => ({ emailService: { sendEmail: vi.fn(async () => s.email) } }));
vi.mock("../services/email-layout", () => ({
  getEmailBrand: vi.fn(async () => ({})), renderEmail: vi.fn(), button: vi.fn(), heading: vi.fn(), html: vi.fn(), link: vi.fn(),
  multiline: vi.fn(), paragraph: vi.fn(), section: vi.fn(),
}));
vi.mock("../services/workspace", () => ({ getOrCreateWorkspace: vi.fn(), getWorkspaceSettings: vi.fn(async () => ({ timezone: "UTC" })) }));
vi.mock("../utils/plugin-import", () => ({ importPlugin: vi.fn(async () => ({ metaWhatsAppService: s.wa, WINDOW_CLOSED_CODE: 131047 })) }));
vi.mock("../utils/domain", () => ({ getDomain: () => "https://app.test" }));
vi.mock("../staff/settings", () => ({ getDispatchSettings: vi.fn() }));
vi.mock("../staff/push", () => ({ vapidPublicKey: vi.fn(), pushToAccount: vi.fn(), pushToPerson: vi.fn() }));

import { createBriefingRoutes } from "../dashboard/routes";
import { sendBriefing } from "../dashboard/jobs";
import { emailService } from "../services/email-service";

const both = { enabled: false, time: "08:00", days: [0, 1, 2, 3, 4, 5, 6], channels: { email: true, whatsapp: true } };
const windowClosed = () => Object.assign(new Error("More than 24 hours since this contact last wrote"), { code: 131047 });

let base = "";
let server: ReturnType<express.Express["listen"]>;
beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { (req as any).userId = "user-1"; next(); });
  app.use("/api/briefing", createBriefingRoutes());
  await new Promise<void>((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  s.schedule = both;
  s.notifications = {};
  s.owner = { email: "owner@example.com", approval_whatsapp: "+971500000001" };
  s.email = { success: true };
  s.wa = { sendText: vi.fn(async () => ({ messageId: "m1" })), sendTemplate: vi.fn(async () => ({ messageId: "m2" })) };
  vi.mocked(emailService.sendEmail).mockClear();
});

const send = async () => {
  const res = await fetch(`${base}/api/briefing/schedule/send`, { method: "POST" });
  return { status: res.status, body: await res.json() };
};

describe("briefing send: a result per channel", () => {
  it("both sent: one line each, and the older reached / errors fields", async () => {
    const { status, body } = await send();
    expect(status).toBe(200);
    expect(body.data.channels).toEqual({
      email: { sent: true, to: "owner@example.com", message: "Email: sent to owner@example.com" },
      whatsapp: { sent: true, to: "+971500000001", message: "WhatsApp: sent to +971500000001" },
    });
    expect(body.data.reached).toEqual(["email", "whatsapp"]);
    expect(body.data.errors).toEqual([]);
  });

  it("email sent, WhatsApp not: says so for WhatsApp with the real reason (no template outside the 24-hour window)", async () => {
    s.wa!.sendText = vi.fn(async () => { throw windowClosed(); });
    const { status, body } = await send();
    expect(status).toBe(200);
    expect(body.data.channels.email.message).toBe("Email: sent to owner@example.com");
    expect(body.data.channels.whatsapp).toEqual({
      sent: false, to: "+971500000001",
      message: "WhatsApp: not sent — no message from this number in 24 hours, and no alert template is set (Settings → Notifications)",
    });
    expect(body.data.reached).toEqual(["email"]);
    expect(body.data.errors).toEqual([body.data.channels.whatsapp.message]);
  });

  it("outside the 24-hour window with an alert template: the template is sent", async () => {
    s.notifications = { alertTemplate: { name: "alert_v1", language: "en_US" } };
    s.wa!.sendText = vi.fn(async () => { throw windowClosed(); });
    const { body } = await send();
    expect(body.data.channels.whatsapp.message).toBe("WhatsApp: sent to +971500000001");
    expect(s.wa!.sendTemplate).toHaveBeenCalledWith("user-1", "+971500000001", "alert_v1", "en_US", expect.any(Array));
  });

  it("nothing sent: 400 whose error names each channel and why, with the per-channel data", async () => {
    s.owner = { email: "owner@example.com", approval_whatsapp: null };
    s.email = { success: false, error: "Email is not set up (SMTP)" };
    const { status, body } = await send();
    expect(status).toBe(400);
    expect(body.success).toBe(false);
    expect(body.data.channels.email.message).toBe("Email: not sent — Email is not set up (SMTP)");
    expect(body.data.channels.whatsapp.message).toBe("WhatsApp: not sent — no WhatsApp number on your profile (add one in Settings → Notifications)");
    expect(body.error).toBe(`${body.data.channels.email.message}\n${body.data.channels.whatsapp.message}`);
  });

  it("WhatsApp not connected / a thrown email error stay on their own channel", async () => {
    s.wa = null; // the plugin has no WhatsApp service: not connected
    vi.mocked(emailService.sendEmail).mockRejectedValueOnce(new Error("SMTP timeout"));
    const out = await sendBriefing("user-1", both);
    expect(out.channels.email?.message).toBe("Email: not sent — SMTP timeout");
    expect(out.channels.whatsapp?.message).toBe("WhatsApp: not sent — WhatsApp is not connected");
    expect(out.reached).toEqual([]);
  });

  it("only the chosen channels appear", async () => {
    s.schedule = { ...both, channels: { email: true, whatsapp: false } };
    const { body } = await send();
    expect(Object.keys(body.data.channels)).toEqual(["email"]);
  });

  it("no channel chosen: a clear 400", async () => {
    s.schedule = { ...both, channels: { email: false, whatsapp: false } };
    const { status, body } = await send();
    expect(status).toBe(400);
    expect(body.error).toBe("Turn on email or WhatsApp for the briefing, then save");
  });
});

describe("briefing send: WhatsApp not connected is asked about first", () => {
  const connected = { isActive: true, phoneNumberId: "123456", hasAccessToken: true };
  const readiness = async () => (await (await fetch(`${base}/api/briefing/schedule/readiness`)).json()).data;

  it("both ready when there is an address, a number and a connected WhatsApp account", async () => {
    s.wa = { ...s.wa!, getSettings: vi.fn(async () => connected) } as any;
    expect(await readiness()).toEqual({ email: { ready: true, reason: null }, whatsapp: { ready: true, reason: null } });
  });

  it("WhatsApp not connected (no account, switched off, or no token): not ready, with the reason", async () => {
    for (const settings of [null, { ...connected, isActive: false }, { ...connected, hasAccessToken: false }]) {
      s.wa = { ...s.wa!, getSettings: vi.fn(async () => settings) } as any;
      expect((await readiness()).whatsapp).toEqual({ ready: false, reason: "WhatsApp is not connected (Settings → Messaging)" });
    }
    s.wa = null; // no WhatsApp service at all
    expect((await readiness()).whatsapp.ready).toBe(false);
  });

  it("no WhatsApp number: says so before checking the connection", async () => {
    s.owner = { email: "owner@example.com", approval_whatsapp: null };
    expect((await readiness()).whatsapp).toEqual({ ready: false, reason: "no WhatsApp number on your profile (add one in Settings → Notifications)" });
  });

  it("'send by email only' sends just the email and leaves WhatsApp alone", async () => {
    const res = await fetch(`${base}/api/briefing/schedule/send`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ only: ["email"] }),
    });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(Object.keys(body.data.channels)).toEqual(["email"]);
    expect(s.wa!.sendText).not.toHaveBeenCalled();
  });
});
