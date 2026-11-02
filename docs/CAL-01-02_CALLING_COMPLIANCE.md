# CAL-01 / CAL-02: Do-Not-Call and calling rules

Every outbound call is checked right before it is placed:
- **Do-not-call list**: the workspace list and the platform list.
- **Opt-out and consent**: whether the person opted out, and whether a consent basis is recorded.
- **Call cap**: calls to the same number across all campaigns.
- **Calling hours**: the hours in the contact's own time zone.

A call that fails a check is either **not called** or **called later**, and the reason is logged.

## For the workspace: Settings → Calling Compliance (`/app/calling-compliance`)

**Do-not-call list**
- Add, remove or search numbers.
- Import a CSV, either your own list or a DNC registry file. Use a `phone` column and an optional `reason` column, or one number per line.
- Export the list as CSV.
- Every entry has a source, a reason, a date and a reference.

**Numbers are also added automatically**
- **"Don't call me" on a call:** the person says "stop calling me", "don't call me again", "remove me from your list" or similar. Only the caller's lines are read, not the agent's.
- **AI classification:** the AI classifies a call as *do not call*.
- **WhatsApp STOP:** the contact replies STOP on WhatsApp.

**Calling rules**

| Rule | Default | What it does |
|---|---|---|
| Use each contact's local time | on | The campaign's hours apply in the contact's own time zone. The zone comes from the contact's time zone field, or else from the phone number (Google libphonenumber data). If a number can be in several zones, the call must be allowed in all of them. If the zone can't be worked out (no country code), the campaign's time zone is used. |
| Apply country rules | on | The admin's country presets also apply: allowed days, hours and holidays. |
| Contacts without a consent basis | warn | `warn`: the launch shows how many contacts have no basis. `block`: the launch is refused and those contacts are not called. `off`: no check. Contacts who opted out are never called. |
| AI disclosure / recording notice | off | Spoken first on every call. `{business}` is replaced with the business name. |
| Call cap | 3 a day, 10 a week | Counts calls to one number across all campaigns. A contact over the cap is called again once the cap allows it. |
| Honour the platform list | on | Also applies the admin's platform-wide DNC list. |

**Blocked & postponed:** a log of every dial that was not placed or was moved to later, with the reason.

**Contacts**
- **Consent record:** the contact page holds the call consent record: allowed or opted out, basis (opt-in, existing customer, B2B, other), source, date and proof. It also has a time zone override.
- **Upload columns:** contact uploads can include these columns:
  - `consent_basis`
  - `consent_source`
  - `consent_date`
  - `consent_proof`
  - `timezone`
- **Opt-outs win:** an upload never overwrites an existing opt-out.
- **DNC numbers are dropped on upload:** numbers on a DNC list are not added, and the upload message says how many were dropped.

## For the platform admin: Admin → Calling rules

**Country presets**
- Each preset has allowed days, hours in local time, holidays and notes.
- **UAE, UK and US presets** are included. They are starting points, not legal advice, and are marked **Needs legal review** until the compliance owner signs each one off with their name. The date is recorded.
- **Re-review after changes:** changing a preset clears its sign-off.

**Platform-wide DNC list:** the same tools as the workspace list.

## Where the check runs

| Path | Check |
|---|---|
| **Plivo / Twilio + OpenAI campaigns** (dial one by one) | `gateQueuedContact` before each dial. A blocked contact gets status `skipped`. A postponed contact keeps status `pending` and gets a `next_call_at` time. When only postponed contacts are left, the run ends as *waiting* (the campaign stays running) and the scheduler starts it again when one is due. |
| **ElevenLabs / ElevenLabs SIP campaigns** (batch) | The list is screened before each batch, so only contacts that may be called now are sent. When the batch has finished, the scheduler sends the postponed contacts in a new batch once they are due. Resume and Retry now send a new screened batch, instead of ElevenLabs re-dialing its own list without these checks. |
| **Campaign test calls, flow tests, the automation "place call" step** | Test calls only get the DNC check. Automations get every rule, and a postponed automation step waits. |
| **Every provider dial function** (Plivo, Twilio + OpenAI, both ElevenLabs call APIs, batch submit, the BullMQ call worker) | A final DNC check (`assertDialable`), whatever called it. |
| **Launch** (`POST /api/campaigns/:id/execute`) | A consent preflight. A refused launch returns `409 CONSENT_REQUIRED`; otherwise the warnings come back with the response. |

**Opening notice**
- The OpenAI realtime engines speak the notice in the audio bridge before the agent's first message.
- For ElevenLabs, the notice is written in front of the agent's first message on ElevenLabs before calls are placed. It reads the live first message each time, so later edits to the agent are kept, and switching the notice off removes it. If the notice can't be put in place, no calls are placed.

**Campaign timezone pause:** with local hours on, the scheduler no longer pauses campaigns by the campaign's own time zone, because each contact is checked in its own zone.

**Code**
- `server/calling/`:
  - `decide.ts`: the rules, pure functions;
  - `compliance.ts`: the checks, logging and attempt counting;
  - `window.ts`: local-time windows;
  - `campaign-queue.ts`, `dnc.ts`, `consent.ts`, `greeting.ts`, `preflight.ts`, `settings.ts`, `routes.ts`.
- `shared/phone-timezone.ts`, with the data generated by `scripts/generate-phone-timezones.py`.

**Database**
- Migration `0018`: tables `dnc_entries`, `calling_country_rules`, `call_attempts` and `call_compliance_events`; columns `contacts.next_call_at`, `global_contacts.timezone` and `workspaces.calling_rules`.
- Migration `0019`:
  - the country presets;
  - the trigger on all four call tables that adds the DNC entry and records the opt-out on the contact.

**API**
- `/api/calling`:
  - `rules`
  - `countries`
  - `dnc`, `dnc/import`, `dnc/export`
  - `events`
  - `campaigns/:id/preflight`
- `/api/admin/calling`:
  - `countries`
  - `dnc`

## Tested

- **Unit tests (vitest, run in CI):**
  - **Rule decisions (30):**
    - DNC applies to every kind of call;
    - opt-out and consent policy;
    - call cap per day and per week, with the retry time;
    - two time zones in one campaign;
    - country presets and holidays;
    - windows that cross midnight;
    - numbers in several zones;
    - settings, opening notice and consent input.
  - **Queue gate (3):** "DNC'd number in the queue is skipped and logged", postponed, allowed.
  - **Whole suite:** 170 / 170.
- **API end to end (42 / 42):**
  - **Rules and lists:**
    - rules;
    - DNC add, duplicate, import, search, export and delete;
    - admin presets and sign-off;
    - the platform list.
  - **Upload and launch:**
    - upload drops DNC numbers and stores consent columns;
    - launch is blocked by the consent policy.
  - **A real Plivo campaign run:**
    - the DNC number is skipped and logged, never dialed;
    - the opted-out contact is skipped;
    - the contact over the cap is postponed;
    - the Los Angeles contact is postponed to 09:00 its own time;
    - no call is placed;
    - the campaign waits.
  - **Test calls:** refused for workspace and platform DNC numbers.
  - **DNC from calls:**
    - "stop calling me" in a transcript is on the list in under 1 second;
    - the agent's own words don't count;
    - "do not call" classification also adds the number.
- **ElevenLabs and scheduler (21 / 21):**
  - **Batching:**
    - the batch gets only callable contacts, and the rest wait;
    - the scheduler sends due contacts in a new batch, but not while a batch is in flight;
    - batch submit drops DNC numbers.
  - **Opening notice on ElevenLabs agents:** added, kept after an agent edit, and removed when switched off.
  - **Other paths:**
    - WhatsApp STOP adds the number to DNC;
    - a waiting Plivo run is restarted by the scheduler and checked again without dialing.
- **Browser (15 / 15):**
  - **Calling compliance page:** the DNC list (add, import, search, export), the rules form, and the blocked-calls log.
  - **Launch:** refused when consent is missing.
  - **Contact page:** the consent record.
  - **Admin:** preset sign-off, which clears on change.

## Not in this card / open items

- **Legal sign-off of the UAE, UK and US presets** (acceptance item 5) has to be done by the compliance owner in Admin → Calling rules.
- **Staging demo** (definition of done).
- **Calls in progress:** the AI isn't stopped mid-call when someone asks not to be called. The number is added when the call record is saved, usually seconds after hang-up.
- **ElevenLabs batch timing:** ElevenLabs dials a batch at its own pace. Contacts are screened when the batch is sent, so a very large batch sent close to the end of a window may run slightly past it.
- **Inbound SMS:** there is no inbound SMS channel yet, so SMS "STOP" replies can't be read. WhatsApp STOP is handled.
