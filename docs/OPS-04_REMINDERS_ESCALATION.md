# OPS-04: Reminders, overdue escalation and reassignment

Keeps work on time: it reminds people, passes a task on when nobody takes it, escalates overdue work with alternatives, and raises the priority of work with a hard deadline.

- **Settings:** **Operations → Staff → Dispatch** (`workspaces.task_dispatch`).
- **Runs:** every minute (`server/staff/jobs.ts`).
- **Logged:** every escalation is on the task.

| Setting | Default | What it does |
|---|---|---|
| Must be accepted within | 30 min | A reminder half-way. At the limit, the task goes to the next suitable person. 0 = no limit. |
| Reassign automatically | on | When a task isn't accepted in time or is declined, it's offered to the next suitable person. Off = the coordinator decides. |
| Remind before the due time | 60 | Minutes before the due time; several allowed (e.g. `1440, 60`). |
| Alert when overdue by | 15 min | The coordinator gets the task with alternative staff. |
| Alert before a hard deadline | 120 min | E.g. a turnover not finished 2 hours before the next guests arrive. |

## Not accepted in time / declined → next suitable staff member

Handled in `server/staff/dispatch.ts` (`runDispatchReminders`) and `server/staff/escalation.ts`.

**Not accepted:** if a task sent to field staff (OPS-03) is still pending and unconfirmed:
- half-way through the limit, they get a reminder;
- at the limit (30 min by default), the task is offered to the **next suitable staff member**.

**Declined:** a decline (button, reply or link) does the same straight away.

**Who "suitable" means:**
- the top OPS-02 suggestion that **has the skill**, **isn't outside their area** and **is available** (working and not on leave at the due time);
- never someone the task was already sent to.

**When it moves:** the new person gets it on WhatsApp, the previous one is told it's no longer theirs, and the history shows e.g. "Not accepted by Sam within 30 min → offered to Rita (Does cleaning, Covers Dubai, Available)".

**If nobody suitable is free** (or reassigning is off):
- The coordinator is alerted in the app and on WhatsApp, with the **best alternatives** and why each fits or doesn't: "Could do it: Tom (No cleaning skill, Not Dubai, Available)".
- After a timeout, the current person keeps the task, because a late acceptance still counts. After a decline, it stays unassigned.

## Overdue → coordinator, with suggested alternative staff

Handled in `server/tasks/followups.ts`.

- **When:** an open task more than *grace* minutes past its due time.
- **What:** one alert to the coordinator (app plus WhatsApp to Staff → Dispatch's coordinator number, else the approvals number).
- **Contents:** the task, its status and who has it, plus up to three alternative staff with reasons.
- **Repeats:** only if the due time changes.

## Hard deadlines (dependent deadlines)

**Setting a deadline:** a task can have a hard deadline it depends on (`tasks.deadline_at`, `deadline_label`).

- Holiday-home **turnovers** set it automatically to the **next guests' check-in**: the property's check-in time (default 15:00) on the next booking's arrival day, in the property's time zone.
- It follows booking changes. It moves when the next arrival moves, and is cleared when that booking is cancelled.

**What happens as the deadline nears:**
- **Within 24 hours:** priority rises to **high**.
- **Within 3 hours:** priority rises to **urgent**. Priority is only raised, never lowered.
- **Unfinished *deadlineAlertMinutes* before it** (2 hours by default): the **owner/coordinator is alerted**, with alternatives, e.g. "Turnover #12 not finished — Next guests arrive Wed 4 Nov, 15:00".

## Reminders before the due time

For each reminder time (e.g. 1 day and 1 hour before), an assigned task that hasn't started gets one reminder:
- **Field staff:** on WhatsApp / SMS, with the next-step buttons.
- **Office users:** in the app.

If several reminder times have already passed (a task created close to its due time), only one reminder is sent.

## Logged on the task

- **History entries:**
  - every escalation is a `task_events` entry of kind **`escalation`**: reassigned, needs someone, overdue, priority raised, deadline alert;
  - reminders are kind **`reminder`**;
  - each has its time, and "Escalation" / "Deadline watch" / "Reminders" as the actor.
- **On the task page:** escalations are highlighted, and the hard deadline is shown on the task and in the list.
- **Happens once:** `task_followups` records each follow-up, unique per task, kind and due time or deadline.

## Data

Migration `0034`: `tasks.deadline_at`, `tasks.deadline_label`, `task_followups`.

## Tests

- **Unit:** priority from a deadline, "only raised", settings defaults (older saved settings get the new ones), reminder times.
- **End to end:** 25 checks, using the real every-minute job and a fake WhatsApp API.
  - **Acceptance:** a reminder at 15 min; offered to the next suitable cleaner at 30 min; old and new person told; logged; nobody else suitable → the coordinator with alternatives, current person keeps it.
  - **Decline:** offered on at once; reassigning off → the coordinator decides.
  - **Reminders:** on WhatsApp and in the app, once each.
  - **Overdue:** alert with alternatives, logged, once.
  - **Turnover deadline:** set from the next arrival, priority to urgent, owner alerted 2 h before, the deadline follows the booking.
  - Every escalation in the history.
- **Browser:** 5 checks — the settings save, the deadline and raised priority on the list and the task page, and escalations in the history.
- **Regression:**

  | Suite | Result |
  |---|---|
  | OPS-02/03 | 70/70 (browser 15/15); expectations updated, since declines and timeouts are now passed on |
  | OPS-01 | 71/71 (browser 21/21) |
  | HHO-02–04 | 85/85 |
  | HHO-07/12 | 60/60 |
  | Unit | 244/244 |
  | UI smoke | 58 |
