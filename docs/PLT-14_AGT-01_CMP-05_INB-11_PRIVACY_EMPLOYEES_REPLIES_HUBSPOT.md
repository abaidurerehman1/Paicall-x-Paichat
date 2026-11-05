# PLT-14, AGT-01, CMP-05, INB-11: privacy, AI employees, campaign replies, HubSpot

| Card | What it does | Where |
|---|---|---|
| PLT-14 | A person's data can be exported (JSON / CSV) and erased everywhere. Recordings, transcripts and messages are deleted after the account's retention period. Public endpoints were reviewed and rate-limited, and tenant isolation is tested on every new endpoint. | Contact page → **Export data** / **Delete all data** · Settings → Business → **Data retention** |
| AGT-01 | One **AI employee** works on several channels (phone, website chat, WhatsApp, SMS, email, Messenger / Instagram) with the same instructions, knowledge and tools. Existing agents and chatbots became employees. | AI Employees → **All employees** |
| CMP-05 | Replies to campaign messages are linked to the campaign and the person, then sorted by the AI. Positive replies create or update the lead and alert the owner. Out-of-office replies don't stop the sequence. | Automations → **Replies** |
| INB-11 | Two-way sync of leads and HubSpot contacts. Every call (outcome, summary, recording link) and conversation is logged on the HubSpot contact. Field mapping and conflict rule are configurable. | Integrations → HubSpot → **Sync settings** |

## PLT-14: security and privacy

### A person's data: export and erasure

**Contact page → Export data:**
- **JSON:** structured, one section per kind of record.
- **CSV:** one row per record: section, id, date, and the record as JSON.

Cells that would start a spreadsheet formula are written as text. The export covers the contact **and every contact merged into it**:

| Section | Source |
|---|---|
| contact, identities, merges, memory | `global_contacts`, `global_contact_identities`, `global_contact_merges`, `contact_memories` |
| leads, lead_activities, lead_notes | CRM |
| conversations, messages | Every channel (unified inbox), with attachments and call transcripts |
| calls, plivo_calls, twilio_openai_calls, sip_calls | Calls with transcripts and recording references |
| appointments, form_submissions, chat_leads, chat_messages, campaign_contacts | |
| whatsapp_conversations / messages, reservations, consent, automation_runs, campaign_replies, opt_outs | |

**Contact page → Delete all data** (account owner only; the owner must type `DELETE`):
- One database transaction.
- The person's files (email attachments, WhatsApp media) are removed after the commit.
- Call recordings are deleted at **ElevenLabs** (the conversation) and **Twilio** (the recording) where we can.
- The erasure is written to the audit log (Approvals → Activity log) with counts only, no personal data.

| Data | Erasure |
|---|---|
| Contact, identities, merge history, memory | deleted |
| Leads with notes, activities, touches, alerts | deleted |
| Conversations and messages on every channel, attachments, media | deleted |
| Calls with transcripts and recordings | deleted |
| Appointments and reminders, form submissions, chat leads and chat messages | deleted |
| Campaign contacts, automation runs, campaign replies, CRM sync links | deleted |
| Reservations (guest name, phone, email); tasks / finance records' link to the person | anonymised (business records stay) |
| Delivery logs, SMS usage (the address) | anonymised |
| Opt-outs, do-not-call entries, consent proof | **kept** (legal proof that the person must not be contacted) |

Copies in other systems (a connected CRM such as HubSpot, the email provider) must be deleted there.

### Retention

**Settings → Business → Data retention.** Each kind of data has a period of 30 days to 3 years, or **Keep**. A job (hourly, `RETENTION_JOB_MS`, one instance at a time) deletes what is older:

| Data | What happens |
|---|---|
| Call recordings | The reference is removed from every call table and from the call in the Inbox. Each call is marked `recordingDeletedAt`, so the recording is never fetched again. ElevenLabs conversations and Twilio recordings are deleted at the provider. |
| Call transcripts | Removed. The summary and outcome stay. |
| Messages | Removed on every channel (unified inbox, WhatsApp, website chat) with attachments and media files. |

The older **Conversation history** setting, which deletes whole conversations, still works.

Plivo and SIP recordings are removed here, but the provider keeps its own copy. **Set the recording retention in the Plivo console.**

### Public endpoints

Endpoints that need no sign-in, and what protects them. **New** means added in this card.

| Endpoint | Protection |
|---|---|
| `/api/auth/*` (login, OTP, password reset) | `authRateLimiter` (10 / 15 min) |
| `/api/public/appointments/:token` (guest's manage link) | Random token. **New:** 60 / min per IP. |
| `/api/public/messaging/*` (unsubscribe, preference centre, opt-in confirmation) | Signed token. **New:** 30 / min per IP. |
| `/api/public/leads/:token` (lead webhook) | Random token, 600 leads / min per source. **New:** 300 / min per IP. |
| `/api/public/lead-forms/*` | 10 submissions / 10 min per source and IP; captcha optional |
| `/api/v1/leads`, `/api/mcp` | API key with scopes, and a per-key limit |
| `/api/chat`, `/api/chat-platform/chat`, `/api/v1/chat` (anonymous chat) | Plan's monthly message quota. **New:** 40 / min per IP. |
| `/api/leads`, `/api/chat-platform/leads` (chat lead capture) | **New:** 10 / min per IP |
| `/api/chat-platform/feedback` | **New:** 30 / min per IP |
| `/api/chat-platform/chatbots/:id/messages` (visitor history) | Needs the visitor's random session id; private chatbots refuse |
| `/api/public` (voice widget) | `widgetRateLimiter` (30 / min) |
| `/api/public/prospecting/opt-out` | `strictRateLimiter` |
| `/api/public/tasks`, `/supplier-jobs`, `/owner-portal`, `/staff-app` | Signed links, 60–120 / min |
| `/api/webhooks/twilio/*` | Twilio signature (`validateTwilioWebhook`) |
| `/api/webhooks/plivo/sms` | Plivo signature with the number's credential |
| `/api/webhooks/messaging/meta` | `X-Hub-Signature-256` (app secret) |
| `/api/webhooks/elevenlabs/*` | ElevenLabs signature, or the tool secret in the URL |
| `/api/webhooks/bulk-email/resend` | Svix signature |
| `/api/webhooks/finance-inbox` | 30 / min per IP, token |
| `/api/integrations/oauth/callback` | One-time `state` (PKCE) |

`PUBLIC_RATE_LIMIT_SCALE` multiplies the new limits (e.g. `10` for a load test). Provider webhooks aren't limited per IP, because providers send from shared addresses; their signatures are checked.

### Tenant isolation

`b6-e2e` signs in as two workspaces. Workspace B gets **404** (or an empty list) from workspace A's records on:
- every new endpoint: AI employees get / update / delete and list, privacy export / erase, replies list / correct, CRM sync settings / sync now;
- older ones: agent, chatbot update, contact memory, agent permission matrix.

It also checks that nothing was changed. `GET/DELETE /api/conversations/memories/:contactId` now answers 404 for another workspace's contact (it used to answer `null`).

### Penetration test

**Not done here.** It needs an external vendor. Give them this list of public endpoints and a staging account per role (owner, team member, API key).

## AGT-01: AI employees

An **AI employee** (`ai_employees`) has:
- a name, role, department, objectives, instructions, tone and languages;
- knowledge (chat knowledge documents);
- tools;
- settings per channel.

The channels keep running on their existing engines:

| Channel | Runs on | Written from the employee |
|---|---|---|
| Phone | A voice agent (`agents`), created and updated through `/api/agents`, so plan limits, ElevenLabs sync and agent versions apply | Prompt, first message, language, voice, booking / transfer tools, knowledge |
| Website chat | The employee's chatbot (`chat_chatbots`) | Prompt, actions (CHT-06), knowledge links, welcome message, public on / off |
| WhatsApp, SMS, email, Messenger / Instagram | The same chatbot, set as that channel's AI | The channel's chatbot (one employee answers each channel) |

**One set of instructions.** The prompt every channel gets is:
- the profile (who it is, objectives, tone, languages), then
- `## Instructions`, then the instructions.

An employee with only instructions (all migrated ones) gets them **as they were, byte for byte**.

**Saving** the employee writes every channel. Editing on the old pages also works:
- Saving an agent on **Agents** or a chatbot on **Chatbots** (prompt, name, knowledge) comes back to the employee and goes to its other channel.
- Writes made by the employee itself don't echo back.

**Same knowledge on phone and chat:**
- The chatbot links the documents.
- The phone agent gets them as `chat:<id>` in its knowledge list, and the voice knowledge search also searches those chat documents. This covers the OpenAI voice engines (Twilio + OpenAI, Plivo, OpenAI SIP).
- **ElevenLabs** phone agents keep their own knowledge base.

**Migration (`0052`):**
- Every voice agent, legacy incoming agent and chatbot became an employee. The old id is kept on the employee (`agent_id`, `incoming_agent_id`, `chatbot_id`).
- Agents and chatbots created later on the old pages appear as employees automatically.
- Old endpoints and MCP agent tools work as before.

**Rules:**
- An employee needs at least one channel.
- A phone's voice engine can't change once its agent exists.
- Call transfer needs a number.
- A messaging channel that isn't connected says so.
- Deleting an employee deletes its agent and chatbot and switches its channels off.
- Changes are for the account owner.
- A failed save undoes what it created.

**Card:** channels, status, phone numbers, knowledge count and last activity (latest call or AI message), with Test call / Test chat.

**MCP:** `list_ai_employees`, `get_ai_employee`, `create_ai_employee`, `update_ai_employee` (scopes `agents:read` / `agents:write`). They are also listed under "AI employees" in the assistant's tool list.

## CMP-05: replies to campaigns

1. **Link.** An inbound email, SMS, WhatsApp or DM is a campaign reply when an automation message reached the same person within the look-back (default 30 days, same channel first).
   - The reply stays in the person's conversation, marked "Reply to *campaign* · *intent*".
   - It is recorded in `campaign_replies` with the campaign, the run and the lead.
2. **Out of office.** Automatic replies are recognised by rules: "Automatic reply", "Out of office" as a subject or first line, "I'm out of the office until …", "on leave until …", and the German, Spanish, French and Arabic equivalents.
   - They **don't stop the sequence**, both in the event dispatcher and in the exit check before every step.
   - Nothing else is done with them.
   - "I *was* out of the office last week, can you resend…" is a real reply.
   - Emails with `Auto-Submitted` headers never reach the Inbox (INB-12).
3. **Classify.** "STOP" and "remove me" are recognised by rules; everything else goes to the AI (`REPLY_MODEL`, default gpt-4o-mini).
   - Intents: interested, question, not now, not interested, unsubscribe, out of office, wrong person, other.
   - The AI runs in a job (`REPLY_JOB_MS`, 5 s), so the dispatcher never waits for it.
4. **Act** (Automations → Replies → Reply rules):

| Reply | Default action |
|---|---|
| Positive (interested; optionally question / not now) | Creates or updates the lead (source "Campaign replies", no instant response) and moves it to the chosen stage (default **hot**). Won leads aren't moved. Alerts the owner and adds a lead activity. |
| Question | Alerts the owner |
| Not now / not interested | Moves an existing lead (default follow-up / not interested) |
| Unsubscribe | Suppresses the address on that channel |
| Wrong person | Tags the contact `wrong-person` |

Any real reply stops the person's sequence (exit "replied"), as before. Answering the person stays with each channel's AI, which also asks the qualification questions (INB-06).

**Replies tab:**
- counts by intent;
- a filter;
- every reply with its summary and what was done, links to the conversation and lead, and **correct the intent** (the rules run again).

## INB-11: HubSpot

**Connect** in Integrations: HubSpot, OAuth. The sync runs every `CRM_SYNC_MS` (15 s) per connection, one instance at a time:

| Step | What happens |
|---|---|
| Pull | HubSpot contacts changed since the cursor (search API, 30 s overlap). A new contact becomes a lead (source "External CRM", no instant response). A known one updates its lead. |
| Push | Leads created or changed here (the 30 days before connecting, then every change) go to HubSpot contacts. They are matched by email, then phone; a 409 on an existing email updates that contact. With **deals** on, a lead with a deal value gets a deal (stage set at creation; afterwards HubSpot moves it). |
| Calls | Each finished call becomes a HubSpot **call** on the contact (association 194): title with the outcome; body with the summary, outcome, status, duration, agent and a link to the recording and transcript; duration. Logged when the outcome is known, or 2 min after the call ends. |
| Messages | A conversation's new messages become one **note** on the contact after 5 quiet minutes. |

- **Field mapping:** first and last name, email, phone, company by default. Any lead field or custom field (`custom:<key>`) can be mapped to any HubSpot property, both ways or one way. Email or phone must be mapped.
- **No ping-pong:** `crm_links` keeps a fingerprint of what was exchanged, so our own changes coming back are ignored.
- **Conflict rule:** used when both sides changed since the last sync. The options are the most recent change, this app, or HubSpot.
- **Measured** (`b6-e2e`, fake HubSpot, 1 s sync): a lead appeared in HubSpot 0.4 s after it was created, a HubSpot contact appeared here as a lead after 1.1 s, and a finished call was logged on the contact after 0.7 s. With the default 15 s it is under 30 s, inside the 1-minute target.
- **Status and logs:** Sync settings shows the last push and pull, linked counts and the last error. A broken token or a missing scope marks the connection "Needs attention" (reconnect). Logs list each sync that changed something.
- **Adapter:** other CRMs plug in as another provider plus its API client (`server/integrations/providers/hubspot.ts`). The sync rules (`shared/crm-sync.ts`) are CRM-neutral.

## API

| Area | Endpoints |
|---|---|
| `/api/privacy` | `GET /contacts/:id/export?format=json\|csv` · `DELETE /contacts/:id { confirm: "DELETE" }` · `GET /rules` · `GET PUT /retention` |
| `/api/ai-employees` | `GET /` · `GET /:id` · `POST /` · `PATCH /:id` · `DELETE /:id` |
| `/api/replies` | `GET /?intent=&automationId=` · `GET PUT /settings` · `POST /:id/intent` |
| `/api/crm-sync` | `GET PUT /:connectionId` · `POST /:connectionId/sync` |

## Data (migration `0052`)

| Table / column | Purpose |
|---|---|
| `ai_employees` | AGT-01, with `agent_id`, `chatbot_id`, `incoming_agent_id` (old ids) |
| `campaign_replies` | CMP-05 |
| `crm_sync_states`, `crm_links` | INB-11 settings, cursors, links |
| `workspaces.reply_settings`, `workspaces.retention_settings` | CMP-05 rules, PLT-14 retention |
| index `idx_calls_agent_created` | Employee last activity |

## Settings (env)

| Variable | Default | Purpose |
|---|---|---|
| `HUBSPOT_CLIENT_ID` / `HUBSPOT_CLIENT_SECRET` | none | HubSpot app (or Admin → Integrations) |
| `CRM_SYNC_MS`, `CRM_CALL_SETTLE_MS`, `CRM_MESSAGES_SETTLE_MS` | 15 s, 2 min, 5 min | HubSpot sync timing |
| `REPLY_MODEL`, `REPLY_JOB_MS` | gpt-4o-mini, 5 s | Reply classification |
| `RETENTION_JOB_MS` | 1 h | Retention job |
| `PUBLIC_RATE_LIMIT_SCALE` | 1 | Multiplies the public per-IP limits |

## Code

| File | Contents |
|---|---|
| `server/privacy/`, `shared/privacy.ts`, `server/middleware/public-limits.ts` | PLT-14 (recording deletion in `server/services/recording-service.ts`) |
| `server/ai-employees/`, `shared/ai-employees.ts`, `server/mcp/tools/ai-employees.ts` | AGT-01 (chat knowledge on calls: `server/services/rag-knowledge.ts`) |
| `server/replies/`, `shared/replies.ts` | CMP-05 (dispatcher / engine: automatic replies don't exit) |
| `server/crm-sync/`, `shared/crm-sync.ts`, `server/integrations/providers/hubspot.ts` | INB-11 |
| UI | `pages/AiEmployeesPage.tsx`, `components/automations/CampaignReplies.tsx`, `components/contacts/PrivacyActions.tsx`, `components/workspace/DataRetentionCard.tsx`, `components/integrations/CrmSyncDialog.tsx` |
| Tests | `server/tests/plt14-agt01-cmp05-inb11.test.ts` (unit); end to end with fake HubSpot / OpenAI (48 checks); browser (13 checks) |
