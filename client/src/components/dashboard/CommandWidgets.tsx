/**
 * DSH-01: what each command-dashboard widget shows (the server's /api/command-center/widgets data). Every row that
 * has its own page links to it; the card's title links to the widget's page.
 */
import { Link } from "wouter";
import { Badge } from "@/components/ui/badge";
import type { WidgetId } from "@shared/dashboard-widgets";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const n = (v: unknown) => Number(v ?? 0).toLocaleString("en-US");
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "");
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });

function Stat({ label, value, tone, testId }: { label: string; value: unknown; tone?: "warn" | "bad"; testId?: string }) {
  return (
    <div className="min-w-0 rounded-md bg-muted/40 p-2" data-testid={testId}>
      <div className={`text-xl font-semibold ${tone === "bad" ? "text-red-600" : tone === "warn" ? "text-amber-600" : ""}`}>{n(value)}</div>
      <div className="break-words text-xs text-muted-foreground">{label}</div>
    </div>
  );
}

/** Up to three tiles a row, fewer when the widget is narrow (so labels never run into each other). */
const Stats = ({ children }: { children: React.ReactNode }) => (
  <div className="grid grid-cols-[repeat(auto-fit,minmax(6.5rem,1fr))] gap-2">{children}</div>
);

function Rows({ items, empty }: { items: Array<{ key: string; main: React.ReactNode; side?: React.ReactNode; link?: string | null }>; empty: string }) {
  if (!items.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="divide-y text-sm">
      {items.map((i) => {
        const body = <div className="flex items-center justify-between gap-2 py-1.5"><span className="min-w-0 truncate">{i.main}</span>{i.side && <span className="shrink-0 text-xs text-muted-foreground">{i.side}</span>}</div>;
        return <li key={i.key}>{i.link ? <Link href={i.link} className="block hover:underline">{body}</Link> : body}</li>;
      })}
    </ul>
  );
}

export function WidgetBody({ id, data }: { id: WidgetId; data: Any }) {
  switch (id) {
    case "attention":
      return (
        <div className="space-y-2">
          <Stats><Stat label="Waiting" value={data.total} testId="w-attention-total" /><Stat label="Critical" value={data.critical} tone={data.critical ? "bad" : undefined} /><Stat label="Types" value={Object.values((data.counts ?? {}) as Record<string, number>).filter((x) => x > 0).length} /></Stats>
          <Rows empty="Nothing needs you right now." items={(data.items as Any[]).map((i, k) => ({
            key: String(k), link: i.link, main: <>{i.severity === "critical" && <Badge variant="destructive" className="mr-1">!</Badge>}{i.title}</>, side: i.detail,
          }))} />
        </div>
      );
    case "pipeline":
      return (
        <div className="space-y-3">
          <div className="flex gap-4 text-sm"><span><b>{n(data.newLeads7d)}</b> new leads this week</span><span className="text-muted-foreground">{n(data.newLeadsToday)} today</span></div>
          {(data.pipelines as Any[]).map((p) => (
            <div key={p.id} data-testid={`w-pipeline-${p.id}`}>
              <div className="mb-1 flex justify-between text-sm font-medium"><span>{p.name}</span><span className="text-muted-foreground">{n(p.total)} leads</span></div>
              <div className="flex flex-wrap gap-1">
                {(p.stages as Any[]).map((s) => (
                  <span key={s.id} className="rounded px-2 py-0.5 text-xs" style={{ background: `${s.color}22`, borderLeft: `3px solid ${s.color}` }}>{s.name} <b>{n(s.count)}</b></span>
                ))}
              </div>
            </div>
          ))}
        </div>
      );
    case "campaigns": {
      const m = data.messaging;
      return (
        <div className="space-y-2">
          <Stats><Stat label="Running" value={m.running} testId="w-campaigns-running" /><Stat label="Awaiting approval" value={m.awaitingApproval} tone={m.awaitingApproval ? "warn" : undefined} /><Stat label="Drafts" value={m.drafts} /></Stats>
          <Rows empty="No campaigns launched yet." items={(m.recent as Any[]).map((c) => ({ key: c.id, link: c.link, main: c.name, side: `${n(c.enrolled)} sent · ${n(c.engaged)} engaged · ${n(c.replies)} replies` }))} />
          {data.calling && <p className="text-xs text-muted-foreground" data-testid="w-campaigns-calling">AI calls this week: {n(data.calling.calls)} · {n(data.calling.connected)} answered · {n(data.calling.interested)} interested · {n(data.calling.appointments)} booked</p>}
        </div>
      );
    }
    case "appointments":
      return (
        <div className="space-y-2">
          <Stats><Stat label="Today" value={data.today} testId="w-appointments-today" /><Stat label="Next 7 days" value={data.next7} /><Stat label="Shown" value={data.upcoming.length} /></Stats>
          <Rows empty="No appointments in the next 7 days." items={(data.upcoming as Any[]).map((a) => ({ key: a.id, main: <><b>{a.name || "—"}</b> {a.service ? `· ${a.service}` : ""}</>, side: `${day(a.date)} ${a.time ?? ""}` }))} />
        </div>
      );
    case "conversations":
      return <Stats><Stat label="Waiting for you" value={data.waitingStaff} tone={data.waitingStaff ? "warn" : undefined} testId="w-conversations-waiting" /><Stat label="Unread" value={data.unread} /><Stat label="Open" value={data.open} /></Stats>;
    case "ai_employees":
      return (
        <div className="space-y-2">
          <Stats><Stat label="Conversations" value={data.totals.conversations} /><Stat label="Qualified" value={data.totals.qualified} /><Stat label="Booked" value={data.totals.appointments} /></Stats>
          <Rows empty="No AI employees yet." items={(data.employees as Any[]).map((e) => ({ key: e.id, link: `/app/ai-employees`, main: <>{e.name} <span className="text-xs text-muted-foreground">{e.role}</span></>, side: `${n(e.conversations)} handled` }))} />
        </div>
      );
    case "tasks":
      return (
        <div className="space-y-2">
          <Stats><Stat label="Overdue" value={data.overdue} tone={data.overdue ? "bad" : undefined} testId="w-tasks-overdue" /><Stat label="Due today" value={data.dueToday} /><Stat label="Shown" value={data.items.length} /></Stats>
          <Rows empty="Nothing due today." items={(data.items as Any[]).map((t) => ({ key: t.id, link: t.link, main: <>#{t.number} {t.title}</>, side: `${t.overdue ? "overdue · " : ""}${t.assignee ?? "unassigned"}` }))} />
        </div>
      );
    case "approvals":
      return (
        <div className="space-y-2">
          <Stats><Stat label="Approvals" value={data.pending} tone={data.pending ? "warn" : undefined} testId="w-approvals-pending" /><Stat label="Expenses" value={data.expensesToApprove} /><Stat label="Shown" value={data.items.length} /></Stats>
          <Rows empty="Nothing waiting for approval." items={(data.items as Any[]).map((i, k) => ({ key: String(k), link: i.link, main: i.title, side: i.detail }))} />
        </div>
      );
    case "arrivals":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <div data-testid="w-arrivals-in"><h4 className="mb-1 text-sm font-medium">Arriving ({data.checkIns.length})</h4>
            <Rows empty="No check-ins today." items={(data.checkIns as Any[]).map((s) => ({ key: s.id, link: "/app/reservations", main: <><b>{s.guest}</b> · {s.property}</>, side: s.time ?? "" }))} /></div>
          <div data-testid="w-arrivals-out"><h4 className="mb-1 text-sm font-medium">Leaving ({data.checkOuts.length})</h4>
            <Rows empty="No check-outs today." items={(data.checkOuts as Any[]).map((s) => ({ key: s.id, link: "/app/reservations", main: <><b>{s.guest}</b> · {s.property}</>, side: s.time ?? "" }))} /></div>
        </div>
      );
    case "cleaning":
      return (
        <div className="space-y-2">
          <Stats><Stat label="Today" value={data.total} testId="w-cleaning-total" /><Stat label="Done" value={data.done} /><Stat label="Unassigned" value={data.unassigned} tone={data.unassigned ? "warn" : undefined} /></Stats>
          <Rows empty="No cleaning today." items={(data.tasks as Any[]).map((t) => ({ key: t.id, link: `/app/tasks/${t.id}`, main: <>{t.property ?? t.title}</>, side: `${t.status.replace(/_/g, " ")} · ${t.assignee ?? "unassigned"}${t.dueAt ? ` · ${time(t.dueAt)}` : ""}` }))} />
        </div>
      );
    case "issues":
      return (
        <div className="space-y-2">
          <Stats><Stat label="Open" value={data.open} testId="w-issues-open" /><Stat label="Emergencies" value={data.emergencies} tone={data.emergencies ? "bad" : undefined} /><Stat label="Work today" value={data.maintenanceToday.length} /></Stats>
          <Rows empty="No new issues." items={(data.newIssues as Any[]).map((t) => ({ key: t.id, link: `/app/maintenance/${t.id}`, main: <>#{t.number} {t.title}</>, side: `${t.property ?? ""} · ${t.urgency}` }))} />
        </div>
      );
    case "quotes":
      return (
        <div className="space-y-2">
          <p className="text-sm"><b>{n(data.roundsOpen)}</b> open quote request(s)</p>
          <Rows empty="No open quote requests." items={(data.rounds as Any[]).map((r) => ({ key: r.id, link: r.link, main: <>#{r.number} {r.title}</>, side: `${r.quoted}/${r.asked} quoted` }))} />
        </div>
      );
    case "expenses":
      return (
        <div className="space-y-2">
          <Stats><Stat label="To approve" value={data.toApprove} tone={data.toApprove ? "warn" : undefined} testId="w-expenses-approve" /><Stat label="Yesterday" value={data.yesterday.count} /><Stat label="Checks open" value={data.financeFlagsOpen} /></Stats>
          {(data.yesterday.totals as Any[]).length > 0 && <p className="text-xs text-muted-foreground">Spent yesterday: {(data.yesterday.totals as Any[]).map((t) => `${t.currency} ${n(t.amount)}`).join(" · ")}</p>}
        </div>
      );
    case "calls":
      return (
        <div className="space-y-2">
          <Stats><Stat label="Calls" value={data.totals.calls} testId="w-calls-total" /><Stat label="Answered" value={data.totals.connected} /><Stat label="Booked" value={data.totals.appointments} /></Stats>
          <Rows empty="No calls this week." items={(data.campaigns as Any[]).map((c) => ({ key: c.id, link: `/app/campaigns/${c.id}`, main: c.name, side: `${n(c.calls)} calls · ${n(c.interested)} interested` }))} />
          <Link href="/app/call-dashboard" className="text-xs text-primary underline">Full call analytics</Link>
        </div>
      );
  }
}
