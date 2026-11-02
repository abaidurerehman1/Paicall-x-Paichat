# CHT-05 — Unified inbox

One screen for every conversation: website chat, WhatsApp, SMS, email and calls (PLT-06 model).

## For staff: Sidebar → Inbox

- **Left (list):**
  - search by name, phone or email;
  - filters: status (open, waiting on us, waiting on customer, AI handling, snoozed, closed), channel, assignee (anyone / me / unassigned / a person), agent, and unread only;
  - each item shows who handles it (AI or staff) and the unread count.
- **Middle (thread):**
  - messages in time order: customer on the left, AI and staff on the right, internal notes in yellow;
  - delivery status, call summaries with transcript and recording, and "X is typing…" when a colleague is replying.
  - Controls: status, AI / Staff handling, assignee, **Snooze** (1 h, 3 h, tomorrow 9:00, next Monday) and **Close**.
- **Composer:**
  - **Reply** goes out on the customer's channel:
    - website chat: the visitor sees it within a few seconds;
    - WhatsApp: text within 24 hours of the customer's last message, otherwise an approved template;
    - SMS: from the account's Twilio number;
    - email: with a subject.
  - Calls can't be answered with a message.
  - **Note** is internal; type `@` to mention a colleague. Mentioned team members get an email, and the owner gets a bell notification.
  - **Saved replies**: type `/shortcut`, or use the menu. Manage them with "Saved replies" at the top.
  - **Suggest** drafts a reply with AI, which you edit before sending (needs an OpenAI key).
  - Ctrl+Enter sends.
- **Right (contact):** the person (phones, email, tags), CRM lead stage and summary, bookings, open tasks, their other conversations, and the **full cross-channel history** (PLT-05 timeline).
- **Phones:** one pane at a time, with Back and contact buttons.

## How it works

| | |
|---|---|
| Realtime | Triggers on `conversations` and `conversation_messages` (`migrations/0013_inbox_realtime.sql`) send `NOTIFY inbox_events` on commit. Each app instance keeps one `LISTEN` connection (`server/inbox/realtime.ts`) and pushes the event to that account's open inboxes over WebSocket `/ws/inbox?token=…` (same login as the API; team members need Messaging → Conversations). Events say only *what* changed; the browser re-reads through the API, so permissions always apply. A dropped connection reconnects and refreshes. |
| Speed | Measured from insert to inbox event: about 0.25 s for WhatsApp, website chat, calls, SMS and email (target < 2 s). In the browser the new conversation appears in about 0.45 s. |
| Replies | `server/inbox/service.ts` sends through each channel's own path: the WhatsApp plugin, Twilio, the email service, or `chat_messages`. Every reply lands in the conversation like any other message, so history and automations see it. A team member's reply assigns the conversation to them if it was unassigned. |
| Website chat | Staff replies are `chat_messages` with `sources [{type:"staff"}]`. They count as staff (not AI) in the conversation (`conv_sync_chat_message`, updated in 0013). The public chat page checks every 4 s, while visible, for new staff replies. |
| Notes | `conversation_messages` with direction `internal` and kind `note`. A note never changes the preview, status or unread count. |
| Snooze | `conversations.snoozed_until`. Snoozed conversations are hidden from the working lists, and a new customer message wakes them (trigger). |
| Tables | `canned_replies`, plus `conversations.snoozed_until` (migrations `0012`, `0013`). |

**API, added under `/api/conversations`:**
- `GET /me`, `GET /people`
- `GET/POST /canned-replies`, `PATCH/DELETE /canned-replies/:id`
- `POST /:id/reply`, `POST /:id/notes`, `POST /:id/snooze`
- `GET /:id/panel`, `POST /:id/suggest`
- list filters: `assigneeId=unassigned|<id>`, `agentId`, `unread=true`, `search`, `status=snoozed`

## Tested

**End to end, 43 / 43**, covering:
- realtime from all 5 channels (all under 0.35 s), every open inbox of the account, isolation, typing;
- filters and literal search;
- a website-chat reply reaching the visitor, routing to WhatsApp, SMS and email, and calls not replyable;
- notes and mentions without side effects;
- snooze and wake;
- saved replies, the contact panel with cross-channel history, AI suggest, and access checks.

**Browser, 13 / 13:**
- the inbox updates live without reload;
- a reply reaches the visitor's chat page;
- an @mention note;
- snooze;
- the phone layout.

## Notes

- **Human handover** is CHT-04. After a staff reply the conversation shows "Staff handles", but the website chatbot still answers the visitor's next message.
- **WhatsApp, SMS and email replies** were tested up to the provider call. Real delivery needs the Meta, Twilio and email keys.
