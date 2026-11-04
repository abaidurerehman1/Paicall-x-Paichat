/**
 * HHO-08: a ticket's full history (who did what, when), its cost summary and its response times.
 */
import { Link } from "wouter";
import {
  AlertTriangle, ArrowRight, Bell, Bot, CalendarClock, CheckCircle2, CreditCard, FileText, ListChecks, MessageCircle, MessageSquare, Receipt,
  Send, ShieldCheck, StickyNote, Timer, User, Users, Wrench,
} from "lucide-react";
import { SLA_STAGE_LABEL, lateText, type SlaStage, type SlaState } from "@shared/maintenance-sla";
import { fmtMoney, type HistoryItem, type TicketCost, type TicketSla } from "./maintenance";

const when = (v: string) => new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const KIND: Record<string, { icon: typeof Bell; label: string; className?: string }> = {
  created: { icon: Wrench, label: "Opened" },
  status: { icon: ArrowRight, label: "Status" },
  note: { icon: StickyNote, label: "Note" },
  guest_message: { icon: MessageCircle, label: "Guest", className: "text-sky-600 dark:text-sky-400" },
  reply: { icon: MessageSquare, label: "Reply" },
  guest_update: { icon: Send, label: "Update to guest" },
  approval: { icon: ShieldCheck, label: "Approval" },
  booking: { icon: CalendarClock, label: "Supplier booked" },
  visit: { icon: CalendarClock, label: "Visit" },
  quote: { icon: FileText, label: "Quote" },
  expense: { icon: CheckCircle2, label: "Approved cost" },
  invoice: { icon: Receipt, label: "Invoice" },
  payment: { icon: CreditCard, label: "Payment" },
  money: { icon: Receipt, label: "Ledger" },
  task: { icon: ListChecks, label: "Task" },
  alert: { icon: Bell, label: "Alert" },
  escalation: { icon: AlertTriangle, label: "Escalation", className: "text-red-600 dark:text-red-400" },
  rating: { icon: CheckCircle2, label: "Rating" },
  quote_round: { icon: Users, label: "Quotes" }, // HHO-10
  supplier_message: { icon: MessageSquare, label: "Supplier", className: "text-violet-600 dark:text-violet-400" }, // HHO-10 / HHO-13
};

export function HistoryList({ items }: { items: HistoryItem[] }) {
  return (
    <ol className="space-y-3" data-testid="ticket-history">
      {items.map((h) => {
        const k = KIND[h.kind] ?? KIND.note;
        const Icon = k.icon;
        const ActorIcon = h.actor.type === "ai" ? Bot : User;
        return (
          <li key={h.id} className="flex gap-3 text-sm" data-testid={`history-${h.kind}`}>
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${k.className ?? "text-muted-foreground"}`} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                <span>{when(h.at)}</span><span>·</span><span>{k.label}</span><span>·</span>
                <span className="inline-flex items-center gap-1 font-medium text-foreground" data-testid="history-actor"><ActorIcon className="h-3 w-3" />{h.actor.label}</span>
              </div>
              <div className="whitespace-pre-wrap break-words">{h.link ? <Link href={h.link} className="hover:underline">{h.title}</Link> : h.title}</div>
            </div>
          </li>
        );
      })}
      {!items.length && <li className="text-sm text-muted-foreground">Nothing yet.</li>}
    </ol>
  );
}

export function CostSummary({ cost }: { cost: TicketCost[] | null }) {
  if (!cost?.length) return <p className="text-sm text-muted-foreground" data-testid="ticket-cost-none">No costs recorded yet.</p>;
  return (
    <div className="space-y-3" data-testid="ticket-cost">
      {cost.map((c) => {
        const row = (label: string, value: number | null, testId: string, strong = false) => (
          <div className={`flex justify-between gap-2 ${strong ? "font-semibold" : ""}`}><span className={strong ? "" : "text-muted-foreground"}>{label}</span><span data-testid={testId}>{value == null ? "—" : fmtMoney(value, c.currency)}</span></div>
        );
        return (
          <div key={c.currency} className="space-y-1 text-sm">
            {c.quotes > 0 && (
              <div className="flex justify-between gap-2"><span className="text-muted-foreground">Quotes ({c.quotes})</span>
                <span>{c.lowestQuote === c.highestQuote ? fmtMoney(c.lowestQuote ?? 0, c.currency) : `${fmtMoney(c.lowestQuote ?? 0, c.currency)} – ${fmtMoney(c.highestQuote ?? 0, c.currency)}`}</span></div>
            )}
            {row("Approved", c.approved, "cost-approved")}
            {row("Invoiced", c.invoiced, "cost-invoiced")}
            {row("Paid", c.paid, "cost-paid")}
            <div className="border-t pt-1">{row("Final cost", c.finalCost, "cost-final", true)}</div>
            {c.outstanding > 0 ? <p className="text-xs text-amber-600 dark:text-amber-400">{fmtMoney(c.outstanding, c.currency)} still to pay</p>
              : c.settled ? <p className="text-xs text-emerald-600 dark:text-emerald-400">Paid in full</p> : null}
          </div>
        );
      })}
    </div>
  );
}

const SLA_CLASS: Record<SlaState, string> = {
  off: "bg-muted text-muted-foreground", on_track: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", due_soon: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  overdue: "bg-red-600 text-white", met: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", missed: "bg-red-500/15 text-red-700 dark:text-red-300",
};
const SLA_TEXT: Record<SlaState, string> = { off: "No limit", on_track: "On track", due_soon: "Due soon", overdue: "Overdue", met: "Met", missed: "Resolved late" };

export function SlaBadge({ state, overdue = [] }: { state: SlaState; overdue?: SlaStage[] }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ${SLA_CLASS[state]}`} data-testid="sla-badge">
      <Timer className="h-3 w-3" />{SLA_TEXT[state]}{state === "overdue" && overdue.length ? `: ${overdue.map((s) => SLA_STAGE_LABEL[s].toLowerCase()).join(", ")}` : ""}
    </span>
  );
}

export function SlaPanel({ sla }: { sla: TicketSla }) {
  const stages: Array<{ stage: SlaStage; by: string | null }> = [
    { stage: "schedule", by: sla.scheduleBy }, ...(sla.visitBy ? [{ stage: "visit" as SlaStage, by: sla.visitBy }] : []), { stage: "resolve", by: sla.resolveBy },
  ];
  return (
    <div className="space-y-2 text-sm" data-testid="ticket-sla">
      <SlaBadge state={sla.state} overdue={sla.overdue.map((o) => o.stage)} />
      {sla.state !== "off" && (
        <ul className="space-y-1">
          {stages.map(({ stage, by }) => {
            const late = sla.overdue.find((o) => o.stage === stage);
            const open = sla.open.some((o) => o.stage === stage);
            return (
              <li key={stage} className="flex justify-between gap-2" data-testid={`sla-${stage}`}>
                <span className="text-muted-foreground">{SLA_STAGE_LABEL[stage]} by</span>
                <span className={late ? "font-medium text-red-600 dark:text-red-400" : open ? "" : "text-muted-foreground line-through"}>
                  {by ? when(by) : "—"}{late ? ` (${lateText(late.minutesLate)} late)` : ""}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">Overdue tickets are escalated to you on WhatsApp and in the app. Limits: Maintenance → Response times.</p>
    </div>
  );
}
