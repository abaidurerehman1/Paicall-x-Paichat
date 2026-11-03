/**
 * OPS-07: team performance — the definitions, shared by the report API, its page and its export.
 *
 * Tasks in the period: tasks whose due date (else creation date), in the account's time zone, falls
 * in the period; not cancelled; counted for the person who holds them now (who finished, or has to).
 *
 *   Completion rate     completed / tasks
 *   On time             completed by the due time  /  tasks with a due time whose result is known
 *                       (completed, or past due and still open — an unfinished task is late)
 *   Time to complete    from being given the task to completing it (average)
 *   Rework              tasks reopened after being completed (rework % = of all tasks)
 *   Problems            tasks reported blocked
 *   Checklist / photos  on completed tasks: items ticked, and tasks with at least one photo
 *
 * Offers in the period (task_assignments, by the date the task was given to them):
 *   Time to accept      from being given the task to accepting (or starting) it (average)
 *   Declined            handed back by them
 *   Not accepted in time the accept-time limit passed without an answer (OPS-04)
 *
 * Time on site: closed clock in / out entries (OPS-05) that started in the period.
 */

export type PerformanceCounts = {
  tasks: number; completed: number; onTime: number; late: number; overdueOpen: number;
  completeMinutes: number; completeCount: number; reopened: number; problems: number;
  checklistDone: number; checklistTotal: number; withPhotos: number;
  offered: number; accepted: number; acceptMinutes: number; declined: number; acceptMissed: number;
  siteMinutes: number;
};

export const EMPTY_COUNTS: PerformanceCounts = {
  tasks: 0, completed: 0, onTime: 0, late: 0, overdueOpen: 0, completeMinutes: 0, completeCount: 0, reopened: 0, problems: 0,
  checklistDone: 0, checklistTotal: 0, withPhotos: 0, offered: 0, accepted: 0, acceptMinutes: 0, declined: 0, acceptMissed: 0, siteMinutes: 0,
};

export type PerformanceRates = {
  completionRate: number | null; onTimeRate: number | null; avgAcceptMinutes: number | null; avgCompleteMinutes: number | null;
  reworkRate: number | null; checklistRate: number | null; photoRate: number | null;
};

export type PerformanceRow = PerformanceCounts & PerformanceRates & {
  key: string;      // "staff:<id>", "team:<name>" or "total"
  name: string;
  team: string;
  kind: "person" | "team" | "total";
  assignee?: { type: string; id: string };
};

const ratio = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 1000) / 10 : null); // a percentage, 1 decimal
const average = (sum: number, n: number) => (n > 0 ? Math.round(sum / n) : null);

export function ratesOf(c: PerformanceCounts): PerformanceRates {
  return {
    completionRate: ratio(c.completed, c.tasks),
    onTimeRate: ratio(c.onTime, c.onTime + c.late),
    avgAcceptMinutes: average(c.acceptMinutes, c.accepted),
    avgCompleteMinutes: average(c.completeMinutes, c.completeCount),
    reworkRate: ratio(c.reopened, c.tasks),
    checklistRate: ratio(c.checklistDone, c.checklistTotal),
    photoRate: ratio(c.withPhotos, c.completed),
  };
}

export function addCounts(a: PerformanceCounts, b: PerformanceCounts): PerformanceCounts {
  const out = { ...a };
  for (const k of Object.keys(EMPTY_COUNTS) as Array<keyof PerformanceCounts>) out[k] = a[k] + b[k];
  return out;
}

export type PersonCounts = { assignee: { type: string; id: string }; name: string; team: string; counts: PerformanceCounts };

/** People (by name), their teams (by name) and the total, each with its rates. */
export function rollUp(people: PersonCounts[]) {
  const row = (base: Omit<PerformanceRow, keyof PerformanceCounts | keyof PerformanceRates>, c: PerformanceCounts): PerformanceRow => ({ ...base, ...c, ...ratesOf(c) });
  const byTeam = new Map<string, PerformanceCounts>();
  let total = EMPTY_COUNTS;
  for (const p of people) {
    byTeam.set(p.team, addCounts(byTeam.get(p.team) ?? EMPTY_COUNTS, p.counts));
    total = addCounts(total, p.counts);
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return {
    people: people
      .map((p) => row({ key: `${p.assignee.type}:${p.assignee.id}`, name: p.name, team: p.team, kind: "person", assignee: p.assignee }, p.counts))
      .sort((a, b) => a.team.localeCompare(b.team) || byName(a, b)),
    teams: [...byTeam].map(([team, c]) => row({ key: `team:${team}`, name: team, team, kind: "team" }, c)).sort(byName),
    total: row({ key: "total", name: "Everyone", team: "", kind: "total" }, total),
  };
}

/** "1 h 25 min", "2 d 3 h", "12 min". */
export function formatMinutes(m: number | null): string {
  if (m == null) return "—";
  if (m < 60) return `${m} min`;
  if (m < 24 * 60) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
  const h = Math.round(m / 60);
  return `${Math.floor(h / 24)} d${h % 24 ? ` ${h % 24} h` : ""}`;
}

/** The export's columns, in order (also the page's, apart from the raw counts). */
export const REPORT_COLUMNS: Array<{ key: keyof PerformanceRow; label: string }> = [
  { key: "name", label: "Name" },
  { key: "team", label: "Team" },
  { key: "tasks", label: "Tasks" },
  { key: "completed", label: "Completed" },
  { key: "completionRate", label: "Completion %" },
  { key: "onTime", label: "On time" },
  { key: "late", label: "Late" },
  { key: "onTimeRate", label: "On time %" },
  { key: "overdueOpen", label: "Overdue, still open" },
  { key: "avgAcceptMinutes", label: "Avg time to accept (min)" },
  { key: "avgCompleteMinutes", label: "Avg time to complete (min)" },
  { key: "offered", label: "Given to them" },
  { key: "declined", label: "Declined" },
  { key: "acceptMissed", label: "Not accepted in time" },
  { key: "reopened", label: "Reopened (rework)" },
  { key: "reworkRate", label: "Rework %" },
  { key: "problems", label: "Problems reported" },
  { key: "checklistRate", label: "Checklist done %" },
  { key: "photoRate", label: "With photos %" },
  { key: "siteMinutes", label: "Time on site (min)" },
];

export const MAX_REPORT_DAYS = 366;
