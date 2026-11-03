/**
 * OPS-01: /app/tasks — every task of the account in three views: a list (soonest due first), a
 * board by status (move a task on from its card) and a month calendar by due date. "Mine" shows
 * the signed-in person's tasks (the owner's, or a team member's own). A task opens on /app/tasks/:id.
 */
import { useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { BarChart3, ChevronLeft, ChevronRight, ListChecks, Loader2, Plus, Repeat } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/layout/PageHeader";
import { TASK_STATUS_LABEL, TASK_TRANSITIONS, TASK_TYPES, TASK_TYPE_LABEL, isOverdue, taskActionLabel, type TaskStatus } from "@shared/tasks";
import { dueText, taskQuery, type Task, type TaskList } from "@/components/tasks/api";
import { NewTaskDialog, PriorityBadge, StatusChangeDialog, TaskLine, TaskStatusBadge } from "@/components/tasks/TaskParts";

type View = "list" | "board" | "calendar";
type Who = "mine" | "all" | "unassigned";
const ALL = "__all";
const BOARD: TaskStatus[] = ["pending", "accepted", "in_progress", "delayed", "blocked", "completed"];

function initial<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const v = new URLSearchParams(window.location.search).get(key);
  return (allowed as readonly string[]).includes(v ?? "") ? (v as T) : fallback;
}

export default function TasksPage() {
  const [, setLocation] = useLocation();
  const [view, setView] = useState<View>(() => initial("view", ["list", "board", "calendar"] as const, "list"));
  const [who, setWho] = useState<Who>(() => initial("who", ["mine", "all", "unassigned"] as const, "all"));
  const [status, setStatus] = useState("open");
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const assignee = who === "mine" ? "me" : who === "unassigned" ? "unassigned" : undefined;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={ListChecks}
        title="Tasks"
        description="Work for your team: turnover cleans, technician visits, sales follow-ups and more, with who does it, by when, and every change."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild data-testid="link-team-performance"><Link href="/app/tasks/performance"><BarChart3 className="mr-2 h-4 w-4" />Team performance</Link></Button>
            <Button variant="outline" asChild data-testid="link-task-templates"><Link href="/app/tasks/templates"><Repeat className="mr-2 h-4 w-4" />Templates and repeats</Link></Button>
            <Button onClick={() => setAdding(true)} data-testid="button-new-task"><Plus className="mr-2 h-4 w-4" />New task</Button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <Tabs value={view} onValueChange={(v) => setView(v as View)}>
          <TabsList>
            <TabsTrigger value="list" data-testid="tab-tasks-list">List</TabsTrigger>
            <TabsTrigger value="board" data-testid="tab-tasks-board">Board</TabsTrigger>
            <TabsTrigger value="calendar" data-testid="tab-tasks-calendar">Calendar</TabsTrigger>
          </TabsList>
        </Tabs>
        <Tabs value={who} onValueChange={(v) => setWho(v as Who)}>
          <TabsList>
            <TabsTrigger value="mine" data-testid="filter-mine">My tasks</TabsTrigger>
            <TabsTrigger value="all" data-testid="filter-everyone">Everyone</TabsTrigger>
            <TabsTrigger value="unassigned" data-testid="filter-unassigned">Unassigned</TabsTrigger>
          </TabsList>
        </Tabs>
        <Select value={type || ALL} onValueChange={(v) => setType(v === ALL ? "" : v)}>
          <SelectTrigger className="w-[180px]" data-testid="filter-task-type"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All types</SelectItem>
            {TASK_TYPES.map((t) => <SelectItem key={t} value={t}>{TASK_TYPE_LABEL[t]}</SelectItem>)}
          </SelectContent>
        </Select>
        {view === "list" && (
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="w-[150px]" data-testid="filter-task-status"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="open">Open</SelectItem>
              <SelectItem value="done">Finished</SelectItem>
              <SelectItem value="all">All</SelectItem>
            </SelectContent>
          </Select>
        )}
        <Input className="w-full sm:w-[220px]" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search or #number" data-testid="filter-task-search" />
      </div>

      {view === "list" && <ListView query={taskQuery({ status, type, assignee, q, limit: "200" })} />}
      {view === "board" && <BoardView query={taskQuery({ status: BOARD.join(","), type, assignee, q, limit: "300" })} />}
      {view === "calendar" && <CalendarView filters={{ type, assignee, q }} />}

      {adding && <NewTaskDialog onClose={() => setAdding(false)} onCreated={(t) => setLocation(`/app/tasks/${t.id}`)} />}
    </div>
  );
}

function useTaskList(query: string) {
  return useQuery<{ data: TaskList }>({ queryKey: [query], refetchOnMount: "always", refetchInterval: 30_000 });
}

function ListView({ query }: { query: string }) {
  const { data, isLoading } = useTaskList(query);
  const rows = data?.data.tasks ?? [];
  if (isLoading) return <Loader2 className="h-5 w-5 text-muted-foreground" />;
  if (!rows.length) return <Card className="p-6 text-sm text-muted-foreground">No tasks here. Turnover cleans appear for every booking, and automations and the AI can add tasks too.</Card>;
  return (
    <div className="space-y-2" data-testid="tasks-list">
      {rows.map((t) => <TaskLine key={t.id} task={t} showLinks />)}
      {data?.data.hasMore && <p className="text-xs text-muted-foreground">Showing the first 200. Narrow the filters to see more.</p>}
    </div>
  );
}

function BoardView({ query }: { query: string }) {
  const { data, isLoading } = useTaskList(query);
  const [moving, setMoving] = useState<{ task: Task; to: TaskStatus } | null>(null);
  if (isLoading) return <Loader2 className="h-5 w-5 text-muted-foreground" />;
  const rows = data?.data.tasks ?? [];
  return (
    <div className="flex gap-3 overflow-x-auto pb-2" data-testid="tasks-board">
      {BOARD.map((s) => {
        const col = rows.filter((t) => t.status === s);
        return (
          <div key={s} className="w-64 shrink-0 space-y-2 rounded-lg bg-muted/40 p-2" data-testid={`board-column-${s}`}>
            <div className="flex items-center justify-between px-1 text-sm font-semibold">{TASK_STATUS_LABEL[s]}<span className="text-xs font-normal text-muted-foreground">{col.length}</span></div>
            {col.map((t) => (
              <Card key={t.id} className="space-y-2 p-2 text-sm" data-testid={`board-card-${t.number}`}>
                <Link href={`/app/tasks/${t.id}`} className="block font-medium hover:underline">#{t.number} {t.title}</Link>
                <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                  <PriorityBadge priority={t.priority} />
                  {isOverdue(t) && <TaskStatusBadge task={{ status: t.status, dueAt: t.dueAt }} />}
                  <span>{t.assignee?.name ?? "Unassigned"}</span>
                  {t.dueAt && <span>· {dueText(t.dueAt)}</span>}
                </div>
                <Select value="" onValueChange={(to) => setMoving({ task: t, to: to as TaskStatus })}>
                  <SelectTrigger className="h-7 text-xs" data-testid={`board-move-${t.number}`}><SelectValue placeholder="Move to…" /></SelectTrigger>
                  <SelectContent>{TASK_TRANSITIONS[t.status].map((to) => <SelectItem key={to} value={to}>{taskActionLabel(t.status, to)}</SelectItem>)}</SelectContent>
                </Select>
              </Card>
            ))}
          </div>
        );
      })}
      {moving && <StatusChangeDialog task={moving.task} to={moving.to} onClose={() => setMoving(null)} />}
    </div>
  );
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

function CalendarView({ filters }: { filters: Record<string, string | undefined> }) {
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  // Weeks start on Monday; the grid covers whole weeks around the month.
  const start = useMemo(() => { const d = new Date(month); d.setDate(1 - ((d.getDay() + 6) % 7)); return d; }, [month]);
  const days = useMemo(() => Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)), [start]);
  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 42);
  const { data, isLoading } = useTaskList(taskQuery({ ...filters, status: "all", dueFrom: start.toISOString(), dueTo: end.toISOString(), limit: "500" }));
  const byDay = new Map<string, Task[]>();
  for (const t of data?.data.tasks ?? []) {
    if (!t.dueAt) continue;
    const k = dayKey(new Date(t.dueAt));
    byDay.set(k, [...(byDay.get(k) ?? []), t]);
  }
  const today = dayKey(new Date());
  return (
    <Card className="p-3" data-testid="tasks-calendar">
      <div className="mb-3 flex items-center gap-2">
        <Button size="icon" variant="outline" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></Button>
        <Button size="icon" variant="outline" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} aria-label="Next month"><ChevronRight className="h-4 w-4" /></Button>
        <h2 className="font-semibold" data-testid="calendar-month">{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2>
        {isLoading && <Loader2 className="h-4 w-4 text-muted-foreground" />}
      </div>
      <div className="overflow-x-auto">
        <div className="grid min-w-[700px] grid-cols-7 gap-px rounded-md bg-border text-xs">
          {WEEKDAYS.map((d) => <div key={d} className="bg-background p-1 font-medium text-muted-foreground">{d}</div>)}
          {days.map((d) => {
            const items = byDay.get(dayKey(d)) ?? [];
            const inMonth = d.getMonth() === month.getMonth();
            return (
              <div key={d.toISOString()} className={`min-h-[92px] bg-background p-1 ${inMonth ? "" : "opacity-50"}`} data-testid={`calendar-day-${d.getDate()}-${d.getMonth() + 1}`}>
                <div className={`mb-1 w-6 rounded text-center ${dayKey(d) === today ? "bg-primary text-primary-foreground" : ""}`}>{d.getDate()}</div>
                <div className="space-y-1">
                  {items.slice(0, 4).map((t) => (
                    <Link key={t.id} href={`/app/tasks/${t.id}`}
                      className={`block truncate rounded px-1 py-0.5 hover:underline ${t.status === "completed" || t.status === "cancelled" ? "bg-muted text-muted-foreground line-through" : isOverdue(t) ? "bg-destructive/15 text-destructive" : "bg-primary/10"}`}>
                      {new Date(t.dueAt!).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })} {t.title}
                    </Link>
                  ))}
                  {items.length > 4 && <div className="text-muted-foreground">+{items.length - 4} more</div>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
}
