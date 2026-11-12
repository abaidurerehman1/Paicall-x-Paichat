/**
 * DSH-05: notification types, per-type channel preferences, quiet hours and the digest.
 * Pure (no database), shared by the server's delivery (server/notifications/) and the settings page,
 * and unit-tested (server/tests/dashboard-assistant.test.ts).
 *
 *   in-app   the bell (always immediate: it is not disruptive)
 *   email    off | instant | digest (one email a day at digestTime)
 *   whatsapp / sms / push    instant
 *
 * Quiet hours hold instant email / WhatsApp / SMS / push until they end. Critical alerts (a type marked
 * critical, or a notification raised with priority >= CRITICAL_PRIORITY) always go out at once.
 */
import { localParts, zonedInstant } from "./maintenance-quotes";

export type EmailMode = "off" | "instant" | "digest";
export type ExternalChannel = "email" | "whatsapp" | "sms" | "push";
export const EXTERNAL_CHANNELS: readonly ExternalChannel[] = ["email", "whatsapp", "sms", "push"];

export interface TypePreference {
  inApp: boolean;
  email: EmailMode;
  whatsapp: boolean;
  sms: boolean;
  push: boolean;
  critical: boolean;
}

export interface NotificationType {
  key: string;
  label: string;
  group: string;
  description: string;
  /** Default: bypasses quiet hours. */
  critical?: boolean;
  /** Default channels besides in-app. */
  defaults?: Partial<TypePreference>;
}

/** Notifications raised with this priority or higher are critical whatever the type says. */
export const CRITICAL_PRIORITY = 10;

export const NOTIFICATION_TYPES: readonly NotificationType[] = [
  // Decisions
  { key: "approval_request", label: "Approval needed", group: "Decisions", description: "An AI action, expense or quote waits for someone's OK." },
  { key: "approval_update", label: "Approval decided or expired", group: "Decisions", description: "What happened to an approval request." },
  // Sales and conversations
  { key: "hot_lead", label: "Hot lead", group: "Sales", description: "A call produced a hot lead." },
  { key: "new_lead", label: "New lead", group: "Sales", description: "A lead came in from a form, the chatbot, a webhook or the API (or could not be reached)." },
  { key: "lead_assigned", label: "Lead assigned", group: "Sales", description: "A lead was given to a sales rep." },
  { key: "lead_sla", label: "Lead not contacted in time", group: "Sales", description: "A rep missed the lead's SLA: reassigned or escalated." },
  { key: "lead_alert", label: "Lead alert", group: "Sales", description: "A lead asked for a person, complained, scored high, is a VIP, a large deal or just qualified (each rep's own channels: Lead intake → Routing)." },
  { key: "appointment", label: "Appointments", group: "Sales", description: "No-shows, and bookings the guest cancelled or moved." },
  { key: "handover", label: "Conversation needs a person", group: "Sales", description: "The AI handed a customer or guest conversation to a person." },
  { key: "mention", label: "You were mentioned", group: "Sales", description: "A colleague mentioned you in the inbox." },
  { key: "campaign_completed", label: "Campaign completed", group: "Sales", description: "A calling campaign finished." },
  { key: "campaign_failed", label: "Campaign failed", group: "Sales", description: "A calling campaign stopped with an error." },
  { key: "campaign_paused", label: "Campaign paused", group: "Sales", description: "A calling campaign was paused." },
  { key: "number_health", label: "Caller ID answer rate dropped", group: "Sales", description: "A number's answer rate fell far below your average: it may be labelled as spam." },
  { key: "prospect_reply", label: "Prospect replied", group: "Sales", description: "A prospect answered a prospecting sequence (their sequence stops) or booked a meeting.", defaults: { push: true } },
  { key: "prospect_search", label: "Prospect search finished", group: "Sales", description: "A prospecting search finished or stopped with an error." },
  // Holiday homes
  { key: "maintenance_emergency", label: "Guest emergency", group: "Holiday homes", description: "A guest reported something urgent or unsafe.", critical: true, defaults: { push: true } },
  { key: "maintenance_ticket", label: "Maintenance ticket", group: "Holiday homes", description: "Quotes, supplier replies, SLA warnings and fixes to confirm." },
  { key: "guest_message", label: "Guest message", group: "Holiday homes", description: "Concierge messages waiting for your OK and escalated guest requests." },
  { key: "reservation_conflict", label: "Double booking", group: "Holiday homes", description: "Two bookings overlap on a property." },
  { key: "smart_lock", label: "Smart lock", group: "Holiday homes", description: "Door codes not set, a lock offline or wrong codes entered." },
  // Tasks
  { key: "task_problem", label: "Task problem or overdue", group: "Tasks", description: "A task is overdue, at risk or a staff member reported a problem." },
  { key: "task_due_soon", label: "Task due soon", group: "Tasks", description: "Reminders before a task is due." },
  { key: "task_dispatch_failed", label: "Task not delivered", group: "Tasks", description: "A task could not be sent to a staff member." },
  // Finance
  { key: "finance", label: "Finance checks and invoices", group: "Finance", description: "Finance flags, the daily digest and invoices that need a look." },
  // Account and system
  { key: "integration_error", label: "Integration failed", group: "Account", description: "A connected app (e.g. Hostaway) stopped syncing." },
  { key: "automation_alert", label: "Automation alert", group: "Account", description: "An automation sent an alert." },
  { key: "low_credits", label: "Low credits", group: "Account", description: "Your credit balance is low." },
  { key: "usage_limit", label: "Plan allowance used up", group: "Account", description: "This month's allowance of SMS, WhatsApp, email, prospect data, AI or properties is used up (IND-06)." },
  { key: "payment_failed", label: "Payment failed", group: "Account", description: "A payment did not go through." },
  { key: "subscription_past_due", label: "Subscription past due", group: "Account", description: "Your subscription payment is overdue." },
  { key: "phone_billing_failed", label: "Phone number billing failed", group: "Account", description: "A phone number's monthly charge failed." },
  { key: "phone_released", label: "Phone number released", group: "Account", description: "A phone number was released." },
  { key: "other", label: "Other updates", group: "Account", description: "Everything else (welcome, plan changes, receipts…)." },
];

const TYPE_BY_KEY = new Map(NOTIFICATION_TYPES.map((t) => [t.key, t]));

/** Unknown types fall back to "other", so every notification has settings. */
export function notificationType(key: string): NotificationType {
  return TYPE_BY_KEY.get(key) ?? TYPE_BY_KEY.get("other")!;
}

export function defaultPreference(key: string): TypePreference {
  const t = notificationType(key);
  return { inApp: true, email: "off", whatsapp: false, sms: false, push: false, critical: t.critical === true, ...t.defaults };
}

export interface NotificationSettings {
  /** Where email alerts go (empty: the account's email). */
  alertEmail: string | null;
  /** WhatsApp / SMS alerts go to this number (empty: the approvals WhatsApp number). */
  alertPhone: string | null;
  /**
   * WhatsApp only allows free text within 24 hours of the person's last message. Outside that window alerts are
   * sent with this approved (utility) template: {{1}} title, {{2}} details, {{3}} link.
   */
  alertTemplate: { name: string | null; language: string };
  quietHours: { enabled: boolean; start: string; end: string };
  /** Local time of the daily email digest. */
  digestTime: string;
  types: Record<string, TypePreference>;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\+[1-9]\d{6,14}$/;

export function defaultNotificationSettings(): NotificationSettings {
  return { alertEmail: null, alertPhone: null, alertTemplate: { name: null, language: "en_US" }, quietHours: { enabled: false, start: "22:00", end: "07:00" }, digestTime: "08:00", types: {} };
}

/** Keeps only valid values; anything missing keeps its default. Throws a readable message on a bad value. */
export function normalizeNotificationSettings(raw: unknown, base: NotificationSettings = defaultNotificationSettings()): NotificationSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const out: NotificationSettings = {
    ...base, alertTemplate: { ...defaultNotificationSettings().alertTemplate, ...base.alertTemplate }, quietHours: { ...base.quietHours }, types: { ...base.types },
  };
  if (r.alertEmail !== undefined) {
    const v = typeof r.alertEmail === "string" ? r.alertEmail.trim() : "";
    if (v && !EMAIL.test(v)) throw new Error("Alert email is not a valid email address");
    out.alertEmail = v || null;
  }
  if (r.alertPhone !== undefined) {
    const v = typeof r.alertPhone === "string" ? r.alertPhone.replace(/[\s()-]/g, "") : "";
    if (v && !PHONE.test(v)) throw new Error("Alert phone must be in international format, e.g. +971501234567");
    out.alertPhone = v || null;
  }
  if (r.alertTemplate && typeof r.alertTemplate === "object") {
    const name = typeof r.alertTemplate.name === "string" ? r.alertTemplate.name.trim() : "";
    const language = typeof r.alertTemplate.language === "string" && r.alertTemplate.language.trim() ? r.alertTemplate.language.trim() : out.alertTemplate.language;
    if (name && !/^[a-z0-9_]{1,512}$/.test(name)) throw new Error("Alert template name must be the approved template's name (lowercase letters, digits and _)");
    if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(language)) throw new Error("Alert template language must be like en_US");
    out.alertTemplate = { name: name || null, language };
  }
  if (r.quietHours && typeof r.quietHours === "object") {
    const q = r.quietHours;
    if (q.start !== undefined && !HHMM.test(q.start)) throw new Error("Quiet hours start must be HH:MM");
    if (q.end !== undefined && !HHMM.test(q.end)) throw new Error("Quiet hours end must be HH:MM");
    out.quietHours = { enabled: q.enabled === undefined ? out.quietHours.enabled : q.enabled === true, start: q.start ?? out.quietHours.start, end: q.end ?? out.quietHours.end };
  }
  if (r.digestTime !== undefined) {
    if (!HHMM.test(r.digestTime)) throw new Error("Digest time must be HH:MM");
    out.digestTime = r.digestTime;
  }
  if (r.types && typeof r.types === "object") {
    for (const [key, v] of Object.entries(r.types as Record<string, any>)) {
      if (!TYPE_BY_KEY.has(key) || !v || typeof v !== "object") continue;
      const cur = out.types[key] ?? defaultPreference(key);
      out.types[key] = {
        inApp: typeof v.inApp === "boolean" ? v.inApp : cur.inApp,
        email: ["off", "instant", "digest"].includes(v.email) ? v.email : cur.email,
        whatsapp: typeof v.whatsapp === "boolean" ? v.whatsapp : cur.whatsapp,
        sms: typeof v.sms === "boolean" ? v.sms : cur.sms,
        push: typeof v.push === "boolean" ? v.push : cur.push,
        critical: typeof v.critical === "boolean" ? v.critical : cur.critical,
      };
    }
  }
  return out;
}

export function preferenceFor(settings: NotificationSettings, type: string): TypePreference {
  const key = TYPE_BY_KEY.has(type) ? type : "other";
  return settings.types[key] ?? defaultPreference(key);
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Quiet hours may run over midnight (22:00 → 07:00). start === end means never quiet. */
export function inQuietHours(at: Date, zone: string, q: NotificationSettings["quietHours"]): boolean {
  if (!q.enabled || q.start === q.end) return false;
  const p = localParts(at, zone);
  const now = p.h * 60 + p.min;
  const s = minutesOf(q.start);
  const e = minutesOf(q.end);
  return s < e ? now >= s && now < e : now >= s || now < e;
}

/** The next instant (after `at`) the local clock in `zone` shows hhmm. */
export function nextLocalTime(at: Date, zone: string, hhmm: string): Date {
  const p = localParts(at, zone);
  const h = Number(hhmm.slice(0, 2));
  const m = Number(hhmm.slice(3, 5));
  const today = zonedInstant(p.y, p.m, p.d, h, m, zone);
  return today.getTime() > at.getTime() ? today : zonedInstant(p.y, p.m, p.d + 1, h, m, zone);
}

export interface PlannedDelivery {
  channel: ExternalChannel;
  sendAfter: Date;
  /** Part of the daily email digest rather than its own email. */
  digest: boolean;
}

/** What to send, and when, for one notification. In-app is decided separately (pref.inApp). */
export function planDeliveries(input: {
  pref: TypePreference;
  priority: number;
  now: Date;
  zone: string;
  settings: NotificationSettings;
}): PlannedDelivery[] {
  const { pref, now, zone, settings } = input;
  const critical = pref.critical || input.priority >= CRITICAL_PRIORITY;
  const instantAt = !critical && inQuietHours(now, zone, settings.quietHours) ? nextLocalTime(now, zone, settings.quietHours.end) : now;
  const out: PlannedDelivery[] = [];
  if (pref.email === "instant" || (pref.email === "digest" && critical)) out.push({ channel: "email", sendAfter: instantAt, digest: false });
  else if (pref.email === "digest") out.push({ channel: "email", sendAfter: nextLocalTime(now, zone, settings.digestTime), digest: true });
  if (pref.whatsapp) out.push({ channel: "whatsapp", sendAfter: instantAt, digest: false });
  if (pref.sms) out.push({ channel: "sms", sendAfter: instantAt, digest: false });
  if (pref.push) out.push({ channel: "push", sendAfter: instantAt, digest: false });
  return out;
}
