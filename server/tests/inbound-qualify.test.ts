/**
 * INB-06 / INB-08 / INB-10: qualification scoring by the account's rules, lead alert rules and per-person
 * delivery (quiet hours), and booking slots / reminders.
 */
import { describe, expect, it } from "vitest";
import { normalizeQualificationSettings, openQuestions, parseAnswer, scoreQualification, QualificationInputError, type Answer, type Criterion } from "@shared/qualification";
import {
  asksForHuman, DEFAULT_ALERT_SETTINGS, normalizeAlertSettings, normalizePersonPrefs, personDeliveries, soundsLikeComplaint, standingRules, AlertInputError,
} from "@shared/lead-alerts";
import { fillReminder, freeSlots, localInstant, normalizeSchedulingSettings, reminderPlan, DEFAULT_SCHEDULING_SETTINGS } from "@shared/scheduling";

const DUBAI = "Asia/Dubai";
const ans = (value: Answer["value"]): Answer => ({ value, source: "manual", at: "2026-11-05T00:00:00Z" });

const CRITERIA: Criterion[] = [
  { key: "budget", label: "Budget", question: "What budget?", type: "number", weight: 40, good: { min: 500_000 }, disqualify: { below: 100_000 } },
  { key: "timeline", label: "Timeline", question: "When?", type: "choice", options: ["Now", "3 months", "Later"], weight: 30, good: { options: ["Now", "3 months"] } },
  { key: "mortgage", label: "Mortgage approved", question: "Approved?", type: "yes_no", weight: 30, good: { yes: true } },
];
const SETTINGS = normalizeQualificationSettings({ enabled: true, qualifiedAt: 70, criteria: CRITERIA });

describe("INB-06 qualification", () => {
  it("reads answers as the criterion's type", () => {
    expect(parseAnswer(CRITERIA[0], "1.2M")).toBe(1_200_000);
    expect(parseAnswer(CRITERIA[1], "within 3 months please")).toBe("3 months");
    expect(parseAnswer(CRITERIA[2], "Yes, last week")).toBe(true);
    expect(parseAnswer(CRITERIA[2], "nope")).toBe(false);
    expect(parseAnswer(CRITERIA[2], "maybe")).toBeNull();
    expect(parseAnswer(CRITERIA[0], "")).toBeNull();
  });

  it("scores by the rules: qualified, nurture, pending, disqualified", () => {
    expect(scoreQualification(SETTINGS, { budget: ans(800_000), timeline: ans("Now") })).toMatchObject({ score: 70, status: "qualified", answered: 2 });
    expect(scoreQualification(SETTINGS, { budget: ans(800_000), timeline: ans("Later"), mortgage: ans(false) })).toMatchObject({ score: 40, status: "nurture" });
    expect(scoreQualification(SETTINGS, { timeline: ans("Later") })).toMatchObject({ score: 0, status: "pending" });
    const dq = scoreQualification(SETTINGS, { budget: ans(50_000), timeline: ans("Now"), mortgage: ans(true) });
    expect(dq.status).toBe("disqualified");
    expect(dq.disqualifiedBy).toBe("Budget below 100000");
  });

  it("lists the open questions and validates settings", () => {
    expect(openQuestions(SETTINGS, { budget: ans(1) }).map((c) => c.key)).toEqual(["timeline", "mortgage"]);
    expect(() => normalizeQualificationSettings({ criteria: [{ ...CRITERIA[0], key: "Budget!" }] })).toThrow(QualificationInputError);
    expect(() => normalizeQualificationSettings({ criteria: [CRITERIA[0], CRITERIA[0]] })).toThrow(/used twice/);
    expect(() => normalizeQualificationSettings({ qualifiedAt: 0 })).toThrow(QualificationInputError);
  });
});

describe("INB-08 lead alerts", () => {
  it("spots a request for a person and complaints", () => {
    expect(asksForHuman("Can I speak to a real person please?")).toBe(true);
    expect(asksForHuman("please call me back")).toBe(true);
    expect(asksForHuman("What are your prices?")).toBe(false);
    expect(soundsLikeComplaint("This is unacceptable, I want a refund")).toBe(true);
    expect(soundsLikeComplaint("Thanks, that's great")).toBe(false);
  });

  it("matches the value rules a lead meets", () => {
    const s = normalizeAlertSettings({ enabled: true, rules: { large_deal: { enabled: true, minValue: 500_000 } } });
    expect(standingRules(s, { leadScore: 85, qualificationScore: null, qualificationStatus: "qualified", dealValue: 600_000, tags: ["VIP"] }))
      .toEqual(["high_score", "vip", "large_deal", "qualified"]);
    expect(standingRules(DEFAULT_ALERT_SETTINGS, { leadScore: 10, qualificationScore: 20, qualificationStatus: "nurture", dealValue: null, tags: [] })).toEqual([]);
    expect(() => normalizeAlertSettings({ rules: { high_score: { min: 101 } } })).toThrow(AlertInputError);
  });

  it("holds non-urgent alerts in quiet hours; urgent ones go now", () => {
    const p = normalizePersonPrefs({ whatsapp: true, phone: "+971 50 123 4567", quietHours: { enabled: true, start: "21:00", end: "08:00" } });
    const night = new Date("2026-11-05T19:00:00Z"); // 23:00 in Dubai
    const held = personDeliveries(p, false, night, DUBAI);
    expect(held.map((d) => d.channel)).toEqual(["email", "whatsapp", "push"]);
    expect(held[0].sendAfter.toISOString()).toBe("2026-11-06T04:00:00.000Z");
    expect(personDeliveries(p, true, night, DUBAI)[0].sendAfter).toEqual(night);
    expect(() => normalizePersonPrefs({ sms: true })).toThrow(/phone number/);
  });
});

describe("INB-10 booking slots and reminders", () => {
  const monday = "2026-11-09";
  const hours = { monday: { start: "09:00", end: "12:00", enabled: true } };
  const local = (t: string) => localInstant(monday, t, DUBAI);
  const base = { date: monday, zone: DUBAI, hours, durationMin: 30, stepMin: 30, bufferMin: 0, maxPerDay: null, now: new Date("2026-11-08T00:00:00Z") };

  it("offers only times free in the staff calendar and around bookings", () => {
    const busy = [{ start: local("10:00"), end: local("11:00") }];
    const appointments = [{ start: local("11:00"), end: local("11:30") }];
    expect(freeSlots({ ...base, busy, appointments })).toEqual(["09:00", "09:30", "11:30"]);
    expect(freeSlots({ ...base, busy, appointments, bufferMin: 15 })).toEqual(["09:00", "09:30"]);
    expect(freeSlots({ ...base, busy: [], appointments, maxPerDay: 1 })).toEqual([]);
    expect(freeSlots({ ...base, date: "2026-11-10", busy: [], appointments: [] })).toEqual([]); // Tuesday: closed
  });

  it("respects notice and plans reminders still ahead", () => {
    expect(freeSlots({ ...base, busy: [], appointments: [], now: new Date("2026-11-09T05:10:00Z"), minNoticeMin: 60 })).toEqual(["10:30", "11:00", "11:30"]);
    const s = normalizeSchedulingSettings({ reminders: { beforeMinutes: [1440, 60] } }, DEFAULT_SCHEDULING_SETTINGS);
    const start = new Date("2026-11-09T08:00:00Z");
    expect(reminderPlan(s, start, new Date("2026-11-08T00:00:00Z")).map((r) => r.kind)).toEqual(["confirmation", "before:1440", "before:60"]);
    expect(reminderPlan(s, start, new Date("2026-11-09T06:00:00Z")).map((r) => r.kind)).toEqual(["confirmation", "before:60"]);
    expect(fillReminder("Hi {{name}}, {{service}} on {{date}} at {{time}}: {{link}}", { name: "", service: "Viewing", date: "Mon 9 Nov", time: "12:00", link: "https://x/a/t" }))
      .toBe("Hi there, Viewing on Mon 9 Nov at 12:00: https://x/a/t");
  });
});
