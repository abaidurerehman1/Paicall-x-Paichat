/**
 * HHO-08: response-time limits for maintenance tickets, per urgency, counted from when the ticket
 * was opened (Maintenance → Response times). Three stages:
 *
 *   schedule  a fix is arranged (supplier booked: scheduled / in progress / resolved …)
 *   visit     the booked visit happened (in progress or resolved) within a grace period of its time
 *   resolve   the problem is resolved (resolved / verified / closed)
 *
 * A stage past its limit is overdue: escalated once (level 1), and again if it is still open one
 * more limit later (level 2). Pure, so the job, the API, the page and the tests agree.
 */

export const SLA_URGENCIES = ["emergency", "same_day", "can_wait"] as const;
export type SlaUrgency = (typeof SLA_URGENCIES)[number];
export type SlaLimits = { scheduleMinutes: number; resolveMinutes: number };
export type MaintenanceSla = { enabled: boolean; visitGraceMinutes: number; limits: Record<SlaUrgency, SlaLimits> };

export const DEFAULT_MAINTENANCE_SLA: MaintenanceSla = {
  enabled: true,
  visitGraceMinutes: 120,
  limits: {
    emergency: { scheduleMinutes: 60, resolveMinutes: 6 * 60 },
    same_day: { scheduleMinutes: 4 * 60, resolveMinutes: 24 * 60 },
    can_wait: { scheduleMinutes: 2 * 24 * 60, resolveMinutes: 7 * 24 * 60 },
  },
};

export type SlaStage = "schedule" | "visit" | "resolve";
export const SLA_STAGE_LABEL: Record<SlaStage, string> = { schedule: "Fix arranged", visit: "Visit", resolve: "Resolved" };

const ARRANGED = ["scheduled", "in_progress", "resolved", "verified", "closed"];
const VISITED = ["in_progress", "resolved", "verified", "closed"];
const DONE = ["resolved", "verified", "closed"];

export type SlaTicket = { status: string; urgency: string; createdAt: string | Date; scheduledFor: string | Date | null; resolvedAt: string | Date | null };
export type SlaDeadline = { stage: SlaStage; deadline: string; windowMinutes: number };
export type SlaOverdue = SlaDeadline & { minutesLate: number; level: 1 | 2 };
export type SlaState = "off" | "on_track" | "due_soon" | "overdue" | "met" | "missed";

const ms = (v: string | Date) => (typeof v === "string" ? Date.parse(v) : v.getTime());
const at = (base: number, minutes: number) => new Date(base + minutes * 60_000).toISOString();

/** The ticket's deadlines, which are still open, which are overdue (and at what level), and its overall state. */
export function slaFor(t: SlaTicket, sla: MaintenanceSla, now = Date.now()) {
  const limits = sla.limits[(SLA_URGENCIES as readonly string[]).includes(t.urgency) ? (t.urgency as SlaUrgency) : "can_wait"];
  const opened = ms(t.createdAt);
  const scheduleBy = at(opened, limits.scheduleMinutes);
  const resolveBy = at(opened, limits.resolveMinutes);
  const visitBy = t.status === "scheduled" && t.scheduledFor ? at(ms(t.scheduledFor), sla.visitGraceMinutes) : null;
  const base = { scheduleBy, resolveBy, visitBy };
  if (!sla.enabled || t.status === "cancelled") return { ...base, open: [] as SlaDeadline[], overdue: [] as SlaOverdue[], state: "off" as SlaState };

  if (DONE.includes(t.status)) {
    const resolved = t.resolvedAt ? ms(t.resolvedAt) : now;
    return { ...base, open: [], overdue: [], state: (resolved <= ms(resolveBy) ? "met" : "missed") as SlaState };
  }
  const open: SlaDeadline[] = [];
  if (!ARRANGED.includes(t.status)) open.push({ stage: "schedule", deadline: scheduleBy, windowMinutes: limits.scheduleMinutes });
  if (visitBy && !VISITED.includes(t.status)) open.push({ stage: "visit", deadline: visitBy, windowMinutes: sla.visitGraceMinutes });
  open.push({ stage: "resolve", deadline: resolveBy, windowMinutes: limits.resolveMinutes });

  const overdue: SlaOverdue[] = open.filter((d) => now > ms(d.deadline)).map((d) => {
    const minutesLate = Math.floor((now - ms(d.deadline)) / 60_000);
    return { ...d, minutesLate, level: minutesLate >= d.windowMinutes ? 2 : 1 };
  });
  const soonest = Math.min(...open.map((d) => ms(d.deadline)));
  const state: SlaState = overdue.length ? "overdue" : soonest - now <= 60 * 60_000 ? "due_soon" : "on_track";
  return { ...base, open, overdue, state };
}

/** "45 min", "3 h 20 min", "2 d 4 h". */
export function lateText(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  const h = Math.floor(minutes / 60);
  return `${Math.floor(h / 24)} d${h % 24 ? ` ${h % 24} h` : ""}`;
}
