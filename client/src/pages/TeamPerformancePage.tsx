/**
 * OPS-07: /app/tasks/performance — how the operations team performs: completion, on-time %, time
 * to accept and to complete, declines, rework and problems, per person, per team and in total, for
 * any period; click a person for the tasks behind their numbers; export as a spreadsheet.
 */
import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, ChevronLeft, Download, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { TASKS, assigneeKey, personLabel } from "@/components/tasks/api";
import { useAssignees } from "@/components/tasks/TaskParts";
import { TASK_STATUS_LABEL, TASK_TYPES, TASK_TYPE_LABEL, type TaskStatus } from "@shared/tasks";
import { formatMinutes, type PerformanceRow } from "@shared/task-reports";

const R = `${TASKS}/reports`;
type Report = { period: { from: string; to: string; timeZone: string }; people: PerformanceRow[]; teams: PerformanceRow[]; total: PerformanceRow };
type Outcome = "on_time" | "late" | "overdue" | "open" | "no_due_time";
type PerfTask = { id: string; number: number; title: string; status: TaskStatus; dueAt: string | null; completedAt: string | null; propertyName: string | null; reopened: boolean; outcome: Outcome };

const OUTCOME: Record<Outcome, { label: string; className: string }> = {
  on_time: { label: "On time", className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  late: { label: "Late", className: "bg-red-500/15 text-red-700 dark:text-red-300" },
  overdue: { label: "Overdue", className: "bg-red-500/15 text-red-700 dark:text-red-300" },
  open: { label: "Not due yet", className: "bg-muted text-muted-foreground" },
  no_due_time: { label: "No due time", className: "bg-muted text-muted-foreground" },
};

// ── Period ───────────────────────────────────────────────────────────────────────────

type Preset = "7d" | "30d" | "month" | "last_month" | "custom";
const PRESETS: Array<[Preset, string]> = [["7d", "Last 7 days"], ["30d", "Last 30 days"], ["month", "This month"], ["last_month", "Last month"], ["custom", "Custom dates"]];
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function presetRange(p: Exclude<Preset, "custom">, now = new Date()): { from: string; to: string } {
  const day = (offset: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  if (p === "7d") return { from: iso(day(-6)), to: iso(now) };
  if (p === "30d") return { from: iso(day(-29)), to: iso(now) };
  if (p === "month") return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: iso(now) };
  return { from: iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: iso(new Date(now.getFullYear(), now.getMonth(), 0)) };
}

// ── Formatting ───────────────────────────────────────────────────────────────────────

const pct = (v: number | null) => (v == null ? "—" : `${v}%`);
function onTimeClass(v: number | null) {
  if (v == null) return "text-muted-foreground";
  return v >= 90 ? "text-emerald-600 dark:text-emerald-400" : v >= 75 ? "text-amber-600 dark:text-amber-400" : "text-red-600 dark:text-red-400";
}
const when = (d: string | null) => (d ? new Date(d).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

function Tile({ label, value, hint, testId, className = "" }: { label: string; value: string; hint?: string; testId: string; className?: string }) {
  return (
    <Card className="p-4" data-testid={testId}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${className}`}>{value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </Card>
  );
}

const COLUMNS: Array<{ label: string; title: string; cell: (r: PerformanceRow) => React.ReactNode }> = [
  { label: "Tasks", title: "Tasks due in the period (not cancelled)", cell: (r) => r.tasks },
  { label: "Done", title: "Completed, and the completion rate", cell: (r) => <>{r.completed} <span className="text-muted-foreground">({pct(r.completionRate)})</span></> },
  { label: "On time", title: "Completed by the due time, of tasks whose result is known (overdue open tasks count as late)", cell: (r) => <span className={`font-semibold ${onTimeClass(r.onTimeRate)}`}>{pct(r.onTimeRate)}</span> },
  { label: "Late", title: "Completed late, or past due and still open", cell: (r) => (r.late ? <>{r.late}{r.overdueOpen ? <span className="text-muted-foreground"> ({r.overdueOpen} open)</span> : null}</> : 0) },
  { label: "To accept", title: "Average time from being given a task to accepting it", cell: (r) => formatMinutes(r.avgAcceptMinutes) },
  { label: "To complete", title: "Average time from being given a task to completing it", cell: (r) => formatMinutes(r.avgCompleteMinutes) },
  { label: "Declined", title: "Tasks they handed back", cell: (r) => r.declined },
  { label: "Missed", title: "Not accepted within the time limit", cell: (r) => r.acceptMissed },
  { label: "Rework", title: "Tasks reopened after being completed", cell: (r) => (r.reopened ? <>{r.reopened} <span className="text-muted-foreground">({pct(r.reworkRate)})</span></> : 0) },
  { label: "Problems", title: "Tasks reported blocked", cell: (r) => r.problems },
  { label: "Checklist", title: "Checklist items ticked on completed tasks", cell: (r) => pct(r.checklistRate) },
  { label: "Photos", title: "Completed tasks with at least one photo", cell: (r) => pct(r.photoRate) },
  { label: "On site", title: "Time clocked in on the staff app", cell: (r) => (r.siteMinutes ? formatMinutes(r.siteMinutes) : "—") },
];

function PersonTasks({ row, query, onClose }: { row: PerformanceRow; query: string; onClose: () => void }) {
  const { data, isLoading, error } = useQuery<{ data: PerfTask[] }>({ queryKey: [`${R}/team/tasks?${query}&assignee=${encodeURIComponent(row.key)}`] });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl" data-testid="perf-person-tasks">
        <DialogHeader>
          <DialogTitle>{row.name}</DialogTitle>
          <DialogDescription>{row.tasks} task(s) in the period · on time {pct(row.onTimeRate)}</DialogDescription>
        </DialogHeader>
        {isLoading ? <Loader2 className="h-5 w-5 text-muted-foreground" /> : error ? <p className="text-sm text-destructive">{errText(error)}</p> : (
          <ul className="divide-y">
            {(data?.data ?? []).map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2 py-2 text-sm" data-testid={`perf-task-${t.number}`}>
                {/* Close first: leaving the page with the dialog open would leave its overlay behind. */}
                <Link href={`/app/tasks/${t.id}`} onClick={onClose} className="font-medium hover:underline">#{t.number} {t.title}</Link>
                {t.propertyName && <span className="text-muted-foreground">· {t.propertyName}</span>}
                <span className="ml-auto flex items-center gap-2">
                  <span className="text-xs text-muted-foreground">due {when(t.dueAt)}{t.completedAt ? ` · done ${when(t.completedAt)}` : ` · ${TASK_STATUS_LABEL[t.status]}`}</span>
                  {t.reopened && <Badge variant="outline">Reopened</Badge>}
                  <span className={`rounded px-2 py-0.5 text-xs font-medium ${OUTCOME[t.outcome].className}`}>{OUTCOME[t.outcome].label}</span>
                </span>
              </li>
            ))}
            {!data?.data.length && <li className="py-2 text-sm text-muted-foreground">No tasks.</li>}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function TeamPerformancePage() {
  const { toast } = useToast();
  const [preset, setPreset] = useState<Preset>("30d");
  const [range, setRange] = useState(() => presetRange("30d"));
  const [person, setPerson] = useState("all");
  const [propertyId, setPropertyId] = useState("all");
  const [type, setType] = useState("all");
  const [open, setOpen] = useState<PerformanceRow | null>(null);
  const [exporting, setExporting] = useState(false);
  const people = useAssignees();
  const properties = useQuery<{ data: Array<{ id: string; name: string }> }>({ queryKey: ["/api/holiday-homes/properties"], retry: false }).data?.data ?? [];
  useEffect(() => { document.title = "Team performance"; }, []);

  const filterQuery = useMemo(() => {
    const p = new URLSearchParams({ from: range.from, to: range.to });
    if (propertyId !== "all") p.set("propertyId", propertyId);
    if (type !== "all") p.set("type", type);
    return p.toString();
  }, [range, propertyId, type]);
  const query = person === "all" ? filterQuery : `${filterQuery}&assignee=${encodeURIComponent(person)}`;
  const validRange = Boolean(range.from && range.to && range.from <= range.to);
  const { data, isLoading, error } = useQuery<{ data: Report }>({ queryKey: [`${R}/team?${query}`], enabled: validRange, refetchOnMount: "always" });
  const report = data?.data;

  const choosePreset = (p: Preset) => { setPreset(p); if (p !== "custom") setRange(presetRange(p)); };
  const exportCsv = async () => {
    setExporting(true);
    try {
      const res = await apiRequest("GET", `${R}/team.csv?${query}`);
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement("a"), { href: url, download: `team-performance-${range.from}-to-${range.to}.csv` });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000); // revoking at once can cancel the download
    } catch (e) {
      toast({ title: "Not exported", description: errText(e), variant: "destructive" });
    } finally {
      setExporting(false);
    }
  };

  const teams = report ? report.teams.map((t) => ({ team: t, people: report.people.filter((p) => p.team === t.name) })) : [];
  const total = report?.total;

  return (
    <div className="space-y-6">
      <Link href="/app/tasks" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="h-4 w-4" />Tasks</Link>
      <PageHeader icon={BarChart3} title="Team performance"
        description="Completion, on-time rate, response times and rework for each person and team. Click a person to see their tasks."
        actions={<Button variant="outline" onClick={exportCsv} disabled={!report || exporting} data-testid="button-export-performance">{exporting ? <Loader2 className="mr-2 h-4 w-4" /> : <Download className="mr-2 h-4 w-4" />}Export</Button>} />

      <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="space-y-1.5">
          <Label>Period</Label>
          <Select value={preset} onValueChange={(v) => choosePreset(v as Preset)}>
            <SelectTrigger data-testid="select-perf-period"><SelectValue /></SelectTrigger>
            <SelectContent>{PRESETS.map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="grid grid-cols-2 gap-2 lg:col-span-2">
          <div className="space-y-1.5"><Label>From</Label><Input type="date" value={range.from} max={range.to} onChange={(e) => { setPreset("custom"); setRange((r) => ({ ...r, from: e.target.value })); }} data-testid="input-perf-from" /></div>
          <div className="space-y-1.5"><Label>To</Label><Input type="date" value={range.to} min={range.from} onChange={(e) => { setPreset("custom"); setRange((r) => ({ ...r, to: e.target.value })); }} data-testid="input-perf-to" /></div>
        </div>
        <div className="space-y-1.5">
          <Label>Person</Label>
          <Select value={person} onValueChange={setPerson}>
            <SelectTrigger data-testid="select-perf-person"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Everyone</SelectItem>
              {people.map((p) => <SelectItem key={assigneeKey(p)} value={assigneeKey(p)}>{personLabel(p)}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Property</Label>
          <Select value={propertyId} onValueChange={setPropertyId}>
            <SelectTrigger data-testid="select-perf-property"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All properties</SelectItem>
              {properties.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Task type</Label>
          <Select value={type} onValueChange={setType}>
            <SelectTrigger data-testid="select-perf-type"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              {TASK_TYPES.map((t) => <SelectItem key={t} value={t}>{TASK_TYPE_LABEL[t]}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </Card>

      {!validRange ? <p className="text-sm text-destructive">Choose a start date on or before the end date.</p>
        : isLoading ? <Loader2 className="h-5 w-5 text-muted-foreground" />
        : error ? <Card className="p-4 text-sm text-destructive" data-testid="perf-error">{errText(error)}</Card>
        : report && total && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <Tile testId="perf-tile-ontime" label="On time" value={pct(total.onTimeRate)} className={onTimeClass(total.onTimeRate)} hint={`${total.onTime} on time · ${total.late} late`} />
              <Tile testId="perf-tile-completion" label="Completed" value={pct(total.completionRate)} hint={`${total.completed} of ${total.tasks} tasks`} />
              <Tile testId="perf-tile-accept" label="Avg time to accept" value={formatMinutes(total.avgAcceptMinutes)} hint={`${total.declined} declined · ${total.acceptMissed} missed`} />
              <Tile testId="perf-tile-complete" label="Avg time to complete" value={formatMinutes(total.avgCompleteMinutes)} />
              <Tile testId="perf-tile-rework" label="Rework" value={pct(total.reworkRate)} hint={`${total.reopened} reopened · ${total.problems} problems`} />
            </div>

            {!report.people.length ? (
              <Card className="p-6 text-sm text-muted-foreground" data-testid="perf-empty">No assigned tasks in this period. Try a longer period or fewer filters.</Card>
            ) : (
              <Card className="overflow-x-auto">
                <table className="w-full min-w-[980px] whitespace-nowrap text-sm" data-testid="perf-table">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="p-3 font-medium">Person</th>
                      {COLUMNS.map((c) => <th key={c.label} className="p-3 text-right font-medium" title={c.title}>{c.label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {teams.map(({ team, people: members }) => (
                      <TeamRows key={team.key} team={team} members={members} showTeam={teams.length > 1} onOpen={setOpen} />
                    ))}
                    <tr className="border-t-2 font-semibold" data-testid="perf-total">
                      <td className="p-3">Everyone</td>
                      {COLUMNS.map((c) => <td key={c.label} className="p-3 text-right">{c.cell(total)}</td>)}
                    </tr>
                  </tbody>
                </table>
              </Card>
            )}
            <p className="text-xs text-muted-foreground">
              Tasks due {report.period.from} to {report.period.to} ({report.period.timeZone}), counted for who holds them now. On time = completed by the due time;
              a task past due and still open counts as late. Response times and declines count for everyone who was given a task, even if it moved on.
            </p>
          </>
        )}
      {open && <PersonTasks row={open} query={filterQuery} onClose={() => setOpen(null)} />}
    </div>
  );
}

function TeamRows({ team, members, showTeam, onOpen }: { team: PerformanceRow; members: PerformanceRow[]; showTeam: boolean; onOpen: (r: PerformanceRow) => void }) {
  return (
    <>
      {showTeam && (
        <tr className="border-b bg-muted/40 font-medium" data-testid={`perf-team-${team.name}`}>
          <td className="p-3">{team.name}</td>
          {COLUMNS.map((c) => <td key={c.label} className="p-3 text-right">{c.cell(team)}</td>)}
        </tr>
      )}
      {members.map((r) => (
        <tr key={r.key} className="cursor-pointer border-b hover:bg-muted/30" onClick={() => onOpen(r)} data-testid={`perf-row-${r.key}`}>
          <td className={`p-3 ${showTeam ? "pl-6" : ""}`}><span className="font-medium underline-offset-2 hover:underline">{r.name}</span></td>
          {COLUMNS.map((c) => <td key={c.label} className="p-3 text-right">{c.cell(r)}</td>)}
        </tr>
      ))}
    </>
  );
}
