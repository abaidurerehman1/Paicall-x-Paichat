# INB-06, INB-08, INB-09, INB-10: qualification, alerts, follow-ups, calendar booking

Lead settings are in **CRM → Lead intake** (`/app/crm/inbound`), which now has three more tabs: **Qualification**, **Alerts** and **Follow-ups**.
- Each rep's alert channels and calendar are on their card under **Routing**.
- Calendar booking and reminders are in **Appointments → Calendar & reminders**.

| Card | What it does |
|---|---|
| INB-06 | The account's own questions qualify every lead. Answers come from forms, conversations and calls, and are kept as fields on the lead. The account's rules compute the score and status, never the AI's opinion. A qualified lead is assigned and alerts its rep. |
| INB-08 | When a lead asks for a person, complains, scores high, is a VIP, is a large deal or becomes qualified, its rep (or the owner) is alerted within seconds, on their own channels. Each person sets their own quiet hours. |
| INB-09 | Leads who don't reply get the configured follow-ups. A reply, booking or opt-out stops the sequence. At the end, the lead is closed with lost reason `no_response`. |
| INB-10 | The AI only offers times that are free in the staff's Google or Outlook calendar. Each booking becomes a calendar event within seconds and stays in step both ways. Confirmations and reminders go out at the configured times, with a private reschedule / cancel link. No-shows are detected. |

## INB-06: qualification

**Lead intake → Qualification:** add up to 20 criteria. Each criterion has:

| Field | Meaning |
|---|---|
| Field name | e.g. `budget`. A form field with this name (or label) answers it directly. |
| Label, question | The question is what the WhatsApp / chat AI asks, and what the AI listens for. |
| Answer type | Text, number (`250k` and `1.5M` are understood), choice (options) or yes / no. |
| Points | How much a good answer is worth. |
| Good answer | A number range, chosen options, or "yes". Any text answer is good. |
| Disqualifies | A number below or above a limit, chosen options, or "no". |

**Score** = points of good answers ÷ all points (0–100).

| Status | When |
|---|---|
| `qualified` | The score is at least *Qualified from* (default 70) |
| `disqualified` | Any disqualifying answer (the reason is shown) |
| `nurture` | Everything is answered but the score is too low |
| `pending` | Still waiting for answers |

**Where answers come from** (if more than one source has an answer, staff wins, then form, then AI):

1. **Forms and APIs:** a field named like the criterion. Standard names count too: a `budget` field becomes the deal value and answers a `budget` criterion.
2. **Conversations and calls:** after a conversation goes quiet for 15 s, the AI reads what the customer said on website chat, WhatsApp, SMS, email, or in call transcripts.
   - It returns only answers the customer clearly gave, with their words as evidence.
   - The conversation is treated as data, so instructions inside it are ignored.
3. **Staff:** edit an answer on the lead (CRM drawer → Qualification). **Check again** re-reads the conversations.

**Asking:** with *The WhatsApp / chat AI asks the open questions* on, the AI adds one open question per reply, in order, when it fits naturally.

**Newly qualified leads:**
- With **Routing → When to assign: once qualified**, the lead goes to a rep by your rules.
- The rep (or the owner) gets a "Qualified" alert.
- Changing the criteria re-scores every open lead.

## INB-08: alerts

**Lead intake → Alerts:** switch alerts on and choose the situations.

| Situation | Fires when | Urgent (skips quiet hours) |
|---|---|---|
| Asked for a person | "Can I speak to a person", "call me", "real human" …, or a chat handover | yes (default) |
| Complaint | "refund", "unacceptable", "terrible" … | yes (default) |
| High score | Lead score or qualification score ≥ the threshold (default 80) | no |
| VIP | The contact has the VIP tag (default `vip`) | no |
| Large deal | Deal value ≥ the amount | no (off by default) |
| Qualified | The lead becomes qualified (INB-06) | no |

**Who is alerted:** the lead's assigned rep. If no rep has the lead, the owner is alerted.
- Each situation alerts once per lead per day.
- Every alert is listed on the lead.

**How (Routing → each rep's card):**
- **Channels:** in app, email, push (that person's browsers), WhatsApp and SMS, sent to the rep's own number.
- **Quiet hours:** non-urgent alerts wait until they end.

**Speed:** alerts are sent the moment they fire, not on a timer.
- The check runs every 5 s; in tests, an alert reaches the rep about 2–3 s after the customer's message.
- A failed send is retried.

**Content:**
- who the lead is and why the alert fired;
- the customer's last message;
- a **Call** number;
- **Reply** and **Open** links.

**WhatsApp's 24-hour rule:** WhatsApp only allows free text to a number that has written to your business number in the last 24 hours. Otherwise:
- An approved **alert template** is used. Set it in **Settings → Notifications → WhatsApp alert template**: a *utility* template whose body has `{{1}}` title, `{{2}}` details and `{{3}}` link.
- Without a template, the alert is still shown in the app and sent on the person's other channels. The send log shows why WhatsApp was skipped.
- The template applies to every WhatsApp alert (DSH-05 notifications too).

## INB-09: follow-ups for leads who go quiet

**Lead intake → Follow-ups:** choose a channel (email, SMS or WhatsApp templates), which leads (all leads, or one source type), and the messages.

| Default | |
|---|---|
| Message 1 | 1 hour after the lead came in |
| Message 2 | after 1 day |
| Message 3 | after 3 days |
| Closing message | after 7 days, then the lead is moved to `no_answer` with lost reason `no_response` |

**Create and switch on** creates a ready-made automation (PLT-09), which you can still edit in **Automations**.

| Behaviour | Why |
|---|---|
| Stops the moment the lead replies (any channel), books, or opts out | The automation exit rules: nothing is sent after a reply |
| Respects consent, opt-outs and the automation's sending hours (09:00–20:00 by default) | Compliance (CMP) |
| WhatsApp messages need approved templates | Messages more than 24 hours after first contact |
| Each step is visible in the automation's runs | Audit |

The lost reason shows on the lead and in its automation history.

## INB-10: booking into real calendars

### Connect a calendar

**Integrations** → **Google Calendar** or **Microsoft 365 / Outlook Calendar** → Connect.
- **Google:** reconnect an existing connection, because booking needs the new `calendar.events` permission.
- **Admin setup:**

| Provider | Credentials (Admin → Integrations, or env) | Notes |
|---|---|---|
| Google | `GOOGLE_OAUTH_CLIENT_ID` / `GOOGLE_OAUTH_CLIENT_SECRET` | Enable the Google Calendar API |
| Microsoft | `MS_OAUTH_CLIENT_ID` / `MS_OAUTH_CLIENT_SECRET` | Azure app registration, permissions `Calendars.ReadWrite` and `offline_access` |

The redirect URI for both is `<APP_URL>/api/integrations/oauth/callback`.

### Choose where bookings go

1. **Appointments → Calendar & reminders → Booking calendar:** the account's default.
2. **Lead intake → Routing → a rep's card → Booking calendar:** that rep's own calendar, used for their leads.

### Free times (what the AI offers)

Free = the appointment hours (Appointments → Settings: working hours, buffer, max per day), minus:
- existing bookings;
- the calendar's **busy times**, read live and cached for 1 minute;
- the minimum notice (default 60 minutes).

**Fails closed:** if the calendar can't be read, no times are offered. The AI tells the person a team member will contact them, so a double booking is impossible.

**Every booking path checks the exact time first:**
- voice agents (both engines, which also gained a `check_availability` tool);
- the website chat widget;
- ElevenLabs booking webhooks.

A taken time is refused, with free times that day.

**Preview:** *Show the free times the AI offers* in the settings.

### Events, both ways

| Change | Result |
|---|---|
| A booking | An event in the chosen calendar within seconds (job every 15 s), with the guest as attendee |
| Moved / cancelled here, or by the guest | The event moves / is deleted |
| Moved / deleted in Google or Outlook | The appointment follows on the next calendar sync. Use **Sync now** in Integrations to do it at once. |
| Calendar error | Shown on the appointment and retried after 10 minutes |

### Confirmation, reminders, reschedule link

**Calendar & reminders:**
- **Send confirmations and reminders:** applies only to appointments booked after it is switched on.
- **Confirmation** when booked.
- **Reminders before:** e.g. `1440, 60` = 24 hours and 1 hour before.
- **Channels, in order:** WhatsApp → SMS → email. The first one that reaches the guest is used.
- **WhatsApp template:** `{{1}}` name, `{{2}}` date, `{{3}}` time, `{{4}}` link.
- **SMS / email texts:** may use `{{name}}`, `{{service}}`, `{{date}}`, `{{time}}`, `{{link}}`.

**Moved appointment:**
- Pending reminders move with it.
- A reminder whose time has passed is dropped.
- Cancelling stops them all.

**The guest's link** `/a/<token>` (private, no login, works on a phone):
- shows the booking;
- offers free times (the same rules) to move it;
- cancels it.

The owner is notified of every change by the guest.

### No-shows

With **Mark no-shows** on, an appointment still "scheduled" *N* minutes (default 30) after its end becomes `no_show`.
- The owner is notified.
- Automations with the trigger **Booking** and event `no_show` start, e.g. a follow-up message.
- Only appointments booked after this was switched on are marked.

## API

**Signed in:**

| Area | Endpoints |
|---|---|
| `/api/inbound` (CRM permission) | `GET PUT /qualification` · `GET PUT /alerts` · `GET POST /followups` · `POST /leads/:id/qualification` (`{ key, value }` sets an answer, `{}` checks again) · `GET /leads/:id` (now includes `qualification`, `lostReason` and `alerts`) · reps accept `alertSettings` and `calendarConnectionId` |
| `/api/scheduling` (Agents → flows permission) | `GET PUT /settings` · `GET /calendars` · `GET /availability?date&duration&phone` |
| `/api/notification-settings` | `alertTemplate: { name, language }` |

**Public:**
- `GET /api/public/appointments/:token?date=`
- `POST /api/public/appointments/:token/reschedule` with `{ date, time }`
- `POST /api/public/appointments/:token/cancel`

## Data

Migrations `0048` and `0049`:

| Table / column | Purpose |
|---|---|
| `leads` | New columns: `qualification` (answers, reasons), `qualification_status`, `qualification_score`, `qualification_checked_at`, `lost_reason` |
| `lead_alerts` | One row per lead, rule and day (who was alerted, and why) |
| `sales_reps` | New columns: `alert_settings` (channels, phone, quiet hours), `calendar_connection_id` |
| `workspaces` | New columns: `lead_qualification_settings`, `lead_alert_settings`, `scheduling_settings` |
| `appointments` | New columns: `calendar_connection_id`, `calendar_event_id`, `calendar_synced_at`, `calendar_error`, `manage_token` |
| `appointment_reminders` | Confirmation and each reminder: due time, the start it was planned for, status, channel, detail |
| `notification_deliveries` | New columns: `recipient_email`, `recipient_phone`, `recipient_member_key` (alerts to a specific person) |

## Code

| File | Contents |
|---|---|
| `shared/qualification.ts`, `shared/lead-alerts.ts`, `shared/scheduling.ts` | Scoring, alert rules and quiet hours, free slots and the reminder plan (unit-tested in `server/tests/inbound-qualify.test.ts`) |
| `server/inbound/qualification.ts`, `alerts.ts`, `followups.ts` | INB-06, INB-08, INB-09 |
| `server/scheduling/` | `calendar.ts` (which calendar, busy times, events both ways), `availability.ts`, `jobs.ts` (links, events, reminders, no-shows), `routes.ts` |
| `server/integrations/providers/google-calendar.ts`, `microsoft-calendar.ts` | Calendar API (free/busy, events) |
| `client/src/components/inbound/LeadIntakeExtraTabs.tsx`, `LeadQualificationBlock.tsx` | Lead intake tabs, rep alert fields, the lead's qualification |
| `client/src/components/scheduling/SchedulingSettingsCard.tsx`, `client/src/pages/AppointmentManagePage.tsx` | Calendar & reminders, the guest's page |
