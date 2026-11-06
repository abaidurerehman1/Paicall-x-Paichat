# CAL-03, CAL-04, CAL-05, CAL-06: Excel import, lists & segments, retries, pacing

| Card | What it does | Where |
|---|---|---|
| CAL-03 | Import an Excel (.xlsx) or CSV file with any column names: match columns to fields, normalise phones to E.164, see bad rows before importing, download the report. Mappings are remembered per set of headers. | Campaign → Recipients → **Import Excel / CSV** · Contacts → **Import** |
| CAL-04 | Reusable contact lists and **segments** (saved filters that update by themselves). A campaign calls lists and segments and can leave lists out. Contacts page filter, bulk tag, bulk add to list, export. | Contacts (People) · Campaign → Recipients → **Who this campaign calls** |
| CAL-05 | Retry rules per campaign: calls per contact, the gap between them, which results are retried, and moving the time of day. Each contact's attempts and next retry are shown. | Campaign → Recipients → **Retries and pacing** · **Attempts per contact** |
| CAL-06 | Pacing per campaign: calls at once, per hour, per day, per caller ID per day. Each workspace has a fair share, and the plan caps what can be set. The campaign says why it is waiting. | Campaign → Recipients → **Retries and pacing** |

## CAL-03: import wizard

| Step | What happens |
|---|---|
| **1. Upload** | `.xlsx` or `.csv` / `.txt`, up to 20 MB and 50,000 rows. CSV delimiters are detected. The file is kept 7 days for the next steps. |
| **2. Match** | The header row is found (a title above it is skipped). Columns are matched by name ("Customer Name" → full name, "Mobile No." → phone, "E-mail" → email…); unknown columns become custom fields; any column can be set to "Don't import". **The country for numbers without +code** is the country most of the file's +code numbers are in (else the account's country; editable). A local number that doesn't fit the chosen country is read with the file's country, so a UAE file imports correctly from a PK account; with no country at all, such rows say "No country code (choose the country)" and the check screen asks for it. With several sheets, choose one. |
| **3. Check** | Every row is mapped and checked: phone normalised to **E.164** ("050 123 4567" → `+971501234567`), missing / invalid phone, duplicate in the file (the first is kept), already in the campaign or list, on **Do-not-call**. Shows counts per problem, the first 20 rows with **the agent's greeting filled in**, and the rows with problems. |
| **4. Import** | Rows without problems go into the campaign (its contacts) or a static list (people are found or created, phone / email / name). Duplicates and invalid numbers are left out by default; DNC always. The campaign's contact limit from the plan applies. The mapping is **saved for these headers** and re-applied to the next file with the same headers. |
| **Report** | Every row and what happened to it, as CSV. |

- **Measured:** 500 rows in 0.3 s into a campaign, and 10,000 rows in about 12 s into a list (people are found or created per row). The target is under 30 s.
- **The reader:** `.xlsx` is read with the zip and XML libraries already in the project, so there is no new dependency.
- **Old `.xls` (Excel 97–2003):** not read. The person is told to save the file as `.xlsx` or CSV.

## CAL-04: lists and segments

| | |
|---|---|
| **Static list** | People added from the Contacts table (select → **Add to list**), by import, or via the API. |
| **Segment** | A saved filter, evaluated every time it is used: last call outcome (CAL-07), lead stage, booked / not booked, active in the last N days, not called in N days, country (from the phone), tags (any / none), source, custom field equals, has a phone. The editor shows a **live count** while you edit. Example: "interested, not booked, last 30 days" = last outcome *interested*, booked *no*, active within *30* days. |
| **Contacts page** | List / segment selector, select people → add to list / tag / untag, export a list as CSV, delete a list (the people stay). |
| **Campaign audience** | **Call** (include) and **Leave out** (exclude) per list. **Apply** adds the people who aren't contacts yet (matched by person or phone) and removes excluded people who haven't been called yet. People already called are kept for the history. The same happens again when the campaign starts, so segments are current. **One list can feed many campaigns** without uploading again. |
| **Sequences** | An automation can enroll a list: `POST /api/automations/:id/enroll { listId }`. |

## CAL-05: retries

**Settings** (per campaign):
- **Calls per contact**, 1–10, including the first. 1 means no retries.
- **At least … hours apart.**
- **Retry when:** no answer / busy / voicemail / failed.
- **Try a different time of day:** each retry moves 90 minutes later.
- Older campaigns with "retry" switched on default to 3 calls, 4 hours apart.

**How it works for every engine:**
1. A job (every 10 s) reads each finished campaign call once, from `calls`, `plivo_calls` or `twilio_openai_calls`.
2. Its result becomes an **attempt** on the contact: answered, no answer, busy, voicemail (answering-machine flag) or failed.
3. The rules decide what happens next:

| Result | What happens |
|---|---|
| Answered | Done. "Not interested" and every other answered call is **never retried**; the CAL-07 outcome decides what happens next. |
| A result that isn't retried, or all attempts used | Done (failed) |
| Otherwise | The contact is "pending" again with `next_call_at` at least the gap later. The engines' existing postponed-contact path then dials it, still through DNC, calling hours and the frequency cap. A finished campaign comes back to "running" for its retries. |

**The dialer also checks** before every call: no more than the allowed attempts, and not before the gap. So "3 calls, 4 h apart" holds even when something else tries to dial.

**Campaign detail → Attempts per contact:** each call with its result and time, and the next retry.

## CAL-06: pacing

| Limit | How it's enforced |
|---|---|
| Calls at once | The Plivo / Twilio + OpenAI runs dial up to this many (`config.maxConcurrentCalls`). The gate before each dial also counts the campaign's live calls in the database. **ElevenLabs** runs dial in batches, so each batch takes at most this many contacts; the next batch starts when it has finished. |
| Per hour / per day | Counted from the dial attempts of the campaign (the day in the campaign's or workspace's time zone). At the cap, the campaign **waits until the hour frees up or until tomorrow** and shows why ("Daily cap reached (200 calls); continues tomorrow"). |
| Per caller ID per day | Calls from the campaign's number today, across all campaigns of the workspace |
| Fair share | Each workspace has at most the plan's calls at once (default 20) across all its campaigns. A workspace at its share waits a few seconds; others keep dialing, so one tenant can't starve the rest. |
| Plan | `plans.max_concurrent_calls` and `plans.max_calls_per_day` (null = platform default: 20 at once, no daily limit) cap what a campaign may set |

## API

| Area | Endpoints |
|---|---|
| `/api/contact-imports` | `POST /` (multipart `file`) · `GET /:id` · `POST /:id/mapping { sheet, headerRow }` · `POST /:id/preview` · `POST /:id/import` (`{ sheet, headerRow, mapping, defaultCountry, target: { type: campaign\|list, id } }`) · `GET /:id/report.csv` |
| `/api/contact-lists` | `GET POST /` · `POST /preview { filter }` · `POST /bulk-tag { contactIds, tag, remove? }` · `GET PATCH DELETE /:id` · `POST DELETE /:id/members { contactIds }` · `GET /:id/export.csv` |
| `/api/campaigns/:id` | `GET PUT /dial-rules` · `GET /attempts` · `GET PUT /audience { include, exclude }` · `POST /audience/sync` |
| Other | `GET /api/global-contacts?listId=` · `POST /api/automations/:id/enroll { listId }` |

## Data (migration `0055`)

| Table / column | Purpose |
|---|---|
| `contact_imports`, `import_mappings` | CAL-03 uploads (7 days) and saved mappings per set of headers |
| `contact_lists`, `contact_list_members` · `campaigns.audience` | CAL-04 |
| `campaign_call_results` · `contacts.attempts / last_attempt_at / last_result` | CAL-05 attempt history |
| `campaigns.dial_rules / dial_status` · `plans.max_concurrent_calls / max_calls_per_day` | CAL-05 / CAL-06 |

## Settings (env)

| Variable | Default | Purpose |
|---|---|---|
| `CAMPAIGN_RESULTS_JOB_MS` | 10 s | How often finished calls are read |
| `CAMPAIGN_RESULTS_SETTLE_S` | 15 s | Wait after a call ends, so the engine's own updates land first |

## Code

| File | Contents |
|---|---|
| `server/contact-imports/` (`spreadsheet.ts`, `service.ts`, `routes.ts`), `shared/contact-import.ts` | CAL-03 |
| `server/contact-lists/`, `shared/segments.ts` | CAL-04 |
| `server/campaign-dialing/`, `shared/campaign-dialing.ts` | CAL-05 / CAL-06 (gate in `server/calling/campaign-queue.ts`, batch cut in `campaign-executor.ts` `screenForBatch`) |
| UI | `components/contacts/ImportWizard.tsx`, `components/contacts/ContactLists.tsx`, `components/contacts/PeopleList.tsx`, `components/campaigns/CampaignDialing.tsx` |
| Tests | `server/tests/cal03-06.test.ts` (unit); end to end (34 checks: real .xlsx files of 500 and 10,000 rows, simulated call results, the gate run as the engines run it); browser (12 checks) |
