/**
 * HHO-08: overdue tickets are escalated (every minute, server/holiday-homes/jobs.ts). Limits per
 * urgency: Maintenance → Response times (holiday-homes settings, maintenanceSla); stages and levels:
 * shared/maintenance-sla.ts.
 *
 * Each overdue stage is escalated once (level 1), and again if still open one more limit later
 * (level 2) — recorded in maintenance_ticket_escalations, so even two servers send it once. The
 * host / coordinator gets it in the app and on WhatsApp, with the suggested next step; the
 * escalation is on the ticket's history.
 */
import { pool } from "../../db";
import { utcQuery } from "../../utils/utc-query";
import { getDomain } from "../../utils/domain";
import { importPlugin } from "../../utils/plugin-import";
import { NotificationService } from "../../services/notification-service";
import { getWorkspaceSettings, isModuleEnabled } from "../../services/workspace";
import { SLA_STAGE_LABEL, lateText, slaFor, type MaintenanceSla, type SlaOverdue } from "@shared/maintenance-sla";
import { coordinatorPhone } from "../../staff/coordinator";
import { getHolidayHomesSettings } from "../settings";
import { addEvent, getTicket, type Actor, type Ticket } from "./tickets";

const WATCH: Actor = { type: "system", label: "Response-time watch" };
const OPEN = `('reported', 'triaged', 'quoting', 'awaiting_approval', 'scheduled', 'in_progress')`;

const inZone = (iso: string, zone: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

/** The ticket's response-time view for the API (deadlines, open stages, overdue, state). */
export async function ticketSla(userId: string, t: Ticket) {
  const sla = (await getHolidayHomesSettings(userId)).maintenanceSla;
  return slaFor(t, sla);
}

/** What to do next, given where the ticket is stuck. */
async function nextStep(userId: string, t: Ticket, o: SlaOverdue) {
  const supplier = t.supplierId
    ? (await utcQuery(pool, `SELECT name, coalesce(whatsapp, phone) AS phone FROM suppliers WHERE id = $1`, [t.supplierId])).rows[0] as { name: string; phone: string | null } | undefined
    : undefined;
  const call = supplier ? `${supplier.name}${supplier.phone ? ` (${supplier.phone})` : ""}` : "the supplier";
  if (o.stage === "visit") return `The booked visit has not started: call ${call}, or book someone else.`;
  if (t.status === "in_progress") return `Ask ${call} when it will be fixed.`;
  if (t.status === "scheduled") return `Check with ${call} that the visit is still on.`;
  if (t.status === "awaiting_approval") return "The booking is waiting for approval: remind the approver (Approvals), or approve it.";
  if (t.status === "quoting") return "Chase the quotes, or book a supplier now.";
  const { rows } = await utcQuery(pool,
    `SELECT name, preferred FROM suppliers WHERE user_id = $1 AND archived_at IS NULL AND $2 = ANY(categories) ORDER BY preferred DESC, name LIMIT 1`, [userId, t.category]);
  return rows[0] ? `Book a supplier — e.g. ${rows[0].name}${rows[0].preferred ? " (preferred)" : ""}.` : "Add a supplier for this kind of repair and book them.";
}

async function escalate(userId: string, t: Ticket, o: SlaOverdue, zone: string) {
  const late = lateText(o.minutesLate);
  const title = `${o.level === 2 ? "Still overdue" : "Overdue"}: ticket #${t.number} — ${SLA_STAGE_LABEL[o.stage].toLowerCase()} (${late} late)`;
  const next = await nextStep(userId, t, o);
  const message = `${t.title} at ${t.propertyName ?? "the property"} (${t.urgency.replace("_", " ")}). ${SLA_STAGE_LABEL[o.stage]} was due ${inZone(o.deadline, zone)}. Next: ${next}`;
  const link = `/app/maintenance/${t.id}`;
  await NotificationService.create({ userId, type: "maintenance_ticket", title: title.slice(0, 200), message: message.slice(0, 1000), link, priority: 1, displayType: "both" }).catch(() => {});
  let via = "the app";
  const phone = await coordinatorPhone(userId);
  if (phone) {
    try {
      const { metaWhatsAppService: wa } = await importPlugin("plugins/messaging/services/meta-whatsapp.service.ts");
      await wa.sendText(userId, phone, `${title}\n${message}\n${getDomain().replace(/\/$/, "")}${link}`);
      via = "the app and WhatsApp";
    } catch (e: any) {
      console.warn("[Maintenance] escalation WhatsApp not sent:", e?.message ?? e);
    }
  }
  await addEvent(userId, t.id, "escalation", `${title} — host alerted on ${via}. Next: ${next}`,
    { stage: o.stage, level: o.level, deadline: o.deadline, minutesLate: o.minutesLate, via }, WATCH);
}

const mark = async (ticketId: string, kind: string) =>
  ((await utcQuery(pool, `INSERT INTO maintenance_ticket_escalations (ticket_id, kind) VALUES ($1, $2) ON CONFLICT (ticket_id, kind) DO NOTHING`, [ticketId, kind])).rowCount ?? 0) > 0;

/** One pass over every open ticket; returns how many escalations were sent. */
export async function runTicketEscalations(now = Date.now()) {
  const { rows } = await utcQuery(pool,
    `SELECT id, user_id, status, urgency, created_at, scheduled_for, resolved_at FROM maintenance_tickets WHERE status IN ${OPEN} ORDER BY created_at LIMIT 2000`);
  const accounts = new Map<string, Promise<{ on: boolean; sla: MaintenanceSla; zone: string }>>();
  const account = (userId: string) => {
    if (!accounts.has(userId)) {
      accounts.set(userId, (async () => ({
        on: await isModuleEnabled(userId, "holiday_homes"),
        sla: (await getHolidayHomesSettings(userId)).maintenanceSla,
        zone: (await getWorkspaceSettings(userId)).timezone || "UTC",
      }))());
    }
    return accounts.get(userId)!;
  };
  let sent = 0;
  for (const r of rows) {
    const { on, sla, zone } = await account(r.user_id);
    if (!on) continue;
    const { overdue } = slaFor({ status: r.status, urgency: r.urgency, createdAt: r.created_at, scheduledFor: r.scheduled_for, resolvedAt: r.resolved_at }, sla, now);
    for (const o of overdue) {
      try {
        const key = `${o.stage}:${o.level}:${o.deadline}`;
        // First seen already at level 2: one "still overdue" message, not two.
        if (o.level === 2) await mark(r.id, `${o.stage}:1:${o.deadline}`);
        if (!(await mark(r.id, key))) continue;
        await escalate(r.user_id, await getTicket(r.user_id, r.id), o, zone);
        sent++;
      } catch (e: any) {
        console.error(`[Maintenance] escalation of ticket ${r.id} failed:`, e?.message ?? e);
      }
    }
  }
  return sent;
}
