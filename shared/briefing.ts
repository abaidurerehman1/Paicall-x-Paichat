/**
 * DSH-03: the briefing ("What's happening today?") — shapes, the schedule rule and the text version for
 * email / WhatsApp. Pure; the data comes from server/dashboard/briefing.ts. Unit-tested in
 * server/tests/dashboard-assistant.test.ts.
 */
import { localParts, zonedInstant } from "./maintenance-quotes";

export interface BriefingStay { id: string; guest: string; property: string; time: string | null; guests: number | null; channel: string }
export interface BriefingTask { id: string; number: number; title: string; type: string; property: string | null; assignee: string | null; status: string; dueAt: string | null }
export interface BriefingTicket { id: string; number: number; title: string; property: string | null; urgency: string; status: string; supplier: string | null; scheduledFor: string | null }

export interface CampaignPerformance {
  campaignId: string;
  name: string;
  status: string;
  calls: number;
  completed: number;
  connected: number;
  failed: number;
  interested: number;
  appointments: number;
  followUps: number;
  needsHuman: number;
  avgDurationSec: number | null;
}

export interface Briefing {
  date: string; // local YYYY-MM-DD
  timezone: string;
  holidayHomes: null | {
    checkIns: BriefingStay[];
    checkOuts: BriefingStay[];
    cleaning: BriefingTask[];
    unassignedCleaning: number;
    newIssues: BriefingTicket[];
    openIssues: number;
    emergencies: number;
    maintenanceToday: BriefingTicket[];
    quoteRoundsOpen: number;
    lowStockProperties: number;
  };
  sales: null | {
    period: { from: string; to: string; label: string };
    campaigns: CampaignPerformance[];
    totals: Omit<CampaignPerformance, "campaignId" | "name" | "status" | "avgDurationSec">;
    newLeads: number;
    hotLeads: number;
  };
  work: {
    pendingApprovals: number;
    expensesToApprove: number;
    expensesYesterday: { count: number; totals: Array<{ currency: string; amount: number }> };
    overdueTasks: number;
    tasksDueToday: number;
    conversationsWaiting: number;
    financeFlagsOpen: number;
  };
}

/** The local calendar date in `zone`, and the UTC instants where that day starts and ends. */
export function localDay(at: Date, zone: string, offsetDays = 0) {
  const p = localParts(at, zone);
  const start = zonedInstant(p.y, p.m, p.d + offsetDays, 0, 0, zone);
  const end = zonedInstant(p.y, p.m, p.d + offsetDays + 1, 0, 0, zone);
  const q = localParts(new Date(start.getTime() + 12 * 3_600_000), zone); // midday: safe across DST changes
  const date = `${q.y}-${String(q.m).padStart(2, "0")}-${String(q.d).padStart(2, "0")}`;
  return { date, start, end, weekday: q.weekday };
}

export const PERIODS = ["today", "yesterday", "this_week", "last_week", "last_7_days", "this_month", "last_month", "last_30_days"] as const;
export type Period = (typeof PERIODS)[number];

/**
 * A named period as local dates (from..to inclusive) and UTC instants [start, end), in `zone`.
 * Weeks start on Monday. "this_*" periods end today.
 */
export function periodRange(period: Period, now: Date, zone: string) {
  const today = localDay(now, zone);
  const p = localParts(now, zone);
  const mondayOffset = (today.weekday + 6) % 7; // Mon = 0 … Sun = 6
  let fromOffset = 0;
  let toOffset = 0;
  switch (period) {
    case "today": break;
    case "yesterday": fromOffset = toOffset = -1; break;
    case "this_week": fromOffset = -mondayOffset; break;
    case "last_week": fromOffset = -mondayOffset - 7; toOffset = -mondayOffset - 1; break;
    case "last_7_days": fromOffset = -6; break;
    case "last_30_days": fromOffset = -29; break;
    case "this_month": fromOffset = -(p.d - 1); break;
    case "last_month": {
      const firstThis = -(p.d - 1);
      const lastMonthDays = new Date(Date.UTC(p.y, p.m - 1, 0)).getUTCDate();
      fromOffset = firstThis - lastMonthDays;
      toOffset = firstThis - 1;
      break;
    }
  }
  const from = localDay(now, zone, fromOffset);
  const to = localDay(now, zone, toOffset);
  return { from: from.date, to: to.date, start: from.start, end: to.end };
}

// ── Schedule ─────────────────────────────────────────────────────────────────────────

export interface BriefingSchedule {
  enabled: boolean;
  /** Local time, HH:MM. */
  time: string;
  /** 0 = Sunday … 6 = Saturday. */
  days: number[];
  channels: { email: boolean; whatsapp: boolean };
}

export type BriefingChannel = keyof BriefingSchedule["channels"];
/** What happened on one channel, said in full: "Email: sent to a@b.com", "WhatsApp: not sent — …". */
export type BriefingChannelResult = { sent: boolean; to: string | null; message: string };
/** GET /api/briefing/schedule/readiness: whether each channel can send right now, and why not. */
export type BriefingChannelReadiness = { ready: boolean; reason: string | null };
export type BriefingReadiness = Record<BriefingChannel, BriefingChannelReadiness>;

/**
 * The chosen channels that can't send, and the chosen ones that can (in channel order). The screen asks before
 * sending when some can't: "continue with email only?", or says that none can.
 */
export function splitChosenChannels(channels: BriefingSchedule["channels"], readiness: BriefingReadiness) {
  const chosen = (Object.keys(channels) as BriefingChannel[]).filter((c) => channels[c]);
  return { ready: chosen.filter((c) => readiness[c]?.ready), notReady: chosen.filter((c) => !readiness[c]?.ready) };
}

/** POST /api/briefing/schedule/send. `reached` / `errors` are kept for older callers; `channels` has one entry per chosen channel. */
export interface BriefingSendResult {
  reached: BriefingChannel[];
  errors: string[];
  channels: Partial<Record<BriefingChannel, BriefingChannelResult>>;
  date: string;
}

export const DEFAULT_BRIEFING_SCHEDULE: BriefingSchedule = { enabled: false, time: "08:00", days: [0, 1, 2, 3, 4, 5, 6], channels: { email: true, whatsapp: false } };

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export function normalizeBriefingSchedule(raw: unknown, base: BriefingSchedule = DEFAULT_BRIEFING_SCHEDULE): BriefingSchedule {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;
  const out: BriefingSchedule = { ...base, days: [...base.days], channels: { ...base.channels } };
  if (r.enabled !== undefined) out.enabled = r.enabled === true;
  if (r.time !== undefined) {
    if (typeof r.time !== "string" || !HHMM.test(r.time)) throw new Error("Briefing time must be HH:MM");
    out.time = r.time;
  }
  if (r.days !== undefined) {
    if (!Array.isArray(r.days) || r.days.some((d: unknown) => !Number.isInteger(d) || (d as number) < 0 || (d as number) > 6)) throw new Error("Days must be numbers from 0 (Sunday) to 6 (Saturday)");
    out.days = [...new Set(r.days as number[])].sort();
  }
  if (r.channels && typeof r.channels === "object") {
    if (r.channels.email !== undefined) out.channels.email = r.channels.email === true;
    if (r.channels.whatsapp !== undefined) out.channels.whatsapp = r.channels.whatsapp === true;
  }
  if (out.enabled && !out.days.length) throw new Error("Choose at least one day");
  if (out.enabled && !out.channels.email && !out.channels.whatsapp) throw new Error("Choose email, WhatsApp or both");
  return out;
}

/** Due once per local day, at or after its time (a server that was down sends it late, the same day). */
export function isBriefingDue(now: Date, zone: string, s: BriefingSchedule, lastSentOn: string | null): { due: boolean; date: string } {
  const today = localDay(now, zone);
  if (!s.enabled || !s.days.includes(today.weekday) || lastSentOn === today.date) return { due: false, date: today.date };
  const p = localParts(now, zone);
  const minutes = p.h * 60 + p.min;
  const at = Number(s.time.slice(0, 2)) * 60 + Number(s.time.slice(3, 5));
  return { due: minutes >= at, date: today.date };
}

// ── Text ─────────────────────────────────────────────────────────────────────────────

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const pct = (part: number, whole: number) => (whole ? ` (${Math.round((part / whole) * 100)}%)` : "");

/** Plain text, for email and WhatsApp. Sections without data are left out. */
export function briefingText(b: Briefing, appName = "Your business"): string {
  const lines: string[] = [`${appName} — briefing for ${b.date}`];
  const h = b.holidayHomes;
  if (h) {
    lines.push("", "HOLIDAY HOMES");
    lines.push(`Check-ins: ${h.checkIns.length}${h.checkIns.length ? ` — ${h.checkIns.slice(0, 8).map((s) => `${s.guest} at ${s.property}${s.time ? ` (${s.time})` : ""}`).join("; ")}` : ""}`);
    lines.push(`Check-outs: ${h.checkOuts.length}${h.checkOuts.length ? ` — ${h.checkOuts.slice(0, 8).map((s) => `${s.guest} at ${s.property}`).join("; ")}` : ""}`);
    lines.push(`Cleaning today: ${h.cleaning.length}${h.unassignedCleaning ? `, ${h.unassignedCleaning} not assigned` : ""}`);
    for (const t of h.cleaning.slice(0, 8)) lines.push(`  - #${t.number} ${t.title}: ${t.assignee ?? "NOT ASSIGNED"} (${t.status.replace(/_/g, " ")})`);
    lines.push(`Guest issues: ${h.newIssues.length} new, ${h.openIssues} open${h.emergencies ? `, ${plural(h.emergencies, "EMERGENCY", "EMERGENCIES")}` : ""}`);
    for (const t of h.newIssues.slice(0, 5)) lines.push(`  - #${t.number} ${t.title}${t.property ? ` (${t.property})` : ""}`);
    lines.push(`Maintenance jobs today: ${h.maintenanceToday.length}`);
    for (const t of h.maintenanceToday.slice(0, 5)) lines.push(`  - #${t.number} ${t.title}${t.supplier ? ` — ${t.supplier}` : ""}`);
    if (h.quoteRoundsOpen) lines.push(`Supplier quotes being collected: ${h.quoteRoundsOpen}`);
    if (h.lowStockProperties) lines.push(`Properties low on supplies: ${h.lowStockProperties}`);
  }
  const s = b.sales;
  if (s && s.campaigns.length) {
    const t = s.totals;
    lines.push("", `CALLING (${s.period.label})`);
    lines.push(`Calls: ${t.calls}, completed ${t.completed}, connected ${t.connected}${pct(t.connected, t.calls)}, failed ${t.failed}`);
    lines.push(`Interested: ${t.interested} · Appointments: ${t.appointments} · Follow-ups needed: ${t.followUps} · Need a person: ${t.needsHuman}`);
    for (const c of s.campaigns.slice(0, 6)) lines.push(`  - ${c.name}: ${c.calls} calls, ${c.interested} interested, ${c.appointments} appointments`);
  }
  if (s) lines.push(`New leads: ${s.newLeads} (hot: ${s.hotLeads})`);
  const w = b.work;
  lines.push("", "WAITING FOR YOU");
  lines.push(`Approvals: ${w.pendingApprovals} · Expenses to approve: ${w.expensesToApprove} · Finance checks open: ${w.financeFlagsOpen}`);
  lines.push(`Tasks due today: ${w.tasksDueToday} · Overdue tasks: ${w.overdueTasks} · Conversations waiting for a person: ${w.conversationsWaiting}`);
  if (w.expensesYesterday.count) {
    lines.push(`Expenses recorded yesterday: ${w.expensesYesterday.count} (${w.expensesYesterday.totals.map((x) => `${x.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${x.currency}`).join(", ")})`);
  }
  return lines.join("\n");
}
