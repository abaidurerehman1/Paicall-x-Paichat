/**
 * HHO-06: /app/operations — the operations calendar.
 *   Today         every arrival, departure and turnover clean (cleaner, progress, photos, inspection)
 *   Week          properties × days: stays, check-ins / outs with times, same-day turnovers, gaps,
 *                 early check-in / late checkout flags, each clean's state
 *   Status board  each property's live status (occupied → needs cleaning → cleaning → inspecting →
 *                 ready), its current clean and the next arrival; most urgent first
 * Refreshes every 15 seconds, so it follows the cleaners as they work.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarClock, Camera, ChevronLeft, ChevronRight, ListChecks, Loader2, LogIn, LogOut, ShieldCheck, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/layout/PageHeader";
import { errText } from "@/components/calling/api";
import {
  PROPERTY_STATUS_LABEL, TURNOVER_STATE_LABEL, addDays, arrivalTimeOf, dayAt, departureTimeOf, gapsAt, nextArrival, stayFlags, turnoverState,
  type OpsProperty, type OpsStay, type OpsTurnover, type TurnoverState,
} from "@shared/operations";

const HH = "/api/holiday-homes";
type Ops = {
  timeZone: string; today: string; from: string; to: string; properties: OpsProperty[]; stays: OpsStay[]; turnovers: OpsTurnover[];
  alertMinutes: number; inspectionRequired: boolean; photosRequired: number;
};

const STATUS_CLASS: Record<string, string> = {
  ready: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  occupied: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  vacant_dirty: "bg-red-500/15 text-red-700 dark:text-red-300",
  cleaning: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  inspecting: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  blocked: "bg-muted text-muted-foreground",
  maintenance: "bg-red-500/15 text-red-700 dark:text-red-300",
};
const STATE_CLASS: Record<TurnoverState, string> = {
  done: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  inspecting: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  late: "bg-red-600 text-white",
  at_risk: "bg-red-500/15 text-red-700 dark:text-red-300",
  in_progress: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  unassigned: "bg-red-500/15 text-red-700 dark:text-red-300",
  planned: "bg-muted text-muted-foreground",
};
const URGENCY: Record<TurnoverState, number> = { late: 0, at_risk: 1, unassigned: 2, in_progress: 3, inspecting: 4, planned: 5, done: 6 };

function Pill({ className, children, testId }: { className: string; children: React.ReactNode; testId?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ${className}`} data-testid={testId}>{children}</span>;
}
const StatusPill = ({ status }: { status: string }) => <Pill className={STATUS_CLASS[status] ?? "bg-muted"} testId="ops-status">{PROPERTY_STATUS_LABEL[status] ?? status}</Pill>;

const dayLabel = (day: string, today: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  const name = day === today ? "Today" : day === addDays(today, 1) ? "Tomorrow" : d.toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" });
  return `${name} ${d.toLocaleDateString(undefined, { day: "numeric", month: "short", timeZone: "UTC" })}`;
};
const clock = (iso: string, zone: string) => new Intl.DateTimeFormat(undefined, { timeZone: zone, hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const firstName = (n: string) => n.split(" ")[0];

/** One turnover clean: its state, cleaner, checklist / photo progress and inspection. */
function TurnoverLine({ t, p, ops, compact = false }: { t: OpsTurnover; p: OpsProperty; ops: Ops; compact?: boolean }) {
  const state = turnoverState(t, Date.now(), ops.alertMinutes);
  if (compact) {
    return (
      <Link href={`/app/tasks/${t.taskId}`}>
        <Pill className={`${STATE_CLASS[state]} cursor-pointer`} testId={`ops-week-turnover-${t.taskId}`}>
          <Sparkles className="h-3 w-3" />{t.assignee ? firstName(t.assignee.name) : "No cleaner"}
        </Pill>
      </Link>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid={`ops-turnover-${t.taskId}`}>
      <Link href={`/app/tasks/${t.taskId}`} className="inline-flex items-center gap-1 font-medium hover:underline"><Sparkles className="h-4 w-4" />Clean #{t.number}</Link>
      <Pill className={STATE_CLASS[state]} testId="ops-turnover-state">{TURNOVER_STATE_LABEL[state]}</Pill>
      <span data-testid="ops-cleaner" className={t.assignee ? "" : "font-medium text-red-600 dark:text-red-400"}>{t.assignee ? t.assignee.name : "No cleaner assigned"}</span>
      {t.checklistTotal > 0 && <span className="inline-flex items-center gap-1 text-muted-foreground"><ListChecks className="h-3.5 w-3.5" />{t.checklistDone}/{t.checklistTotal}</span>}
      <span className="inline-flex items-center gap-1 text-muted-foreground"><Camera className="h-3.5 w-3.5" />{t.photos}{ops.photosRequired ? `/${ops.photosRequired}` : ""}</span>
      {t.deadlineAt && <span className="text-muted-foreground">ready by {clock(t.deadlineAt, p.timeZone)}</span>}
      {t.inspection && (
        <Link href={`/app/tasks/${t.inspection.taskId}`} className="inline-flex items-center gap-1 text-muted-foreground hover:underline" data-testid="ops-inspection">
          <ShieldCheck className="h-3.5 w-3.5" />Inspection #{t.inspection.number}: {t.inspection.status === "completed" ? "passed" : t.inspection.status.replace("_", " ")}
          {t.inspection.assignee ? ` (${t.inspection.assignee.name})` : ""}
        </Link>
      )}
    </div>
  );
}

function StayLine({ s, p, kind }: { s: OpsStay; p: OpsProperty; kind: "arrival" | "departure" }) {
  const f = stayFlags(s, p);
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" data-testid={`ops-${kind}`}>
      {kind === "arrival" ? <LogIn className="h-4 w-4 text-sky-600" /> : <LogOut className="h-4 w-4 text-muted-foreground" />}
      <span className="font-medium">{kind === "arrival" ? "Arrives" : "Leaves"} {kind === "arrival" ? arrivalTimeOf(s, p) : departureTimeOf(s, p)}</span>
      <span>{s.guestName ?? "Guest"}{s.guestsCount ? ` · ${s.guestsCount} guests` : ""}</span>
      {kind === "arrival" && f.earlyCheckIn && <Pill className="bg-amber-500/15 text-amber-700 dark:text-amber-300" testId="ops-flag-early">Early check-in</Pill>}
      {kind === "departure" && f.lateCheckOut && <Pill className="bg-amber-500/15 text-amber-700 dark:text-amber-300" testId="ops-flag-late">Late checkout</Pill>}
    </div>
  );
}

// ── Today ────────────────────────────────────────────────────────────────────────────

function TodayView({ ops }: { ops: Ops }) {
  const day = ops.today;
  const rows = ops.properties.map((p) => {
    const d = dayAt(p.id, ops.stays, day);
    const cleans = ops.turnovers.filter((t) => t.propertyId === p.id && (t.checkOut === day || (t.checkOut < day && turnoverState(t, Date.now(), ops.alertMinutes) !== "done")));
    return { p, d, cleans };
  }).filter((r) => r.d.departures.length || r.d.arrivals.length || r.cleans.length);
  const count = (f: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + f(r), 0);
  return (
    <div className="space-y-3" data-testid="ops-today">
      <div className="flex flex-wrap gap-2 text-sm">
        <Badge variant="outline" data-testid="ops-count-departures">{count((r) => r.d.departures.length)} departures</Badge>
        <Badge variant="outline" data-testid="ops-count-arrivals">{count((r) => r.d.arrivals.length)} arrivals</Badge>
        <Badge variant="outline" data-testid="ops-count-turnovers">{count((r) => r.cleans.length)} cleans</Badge>
        {count((r) => (r.d.sameDay ? 1 : 0)) > 0 && <Badge variant="destructive">{count((r) => (r.d.sameDay ? 1 : 0))} same-day turnover(s)</Badge>}
      </div>
      {!rows.length ? <Card className="p-6 text-sm text-muted-foreground" data-testid="ops-today-empty">No arrivals, departures or cleans today.</Card> : rows.map(({ p, d, cleans }) => (
        <Card key={p.id} className={`space-y-2 p-4 ${d.sameDay ? "border-amber-500/60" : ""}`} data-testid={`ops-today-${p.id}`}>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/app/properties/${p.id}`} className="font-semibold hover:underline">{p.name}</Link>
            <StatusPill status={p.status} />
            {d.sameDay && <Pill className="bg-amber-500/15 text-amber-700 dark:text-amber-300" testId="ops-same-day">Same-day turnover</Pill>}
          </div>
          {d.departures.map((s) => <StayLine key={s.id} s={s} p={p} kind="departure" />)}
          {cleans.map((t) => <TurnoverLine key={t.taskId} t={t} p={p} ops={ops} />)}
          {d.arrivals.map((s) => <StayLine key={s.id} s={s} p={p} kind="arrival" />)}
        </Card>
      ))}
    </div>
  );
}

// ── Week ─────────────────────────────────────────────────────────────────────────────

function WeekView({ ops }: { ops: Ops }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(ops.from, i));
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[900px] table-fixed text-xs" data-testid="ops-week">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="w-44 p-2 font-medium">Property</th>
            {days.map((d) => <th key={d} className={`p-2 font-medium ${d === ops.today ? "text-foreground" : ""}`}>{dayLabel(d, ops.today)}</th>)}
          </tr>
        </thead>
        <tbody>
          {ops.properties.map((p) => {
            const gaps = gapsAt(p.id, ops.stays, ops.from, ops.to);
            return (
              <tr key={p.id} className="border-b align-top">
                <td className="p-2">
                  <Link href={`/app/properties/${p.id}`} className="block truncate font-medium hover:underline">{p.name}</Link>
                  <StatusPill status={p.status} />
                </td>
                {days.map((day) => {
                  const d = dayAt(p.id, ops.stays, day);
                  const cleans = ops.turnovers.filter((t) => t.propertyId === p.id && t.checkOut === day);
                  const gap = gaps.find((g) => g.from <= day && day < g.to);
                  return (
                    <td key={day} className={`space-y-1 p-2 ${d.sameDay ? "bg-amber-500/10" : d.night ? "bg-sky-500/5" : ""}`} data-testid={`ops-cell-${p.id}-${day}`}>
                      {d.departures.map((s) => (
                        <div key={s.id} className="flex items-center gap-1"><LogOut className="h-3 w-3" />{departureTimeOf(s, p)}
                          {stayFlags(s, p).lateCheckOut && <span className="text-amber-600" title="Late checkout">late</span>}</div>
                      ))}
                      {cleans.map((t) => <TurnoverLine key={t.taskId} t={t} p={p} ops={ops} compact />)}
                      {d.arrivals.map((s) => (
                        <div key={s.id} className="flex items-center gap-1 text-sky-700 dark:text-sky-300"><LogIn className="h-3 w-3" />{arrivalTimeOf(s, p)} {s.guestName ? firstName(s.guestName) : ""}
                          {stayFlags(s, p).earlyCheckIn && <span className="text-amber-600" title="Early check-in">early</span>}</div>
                      ))}
                      {d.sameDay && <div className="font-medium text-amber-700 dark:text-amber-300">Same day</div>}
                      {d.night?.kind === "block" && <div className="text-muted-foreground">Blocked</div>}
                      {!d.night && !d.arrivals.length && gap && (
                        <div className={gap.short ? "text-amber-600" : "text-muted-foreground"} data-testid="ops-gap">{gap.short ? `${gap.nights}-night gap` : "Free"}</div>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </Card>
  );
}

// ── Status board ─────────────────────────────────────────────────────────────────────

function BoardView({ ops }: { ops: Ops }) {
  const cards = ops.properties.map((p) => {
    const mine = ops.turnovers.filter((t) => t.propertyId === p.id && t.checkOut <= ops.today).sort((a, b) => b.checkOut.localeCompare(a.checkOut));
    const current = mine.find((t) => turnoverState(t, Date.now(), ops.alertMinutes) !== "done") ?? mine[0] ?? null;
    const state = current ? turnoverState(current, Date.now(), ops.alertMinutes) : null;
    return { p, current, state, next: nextArrival(p.id, ops.stays, ops.today) };
  }).sort((a, b) => (a.state && a.state !== "done" ? URGENCY[a.state] : 9) - (b.state && b.state !== "done" ? URGENCY[b.state] : 9) || a.p.name.localeCompare(b.p.name));
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="ops-board">
      {cards.map(({ p, current, state, next }) => (
        <Card key={p.id} className={`space-y-2 p-4 ${state === "late" || state === "at_risk" ? "border-red-500/60" : ""}`} data-testid={`ops-board-${p.id}`}>
          <div className="flex items-start justify-between gap-2">
            <Link href={`/app/properties/${p.id}`} className="font-semibold hover:underline">{p.name}</Link>
            <StatusPill status={p.status} />
          </div>
          <div className="text-xs text-muted-foreground">since {new Date(p.statusChangedAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: p.timeZone })}</div>
          {current && state !== "done" && <TurnoverLine t={current} p={p} ops={ops} />}
          {(state === "late" || state === "at_risk") && (
            <div className="flex items-center gap-1 text-sm font-medium text-red-600 dark:text-red-400"><AlertTriangle className="h-4 w-4" />Not ready and guests arrive soon</div>
          )}
          <div className="text-sm" data-testid="ops-next-arrival">
            {next ? <>Next arrival: <span className="font-medium">{dayLabel(next.checkIn, ops.today)} {arrivalTimeOf(next, p)}</span> · {next.guestName ?? "Guest"}</> : <span className="text-muted-foreground">No arrival booked</span>}
          </div>
        </Card>
      ))}
      {!cards.length && <Card className="p-6 text-sm text-muted-foreground">Add a property to see it here.</Card>}
    </div>
  );
}

export default function OperationsPage() {
  const [tab, setTab] = useState("today");
  const [weekFrom, setWeekFrom] = useState<string | null>(null);
  useEffect(() => { document.title = "Operations calendar"; }, []);
  const from = tab === "week" ? weekFrom : null;
  const { data, isLoading, error } = useQuery<{ data: Ops }>({
    queryKey: [`${HH}/operations?days=7${from ? `&from=${from}` : ""}`], refetchInterval: 15_000, refetchOnMount: "always",
  });
  const ops = data?.data;
  const range = useMemo(() => (ops ? `${dayLabel(ops.from, ops.today)} – ${dayLabel(ops.to, ops.today)}` : ""), [ops]);

  return (
    <div className="space-y-6">
      <PageHeader icon={CalendarClock} title="Operations calendar"
        description="Arrivals, departures and turnover cleans across your properties, and each property's live status. A property turns Ready only once its clean is done and inspected." />
      <Tabs value={tab} onValueChange={setTab}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList>
            <TabsTrigger value="today" data-testid="tab-ops-today">Today</TabsTrigger>
            <TabsTrigger value="week" data-testid="tab-ops-week">Week</TabsTrigger>
            <TabsTrigger value="board" data-testid="tab-ops-board">Status board</TabsTrigger>
          </TabsList>
          {tab === "week" && ops && (
            <div className="flex items-center gap-2 text-sm">
              <Button size="icon" variant="outline" aria-label="Previous week" onClick={() => setWeekFrom(addDays(ops.from, -7))} data-testid="button-week-prev"><ChevronLeft className="h-4 w-4" /></Button>
              <span className="min-w-[190px] text-center" data-testid="ops-week-range">{range}</span>
              <Button size="icon" variant="outline" aria-label="Next week" onClick={() => setWeekFrom(addDays(ops.from, 7))} data-testid="button-week-next"><ChevronRight className="h-4 w-4" /></Button>
              {weekFrom && <Button size="sm" variant="ghost" onClick={() => setWeekFrom(null)}>This week</Button>}
            </div>
          )}
        </div>
        {isLoading ? <Loader2 className="mt-6 h-5 w-5 text-muted-foreground" />
          : error ? <Card className="mt-4 p-4 text-sm text-destructive">{errText(error)}</Card>
          : ops && (
            <>
              <TabsContent value="today" className="mt-4"><TodayView ops={ops} /></TabsContent>
              <TabsContent value="week" className="mt-4"><WeekView ops={ops} /></TabsContent>
              <TabsContent value="board" className="mt-4"><BoardView ops={ops} /></TabsContent>
            </>
          )}
      </Tabs>
      {ops && <p className="text-xs text-muted-foreground">Times are each property's local time ({ops.timeZone} by default). Updates every 15 seconds.</p>}
    </div>
  );
}
