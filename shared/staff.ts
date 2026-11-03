/**
 * OPS-02 / OPS-03: field staff (cleaners, technicians, inspectors who may never log in) and how
 * tasks reach them. Shared by the server (which enforces it) and the client.
 */
import type { TaskType } from "./tasks";

export const STAFF_ROLES = ["cleaner", "technician", "inspector", "driver", "gardener", "other"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export const STAFF_ROLE_LABEL: Record<StaffRole, string> = {
  cleaner: "Cleaner", technician: "Technician", inspector: "Inspector", driver: "Driver", gardener: "Gardener", other: "Other",
};

export const STAFF_SKILLS = [
  "cleaning", "laundry", "maintenance", "plumbing", "electrical", "ac", "appliance", "pest", "inspection", "delivery", "gardening", "pool", "sales", "support",
] as const;
export type StaffSkill = (typeof STAFF_SKILLS)[number];
export const STAFF_SKILL_LABEL: Record<StaffSkill, string> = {
  cleaning: "Cleaning", laundry: "Laundry", maintenance: "General maintenance", plumbing: "Plumbing", electrical: "Electrical", ac: "AC / heating",
  appliance: "Appliances", pest: "Pest control", inspection: "Inspections", delivery: "Deliveries", gardening: "Gardening", pool: "Pool", sales: "Sales", support: "Support",
};

export const DISPATCH_CHANNELS = ["whatsapp", "sms"] as const;
export type DispatchChannel = (typeof DISPATCH_CHANNELS)[number];

/** When someone works: days 0 = Sunday … 6 = Saturday, times HH:MM in the property's / account's zone. */
export type WorkingHours = { days: number[]; start: string; end: string };
export const DEFAULT_WORKING_HOURS: WorkingHours = { days: [0, 1, 2, 3, 4, 5, 6], start: "08:00", end: "20:00" };

/** Skills that suit a task (any one is enough); none = anyone can do it. */
export function skillsForTask(type: TaskType | string, ticketCategory?: string | null): StaffSkill[] {
  switch (type) {
    case "turnover":
    case "cleaning": return ["cleaning"];
    case "maintenance": {
      const byCategory: Record<string, StaffSkill> = { plumbing: "plumbing", electrical: "electrical", ac: "ac", appliance: "appliance", pest: "pest", cleaning: "cleaning" };
      const specific = ticketCategory ? byCategory[ticketCategory] : undefined;
      return specific ? [specific, "maintenance"] : ["maintenance"];
    }
    case "inspection": return ["inspection"];
    case "delivery": return ["delivery"];
    case "follow_up":
    case "call":
    case "meeting": return ["sales"];
    case "support": return ["support"];
    default: return [];
  }
}

/** A working day and time, and not on leave (dates are YYYY-MM-DD in the same zone). */
export function isAvailable(hours: WorkingHours | null, leave: Array<{ startsOn: string; endsOn: string }>, local: { date: string; day: number; time: string }) {
  if (leave.some((l) => l.startsOn <= local.date && local.date <= l.endsOn)) return { available: false, why: "On leave" };
  const h = hours ?? DEFAULT_WORKING_HOURS;
  if (!h.days.includes(local.day)) return { available: false, why: "Day off" };
  if (local.time < h.start || local.time > h.end) return { available: false, why: `Works ${h.start}–${h.end}` };
  return { available: true, why: "Available" };
}

/** Area match: an area the person covers names the property's city or appears in its address. */
export function coversArea(areas: string[], place: { city?: string | null; address?: string | null }) {
  const city = (place.city ?? "").trim().toLowerCase();
  const address = (place.address ?? "").toLowerCase();
  return areas.some((a) => {
    const area = a.trim().toLowerCase();
    return Boolean(area) && (area === city || (address && address.includes(area)) || (city && city.includes(area)));
  });
}

// ── Replies from staff (OPS-03) ──────────────────────────────────────────────────────

export const STAFF_INTENTS = ["accept", "decline", "start", "done", "delayed", "blocked", "comment"] as const;
export type StaffIntent = (typeof STAFF_INTENTS)[number];

const RULES: Array<[StaffIntent, RegExp]> = [
  // Most specific first: a problem beats "ok", lateness beats "on my way".
  ["blocked", /\b(stuck|no key|lost (the )?key|key (is )?missing|can'?t get in|cannot get in|locked out|no access|door (is )?locked|no water|no power|no electricity|need help|problem|broken|blocked|emergency)\b/i],
  ["delayed", /\b(late|delay(ed)?|running behind|traffic|be there (at|by|in)|\d+\s*(min|mins|minutes|hr|hrs|hours)\s*(late|away|behind))\b/i],
  ["decline", /\b(can'?t (do|make|come)|cannot (do|make|come)|not available|unavailable|decline|reject|busy today|sick)\b/i],
  ["done", /\b(done|finished|complete(d)?|all (done|good|clean)|ready for (check-?in|guests))\b|✅/i],
  ["start", /\b(start(ed|ing)?|on my way|omw|arrived|i'?m here|here now|at the (property|villa|flat|apartment)|begin(ning)?)\b/i],
  ["accept", /^\s*(ok(ay)?|yes|yep|sure|accept(ed)?|confirm(ed)?|will do|got it|noted|on it|👍)\b/i],
];

/** Fast, predictable reading of a staff reply; "comment" when nothing matches (then the AI may read it). */
export function classifyStaffReply(text: string): { intent: StaffIntent; minutesLate: number | null } {
  // "no problem" is agreement, and being stuck in traffic means late, not blocked.
  const t = text.trim().replace(/\bno problems?\b/gi, "ok").replace(/\bstuck in traffic\b/gi, "late, traffic");
  const late = /(\d{1,3})\s*(min|mins|minutes)\b/i.exec(t) ?? /(\d{1,2})\s*(hr|hrs|hour|hours)\b/i.exec(t);
  const minutesLate = late ? Number(late[1]) * (/h/i.test(late[2]) ? 60 : 1) : null;
  for (const [intent, re] of RULES) if (re.test(t)) return { intent, minutesLate: intent === "delayed" ? minutesLate : null };
  return { intent: "comment", minutesLate: null };
}

/** Account settings for sending tasks to staff and following them up (Operations → Staff → Dispatch). */
export type DispatchSettings = {
  enabled: boolean;
  channel: DispatchChannel;
  /** Approved WhatsApp template for staff who have not written in 24 hours: body {{1}} name, {{2}} task, {{3}} when, {{4}} link. */
  whatsappTemplate: { name: string; language: string } | null;
  smsFromPhoneNumberId: string | null;
  /** OPS-04: a task must be accepted within this many minutes (one reminder half-way). 0 = no limit. */
  confirmWithinMinutes: number;
  /** OPS-04: not accepted in time, or declined → offered to the next suitable staff member (else the coordinator decides). */
  autoReassign: boolean;
  /** OPS-04: reminders this many minutes before a task is due (e.g. [1440, 60]). */
  remindBeforeMinutes: number[];
  /** OPS-04: still open this long after its due time → the coordinator is alerted, with alternative staff. */
  overdueGraceMinutes: number;
  /** OPS-04: a task with a hard deadline (a turnover's next arrival) still unfinished this long before it → the owner is alerted. */
  deadlineAlertMinutes: number;
  /** Who is told about problems (WhatsApp, E.164). Empty = the approvals number, then only the app. */
  coordinatorPhone: string | null;
};

export const DEFAULT_DISPATCH_SETTINGS: DispatchSettings = {
  enabled: true, channel: "whatsapp", whatsappTemplate: null, smsFromPhoneNumberId: null, confirmWithinMinutes: 30, autoReassign: true,
  remindBeforeMinutes: [60], overdueGraceMinutes: 15, deadlineAlertMinutes: 120, coordinatorPhone: null,
};

/**
 * OPS-04: how urgent a task with a hard deadline is now. Within 3 hours → urgent, within 24 →
 * high; null = no change. Priority is only ever raised by this, never lowered.
 */
export function deadlinePriority(msLeft: number): "urgent" | "high" | null {
  if (msLeft <= 3 * 3600_000) return "urgent";
  if (msLeft <= 24 * 3600_000) return "high";
  return null;
}

const PRIORITY_RANK: Record<string, number> = { low: 0, normal: 1, high: 2, urgent: 3 };
export const isHigherPriority = (next: string, current: string) => (PRIORITY_RANK[next] ?? 0) > (PRIORITY_RANK[current] ?? 0);
