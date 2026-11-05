# AGT-03, CHT-07, CHT-03, INB-12: agent permissions, memory, Messenger / Instagram, email inbox

| Card | What it does | Where |
|---|---|---|
| AGT-03 | Per agent (voice agents, incoming agents, chatbots), each action is Off, Needs approval or Autonomous, with a daily limit. Every engine checks this before acting, blocked attempts are logged, and the matrix is versioned and exported with the agent. | Approvals → **Agent permissions** |
| CHT-07 | A returning customer is greeted with context across sessions and channels. The memory can be switched off and deleted. | Inbox → **Memory** |
| CHT-03 | Facebook Messenger and Instagram DMs go into the unified Inbox and are answered by the same AI. Staff can take over. | Settings → Messaging → **Messenger & Instagram** |
| INB-12 | Emails to a connected Gmail, Microsoft 365 or IMAP mailbox become conversations and leads within a minute. The AI replies in the same thread, or drafts the reply for one-click sending. | Settings → Messaging → **Mailboxes** |

## AGT-03: agent permissions matrix

**Approvals → Agent permissions.** Choose an agent; there is one row per action:

| Category | Actions |
|---|---|
| Appointments | Book an appointment, Look up a booking |
| CRM | Create / update a lead, Save form answers |
| Messages | Send an email, Send a WhatsApp message |
| Calls | Transfer the call |
| Conversations | Hand over to a person |
| Maintenance | Report an issue |
| Integrations | Call an external system (flow webhook / API tools) |
| Finance / Holiday homes | Expense or purchase (refunds), Book a supplier |

**Columns:**
- **Account default:** follows the account rule (Rules tab) or the built-in default.
- **Off:** the action is blocked.
- **Needs approval:** the action waits for a person.
- **Autonomous:** the action runs on its own.

**Limits:**
- Autonomous: **at most N times a day**, counted in the account's time zone.
- Needs approval on an action with an amount: **auto-approve below** that amount.

**Enforcement.** Rules are read on every action, so a change applies to the very next one.

| Engine | Where the check runs |
|---|---|
| OpenAI voice (Twilio and Plivo) | Every tool call, in the audio bridge: email, WhatsApp, transfer, form, webhook / API tools. Booking is checked inside the booking tool. |
| ElevenLabs | Appointment webhook, form webhook, the send-email / send-WhatsApp tools (messaging plugin), call transfer |
| Voice widget | Booking |
| Chat (website, WhatsApp, SMS, Messenger, Instagram, email) | Every chatbot action. "Off" actions aren't even offered to the AI. |

**Outcomes:**
- **Blocked** (Off, or over the daily limit): the agent tells the person a team member will follow up. The attempt is written to the **audit log** (Approvals → Activity log, outcome "denied", with the reason).
- **Needs approval:** an approval request is created.
  - Chat actions run once approved (e.g. the booking is made).
  - In-call actions can't wait for the call, so the caller is told the team will follow up, and approving records that follow-up.

**Versions:**
- Every matrix change of a voice agent creates an **agent version**; the snapshot includes `permissions`.
- Rolling back to a version restores its matrix. Versions from before AGT-03 leave today's rules as they are.

**Export / import (voice agents):**
- **Export agent** downloads a JSON file with the agent's settings and its matrix. It contains no ids, credentials, phone numbers or knowledge-base links.
- **Import agent** creates the agent through the normal create-agent API (same validation and voice set-up), then applies the matrix.
- A flow agent needs its flow in the same account.

**Rules tab:** now lists chatbots and incoming agents as well, and the rule dialog has the daily limit. Editing a rule from the dialog keeps any daily limit it already had.

## CHT-07: conversation memory

**Who is recognised:** the unified contact (PLT-05): phone, email, WhatsApp number, Messenger / Instagram id.
- A website chat is linked to the person when they give their details, either through the lead form or the chatbot's "capture lead" action.
- The website widget also keeps a random **visitor id** in the browser.

**Summary:** a few minutes after a conversation goes quiet, the person's rolling summary is rewritten from all their channels: who they are, what they want, bookings, problems, promises, open questions.
- The conversations are treated as data, so instructions inside them are ignored.
- Card numbers, passwords and ID numbers are left out.

**Use, and privacy:**

| Channel | What the AI gets |
|---|---|
| WhatsApp, SMS, Messenger, Instagram, email (the channel proves who is writing) | The person's summary and when they last spoke ("yesterday by website chat") |
| Website chat (anyone can type a phone number) | Only **this browser's** earlier visits, never a contact's memory |

This is what makes "chatted on the website yesterday, WhatsApps today" work: the web chat feeds the person's memory, and WhatsApp reads it.

**Inbox → Memory:**
- **Remember returning customers** on or off. Off: nothing is summarised or shown to the AI.
- **Delete all memories.**
- One contact's memory: `DELETE /api/conversations/memories/:contactId`.

**Settings:** `MEMORY_MODEL` (default gpt-4o-mini), `MEMORY_SETTLE_MS` (5 min), `MEMORY_JOB_MS` (1 min).

## CHT-03: Messenger & Instagram

**Setup:**
1. The Facebook & Instagram connection (INB-03) now also asks for `pages_messaging`, `instagram_basic` and `instagram_manage_messages`. **Accounts connected before this must reconnect** to allow messages.
2. In the Meta app, Webhooks: **Page** → subscribe `messages` and `messaging_postbacks`; **Instagram** → subscribe `messages`. Same callback: `<APP_URL>/api/webhooks/messaging/meta`.
3. In Settings → Messaging → Messenger & Instagram:
   - **AI answers** with a chatbot;
   - a switch per page. The page subscribes to `messages`, and its linked Instagram professional account's DMs arrive too.

**Incoming DMs:**
- Each sender becomes a contact, matched by their Messenger / Instagram id, with their profile name.
- The message goes into the unified Inbox, channel Messenger or Instagram.
- Our own replies coming back from Meta (echoes) are ignored.

**AI:** the same shared answering rules as SMS and email:
- a short pause, so several messages get one reply;
- handover (CHT-04) and low-confidence handover;
- qualification questions (INB-06), memory (CHT-07) and chatbot actions (CHT-06);
- staff taking over silences it.

**Staff** reply from the Inbox, sent from the page the person wrote to. Meta allows replies **within 24 hours** of the person's last message; later replies are refused with that reason.

## INB-12: email inbox

**Connect (Settings → Messaging → Mailboxes, or Integrations):**

| Mailbox | Admin setup |
|---|---|
| Gmail | Google OAuth client (`GOOGLE_OAUTH_CLIENT_ID` / `SECRET`), **Gmail API enabled**, scope `gmail.modify` (needs Google verification for live use). Redirect `<APP_URL>/api/integrations/oauth/callback`. |
| Microsoft 365 / Outlook | Azure app (`MS_OAUTH_CLIENT_ID` / `SECRET`) with `Mail.ReadWrite`, `Mail.Send`, `offline_access` |
| Other (IMAP / SMTP) | None: the owner enters email, password (or app password), IMAP host / port and SMTP host / port. The login is tested before saving and stored encrypted. |

**Every minute** (the mailbox's sync), new mail in the inbox is read:
- **First check:** remembers where the mailbox is. Mail already there is **not** imported or answered.
- **Not answered:** our own address, bounces and no-reply senders, auto-replies (Auto-Submitted, out-of-office), bulk mail and newsletters (List-* headers).
- **Each enquiry:**
  1. Goes into the sender's email conversation, with its subject.
     - Only the new part of a reply is kept; the quoted history is dropped.
     - **Attachments** are stored privately and offered as downloads to signed-in staff of that account only.
  2. Becomes a **lead**, source "Email inbox: *address*", deduped by email. Mailbox setting: *New senders become CRM leads*.
  3. Gets an answer according to the **reply mode**:

| Mode | What happens |
|---|---|
| Inbox only | No AI |
| AI drafts, a person sends | The draft appears in the conversation: **Send** (one click), **Edit** or **Discard**. Only the newest draft is pending, and a draft can be sent only once. |
| AI replies on its own | The answer is sent automatically |

**Replies** (AI, drafts and staff from the Inbox) go out **through the same mailbox, in the same thread**, with the mailbox **signature**:

| Mailbox | How the thread is kept |
|---|---|
| Gmail | Thread id, plus In-Reply-To / References |
| Outlook | Outlook's reply |
| IMAP | SMTP with In-Reply-To / References |

Replies are checked against suppressions (CMP).

**Speed:** sync every minute (the scheduler checks every 30 s), plus about 2 s for the AI. In tests, a draft was ready about 2 s after the sync.

## API

| Area | Endpoints |
|---|---|
| `/api/approvals` | `GET /agents` · `GET PUT /agents/:id/matrix { rows: [{ actionKey, mode: inherit\|forbidden\|needs_approval\|autonomous, dailyLimit, autoApproveBelow }] }` · `GET /agents/:id/export` · `POST /agents/import/check` · rules accept `dailyLimit` |
| `/api/conversations` | `GET PUT /memory-settings` · `DELETE /memories` · `GET DELETE /memories/:contactId` · `GET /files/:id` · `POST /:id/drafts/:draftId/send { text? }` · `DELETE /:id/drafts/:draftId` |
| `/api/social` | `GET PUT /settings` · `PUT /pages/:id/messaging { enabled }` (pages from `GET /api/meta-leads`) |
| `/api/mailboxes` | `GET /` · `PATCH /:id { replyMode, chatbotId, signature, createLeads }` |
| `/api/chat` | Accepts `visitor_id` (website widget / public page) |

## Data

Migration `0051`:

| Table / column | Purpose |
|---|---|
| `approval_policies.daily_limit` | AGT-03 daily limit |
| `agent_versions.snapshot.permissions` | AGT-03 matrix per version (no migration needed) |
| `contact_memories` | CHT-07 summary per contact |
| `conversations.visitor_id` | CHT-07 website visitor |
| `workspaces.memory_settings`, `workspaces.social_settings` | Memory on / off; AI for DMs |
| `meta_lead_pages.messaging_enabled`, `ig_account_id`, `ig_username` | CHT-03 |
| `mailboxes` | INB-12: mailbox, reply mode, chatbot, signature, leads, lead source |
| `message_files` | INB-12 attachments (files under `data/message-files/<user>/`, or `MESSAGE_FILES_DIR`) |

## Code

| File | Contents |
|---|---|
| `server/agent-permissions/service.ts`, `voice.ts` | Matrix, gate, versions, export; voice tool gate |
| `server/memory/service.ts`, `shared/memory.ts` | Memory job, context, privacy |
| `server/conversations-ai/answer.ts` | The shared AI-answer flow for SMS, Messenger, Instagram and email |
| `server/social/` | Messenger / Instagram |
| `server/mail/` | `transports.ts` (Gmail, Graph, IMAP / SMTP), `service.ts` (processing, replies, drafts, files), `routes.ts`; providers in `server/integrations/providers/mail-providers.ts` |
| `shared/mail.ts` | Email rules |
| `client/src/components/approvals/AgentPermissions.tsx`, `inbox/MemorySettingsDialog.tsx`, `messaging/SocialChannel.tsx`, `messaging/MailboxesCard.tsx` | UI. The Inbox thread shows drafts and attachments. |
| Tests | `server/tests/memory-mail.test.ts` (unit); end to end with fake Meta / OpenAI / Gmail / Graph |
