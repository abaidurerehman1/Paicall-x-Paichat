# OPS-05 / OPS-06: Staff app and recurring tasks

Two features for field work:

- **OPS-05, staff app:** every staff member gets one personal link that holds all their tasks. It works on a phone with a weak signal. Staff can add it to the home screen, with no login and no app store.
- **OPS-06, templates and repeats:** standard procedures (checklist, who does them) that repeat automatically, e.g. a monthly AC service for every property or a weekly pool clean.

## OPS-05: Staff app (`/s/<token>`)

**Making the link:** go to **Operations → Staff**, then the phone button on a staff row.
- **Make link** shows the link once, to copy.
- **Send it to them** sends it on WhatsApp / SMS (same channel as OPS-03 dispatch).
- A new link stops the old one. Archiving the person stops it too.
- Only a hash of the token is stored (`field_staff.app_token_hash`).

**What the staff member sees:**

| Screen | Content |
|---|---|
| Home | **Today** (due today or started), **Next 7 days**, **Later**, **Done today**. Only their own tasks. |
| Task | Title, due time, hard deadline, address with **Directions** (Google Maps, coordinates if the property has them), status buttons, **Clock in / out**, checklist, photos (opens the camera), note to the coordinator. |
| Buttons | Pending: Accept / Decline / Problem. Accepted: Start / Running late / Problem. In progress: Done / Running late / Problem. A reason is required for "late" and "problem". |

**Clock in / out:**
- Stored in `task_time_entries`, one open entry per person per task.
- The tap time is recorded, not the send time. So a clock-in tapped with no signal and sent 40 minutes later still shows the real time. A time more than 24 h old, or in the future, is replaced by the server time.
- The location is recorded if the phone gives it within 5 s. It never blocks the tap.
- Clock in also starts the task.
- The office sees **Time on site** on the task page (who, in, out, minutes, where) and the total. Both events are in the task history.

**Poor connectivity:**
- Every tap (status, checklist, clock, note, photo) is first stored on the phone (IndexedDB outbox, `client/src/components/staff/outbox.ts`) and shown straight away.
- It is sent in order when there is signal: at once, every 15 s, and when the phone comes back online. A banner shows "N changes waiting to send".
- Each item carries a client id. The server applies it **once** (`staff_client_actions`), so a retry after a dropped connection never doubles anything (one clock-in, one photo, one note).
- If the server refuses an item (e.g. the task was given to someone else), it is dropped and the person is told. If the server fails (5xx), the item is kept and retried; the id is released so the retry runs.
- A service worker (`client/public/staff-sw.js`, scope = their link) keeps the last copy of their tasks and the app files, so the app opens without signal.

**Push notifications:**
- **Notify me** in the app subscribes the phone (Web Push, VAPID).
- New tasks and reminders (OPS-03/04) are pushed as well as sent on WhatsApp / SMS. Tapping one opens the task in their app.
- Keys come from `WEB_PUSH_PUBLIC_KEY` / `WEB_PUSH_PRIVATE_KEY`, else they are made once and kept in `global_settings` (`web_push_vapid`).
- Subscriptions the push service reports as gone (404/410) are removed.
- iPhone: push works once the app is added to the home screen (iOS 16.4+).

**Security:**
- The link only gives access to that person's tasks while they are theirs. A task given to someone else disappears from their app.
- Requests are rate-limited (120 per minute).
- Geolocation is allowed only on `/s/…` pages (`Permissions-Policy`). It stays off elsewhere.
- The cookie banner is not shown on staff work links (`/s/`, `/t/`). They only keep what the tool needs to work.

## OPS-06: Templates and repeating tasks (`/app/tasks/templates`)

Open it with **Tasks → Templates and repeats**.

**Template** (`task_templates`):

| Field | Notes |
|---|---|
| Title | `{property}` and `{customer}` are filled in, e.g. "AC service: {property}" → "AC service: Palm Villa 4". |
| Type, priority, details | As for a task. |
| Checklist | One item per line; copied to every task. |
| Who gets it | **Best available staff** (OPS-02 suggestion that has the skill, covers the area and is available), **Always the same person**, or **Nobody** (assign later). |
| Due at | Local time of day, in the property's time zone (else the account's). |

**Repeat** (`task_schedules`):

| Field | Notes |
|---|---|
| Rule | iCalendar RRULE: presets (every day / week / 2 weeks / month on the 1st / 3 months / year) or custom (every N days / weeks / months / years, weekdays, day of month incl. -1 = last day, until). Shown in words with the next 5 dates. |
| For | **Every property** (new properties are included automatically, archived ones are left out), **Chosen properties**, **Chosen customers**, or **Once** (no property). |
| Days ahead | Each occurrence is made this many days before its date (default 7), so staff see it coming. |
| Active | Paused repeats make nothing. |

- **Runs:** 30 s after the server starts, then every 10 minutes (`server/staff/jobs.ts`), and at once when a repeat is saved. Only for accounts with the Tasks module on.
- **Exactly once:** a unique index on (schedule, date, property, customer) means running again, or two servers at once, never makes duplicates.
- **Tasks link back:** each task is linked to its template, schedule and occurrence date, and its history says "Schedule: <name>". Assigned staff get it like any task (OPS-03 dispatch, push).
- **Delete a repeat:** tasks already made stay.
- **Archive a template:** its repeats pause, and **Create now** is off.

**Create now** makes one task from the template per property or customer in a group, due on a chosen date (up to 500 at once).

## Endpoints

| Area | Endpoint |
|---|---|
| Staff app (public, by token) | `GET /api/public/staff-app/:token`, `…/manifest.webmanifest`, `GET …/tasks/:id`, `POST …/tasks/:id/action \| clock \| comment \| photos \| checklist/:itemId`, `GET …/push/key`, `POST / DELETE …/push` |
| Office | `POST /api/staff/:id/app-link {send}`, `GET /api/tasks/:id` (now with `timeEntries`) |
| Templates | `GET / POST /api/tasks/templates`, `PUT /:id`, `POST /:id/archive`, `POST /:id/create`, `POST /:id/schedules`, `PUT / DELETE /schedules/:id`, `POST /preview` |

## Database

- **Migrations:** `0035_ops05_06_staff_app_templates.sql` and `0036_ops06_task_source_fks.sql`.
- **New tables:** `task_time_entries`, `staff_client_actions`, `staff_push_subscriptions`, `task_templates`, `task_schedules`.
- **New columns:** `tasks.template_id / schedule_id / occurrence_on`, `field_staff.app_token_hash / app_token_created_at`.

## Production notes

- Set `WEB_PUSH_PUBLIC_KEY` / `WEB_PUSH_PRIVATE_KEY` if several servers share no database row (optional otherwise). Generate them with `npx web-push generate-vapid-keys`.
- The app must be served over **https** for the service worker, push and location on phones (localhost is exempt).
