# PLT-09 — Cross-channel automations

Multi-step, multi-day workflows across calls, WhatsApp, SMS and email:
*when a lead arrives → send WhatsApp → wait 1 hour → if no reply, call → if interested, book a meeting.*

## For the owner: Sidebar → Automations

- **New automation** opens the builder. It has the steps on the left, the diagram in the middle, and the selected step's settings on the right. Connect steps by dragging from a step's bottom dot to the next step. **If / else** has *yes* / *no* outputs and **Ask for approval** has *approved* / *rejected* outputs.
- **Rules** tab:
  - **allowed hours and days**: in the contact's time zone (`custom_fields.timezone`), otherwise the business time zone;
  - **stop when the contact** replies / unsubscribes / books;
  - **most steps per contact**;
  - **whether a contact can start again**.
- **Save draft** keeps the work. **Activate** checks everything, points at the step with a problem, and publishes a version. Contacts already inside keep the version they started with.
- **Enroll** (manual automations, or any active one) adds contacts with a tag or all contacts. **Pause** holds every contact where they are.
- The **Contacts & log** tab lists every contact with their status. Opening one shows each step, its time and its result, with **Stop for this contact**.

| Triggers | Steps |
|---|---|
| Lead created (CRM, optional source) | Send email · Send SMS (Twilio number) · Send WhatsApp (approved template) · Place AI call (uses a campaign's agent and number) |
| Form submitted (optional form) | Wait (minutes / hours / days, up to 365 days) |
| Message received (any channel, or one) | If / else (contact tags, fields, lead stage, call outcome, message…; all / any) |
| Call outcome (optional classification, e.g. *interested*) | Ask for approval (PLT-07; the account's approval rules apply) |
| Booking event (booked / cancelled / completed) | Update contact (tags, custom fields) · Move CRM lead |
| Task overdue (any task about a contact: OPS-01 task engine) | Create task (in the task engine, OPS-01) · Notify staff · Call webhook (JSON, optional HMAC signature) |
| Schedule (daily / weekly at a time, contacts with a tag) · Manual | |

Messages can use `{{contact.firstName}}`, `{{contact.name}}`, `{{contact.email}}`, `{{contact.phone}}` and `{{contact.company}}`. Messages sent by automations appear in the contact's conversations (PLT-06).

## How it works (`server/automations/`)

| | |
|---|---|
| `definition.ts` | Triggers, steps, settings and graph validation (zod). |
| `logic.ts` | Pure helpers: conditions, allowed hours across time zones and DST, schedules, templates. Unit-tested in `server/tests/automations-logic.test.ts`. |
| `actions.ts` | What each step does. Temporary failures (rate limits, provider down) retry after 1, 5 and 15 minutes. Webhooks refuse internal addresses in production. |
| `engine.ts` | Runs one contact. See **The engine** below. |
| `dispatcher.ts` | The loop. See **The dispatcher** below. |
| `migrations/0011_automations_events.sql` | Triggers on leads, forms, messages (PLT-06), calls, appointments and contact consent write the event outbox. They only write for accounts with a live automation, and they never block the original write. |

**The engine** (`engine.ts`):
- All state is in `automation_runs`: the current step, when to continue, and the context. That is why a 1-day wait survives restarts.
- Each claim gets a lease with a token, so only one worker can move a run.
- Before a step that reaches outside (send, call, notify, task, webhook, approval):
  - progress is saved and the lease renewed;
  - the exits are checked again;
  - a "running" log row is written, so a crash never sends twice. The step is logged as *interrupted* instead.
- Outreach steps also check the channel's opt-out and the allowed hours. Outside the window the step waits for the next opening, and nothing is sent.

**The dispatcher** (`dispatcher.ts`), running every 1–2 seconds:
- turns events into exits first, then into enrollments;
- runs due schedules and flags overdue tasks;
- claims due runs with `FOR UPDATE SKIP LOCKED`, so it is safe with several app instances;
- executes runs on BullMQ (`automation-runs`) when `ENABLE_BULLMQ=true` and Redis is up, otherwise in process (`AUTOMATION_WORKERS`, default 16);
- removes processed events after 7 days.

**Exits:**
- A reply, an unsubscribe (the `unsubscribed` tag, or a channel's consent turned to denied) or a booking stops the contact's runs within seconds, through events.
- They are also re-checked before every outreach step.

**Tables (migrations `0010` and `0011`):** `automations` (the draft), `automation_versions` (immutable), `automation_runs` (one per contact at a time), `automation_run_steps` (the log) and `automation_events` (the outbox).

**Team members:** the **Automations** permission.

## API (`/api/automations`)

`GET /` · `POST /` · `GET/PATCH/DELETE /:id` · `POST /:id/activate` (400 + `nodeId` on problems) · `POST /:id/pause` · `POST /:id/enroll { contactIds? | tag? | all }` · `GET /:id/runs?status=` · `GET /runs/:runId` (with the step log) · `POST /runs/:runId/cancel`

## Tested

**End to end, 38 / 38**, covering:
- a 5-step sequence with 1-day waits, completed across a real server restart;
- stops on reply (about 1.7 s), unsubscribe and booking, with nothing sent afterwards;
- deferral outside allowed hours, including when woken early;
- the lead, WhatsApp-message and call-outcome triggers;
- both condition branches, and the approval branch (continues about 20 s after approval);
- a signed webhook, the step limit, pause and resume on the same version, the run log, and account isolation.

**Load:** 10,000 contacts enrolled at once (30,000 steps) finished in 72 s. The maximum backlog was 67 s; the target is under 5 minutes.

**Unit tests:** 13 for the pure rules.

**Browser:** 11 / 11.

## Notes

- **Place AI call** uses the campaign's test-call route, which allows 10 calls a minute. Calls beyond that retry a minute later.
- The SMS step sends through Twilio. Two-way SMS (receiving replies as a channel) is CHT-02.
