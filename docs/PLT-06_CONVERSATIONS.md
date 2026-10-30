# PLT-06 — Unified conversations

Every conversation (call, web chat, WhatsApp, SMS, email, Messenger, Instagram) is stored in one model. The inbox (CHT-05), the assistant and reporting read from this one source.

## Model

| Table | What it holds |
|---|---|
| `conversations` | One thread: channel, person (`global_contact_id`, PLT-05), agent, status, handled by AI or a human, assignee, last message time and preview, counters |
| `conversation_messages` | Messages in time order: direction, sender (contact / ai / staff / system), body, attachments, transcript (calls), provider ids, delivery status |
| `conversation_participants` | Who took part: the contact, AI agents and staff |

- **Status:** `open` · `waiting_customer` · `waiting_staff` · `closed`.
- **Handled by:** `ai` or `human` (with an assignee: the owner or a team member).
- **Retention:** `workspaces.conversation_retention_days` (NULL = keep forever). Set it in Settings → Business → Conversation history.

## Where the data comes from

Database triggers (`migrations/0007_conversations_sync.sql`) mirror the channel tables, so no channel code changed. They are AFTER triggers that catch their own errors: if a sync fails, the original write still succeeds and only a warning is logged.

| Source | Conversation |
|---|---|
| `calls`, `twilio_openai_calls`, `plivo_calls`, `sip_calls`, `widget_call_sessions` | One conversation per call (`call`). One call item holds the summary, transcript and recording. It stays open while live and closes when the call ends. Transferred calls count as human. |
| `chat_messages` | One per chatbot + session (`web_chat`). A chat lead from that session sets the person. Owner test chats (`dash_*`) are skipped. |
| `messaging_conversations` / `messaging_messages` | WhatsApp threads. These start with human handling, because there is no AI auto-reply on WhatsApp yet. A staff reply assigns that user. |
| `messaging_email_logs` | Agent-sent emails: one `email` thread per recipient address. |
| `recordMessage()` in `server/services/conversations.ts` | Entry point for new channels (SMS, email inbox, Messenger). It is idempotent per provider message id and resolves the person with PLT-05. |

**Status rules:**
- A customer message makes a thread `open` (AI handling) or `waiting_staff` (human handling).
- Our reply makes it `waiting_customer`.
- A new customer message reopens a closed thread.
- Late or older messages never change status or preview.
- Merging contacts (PLT-05) moves their conversations to the kept person.

**Housekeeping (hourly, one instance at a time):**
- Closes chats idle for 1 day and calls stuck in a live state for 6 hours.
- Deletes conversations older than the account's retention setting. The channel tables (calls, chat messages and so on) keep their own data.

## API (`/api/conversations`, owner or team member with Messaging → Conversations)

| | |
|---|---|
| `GET /?status=active\|all\|<status>&channel=&handledBy=&contactId=&assigneeId=&limit=&before=` | Newest first, cursor paging (`nextCursor`) |
| `GET /counts` | Open threads per status, with unread counts |
| `GET /:id` | Conversation + messages in time order + participants. `handler` says who handles it (AI agent name or staff name) |
| `PATCH /:id` | `{ status?, handledBy?, assignee?: null \| { type: "user" \| "team_member", id } }` |
| `POST /:id/read` | Clear unread |
| `GET / PUT /settings` | `{ retentionDays: null \| 30 \| 90 \| 180 \| 365 \| 730 }` (PUT: owner only) |

In the UI, the Contact page has a **Conversations** card. It shows each thread's status and who handles it, and a click opens the thread (with the call transcript) where status and handling can be changed.

## Performance

The inbox query uses `idx_conversations_open_inbox (user_id, last_message_at DESC, id DESC) WHERE status <> 'closed'`. That is an index read with no sorting, whatever the account size.

Measured on 1,000,000 messages / 100,000 conversations (50,000 in one account):
- the query takes 0.3 ms;
- `GET /api/conversations?limit=50` takes 16 ms median and 25 ms max (target < 200 ms).

## Deploy

`npm run db:migrate` applies `0006_conversations` (tables) and `0007_conversations_sync` (triggers + backfill of existing history). History imports with no unread badges, and finished threads start closed.

Rollback (only if needed, then restore the previous code):

```sql
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['calls','twilio_openai_calls','plivo_calls','sip_calls','widget_call_sessions','chat_messages',
                           'messaging_conversations','messaging_messages','messaging_email_logs'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS conv_link_%s ON %I', t, t);
  END LOOP;
END $$;
DROP TRIGGER IF EXISTS conv_link_chat_leads ON chat_leads;
DROP TRIGGER IF EXISTS conv_contact_merged ON global_contacts;
DROP FUNCTION IF EXISTS conv_upsert, conv_add_message, conv_sync_call, conv_trg_call, conv_sync_chat_message, conv_trg_chat_message,
  conv_trg_chat_lead, conv_sync_messaging_conversation, conv_sync_messaging_message, conv_sync_email_log, conv_trg_messaging,
  conv_install_messaging_link, conv_trg_contact_merged;
DROP TABLE IF EXISTS conversation_participants, conversation_messages, conversations;
DROP INDEX IF EXISTS idx_chat_leads_session;
ALTER TABLE workspaces DROP COLUMN IF EXISTS conversation_retention_days;
DELETE FROM drizzle.__drizzle_migrations WHERE id IN (SELECT id FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 2);
```

Nothing outside these tables changes, so a rollback loses no channel data.
