# OPS-02 / OPS-03: Field staff, assignment suggestions, tasks on WhatsApp and SMS

- **Page:** **Operations → Staff** (`/app/staff`), with tabs Field staff, Availability, Office team and Dispatch.
- **Staff member's page:** `/t/<token>`, private, with no login.
- **Module:** "tasks". **Team access:** the "Tasks" permission section covers `/api/staff`.

## OPS-02: who does the work

**Field staff** (`field_staff`) are cleaners, technicians, inspectors, drivers and gardeners who may never log in.

- **Minimum:** a name and a WhatsApp or phone number. The role defaults to cleaner.
- **Optional profile:**
  - send-by channel (WhatsApp or SMS);
  - skills (cleaning, plumbing, electrical, AC, appliances, pest control, inspections, deliveries, …);
  - areas (e.g. "Dubai Marina"; a match is the property's city or any place in its address);
  - languages;
  - working days and hours;
  - cost rate per hour or per job;
  - notes.
- **Numbers:** stored as `+digits`, one per account.
- **Archiving:** archived staff keep their history but get no new tasks.

**Availability** (`staff_leave` plus working hours):

- A week grid per person shows working, day off or leave, and the number of open tasks each day.
- Click a working day to add leave, or a leave day to remove it.

**Office users** are the existing team members (login, roles and permissions in Settings → Team). They are listed on the Office team tab.

**Assignment suggestions** (`GET /api/staff/suggestions`, the task page's "Suggested" card, and MCP `suggest_task_assignees`) rank field staff for a task. Each factor scores in full for a known match, half when it isn't recorded, and nothing for a mismatch:

| Factor | Points | What it checks |
|---|---|---|
| Skill | 40 | Turnover / cleaning → cleaning; maintenance → the ticket's trade, else general maintenance; inspection; delivery; sales; support. |
| Area | 30 | The person covers the property's area. |
| Availability | 30 | At the due time, in the property's time zone: a working day, within hours, not on leave. |

- Each open task already due that day takes off 5 points.
- Anyone on leave goes to the bottom.
- Each suggestion shows its reasons ("Does cleaning", "Covers Dubai", "On leave", "2 tasks that day"), and one tap assigns.

**Turnovers:** Properties → Turnovers can give each turnover to the best available cleaner: the top suggestion that has the cleaning skill, isn't outside their area and is available. If nobody fits, the turnover stays unassigned.

## OPS-03: tasks reach staff with no app

**Sending:** when a task is given to field staff (by a person, an automation, the AI or a turnover), they get it on **WhatsApp** with:

- what, where and when, the checklist size and the private link;
- reply buttons for the next step:
  - **Accept / Decline / Problem** when the task is new;
  - **Start / Problem** once accepted, delayed or blocked;
  - **Done / Problem** while in progress.

Button taps count only from the number the task was sent to.

**WhatsApp's 24-hour rule:** WhatsApp only allows free-form messages to someone who wrote to the business number in the last 24 hours. Outside that window:

1. The account's approved template is used (Staff → Dispatch). Its four body values are name, task, when and link.
2. Otherwise SMS, if an SMS number is set.
3. Otherwise the task shows why it wasn't sent, and you are notified.

**SMS staff** get the same message as text, with "Reply ACCEPT, START, DONE, or describe a problem". It needs Twilio set up for the chosen number.

**Replies** (`server/staff/replies.ts`): a number in the staff list is treated as staff, not a customer, so the customer AI never answers it. Replies are read in this order:

| Reply | Result |
|---|---|
| A button | That action. |
| A problem: "stuck", "no key", "no access", "locked", "no water", "broken", … | **Blocked**, with their words as the reason, and the **coordinator is alerted**. |
| Late: "running 30 min late", "traffic", "be there in 1 hour" | **Delayed**, with the minutes. |
| "can't make it", "sick", … | **Declined**: offered to the next suitable person (OPS-04), else the coordinator is alerted. |
| "done", "finished", "ready for check-in" | **Completed**. |
| "on my way", "arrived", "starting" | **In progress**. |
| "ok", "yes", "got it" | **Accepted**. |
| Anything else | Read by the **AI** (OpenAI, JSON answer, 8-second limit). If that's unclear, it's kept as a reply. |

- After **Problem**, their next message becomes the problem description.
- "No problem" counts as agreement, and "stuck in traffic" means late.
- **Photos and documents** are kept on the task. A caption is kept as their reply but changes nothing: "bathroom done" under a photo is about that photo, not the whole task.
- **Which task:** a "#12" in the message picks that task; otherwise it's the task most recently in play.

**Every reply is on the task:** each is a `staff_reply` history event by the staff member, and their status changes are in the history as theirs. Dispatch messages are also kept in the staff member's WhatsApp thread, so they show in the Inbox.

**The private link** (`/t/<token>`, `server/staff/link.ts`):

- **Token:** 24 random bytes; only its SHA-256 hash is stored.
- **What staff can do:** accept, start, done, running late or problem (with a few words), tick the checklist, add photos from the phone camera (PDF, JPEG, PNG, WebP up to 10 MB), and leave a note.
- **Limits:** it works for 14 days, and only while the task is still theirs. Reassigning or cancelling the task closes the link.
- **Rate limit:** per IP and link.
- **Tracking:** the first time they open it is recorded on the task.

**Tracking and follow-up:**
- **Read status:** the task page's **Sent to staff** card shows the channel, Meta's sent → delivered → read status (from the WhatsApp thread), whether they've confirmed, and any reminder. It has a **Send again** button that makes a new link.
- **Reassigned or cancelled:** the previous staff member is told the task is no longer theirs.
- **Confirmation:** a new task must be accepted within *N* minutes (default 30): one reminder half-way, then it goes to the next suitable person, else the coordinator is told. See docs/OPS-04_REMINDERS_ESCALATION.md.
- **Coordinator alerts:** a notification in the app (banner) plus WhatsApp to the coordinator's number (Staff → Dispatch, else the approvals number). It's also recorded on the task.

**Settings** (Staff → Dispatch; `workspaces.task_dispatch`):
- on/off;
- WhatsApp template and language;
- SMS number;
- reminder minutes (0 = off);
- coordinator's WhatsApp.

## Data

- `0032`: `field_staff`, `staff_leave`, `task_dispatches`, `workspaces.task_dispatch`, and `staff` added as a task assignee type.
- `0033`: `task_dispatches.link_opened_at`.

## API

| Method | Path | Purpose |
|---|---|---|
| GET POST PUT | `/api/staff` (`/:id`) | List, add or edit field staff. |
| POST | `/api/staff/:id/archive` | Archive or restore. |
| POST | `/api/staff/:id/leave` | Add leave. DELETE `/api/staff/leave/:id` removes it. |
| GET | `/api/staff/availability?from&days` | The availability grid. |
| GET | `/api/staff/suggestions?taskId` (or `type&propertyId&ticketId&dueAt`) | Ranked people with reasons. |
| GET PUT | `/api/staff/settings` | Dispatch settings. |
| GET | `/api/staff/sms-numbers` | Numbers SMS can be sent from. |
| POST | `/api/tasks/:id/dispatch` | Send again. |
| GET | `/api/tasks/:id` | Now includes `dispatch`. |
| GET | `/api/public/tasks/:token` | The staff page (no login). |
| POST | `/api/public/tasks/:token/action` | Accept, start, done, delayed, blocked or decline. |
| POST | `/api/public/tasks/:token/checklist/:itemId`, `/photos`, `/comment` | Tick an item, add a photo, leave a note. |

## Not in this card

- Overdue escalation and reassignment rules (OPS-04).
- A full mobile staff app (OPS-05).
- Recurring tasks (OPS-06).
- Reports (OPS-07).
- MMS photos by SMS (Twilio media needs authenticated download).

## Tests

- **Unit** (`server/tests/staff.test.ts`): reading replies (the card's examples, problems first, "no problem" and traffic), skills for a task, availability, areas, phone numbers and settings defaults.
- **End to end:** 70 checks, with a fake WhatsApp (Meta) API and a fake OpenAI. They cover:
  - **Directory:** a cleaner with only a name and number; validation; leave.
  - **Suggestions:** skill, area and availability, with reasons; a technician's day off.
  - **Sending:** WhatsApp with buttons and a link (only its hash stored); read receipts; a forged tap is ignored.
  - **Replies:** Accept → Start buttons; "running 30 min late"; "on my way"; a photo with a caption; "I'm stuck, no key" → blocked with coordinator alerts; the Problem button, then a description; the AI fallback both ways.
  - **Link page:** no login; checklist, photo upload, note, completion; a closed task; made-up links. Every reply is on the task.
  - **Reassign, decline and cancel**, with the right messages.
  - **24-hour window:** failure with a reason, then a template with link.
  - **SMS:** sending (no Twilio locally) and an SMS reply completing a task.
  - **Follow-up:** reminder, then coordinator; turnovers auto-assigned to the best cleaner; archived staff; staff without a task.
  - **AI and access:** MCP suggestions; isolation between accounts; the availability grid.
- **Browser:** 15 checks.
  - Add a cleaner with name and WhatsApp; leave from the calendar; dispatch settings.
  - Suggestions with reasons, and one-tap assign; the sent-to-staff card.
  - The staff page on a phone: accept, start, checklist, photo, problem with a reason, done.
  - The history shows it all as hers; no sideways scroll.
- **Regression:**

  | Suite | Result |
  |---|---|
  | OPS-01 | 71/71 (browser 21/21) |
  | HHO-07/12 | 60/60 (browser 11/11) |
  | CHT-01 | 46/47 (the known STOP error-code check from CMP-02) |
  | PLT-07 | 54/54 |
  | FIN-01 | 66/66 |
  | HHO-02–04 | 85/85 |
  | Unit | 241/241 |
  | UI smoke | 58 |
