/**
 * DSH-03: the briefing as an email — the same facts as briefingText (shared/briefing.ts), laid out as a digest:
 * what needs a person first, then holiday homes, calling and the work waiting, each with number tiles.
 * Sections without data are left out, like in the text version (which goes along as the plain-text part).
 */
import { briefingText, type Briefing, type BriefingStay, type BriefingTask, type BriefingTicket } from "@shared/briefing";
import {
  button, callout, dataTable, emphasis, heading, html, keyValues, label, list, muted, paragraph, renderEmail, section, stats,
  type Content, type EmailBrand,
} from "../services/email-layout";

const MAX_ROWS = 8;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "–");
const amount = (x: { currency: string; amount: number }) => `${x.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })} ${x.currency}`;
/** "Tuesday, December 1, 2026" for a local YYYY-MM-DD. */
const longDate = (date: string) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** A labelled list of at most MAX_ROWS rows, or nothing when there are none. */
function rows<T>(title: string, items: T[], row: (item: T) => Content) {
  if (!items.length) return null;
  return [label(title), list(items.slice(0, MAX_ROWS).map(row), { more: Math.max(0, items.length - MAX_ROWS) })];
}

const stayRow = (s: BriefingStay) =>
  html`<strong>${s.guest}</strong> ${muted([s.property, s.time, s.guests ? plural(s.guests, "guest") : null].filter(Boolean).join(" · "))}`;
const taskRow = (t: BriefingTask) =>
  html`#${t.number} ${t.title}${t.property ? muted(` · ${t.property}`) : ""} — ${t.assignee ?? emphasis("Not assigned")}`;
const ticketRow = (t: BriefingTicket) =>
  html`#${t.number} ${t.title}${t.urgency === "emergency" ? html` ${emphasis("Emergency")}` : ""}${muted([t.property, t.supplier].filter(Boolean).map((x) => ` · ${x}`).join(""))}`;

/** Short items for the top of the email and the inbox preview: what needs someone today. */
function needsAttention(b: Briefing): string[] {
  const h = b.holidayHomes;
  const w = b.work;
  return [
    h?.emergencies ? `${plural(h.emergencies, "emergency", "emergencies")} open` : "",
    w.overdueTasks ? `${plural(w.overdueTasks, "overdue task")}` : "",
    h?.unassignedCleaning ? `${plural(h.unassignedCleaning, "cleaning job")} not assigned` : "",
    w.pendingApprovals ? `${plural(w.pendingApprovals, "approval")} waiting` : "",
    w.conversationsWaiting ? `${plural(w.conversationsWaiting, "conversation")} waiting for a person` : "",
  ].filter(Boolean);
}

function holidayHomes(h: NonNullable<Briefing["holidayHomes"]>) {
  return section("Holiday homes",
    stats([
      { label: "Check-ins", value: h.checkIns.length },
      { label: "Check-outs", value: h.checkOuts.length },
      { label: "Cleaning today", value: h.cleaning.length, ...(h.unassignedCleaning ? { hint: `${h.unassignedCleaning} not assigned`, tone: "warning" as const } : {}) },
      { label: "Open issues", value: h.openIssues, ...(h.emergencies ? { hint: plural(h.emergencies, "emergency", "emergencies"), tone: "danger" as const } : {}) },
    ]),
    rows("Arriving today", h.checkIns, stayRow),
    rows("Leaving today", h.checkOuts, stayRow),
    rows("Cleaning", h.cleaning, taskRow),
    rows(`New guest issues (${h.newIssues.length})`, h.newIssues, ticketRow),
    rows("Maintenance today", h.maintenanceToday, ticketRow),
    h.quoteRoundsOpen || h.lowStockProperties
      ? keyValues([
          ...(h.quoteRoundsOpen ? [["Supplier quotes being collected", h.quoteRoundsOpen] as [Content, Content]] : []),
          ...(h.lowStockProperties ? [["Properties low on supplies", h.lowStockProperties] as [Content, Content]] : []),
        ])
      : null,
  );
}

function calling(s: NonNullable<Briefing["sales"]>) {
  const t = s.totals;
  const leads = ["New leads", html`${s.newLeads}${s.hotLeads ? muted(` (${s.hotLeads} hot)`) : ""}`] as [Content, Content];
  if (!s.campaigns.length) return section(`Calling · ${s.period.label}`, paragraph("No campaign calls.", { muted: true }), keyValues([leads]));
  return section(`Calling · ${s.period.label}`,
    stats([
      { label: "Calls", value: t.calls, hint: t.failed ? `${t.failed} failed` : "" },
      { label: "Connected", value: t.connected, hint: pct(t.connected, t.calls) },
      { label: "Interested", value: t.interested, ...(t.interested ? { tone: "success" as const } : {}) },
      { label: "Appointments", value: t.appointments, ...(t.appointments ? { tone: "success" as const } : {}) },
    ]),
    keyValues([["Follow-ups needed", t.followUps], ["Need a person", t.needsHuman], leads]),
    dataTable(["Campaign", "Calls", "Interested", "Appts"],
      s.campaigns.slice(0, 6).map((c) => [c.name, c.calls, c.interested, c.appointments])),
  );
}

function waiting(w: Briefing["work"]) {
  return section("Waiting for you",
    stats([
      { label: "Approvals", value: w.pendingApprovals },
      { label: "Tasks due today", value: w.tasksDueToday },
      { label: "Overdue tasks", value: w.overdueTasks, ...(w.overdueTasks ? { tone: "danger" as const } : {}) },
      { label: "Conversations waiting", value: w.conversationsWaiting, ...(w.conversationsWaiting ? { tone: "warning" as const } : {}) },
    ]),
    keyValues([
      ["Expenses to approve", w.expensesToApprove],
      ["Finance checks open", w.financeFlagsOpen],
      ...(w.expensesYesterday.count
        ? [["Expenses recorded yesterday", `${w.expensesYesterday.count} (${w.expensesYesterday.totals.map(amount).join(", ")})`] as [Content, Content]]
        : []),
    ]),
  );
}

/** The briefing email: HTML digest plus the plain-text briefing. */
export function briefingEmail(b: Briefing, brand: EmailBrand): { html: string; text: string } {
  const name = brand.appName || "Your business";
  const attention = needsAttention(b);
  const overview = [
    b.holidayHomes ? `${plural(b.holidayHomes.checkIns.length, "check-in")}, ${plural(b.holidayHomes.checkOuts.length, "check-out")}` : "",
    b.sales?.campaigns.length ? `${plural(b.sales.totals.calls, "call")} yesterday` : "",
  ].filter(Boolean);
  const preheader = [...attention, ...overview].slice(0, 4).join(" · ") || "Nothing needs you today.";
  const htmlBody = renderEmail({ ...brand, appName: name }, {
    preheader,
    reason: "a daily briefing is scheduled for your account (change it on the Briefing page).",
    body: [
      heading("Your daily briefing"),
      paragraph(html`${longDate(b.date)} ${muted(`· ${b.timezone}`)}`),
      attention.length
        ? callout(html`<strong>Needs you today:</strong> ${attention.join(", ")}.`, b.holidayHomes?.emergencies || b.work.overdueTasks ? "danger" : "warning")
        : callout(html`<strong>All clear.</strong> Nothing urgent is waiting for you.`, "success"),
      b.holidayHomes ? holidayHomes(b.holidayHomes) : null,
      b.sales ? calling(b.sales) : null,
      waiting(b.work),
      button("Open today's briefing", `${brand.baseUrl ?? ""}/app/briefing`),
    ],
  });
  return { html: htmlBody, text: briefingText(b, name) };
}
