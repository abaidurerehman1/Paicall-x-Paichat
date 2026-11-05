/**
 * INB-08: alerts to the right person when a lead needs one — asked for a human, a complaint, a high score, a VIP, a
 * large deal, or just qualified — on that person's own channels and quiet hours. Pure; unit-tested in
 * server/tests/inbound.test.ts.
 */
import { inQuietHours, nextLocalTime } from "./notifications";

export const ALERT_RULES = ["human_request", "complaint", "high_score", "vip", "large_deal", "qualified"] as const;
export type AlertRule = (typeof ALERT_RULES)[number];

export const ALERT_RULE_LABEL: Record<AlertRule, string> = {
  human_request: "Asked for a person",
  complaint: "Complaint",
  high_score: "High score",
  vip: "VIP",
  large_deal: "Large deal",
  qualified: "Qualified",
};

export interface AlertSettings {
  enabled: boolean;
  rules: {
    human_request: { enabled: boolean; urgent: boolean };
    complaint: { enabled: boolean; urgent: boolean };
    high_score: { enabled: boolean; min: number };
    vip: { enabled: boolean; tag: string };
    large_deal: { enabled: boolean; minValue: number };
    qualified: { enabled: boolean };
  };
}

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  enabled: false,
  rules: {
    human_request: { enabled: true, urgent: true },
    complaint: { enabled: true, urgent: true },
    high_score: { enabled: true, min: 80 },
    vip: { enabled: true, tag: "vip" },
    large_deal: { enabled: false, minValue: 100_000 },
    qualified: { enabled: true },
  },
};

/** How one person is alerted. Quiet hours hold everything except urgent rules. */
export interface PersonAlertPrefs {
  inApp: boolean;
  email: boolean;
  whatsapp: boolean;
  sms: boolean;
  push: boolean;
  /** WhatsApp / SMS number (international format). */
  phone: string | null;
  quietHours: { enabled: boolean; start: string; end: string };
}

export const DEFAULT_PERSON_PREFS: PersonAlertPrefs = {
  inApp: true, email: true, whatsapp: false, sms: false, push: true, phone: null, quietHours: { enabled: false, start: "21:00", end: "08:00" },
};

export class AlertInputError extends Error {}
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const PHONE = /^\+[1-9]\d{6,14}$/;

export function normalizeAlertSettings(raw: unknown, base: AlertSettings = DEFAULT_ALERT_SETTINGS): AlertSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const out: AlertSettings = JSON.parse(JSON.stringify(base));
  if (r.enabled !== undefined) out.enabled = r.enabled === true;
  const rr = (r.rules && typeof r.rules === "object" ? r.rules : {}) as Record<string, any>;
  const flag = (v: unknown, cur: boolean) => (typeof v === "boolean" ? v : cur);
  for (const k of ["human_request", "complaint"] as const) {
    if (rr[k]) out.rules[k] = { enabled: flag(rr[k].enabled, out.rules[k].enabled), urgent: flag(rr[k].urgent, out.rules[k].urgent) };
  }
  if (rr.high_score) {
    const min = rr.high_score.min === undefined ? out.rules.high_score.min : Number(rr.high_score.min);
    if (!Number.isInteger(min) || min < 1 || min > 100) throw new AlertInputError("High score: 1–100");
    out.rules.high_score = { enabled: flag(rr.high_score.enabled, out.rules.high_score.enabled), min };
  }
  if (rr.vip) {
    const tag = rr.vip.tag === undefined ? out.rules.vip.tag : String(rr.vip.tag).trim().toLowerCase().slice(0, 50);
    if (!tag) throw new AlertInputError("VIP: the contact tag that marks a VIP");
    out.rules.vip = { enabled: flag(rr.vip.enabled, out.rules.vip.enabled), tag };
  }
  if (rr.large_deal) {
    const minValue = rr.large_deal.minValue === undefined ? out.rules.large_deal.minValue : Number(rr.large_deal.minValue);
    if (!Number.isFinite(minValue) || minValue <= 0) throw new AlertInputError("Large deal: a value above 0");
    out.rules.large_deal = { enabled: flag(rr.large_deal.enabled, out.rules.large_deal.enabled), minValue };
  }
  if (rr.qualified) out.rules.qualified = { enabled: flag(rr.qualified.enabled, out.rules.qualified.enabled) };
  return out;
}

export function normalizePersonPrefs(raw: unknown, base: PersonAlertPrefs = DEFAULT_PERSON_PREFS): PersonAlertPrefs {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const out: PersonAlertPrefs = { ...base, quietHours: { ...base.quietHours } };
  for (const k of ["inApp", "email", "whatsapp", "sms", "push"] as const) if (typeof r[k] === "boolean") out[k] = r[k];
  if (r.phone !== undefined) {
    const p = typeof r.phone === "string" ? r.phone.replace(/[\s()-]/g, "") : "";
    if (p && !PHONE.test(p)) throw new AlertInputError("Phone in international format, e.g. +971501234567");
    out.phone = p || null;
  }
  if (r.quietHours && typeof r.quietHours === "object") {
    const q = r.quietHours;
    if ((q.start !== undefined && !HHMM.test(q.start)) || (q.end !== undefined && !HHMM.test(q.end))) throw new AlertInputError("Quiet hours: HH:MM");
    out.quietHours = { enabled: typeof q.enabled === "boolean" ? q.enabled : out.quietHours.enabled, start: q.start ?? out.quietHours.start, end: q.end ?? out.quietHours.end };
  }
  if ((out.whatsapp || out.sms) && !out.phone) throw new AlertInputError("Add a phone number for WhatsApp / SMS alerts");
  return out;
}

const HUMAN = /\b(speak|talk|chat)\s+(to|with)\s+(a\s+|an\s+|the\s+|your\s+)?(human|person|real person|agent|someone|somebody|manager|representative|rep|staff|owner)\b|\b(real|actual|live)\s+(person|human|agent)\b|\bcall me( back)?\b|\bhuman please\b/i;
const COMPLAINT = /\b(complain(t|ing)?|refund|terrible|awful|horrible|disgusting|unacceptable|angry|furious|worst|scam|fraud|lawyer|legal action|rip(ped)?[- ]off|never again|disappointed|rude)\b/i;

/** "I want to talk to a person", "call me", "real human" … */
export const asksForHuman = (text: string | null | undefined) => Boolean(text && HUMAN.test(text));
/** "This is unacceptable, I want a refund" … */
export const soundsLikeComplaint = (text: string | null | undefined) => Boolean(text && COMPLAINT.test(text));

export interface LeadFacts { leadScore: number | null; qualificationScore: number | null; qualificationStatus: string | null; dealValue: number | null; tags: string[] }

/** The value-based rules a lead meets now (human_request / complaint come from messages and handovers). */
export function standingRules(s: AlertSettings, f: LeadFacts): AlertRule[] {
  const out: AlertRule[] = [];
  const score = Math.max(f.leadScore ?? 0, f.qualificationScore ?? 0);
  if (s.rules.high_score.enabled && score >= s.rules.high_score.min) out.push("high_score");
  if (s.rules.vip.enabled && f.tags.some((t) => t.toLowerCase() === s.rules.vip.tag)) out.push("vip");
  if (s.rules.large_deal.enabled && f.dealValue != null && f.dealValue >= s.rules.large_deal.minValue) out.push("large_deal");
  if (s.rules.qualified.enabled && f.qualificationStatus === "qualified") out.push("qualified");
  return out;
}

export const isUrgent = (s: AlertSettings, rule: AlertRule) =>
  (rule === "human_request" && s.rules.human_request.urgent) || (rule === "complaint" && s.rules.complaint.urgent);

/** Channels and when to send for one person: quiet hours hold all but urgent alerts until they end. */
export function personDeliveries(p: PersonAlertPrefs, urgent: boolean, now: Date, zone: string) {
  const at = !urgent && inQuietHours(now, zone, p.quietHours) ? nextLocalTime(now, zone, p.quietHours.end) : now;
  const out: Array<{ channel: "email" | "whatsapp" | "sms" | "push"; sendAfter: Date }> = [];
  if (p.email) out.push({ channel: "email", sendAfter: at });
  if (p.whatsapp && p.phone) out.push({ channel: "whatsapp", sendAfter: at });
  if (p.sms && p.phone) out.push({ channel: "sms", sendAfter: at });
  if (p.push) out.push({ channel: "push", sendAfter: at });
  return out;
}
