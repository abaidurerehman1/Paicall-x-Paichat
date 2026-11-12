/**
 * DSH-02 / DSH-03 / DSH-05 / DSH-07: the pure rules — notification channels and quiet hours, the briefing's
 * days, periods and schedule, search queries, and the assistant's chat history.
 */
import { describe, expect, it } from "vitest";
import {
  defaultNotificationSettings, defaultPreference, inQuietHours, nextLocalTime, normalizeNotificationSettings, planDeliveries, preferenceFor, notificationType,
} from "@shared/notifications";
import { briefingText, isBriefingDue, localDay, normalizeBriefingSchedule, periodRange, type Briefing } from "@shared/briefing";
import { isAppLink, parseQuery } from "@shared/search";
import { normalizeAppLinks, toAppPath } from "@shared/app-links";
import { sanitizeHistory, type ChatMessage } from "../assistant/history";

const DUBAI = "Asia/Dubai"; // UTC+4, no DST
const at = (iso: string) => new Date(iso);

describe("DSH-05 notification settings", () => {
  it("defaults: in-app only; guest emergencies are critical and pushed", () => {
    expect(defaultPreference("finance")).toEqual({ inApp: true, email: "off", whatsapp: false, sms: false, push: false, critical: false });
    expect(defaultPreference("maintenance_emergency")).toMatchObject({ critical: true, push: true });
  });

  it("unknown types use the 'other' settings", () => {
    expect(notificationType("welcome").key).toBe("other");
    const s = normalizeNotificationSettings({ types: { other: { email: "instant" } } });
    expect(preferenceFor(s, "kyc_approved").email).toBe("instant");
  });

  it("keeps valid values, ignores unknown types and rejects bad ones", () => {
    const s = normalizeNotificationSettings({
      alertPhone: "+971 50 123 4567", quietHours: { enabled: true, start: "22:00", end: "07:00" }, digestTime: "08:30",
      types: { hot_lead: { whatsapp: true, email: "digest" }, nope: { inApp: false } },
    });
    expect(s.alertPhone).toBe("+971501234567");
    expect(s.types.hot_lead).toMatchObject({ whatsapp: true, email: "digest", inApp: true });
    expect(s.types.nope).toBeUndefined();
    expect(() => normalizeNotificationSettings({ alertEmail: "not-an-email" })).toThrow(/email/);
    expect(() => normalizeNotificationSettings({ quietHours: { start: "25:00" } })).toThrow(/HH:MM/);
    expect(() => normalizeNotificationSettings({ alertPhone: "0501234567" })).toThrow(/international/);
  });

  it("quiet hours over midnight, in the account's zone", () => {
    const q = { enabled: true, start: "22:00", end: "07:00" };
    expect(inQuietHours(at("2026-11-04T19:30:00Z"), DUBAI, q)).toBe(true); // 23:30 Dubai
    expect(inQuietHours(at("2026-11-04T02:59:00Z"), DUBAI, q)).toBe(true); // 06:59
    expect(inQuietHours(at("2026-11-04T03:00:00Z"), DUBAI, q)).toBe(false); // 07:00
    expect(inQuietHours(at("2026-11-04T10:00:00Z"), DUBAI, q)).toBe(false);
    expect(inQuietHours(at("2026-11-04T19:30:00Z"), DUBAI, { ...q, enabled: false })).toBe(false);
  });

  it("next local time is later today or tomorrow", () => {
    expect(nextLocalTime(at("2026-11-04T02:00:00Z"), DUBAI, "08:00").toISOString()).toBe("2026-11-04T04:00:00.000Z");
    expect(nextLocalTime(at("2026-11-04T05:00:00Z"), DUBAI, "08:00").toISOString()).toBe("2026-11-05T04:00:00.000Z");
  });

  it("plans channels: quiet hours hold them, critical goes at once, digest waits for its time", () => {
    const settings = { ...defaultNotificationSettings(), quietHours: { enabled: true, start: "22:00", end: "07:00" }, digestTime: "08:00" };
    const night = at("2026-11-04T19:30:00Z"); // 23:30 Dubai
    const pref = { inApp: true, email: "instant" as const, whatsapp: true, sms: false, push: true, critical: false };
    const held = planDeliveries({ pref, priority: 0, now: night, zone: DUBAI, settings });
    expect(held.map((d) => d.channel)).toEqual(["email", "whatsapp", "push"]);
    expect(held.every((d) => d.sendAfter.toISOString() === "2026-11-05T03:00:00.000Z")).toBe(true); // 07:00 Dubai

    const critical = planDeliveries({ pref: { ...pref, critical: true }, priority: 0, now: night, zone: DUBAI, settings });
    expect(critical.every((d) => d.sendAfter.getTime() === night.getTime())).toBe(true);
    const urgentPriority = planDeliveries({ pref, priority: 10, now: night, zone: DUBAI, settings });
    expect(urgentPriority.every((d) => d.sendAfter.getTime() === night.getTime())).toBe(true);

    const digest = planDeliveries({ pref: { ...pref, email: "digest", whatsapp: false, push: false }, priority: 0, now: night, zone: DUBAI, settings });
    expect(digest).toEqual([{ channel: "email", sendAfter: at("2026-11-05T04:00:00.000Z"), digest: true }]);
    // A critical alert is never left for the digest.
    expect(planDeliveries({ pref: { ...pref, email: "digest", critical: true, whatsapp: false, push: false }, priority: 0, now: night, zone: DUBAI, settings })[0].digest).toBe(false);
  });
});

describe("DSH-03 briefing rules", () => {
  it("local day bounds", () => {
    const d = localDay(at("2026-11-04T21:00:00Z"), DUBAI); // already 5 Nov in Dubai
    expect(d.date).toBe("2026-11-05");
    expect(d.start.toISOString()).toBe("2026-11-04T20:00:00.000Z");
    expect(d.end.toISOString()).toBe("2026-11-05T20:00:00.000Z");
    expect(localDay(at("2026-11-04T10:00:00Z"), DUBAI, -1).date).toBe("2026-11-03");
  });

  it("named periods (weeks start Monday)", () => {
    const now = at("2026-11-04T10:00:00Z"); // Wednesday 4 Nov 2026
    expect(periodRange("today", now, DUBAI)).toMatchObject({ from: "2026-11-04", to: "2026-11-04" });
    expect(periodRange("yesterday", now, DUBAI)).toMatchObject({ from: "2026-11-03", to: "2026-11-03" });
    expect(periodRange("this_week", now, DUBAI)).toMatchObject({ from: "2026-11-02", to: "2026-11-04" });
    expect(periodRange("last_week", now, DUBAI)).toMatchObject({ from: "2026-10-26", to: "2026-11-01" });
    expect(periodRange("last_7_days", now, DUBAI)).toMatchObject({ from: "2026-10-29", to: "2026-11-04" });
    expect(periodRange("this_month", now, DUBAI)).toMatchObject({ from: "2026-11-01", to: "2026-11-04" });
    expect(periodRange("last_month", now, DUBAI)).toMatchObject({ from: "2026-10-01", to: "2026-10-31" });
    const sunday = at("2026-11-08T10:00:00Z");
    expect(periodRange("this_week", sunday, DUBAI)).toMatchObject({ from: "2026-11-02", to: "2026-11-08" });
    expect(periodRange("this_week", now, DUBAI).start.toISOString()).toBe("2026-11-01T20:00:00.000Z");
  });

  it("schedule: validated, due once a day at or after its time on its days", () => {
    expect(() => normalizeBriefingSchedule({ enabled: true, days: [] })).toThrow(/at least one day/);
    expect(() => normalizeBriefingSchedule({ enabled: true, channels: { email: false, whatsapp: false } })).toThrow(/email, WhatsApp/);
    expect(() => normalizeBriefingSchedule({ time: "8am" })).toThrow(/HH:MM/);
    const s = normalizeBriefingSchedule({ enabled: true, time: "08:00", days: [1, 2, 3, 4, 5] });
    expect(isBriefingDue(at("2026-11-04T03:59:00Z"), DUBAI, s, null)).toEqual({ due: false, date: "2026-11-04" }); // 07:59
    expect(isBriefingDue(at("2026-11-04T04:00:00Z"), DUBAI, s, null)).toEqual({ due: true, date: "2026-11-04" });
    expect(isBriefingDue(at("2026-11-04T09:00:00Z"), DUBAI, s, "2026-11-04").due).toBe(false); // already sent
    expect(isBriefingDue(at("2026-11-08T05:00:00Z"), DUBAI, s, null).due).toBe(false); // Sunday
    expect(isBriefingDue(at("2026-11-04T05:00:00Z"), DUBAI, { ...s, enabled: false }, null).due).toBe(false);
  });

  it("text leaves out empty sections and shows what needs a person", () => {
    const b: Briefing = {
      date: "2026-11-04", timezone: DUBAI, holidayHomes: null, sales: null,
      work: { pendingApprovals: 2, expensesToApprove: 1, overdueTasks: 3, tasksDueToday: 4, conversationsWaiting: 0, financeFlagsOpen: 5, expensesYesterday: { count: 0, totals: [] } },
    };
    const text = briefingText(b, "Palm Stays");
    expect(text).toContain("Palm Stays — briefing for 2026-11-04");
    expect(text).toContain("Approvals: 2");
    expect(text).toContain("Overdue tasks: 3");
    expect(text).not.toContain("HOLIDAY HOMES");
    expect(text).not.toContain("CALLING");
  });
});

describe("DSH-07 search queries", () => {
  it("text, phone numbers in any format, record numbers", () => {
    expect(parseQuery("a")).toBeNull();
    expect(parseQuery("  Sara  Khan ")).toMatchObject({ text: "Sara Khan", like: "%Sara Khan%", phoneDigits: null, number: null });
    expect(parseQuery("+971 50 123-4567")?.phoneDigits).toBe("501234567");
    expect(parseQuery("050 123 4567")?.phoneDigits).toBe("501234567");
    expect(parseQuery("#123")).toMatchObject({ number: 123, phoneDigits: null });
    expect(parseQuery("12345")).toMatchObject({ number: 12345, phoneDigits: "12345" });
    expect(parseQuery("50%_off")?.like).toBe("%50\\%\\_off%");
  });

  it("recent items only keep app links", () => {
    expect(isAppLink("/app/crm?lead=1")).toBe(true);
    expect(isAppLink("/app")).toBe(true);
    expect(isAppLink("https://evil.example/app")).toBe(false);
    expect(isAppLink("//evil.example/app")).toBe(false);
    expect(isAppLink("/application")).toBe(false);
  });
});

describe("DSH-02 assistant history", () => {
  const call = (id: string) => ({ id, type: "function", function: { name: "list_leads", arguments: "{}" } });
  it("keeps complete tool rounds, drops broken ones and starts at a user message", () => {
    const rows: ChatMessage[] = [
      { role: "tool", content: "orphan", tool_call_id: "x" },
      { role: "assistant", content: "earlier" },
      { role: "user", content: "how many leads?" },
      { role: "assistant", content: null, tool_calls: [call("a"), call("b")] },
      { role: "tool", content: "A", tool_call_id: "a" },
      { role: "tool", content: "B", tool_call_id: "b" },
      { role: "assistant", content: "12 leads" },
      { role: "user", content: "and today?" },
      { role: "assistant", content: "checking", tool_calls: [call("c")] }, // crashed: no result
      { role: "user", content: "hello?" },
    ];
    const out = sanitizeHistory(rows);
    expect(out[0]).toEqual({ role: "user", content: "how many leads?" });
    expect(out.slice(1, 4).map((m) => m.tool_call_id ?? m.role)).toEqual(["assistant", "a", "b"]);
    expect(out).toContainEqual({ role: "assistant", content: "checking" });
    expect(out.some((m) => m.tool_calls?.some((c: { id: string }) => c.id === "c"))).toBe(false);
    expect(out.at(-1)).toEqual({ role: "user", content: "hello?" });
  });

  it("puts results in the order of the calls", () => {
    const out = sanitizeHistory([
      { role: "user", content: "q" },
      { role: "assistant", content: null, tool_calls: [call("a"), call("b")] },
      { role: "tool", content: "B", tool_call_id: "b" },
      { role: "tool", content: "A", tool_call_id: "a" },
    ]);
    expect(out.map((m) => m.tool_call_id ?? m.role)).toEqual(["user", "assistant", "a", "b"]);
  });
});

describe("DSH-02 assistant links", () => {
  const SITE = "https://paicall.example.com";
  it("turns app paths written as full URLs back into app paths", () => {
    expect(toAppPath("/app/contacts/1")).toBe("/app/contacts/1");
    expect(toAppPath("https://app/contacts/1")).toBe("/app/contacts/1");
    expect(toAppPath("http://app/inbox?c=5")).toBe("/app/inbox?c=5");
    expect(toAppPath("app/crm")).toBe("/app/crm");
    expect(toAppPath(`${SITE}/app/tasks/9`, [SITE])).toBe("/app/tasks/9");
  });

  it("leaves real external links alone", () => {
    expect(toAppPath("https://evil.example/app/crm", [SITE])).toBeNull();
    expect(toAppPath("https://application.example/x")).toBeNull();
    expect(toAppPath("//evil.example/app")).toBeNull();
    expect(toAppPath("https://apple.com")).toBeNull();
  });

  it("refuses paths that climb out of /app once the browser resolves them", () => {
    for (const bad of ["https://app/../../api/account", "/app/../logout", "app/..", "/app/x/..", "/app/%2e%2e/admin", "/app/%2F%2Fevil.example",
      "/app/\\evil.example", "https://app/x%5c..%5cadmin"]) {
      expect(toAppPath(bad), bad).toBeNull();
    }
    expect(toAppPath("/app/contacts/1..2")).toBe("/app/contacts/1..2"); // dots inside a name are fine
    expect(toAppPath("/app/crm?q=a..b")).toBe("/app/crm?q=a..b");
  });

  it("rewrites the links inside an answer", () => {
    expect(normalizeAppLinks("[Hana](https://app/contacts/a1) and [pay](https://evil.example/p) and [CRM](/app/crm)"))
      .toBe("[Hana](/app/contacts/a1) and [pay](https://evil.example/p) and [CRM](/app/crm)");
  });
});
