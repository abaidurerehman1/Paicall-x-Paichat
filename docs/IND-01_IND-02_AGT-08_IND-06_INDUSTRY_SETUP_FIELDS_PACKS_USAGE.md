# IND-01, IND-02, AGT-08, IND-06: industry setup, custom fields and pipelines, agent packs, usage metering

| Card | What it does | Where |
|---|---|---|
| IND-02 | Custom fields on contacts, leads, properties, tasks and maintenance tickets (text, number, amount with currency, date, choice, several choices, checkbox, email, phone, link). Filters and reports on them. Several lead pipelines, each with its own stages | **Settings → Custom fields**; **CRM → Pipelines**; the fields on each record; API and MCP |
| IND-01 | A setup wizard on a new business's first login: profile → industry → goals and modules → channels → AI team (industry pack) → test chat. Only the chosen modules stay on | **/app/onboarding** (opens by itself after sign-up; can be reopened from **Settings → Business**) |
| AGT-08 | Five industry packs in English and Arabic. Each installs in one click: AI employees with working web chat, a pipeline, fields, a knowledge-base skeleton and a follow-up sequence draft. Each employee is tested with 3 scenarios | **Settings → Business → Industry packs**; step 5 of the wizard |
| IND-06 | A usage record for every billable action. Monthly allowances per plan, with a rule for going over: stop, charge credits, or allow and ask to upgrade | **Billing → Usage**; **Admin → Billing → Plans → Usage allowances per plan** |

## IND-02: custom fields

**Definitions** (Settings → Custom fields):
- one tab per record type, up to 50 fields each;
- the key comes from the name ("Budget (AED)" → `budget_aed`) and never changes, even when the field is renamed;
- built-in names (name, email, phone, company, stage …) are refused;
- a choice field needs at least 2 options;
- an amount has a 3-letter currency;
- options: an Arabic label, "required", and whether the AI may see it (on by default);
- deleting a field removes its definition; the values stay on the records and show again if the field is added back.

**Values** are checked and converted:
- `1.5M`, `250k` and `1,500,000` become numbers;
- dates are YYYY-MM-DD;
- choices must match an option (case doesn't matter);
- emails, links and phones are checked.

A wrong value is refused with the field's name. Keys without a definition are kept, because other features write them (ad lead forms, imports).

**Where they show:**
- the contact, lead, property, task and ticket screens (edit in place);
- the cards of the pipeline board (the first 3 fields);
- the AI's context ("Budget (AED): AED 1,500,000"), only for fields the AI may see;
- the public API: `GET /api/v1/leads?filters=…` and `GET /api/v1/leads/:id` (scope `contacts:read`);
- the MCP tools `list_leads`, `get_lead` and `get_contact`.

API and MCP give each value as `{ label, value, display }`.

**Filters** are written as `key:op:value`, comma-separated. For example: `budget_aed:gte:1000000,area:eq:Marina`.
- Operators: `eq`, `neq`, `contains`, `gt`, `gte`, `lt`, `lte`, `empty`, `not_empty`.
- Numbers compare as numbers. Text compares case-insensitively. Several-choice fields match one option.
- Unknown fields and operators that make no sense for the type are ignored. At most 10 filters.
- Everything is parameterised SQL.

**Reports** (`/api/custom-fields/report/lead`, and the Report card on the pipeline board):
- on a number or amount field: count, with-value, total, average, min and max, grouped by stage, by pipeline or by a choice field;
- on a choice field: counts per option;
- the board's filters apply to the report.

**Pipelines** (CRM → Pipelines):
- Every account has a default **Sales pipeline** with the classic CRM stages. The classic CRM board keeps showing exactly that pipeline, so nothing changes for existing users.
- Older leads without a pipeline belong to the default one.
- New pipelines (e.g. *Owners*) have their own stages.
- Move a lead to another stage or pipeline by dragging it, or with the stage menu on its card. The stage-changed automation event fires as before.
- The default pipeline can't be deleted. A pipeline with leads can't be deleted.

## IND-01: setup wizard

- **Sign-up** sets the workspace's wizard to *pending*. Existing accounts are never sent to it.
- The dashboard opens the wizard while it is pending.
- **Skip for now** ends it; it can be reopened from Settings → Business.
- Each step is saved, so the wizard resumes where it was left.

| Step | What happens |
|---|---|
| 1 Business | Name, country, currency, the AI team's language, time zone (saved to the business profile) |
| 2 Industry | Real estate · Holiday homes · Healthcare / clinic · Construction & services · Other. Chooses the pack |
| 3 Goals | More leads, answer 24/7, bookings, follow-ups, operations, reactivate. The modules for the industry and goals are ticked; the owner can change them. **Only ticked modules stay on; the rest are switched off** (each within the plan). They can be changed any time in Settings → Business |
| 4 Channels | Phone number, WhatsApp, email domain and calendar, each shown as connected or with a link. Optional |
| 5 AI team | The industry pack, in English or Arabic, installed in one click |
| 6 Try it | A chat with the first AI employee (its own prompt and playbook; nothing is sent to anyone). **Finish** opens the dashboard |

The time from sign-up to Finish is recorded (`workspaces.onboarding.minutes`). In the tests it is under a minute.

## AGT-08: industry packs

| Pack | AI employees | Pipeline | Fields |
|---|---|---|---|
| Real estate | Property inquiry assistant (inbound qualifier), Owner outreach caller | Property sales | Budget (AED), Property type, Bedrooms, Preferred area, Timeline |
| Holiday homes | Guest concierge, Operations coordinator | Owner onboarding | Units owned, Area, Holiday-home permit no., Guest language |
| Clinic / appointments | Clinic receptionist | Patients | Service needed, Insurance, Date of birth |
| Construction & services | Quote follow-up assistant | Quotes | Job type, Quote amount, Site address |
| General business | Customer support agent | Sales | Interested in |

**Each pack contains:**
- a knowledge-base FAQ skeleton (the questions to answer);
- a follow-up sequence, created as a **draft** messaging campaign (nothing is sent);
- its won / lost stages, which go into the funnel settings;
- every text in English and Arabic.

Every employee has a playbook: objective, opening line, do's and don'ts, questions, objections and closing.

**Installing:**
- **Install** adds only what is missing; installing again never duplicates anything.
- Each employee gets web chat switched on, so a working chatbot exists at once.
- If the plan has no room for another chatbot, that employee is left out with an upgrade message. **Install again** after upgrading adds it.
- If the knowledge base can't be indexed at that moment (AI unavailable or its allowance used up), the FAQ is kept with a warning. Saving it in Knowledge indexes it.

**Testing:** **Test** plays each installed employee's 3 scenarios through the AGT-06 sandbox:
- a simulated customer talks to the employee's real prompt and playbook;
- an evaluator judges each expectation;
- the results ("Tests 6/6") are kept with the install.

Employees left out by the plan show as *skipped*.

## IND-06: usage metering and plan limits

**Kinds and what records them:**

| Kind | Unit | Recorded by |
|---|---|---|
| SMS | segments sent | the SMS meter (CHT-02), once per provider message |
| WhatsApp | billable messages | Meta's pricing in delivery statuses |
| Email | emails sent | the bulk-email sender, once per message |
| Prospect data | lookups | the prospecting meter (searches, enrichment, web research) |
| AI | tokens (priced per 1,000) | every model call the app makes (see below) |
| Calls | minutes | call billing |
| Properties managed | properties | a daily job (the month's peak counts); this is the Holiday-home Ops add-on |

Records are idempotent (`ref`): the same message, call or day is counted once.

**AI metering:**
- One interceptor watches outgoing calls to the AI's base URL, for the workspace of the request or job that made them. Platform tasks are not charged to anyone.
- After a call, `usage.total_tokens` is recorded. Streamed answers report no usage.
- When the allowance is used up and the rule is **stop**, the call is answered with 429 "AI usage limit reached" without reaching the AI.

**Allowances** (Admin → Billing → Plans → *Usage allowances per plan*). For each plan and kind:
- **included a month**: empty means unlimited, which is the default, so nothing changes for existing plans;
- **over the allowance**, one of:
  - **Stop at the limit**: the action is refused with 402 `upgradeRequired`;
  - **Allow and charge credits**: credits per unit, or per 1,000 tokens for AI, charged at once for the units past the allowance, with a credit transaction. When credits run out, the action stops;
  - **Allow and ask to upgrade**: the action continues.

With **stop** or **ask to upgrade**, the owner gets one notification per kind per month, linking to Billing → Usage.

The period is the calendar month (UTC).

**Billing → Usage:**
- each kind's use this month against the plan, with a bar and the rule;
- credits charged for overage;
- the latest records;
- a banner with **See plans** when an allowance is used up.

## API

| Endpoint | |
|---|---|
| `GET POST /api/custom-fields` · `PATCH DELETE /api/custom-fields/:id` | definitions (`?entity=lead`) |
| `GET PUT /api/custom-fields/values/:entity/:recordId` | a record's values (`PUT { values }`) |
| `GET /api/custom-fields/records/:entity?filters=` · `GET /api/custom-fields/report/:entity?field&groupBy&filters` | filtered lists and reports |
| `GET POST /api/crm/pipelines` · `PATCH DELETE /:id` · `GET /:id/board?filters&search` · `POST /move { leadId, stageId }` | pipelines |
| `GET /api/onboarding` · `POST /step { step, data }` · `POST /finish { skipped }` · `POST /test-chat { employeeId, history }` | the wizard |
| `GET /api/industry-packs?lang=en\|ar` · `POST /:key/install { language }` · `POST /:key/test` | packs |
| `GET /api/usage` | this month's usage |
| `GET PUT /api/admin/usage-limits/:planId` | a plan's allowances (admins with Billing → Plans) |
| `GET /api/v1/leads?filters=` · `GET /api/v1/leads/:id` | public API, with labelled custom fields |

## Setup

- Migration `0061_ind01_02_06_agt08`: pipelines, custom field definitions, pack installs, usage events, and plans' `usage_limits`. Every existing lead stage moves into a default pipeline per account.
- **Set each plan's allowances** in Admin → Billing → Plans before charging for usage. Until then every kind is unlimited.
- Pack tests and the wizard's test chat use the AI (`OPENAI_API_KEY`).
- `USAGE_PROPERTY_JOB_MS`: how often properties are metered (default 6 hours; the first run is a minute after start).

## Tests

- **Unit tests** (`server/tests/ind01-02-06-agt08.test.ts`, 13 tests):
  - field definitions, values and filters, with parameterised SQL;
  - the stop / charge / ask rules and peak counting;
  - each industry's modules;
  - each pack complete in English and Arabic, with employees that pass the real validators and 3 scenarios each.
- **End to end over HTTP (68 checks):**
  - sign-up to a finished wizard;
  - modules on and off, then changed later;
  - pack installs in English and Arabic, with a plan's chatbot limit, and with knowledge that can't be indexed;
  - re-installs that add nothing twice;
  - pack tests 6/6;
  - Budget (AED) added, filtered and reported, in the API and MCP;
  - pipelines and moves;
  - SMS, email, AI and property usage records;
  - stop, charge credits and ask to upgrade;
  - Billing → Usage.
- **Browser (27 checks):**
  - the wizard from first login to the dashboard;
  - Settings → Custom fields;
  - the pipeline board's filter, report and move;
  - pack tests and the Arabic view;
  - the admin's allowances;
  - Billing → Usage, including at phone width.
