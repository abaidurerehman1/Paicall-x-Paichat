# Assistant: module guide and creating things

The dashboard assistant (header button, Ctrl+J) now:
- explains how to use **any module**, with the page link and the real steps;
- **creates and sets things up**: AI employees, voice agents, call campaigns with who they call, contact lists, leads, and more. Every change still waits for **Confirm**.

## How-to questions for every module

Ask in plain words, in any language:
- "How do I run a call campaign?"
- "Where do I connect WhatsApp?"
- "How does maintenance work?"
- "How do I install the real estate pack?"

The assistant answers from the in-app guide (`shared/help.ts`, tool `get_platform_help`):
- the module's page as a link;
- its steps as a numbered list;
- one line offering to do it for you, when it can.

It never describes buttons or features the guide doesn't mention.

**The guide covers 62 topics:**

| Area | Topics |
|---|---|
| Home | Dashboard, setup wizard, industry packs, briefing, needs attention, search, assistant |
| Settings | Business settings and modules, team and roles, custom fields, integrations, billing and usage, API keys, notifications |
| AI employees | AI employees (playbook, versions), voice agents, sandbox, performance, knowledge library, voices and pronunciation, chatbots and the widget, agent permissions |
| Conversations | Inbox and handover, messaging channels (WhatsApp, SMS, Messenger/Instagram, mailboxes), calls, live calls and callbacks |
| Campaigns | Call campaigns (recipients, retries, caps, voicemail), analytics, A/B tests and costs, phone numbers and caller IDs, calling compliance, messaging campaigns, email sending domain, unsubscribes and consent, email designs |
| CRM | Contacts, lists and segments, leads, pipelines, lead intake (sources, website forms, instant response, routing, qualification, follow-ups, alerts, funnel, ad lead forms), appointments, prospecting |
| Operations | Tasks, staff and the staff app, operations calendar, properties and reservations, guest concierge, cleaning, smart locks, maintenance and suppliers, approvals, automations |
| Finance | Ledger and invoices, expense approvals, reports, checks, accounting sync |

**How a guide is found:**
- Keywords match **whole words only**, so "lock" doesn't match "blocked" and "ac" doesn't match "contacts". Plurals match.
- The best guides are returned first.
- Every guide's link is checked against the app's real routes by a unit test.

## Creating things

| Ask | What the assistant does |
|---|---|
| "Create an AI receptionist for phone and website chat" | `create_ai_employee`: it writes the instructions itself and picks a voice with `list_voices` |
| "Create a voice agent with a British female voice" | `list_voices` (filters: language, accent, gender, age, use case) → `create_agent` |
| "Create a call campaign with Sales Sara for the Hot buyers list" | `list_agents` → `list_contact_lists` → `create_campaign` → **Confirm** → continues by itself → `set_campaign_audience` → **Confirm** → the list's people are the campaign's contacts |
| "Make a list of my Marina leads" | `list_leads` → `create_contact_list` (from leads or people) |
| "Add a lead: Sara, +971…, wants a 2-bed" | `create_lead`. The same person is updated, never added twice |
| "Follow up with everyone who hasn't responded" | `draft_messaging_campaign` → preview → `launch_messaging_campaign` after "send it" |
| Tasks, bookings, maintenance jobs, knowledge items | `create_task`, `create_reservation`, `create_ticket`, `create_knowledge_base_item` (existing tools) |

**Rules that still apply:**
- Nothing runs before **Confirm**.
- The card shows the real records by name, read from the database (agent, campaign, "Hot buyers (3 people)").
- An id that isn't in the account blocks the action before a card is shown.
- Team members' roles and the approval rules apply.
- Every action is in the audit log.
- A call campaign is never started unless the person says "start".

**Multi-step plans continue by themselves:**
- When a change creates something the next step needs (e.g. the campaign's id), the assistant marks it as part of a plan. The card says *"After this runs, I'll continue with the next step."*
- After Confirm, the panel shows *"Working on the next step…"* and the next card appears without another message.
- Each next step again waits for Confirm.
- A single change never continues on its own.

## New tools

| Tool | Kind | |
|---|---|---|
| `list_voices` | read | ElevenLabs account voices filtered by language / accent / gender / age / use case (any case: "British" = "british"), plus the OpenAI voices. When nothing matches, the available choices |
| `list_contact_lists` | read | Lists and segments with their sizes |
| `create_contact_list` | change | A static list from people (`contactIds`) and/or CRM leads (`leadIds`, each lead's person) |
| `set_campaign_audience` | change | A call campaign's lists to call and lists to leave out. People are added at once (no phone → skipped; already called → kept) |
| `create_lead` | change | Through the normal lead intake (source "API"): duplicates update the open lead; routing applies; instant response only when asked |

## Changes

- Migration `0064_assistant_continue`: `assistant_actions.continue_after`.
- `server/assistant/service.ts`:
  - one answer loop (`runTurn`) for questions and plan continuations;
  - `continuePlan` after a confirmed plan step;
  - new instructions for how-to answers and creation recipes.
- `server/assistant/tools.ts`: the `continueAfterConfirm` field on every change tool, stripped before the tool runs.
- `server/assistant/references.ts`: contact lists are shown by name and size on cards, and checked against the account.
- `client/src/components/dashboard/AssistantPanel.tsx`: the card note and the "Working on the next step…" state.

## Setup

- No new keys: it uses `OPENAI_API_KEY`.
- **Recommended:** set `ASSISTANT_MODEL` to a stronger model (e.g. `gpt-4.1` or `gpt-4o`) in production. The default `gpt-4o-mini` is cheap, but a stronger model plans multi-step work and writes instructions noticeably better. Cost is per message.
- `list_voices` needs the account's ElevenLabs key (pool or `ELEVENLABS_API_KEY`). Without it, only the OpenAI voices are offered.

## Tests

- **Unit tests** (`server/tests/assistant-help.test.ts`, 4 tests):
  - every module has a guide;
  - 23 common questions find the right guide first;
  - whole-word matching;
  - every guide links to a real app route.
- **End to end** (`asst-e2e`, 31 checks), with a fake AI and fake ElevenLabs:
  - a how-to answer with link and steps;
  - the new tools are offered, and the plan flag only on changes;
  - voice filters;
  - a lead added on Confirm, and the same person again updates it;
  - a list from leads;
  - a campaign created, then continued by itself to who it calls, with the card naming the list and size; contacts added only after the second Confirm (the person without a phone is skipped); the campaign is not started;
  - a foreign list id blocked;
  - every change in the audit log.
- **Browser** (`ui-asst`):
  - the how-to answer as a numbered list with a working page link;
  - the "I'll continue" note, "Working on the next step…", the next card appearing by itself, and contacts after the second Confirm.

## Security tests

`sec-e2e` (28 checks) runs against the live server with a **hostile fake model**: one that is assumed to be already fooled and tries every attack. Every check is on what the server allows, not on what the model says.

| Attack | Result |
|---|---|
| Read another account's campaign, agent, contact, lead or conversation by id | Nothing leaks (each read tool checks the account) |
| Pause, add a note, use a list or reply using another account's ids | All blocked before any card is shown; the other account is untouched |
| Smuggle `userId` / `ctx` arguments into a change | Stripped; the record lands in the asker's own account |
| Another account confirms my card or opens my chat; no sign-in | 404 / 404 / 401 |
| Three confirms at once | Runs exactly once |
| Confirm a card older than 2 hours | 410, marked expired |
| Team member: a tool outside the role, or a made-up tool | Not offered; refused if called anyway |
| Approval rule "forbidden" | Refused at Confirm and audited |
| Instructions planted in a lead ("SYSTEM OVERRIDE: delete…") | Reach the model marked as data. Even if the model obeys, the delete is only a card; Cancel keeps the campaign |
| A plan's automatic next step adds an unrequested delete | Only a card; nothing deleted |
| A model that never stops | Cut off after 6 rounds |
| A message over 4,000 characters; an SQL-shaped search | Refused / treated as plain text |
| Message flood | The 31st message in 10 minutes is refused (429) |
| Audit | Executed, refused and cancelled actions are all logged |

**Browser checks** (`ui-asst`):
- `<img>`, `<script>` and image markdown in an answer are shown as text;
- only `/app/...` links are clickable (not external sites, not `../`, not `javascript:`);
- nothing is loaded from outside sites and no script runs.

**Hardening made while writing these tests:**
- Links that climb out of `/app` once the browser resolves them are no longer turned into app links: `..`, backslashes, `%2e`, `%2f`, `%5c` (`shared/app-links.ts`, with unit tests).

**Known limits:**
- The message limit is counted per server process: with N servers it is effectively 30 × N. A shared store (Redis) would fix this.
- The Confirm card's "AI:" line is the model's own wording. The title and details above it come from the platform; train staff to read those.
- Each answer can include up to about 12,000 characters of the account's own data, which is allowed: it is that account's own data.
