# AGT-04, AGT-02, CAL-07, CAL-08: knowledge library, playbook, call outcomes, callbacks

| Card | What it does | Where |
|---|---|---|
| AGT-04 | One knowledge library for every AI employee, chatbot and voice agent: documents, web pages (re-read daily / weekly), text, FAQ, products and prices, opening hours, policies. Answers show their source. | AI Employees → **Knowledge library** |
| AGT-02 | Build an agent from a form instead of a prompt: objective, opening line, questions (answers saved on the lead), objections with approved responses, do / don't, closing, escalation rules. The form can be drafted from your website or a brochure, and every save is a version you can roll back. | AI Employees → Edit → **Playbook** · **Versions** |
| CAL-07 | Every answered call gets exactly one outcome (interested, appointment booked, call back later, needs follow-up, not interested, wrong number, do not call, plus your own). The outcome is stored on the call, contact and lead, and triggers the next step: a task, a callback, DNC. | Calls → **Callbacks & outcomes** · campaign → Lead quality |
| CAL-08 | "Call me tomorrow at 3" is scheduled in the person's time zone and dialled by the same agent at that time, opening with "as discussed yesterday…". DNC and calling hours are respected. | Calls → **Callbacks & outcomes** |

## AGT-04: knowledge library

**One library.**
- The chat library is the base: pgvector, with PDF, Word and OCR support.
- The voice library has been moved into it (migration `0053`).
  - Every voice item becomes a library item, with its passages and embeddings copied unchanged (same model, `text-embedding-3-small`, 1536 dimensions).
  - The old id is kept (`legacy_voice_id`), so agents still pointing at a voice item answer from the library.
  - Items with text but no passages are indexed by the library job.
  - ElevenLabs-only uploads (no text here) stay in the old table and keep working on ElevenLabs.

**Kinds of entry:**

| Kind | Added as |
|---|---|
| Document | Upload: PDF, Word, text, Markdown, CSV, images (OCR) |
| Web page | Address. Read once, or **re-read daily / weekly**: the page is fetched again and re-indexed only when its text changed. |
| Text, Policy | Free text |
| FAQ | Question / answer list |
| Products & prices | Name, price, currency, unit, description, link. Written out as "2-bed villa — price: AED 2,450,000". |
| Opening hours | One row per weekday, a note, the time zone |

**Indexing.**
- A saved entry is indexed **at once**. In the test, a changed price was in the next answer within the same second (the target is 5 minutes).
- "Index again" re-reads a document from its file or a web page from its address.

**Used everywhere:**
- An AI employee's knowledge is linked to its chatbot (website chat, WhatsApp, SMS, email, Messenger).
- Its phone agent gets the same items as `chat:<id>` entries.
- The voice knowledge search covers every voice engine: the OpenAI engines' `lookup_knowledge_base` tool and ElevenLabs' `ask_knowledge` webhook tool. ElevenLabs' document sync skips these entries, because it only sends documents it holds.
- So **one upload answers on calls and in chat**.

**Sources:**
- Every AI answer in website chat, WhatsApp, SMS, email and Messenger / Instagram keeps the names of the documents it used.
- On OpenAI voice calls, the documents looked up during the call are added to the call.
- The Inbox shows them under the answer or call: "Source: Price list".

**List:** each item shows its status, number of passages, last update, and **where it is used** (employees, chatbots, voice agents). Deleting an item removes it from all of them.

## AGT-02: playbook

The **Playbook** is a section of the AI employee form:

| Section | What it becomes |
|---|---|
| Objective, opening line, closing | Lines of the prompt. The opening line is also the phone's first sentence when none is set. |
| Questions (order, required / optional, answer type: text, number, yes/no, one of a list, date, email, phone) | "Ask in this order, one at a time…". After each call the answers are read from the transcript and **stored on the lead**, as custom fields named after each question's field. That also makes them syncable to HubSpot (INB-11). |
| Objections → approved response | "When the customer says X, answer with Y (in your own words, never inventing other promises)" |
| Always / Never | Rules |
| Escalation rules: says one of these words, is upset, asks for a person, mentions a budget ≥ X → transfer / alert the team / create a task | During the call: the transfer tool, or the new `escalate` tool (alerts the team now). After the call: words and amounts are matched in what the customer said, and the AI judges upset / asked for a person. The matching rules alert the team or create a task. |

**One prompt for every channel:**
- The playbook is compiled into a `## Playbook` section after the instructions, the same on phone and chat.
- An edit on the old Agents / Chatbots pages keeps the playbook out of the instructions.
- With a playbook, the instructions can stay empty: **a working sales agent without writing a prompt**.

**Versions:**
- Every save of an employee (instructions, playbook, knowledge, tools, profile) is a version (`ai_employee_versions`). The first change also keeps what was there before.
- **Versions → Roll back** writes that version to every channel. The rollback is itself a version.
- The phone agent's own versions (`agent_versions`) also carry the playbook. Rolling the agent back on the Agents page brings the employee's playbook and instructions back too.

**Draft from my website / brochure:** a web address or a library document, plus an optional goal, gives a draft playbook (questions, objections, rules, escalation). Rows the AI got wrong are dropped. It is not saved until you save the employee.

## CAL-07: call outcomes

**Exactly one outcome per completed call, on every engine.**
- A job (every 10 s) reads finished calls from the unified Inbox record. It is the same for Twilio + OpenAI, Plivo, ElevenLabs and SIP.
- It runs once the transcript is there, or after 2 minutes.
- The outcome is decided in this order:
  1. the agent's **`set_outcome`** tool during the call (OpenAI voice engines);
  2. otherwise the AI reads the transcript (`OUTCOME_MODEL`, default gpt-4o-mini);
  3. otherwise the engine's old classification (hot / warm / appointment…);
  4. otherwise **Needs human follow-up**.
- The same reading also gives the callback time, the playbook answers and the escalation signs, in one AI call.

**Stored:**
- in `call_outcomes`, one row per call (unique);
- on the call (its metadata, and the call in the Inbox: "Outcome: Call back later");
- on the contact (through `call_outcomes.global_contact_id`);
- on the lead: `last_call_outcome`, the stage, and an activity.

**The list** (Callbacks & outcomes → Outcomes) is per workspace. Built-ins can be renamed and re-pointed (stage, action), and you can add your own.

| Default outcome | Lead stage | Action |
|---|---|---|
| Interested | hot | — |
| Appointment booked | appointment | — |
| Call back later | follow_up | **Schedule the callback** (always) |
| Needs human follow-up | follow_up | **Task for the lead's salesperson** (the owner when there is none) |
| Not interested / Wrong number | not_interested | No more automatic calls (scheduled callbacks cancelled) |
| Do not call | not_interested | **Number added to Do-not-call** (always) |

Won leads are not moved back.

**Campaign results:**
- Lead quality → **Call outcomes**: counts per outcome; click one to see those calls; **Export** gives the CSV of just those calls.
- The export has an **Outcome** column, and `GET /api/campaigns/:id/calls?outcome=` filters.

**Accuracy:**
- Staff correct an outcome in Outcomes → Recent outcomes. The AI's original choice is kept.
- **AI accuracy** = the share of AI-decided calls in the last 90 days that staff did not change. The card's target is ≥ 90 %.
- **This needs a real sample.** Have someone review 50 real calls on staging; the figure then shows here.

## CAL-08: callbacks

**Scheduling:**
- During a call, the agent's **`schedule_callback`** tool takes the time as the person said it: "tomorrow at 3pm", "Monday 10:30", "in 2 hours", "this afternoon". It is read in **the person's time zone** (the contact's, else the workspace's).
- The tool answers with the exact time ("Friday 6 Nov, 15:00"), which the agent confirms.
- Unclear times ("whenever") make the agent ask for a day and time.
- After the call, the AI reads a requested time from the transcript too (ElevenLabs and any call where the tool wasn't used).
- "Call back later" with no time agreed → a task for a person.

**Dialling** (job every 15 s; one instance per callback, with a lease):

| Check | Result |
|---|---|
| Do-not-call, consent (CAL-01/02) | Not placed ("blocked", owner alerted) |
| Calling hours in the person's zone | Waits for the next allowed time ("Moved to …") |
| Allowed | The same agent calls. Its prompt gets the context ("This is a callback the customer asked for when you spoke yesterday… What was said last time: …"), and it opens with "Hi Omar, it's Sara calling you back, as we discussed yesterday." |

| Engine | How it calls |
|---|---|
| Twilio + OpenAI | `TwilioOpenAICallService`, from the number of the original call (else the account's first number) |
| Plivo | `PlivoCallService`, from the number of the original call |
| ElevenLabs / SIP | A **task for a person** with the context, at the agreed time (no per-call context path in their dialler yet) |

**Measured:** placed 0.6 s after it was due in the test, with a 1 s job; with the default 15 s job it stays well within ± 2 minutes.

**Visible:**
- **Callbacks** tab: day by day, in the person's time, with status. **Reschedule** in plain words ("Monday 11am") or **Cancel**.
- The lead's timeline: scheduled, moved, placed, cancelled.
- Lead fields `has_callback`, `callback_scheduled`, `callback_completed`.

## API

| Area | Endpoints |
|---|---|
| `/api/knowledge-library` | `GET /` · `POST / { kind, name, structured }` · `PATCH /:id` · `POST /:id/reindex` · `DELETE /:id` (uploads: `/api/chat-platform/knowledge/upload`) |
| `/api/ai-employees` | `playbook` on create / update · `GET /:id/versions` · `POST /:id/versions/:v/rollback` · `POST /playbook/generate { url \| knowledgeId \| text, goal }` |
| `/api/call-outcomes` | `GET PUT /settings` · `GET /?outcome=&campaignId=` · `PATCH /:callTable/:callId { outcome }` · `GET /accuracy` |
| `/api/callbacks` | `GET /?status=&from=&to=` · `POST / { leadId, agentId, when, reason }` · `PATCH /:id { when } \| { cancel: true }` |
| `/api/campaigns/:id/calls`, `/export` | `?outcome=`; calls carry `outcome` / `outcomeLabel`; the CSV has an Outcome column |

In-call tools on every OpenAI voice call: `set_outcome`, `schedule_callback`, `escalate`.

## Data

| Migration | Contents |
|---|---|
| `0053` | `call_outcomes`, `callbacks`, `ai_employee_versions` · `ai_employees.playbook` · `chat_knowledge_base.kind / structured / source_url / refresh / refreshed_at / content_hash / legacy_voice_id / updated_at` · `leads.last_call_outcome` · `workspaces.call_outcomes` · voice library → shared library |
| `0054` | The website-chat → Inbox sync keeps answer sources |

## Settings (env)

| Variable | Default | Purpose |
|---|---|---|
| `CALL_WRAPUP_MS`, `CALL_WRAPUP_SETTLE_MS` | 10 s, 2 min | After-call job; wait for the transcript |
| `CALLBACK_JOB_MS` | 15 s | Callback dialler |
| `KNOWLEDGE_JOB_MS` | 1 min | Pending items, web page re-reads |
| `OUTCOME_MODEL`, `PLAYBOOK_MODEL` | gpt-4o-mini | AI models |

## Code

| File | Contents |
|---|---|
| `server/knowledge-library/`, `shared/knowledge.ts` | AGT-04 (search mapping in `server/services/rag-knowledge.ts`, sources in `knowledge-library/sources.ts`) |
| `shared/playbook.ts`, `server/ai-employees/service.ts` | AGT-02 (compile, versions, rollback, draft) |
| `server/call-wrapup/`, `shared/call-outcomes.ts`, `shared/callbacks.ts` | CAL-07 / CAL-08 (in-call tools in `voice-tools.ts`, attached in both OpenAI agent factories) |
| UI | `pages/KnowledgeLibraryPage.tsx`, `components/ai-employees/PlaybookEditor.tsx`, `pages/AiEmployeesPage.tsx` (Versions), `pages/CallbacksPage.tsx`, `components/campaigns/CampaignOutcomes.tsx`, Inbox thread (outcome, sources) |
| Tests | `server/tests/agt04-agt02-cal07-cal08.test.ts` (unit); end to end with fake OpenAI and embeddings (41 checks); browser (10 checks) |
