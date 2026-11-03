# OPS-07: Team performance reports

Shows how the operations team performs, per person, per team and in total, for any period.

- **Where:** **Tasks → Team performance** (`/app/tasks/performance`).
- **Filters:** period (last 7 / 30 days, this month, last month, or any dates), person, property, task type.
- **Click a person** to see the tasks behind their numbers, each marked On time / Late / Overdue / Not due yet / Reopened.
- **Export** downloads the same report as a spreadsheet (CSV; opens in Excel or Google Sheets).

## What is counted

**Tasks in the period:**
- Tasks whose **due date** (else creation date) falls in the period, in the account's time zone.
- Cancelled tasks are left out.
- Each task counts for the person who holds it now, i.e. who completed it or still has to.

| Measure | Definition |
|---|---|
| Completion % | Completed ÷ tasks. |
| **On time %** | Completed by the due time ÷ tasks with a due time whose result is known. A task past due and still open counts as **late**; a task not due yet is not counted. |
| Late | Completed after the due time, or past due and still open (shown as "(n open)"). |
| Time to complete | Average time from being given the task to completing it. |
| Rework | Tasks reopened after being completed; rework % is of all tasks. |
| Problems | Tasks reported blocked ("Problem" in the staff app / WhatsApp). |
| Checklist % | Checklist items ticked on completed tasks. |
| Photos % | Completed tasks with at least one photo. |

**Offers in the period** (by the date the task was given to the person):

| Measure | Definition |
|---|---|
| Time to accept | Average time from being given a task to accepting, starting or finishing it. |
| Declined | Tasks they handed back themselves. |
| Missed | Not accepted within the dispatch time limit (OPS-04). This still counts if they accepted later. |

These count for **everyone who was given the task**, even after it moved on. A decline counts for the person who declined, not for whoever finished the task.

**Time on site:** closed clock in / out entries from the staff app (OPS-05) that started in the period.

**Teams:**
- Field staff are grouped by role: Cleaners, Technicians, Inspectors, Drivers, Gardeners, Other field staff.
- The owner and team members are grouped as **Office**.
- Team and total rows add up the underlying counts (weighted). They are not averages of percentages.

## How it is recorded

`task_assignments` (migration `0037`) keeps one row per stint of a person holding a task:

| Column | Set when |
|---|---|
| `assigned_at` | The task is given to them (created with an assignee, or reassigned). |
| `accepted_at` | They first accept, start or complete it while holding it, by any route: office, staff app, WhatsApp/SMS, link. |
| `accept_missed_at` | The OPS-04 accept-time limit passes without an answer. |
| `ended_at`, `end_reason` | `declined` if they handed it back themselves; `reassigned` / `unassigned` if someone else moved it. |

- The task service keeps it up to date as each change is saved (`server/tasks/assignments.ts`).
- The migration backfills an open stint for every task that is currently assigned.
- Declines and missed acceptances from before OPS-07 are not in the history.

## API

`/api/tasks/reports` (signed in; Tasks module; team members need the Tasks permission):

| Endpoint | Returns |
|---|---|
| `GET /team?from=YYYY-MM-DD&to=YYYY-MM-DD[&assignee=<type>:<id>&propertyId&type]` | `{ period, people, teams, total }` |
| `GET /team/tasks?…&assignee=<type>:<id>` | One person's tasks with their outcome. |
| `GET /team.csv?…` | The spreadsheet. Cells that look like formulas are neutralised. |

At most 366 days per report.

## Code

| File | Contents |
|---|---|
| `shared/task-reports.ts` | Definitions, rates, roll-up into teams and total, export columns. |
| `server/tasks/reports.ts` | Queries, people and teams, per-person task outcomes, CSV. |
| `server/tasks/reports-routes.ts` | Routes. |
| `client/src/pages/TeamPerformancePage.tsx` | The page. |
| `server/utils/csv.ts` | CSV cell escaping, moved from `server/routes/common.ts`, which re-exports it. |
