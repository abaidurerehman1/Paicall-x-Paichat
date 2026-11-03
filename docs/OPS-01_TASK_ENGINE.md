# OPS-01: Task engine

One task system for every industry: turnover cleans, technician visits, sales follow-ups, support to-dos.

- **Pages:** **Operations → Tasks** (`/app/tasks`, one task at `/app/tasks/:id`).
- **Module:** "tasks" (Settings → Business → modules).
- **Team access:** the "Tasks" permission section.

## Task

| Field | Notes |
|---|---|
| Number | Per account, shown as `#12`. |
| Type | Turnover clean, cleaning, maintenance, inspection, delivery, sales follow-up, call, meeting, support, general. |
| Title, description | |
| Priority | Low, normal, high, urgent. |
| Assignee | The account owner, a team member, or field staff without a login (OPS-02, who get the task on WhatsApp: OPS-03). |
| Due | Date and time, stored in UTC and shown in the viewer's time zone. |
| Linked to | Property, reservation, ticket, contact (lead or customer), campaign. The task shows on each of those pages. A ticket or booking also brings its property. |
| Location | Defaults to the property's address and coordinates. |
| Checklist | Up to 50 items. Each tick records who did it and when. |
| Files | Photos and documents, private to the account: PDF, JPEG, PNG or WebP, up to 10 MB each, 10 per task. Stored under `TASK_FILES_DIR` (default `data/tasks/`). |
| Comments | Part of the history. |
| Source | Staff, automation, AI or automatic (turnovers). |

## Statuses

```
pending ─▶ accepted ─▶ in progress ─▶ completed
   └──────────┴────────────┴──▶ delayed / blocked / cancelled
```

- **Reasons:** delayed, blocked and cancelled need a reason. So does reopening a completed task (back to in progress) or a cancelled one (back to pending). The reason shows on the task.
- **Rules:** the allowed moves are in `shared/tasks.ts`. The server enforces them and the app only offers allowed moves.
- **Concurrency:** a change made against an out-of-date status is refused, so two people can't overwrite each other.
- **Times:** started and completed times are kept.

## History

Each event is a `task_events` row with its time, the actor type and the actor's name as it was at that moment. Events are only ever added, never changed. Recorded events:

- creation
- every status change (from, to, reason)
- assignment
- edits (which fields changed)
- comments
- checklist changes
- files added or removed

## Who creates tasks

**Users and team members**
- Tasks page, or the **Tasks** panel on a property, booking, ticket, contact or campaign. On a contact the form starts as a sales follow-up; on a ticket it starts with "Fix: …".
- The API (below).

**Workflows (PLT-09)**
- The automation step "Create task" makes a task linked to the run's contact.
- The step can set type (sales follow-up by default), priority, assignee, due-in hours and details. Placeholders like `{{contact.firstName}}` work.
- The history shows `Automation "<name>"`, and the owner is notified.
- **Task overdue** automations now fire for any open task about a contact that passes its due time. They fire once, and again only if the due time changes.

**The AI (MCP), with scopes `tasks:read` / `tasks:write`**
- Tools: `list_tasks`, `get_task` (with history), `list_task_assignees`, `create_task`, `update_task`, `update_task_status`, `add_task_comment`.
- The account's approval rules (PLT-07) apply, and AI changes are labelled "AI" in the history.

**The platform**
- Holiday-home turnovers (below).

## One engine: turnovers and sales follow-ups

**Turnovers** (`server/holiday-homes/turnovers.ts`; settings in Properties → **Turnovers**: on/off, cleaner, checklist):

- **New booking:** every booking checking out between yesterday and 60 days ahead gets one "Turnover clean" task. It's due at the property's check-out time (default 11:00) in the property's time zone, linked to the property and the booking, with the checklist and cleaner from settings.
- **Changes are followed:**
  - checkout moved → the due time moves;
  - a guest arriving the same day → high priority, with a note;
  - booking cancelled → the task is cancelled with "The booking was cancelled".
- **Work already started:** nothing is changed once the clean is in progress.
- **When it runs:** about 2 seconds after any booking change (manual, Hostaway, iCal; bursts are combined), and every 5 minutes.
- **Duplicates:** a unique index keeps one live turnover per booking.

**Sales follow-ups** are tasks on a contact, made from the contact page, by automations or by the AI. The inbox's contact panel lists the person's open tasks.

Both kinds share one table, one numbering, one set of statuses and one history.

## Views

- **List:** soonest due first.
- **Board:** a column per status; a task is moved from its card.
- **Calendar:** a month grid by due date; overdue tasks in red.
- **Filters:** My tasks, Everyone, Unassigned, plus type, open / finished / all, and search by text or `#number`.

## Team permissions

New section **Tasks** (`/api/tasks`):

| Role | Access |
|---|---|
| Team Admin | Full |
| Manager | Create and update |
| Agent | Create and update (field and sales staff work their tasks) |
| Viewer | Read only |

Migration `0031` gives existing teams' built-in roles the same access.

## Moved into the engine

- **Before:** PLT-09's "Create task" wrote a CRM lead activity of type `task`.
- **Now:** migration `0031` moves those activities into `tasks`, as sales follow-ups on the lead's contact, keeping status, due time and their overdue flag, each with a history entry. The `task_overdue` scan and the inbox panel now read `tasks`.

## Files from the finance work

The private file store used by finance records is now shared: `server/files/private-files.ts`, with file types in `shared/files.ts`. Finance (`FINANCE_FILES_DIR`) and tasks (`TASK_FILES_DIR`) use it the same way.

## API (`/api/tasks`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/?status=open\|done\|all\|<list>&type&assignee=me\|unassigned\|<type>:<id>&overdue=1&propertyId&reservationId&ticketId&contactId&campaignId&dueFrom&dueTo&q` | List tasks. |
| POST | `/` | Create a task. |
| GET | `/assignees` | The people who can be assigned. |
| GET | `/:id` | The task, its history and the next allowed statuses. |
| PATCH | `/:id` | Change title, type, priority, assignee, due time, location or links. |
| POST | `/:id/status` | `{ status, reason? }` |
| POST | `/:id/comments` | Add a comment. |
| POST | `/:id/checklist` | Add an item. PATCH or DELETE `/:id/checklist/:itemId` to tick or remove one. |
| POST | `/:id/attachments` | Upload a file. GET or DELETE `/:id/attachments/:fileId` to open or remove one. |

## Not in this card

- Field-staff directory without logins (OPS-02).
- WhatsApp / SMS dispatch to staff (OPS-03).
- Reminders and escalation (OPS-04).
- Mobile staff view (OPS-05).
- Templates and recurring tasks (OPS-06).
- Reports (OPS-07).
- The operations calendar with arrivals and departures (HHO-06).

## Tests

- **Unit** (`server/tests/tasks.test.ts`): the status rules and reasons, overdue, the automation step's settings and the turnover settings defaults.
- **End to end:** 71 checks.
  - Created by the owner, a team member, an automation and the AI; links and the default location; validation.
  - The full status history with time and actor; reasons; reopening.
  - Assignment, edits, comments and checklist; my tasks, filters and the calendar range.
  - Shown on the contact, campaign, ticket, property and booking.
  - Files; viewer permissions; overdue → automations.
  - MCP tools and scopes.
  - Turnovers: created, moved, same-day priority, cancelled, an in-progress clean left alone, cleaner and checklist settings, switched off.
  - One engine for turnovers and follow-ups; isolation between accounts; module switch.
- **Browser:** 21 checks.
  - Tasks from the sidebar; a new task; accept, start, delay with reason, complete.
  - Checklist, comment and file; the history.
  - Board move; calendar; My tasks.
  - The Tasks panels on ticket, property, contact and booking.
  - Turnover settings; the automation step's assignee and type.
  - Phone width.
- **Regression:**

  | Suite | Result |
  |---|---|
  | FIN-01 | 66/66 (browser 18/18) |
  | HHO-07/12 | 60/60 (browser 11/11) |
  | HHO-02–04 | 85/85 |
  | PLT-09 | 31 + 38 |
  | CHT-05 | 43/43 |
  | PLT-07 | 54/54 |
  | PLT-04 | 38/38 |
  | Team | 37/37 |
  | Unit | 229/229 |
  | UI smoke | 58 |
