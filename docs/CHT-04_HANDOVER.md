# CHT-04 — Human handover

The AI hands a conversation to a person when needed. Staff take over from the inbox and can hand it back to the AI.

## What happens

**When the website chatbot hands over** (setting under Inbox → **Handover rules**):

| Trigger | Example |
|---|---|
| The customer asks for a person | "I want to talk to a person", "agent please", "customer service", "I don't want a bot". Also Spanish, Arabic and Roman Urdu/Hindi phrasings. |
| A keyword you choose | "refund", "complaint", "cancel my booking" |
| The customer sounds upset | angry words, SHOUTING, "!!!" |
| The AI cannot answer (low confidence) | after N "I couldn't find that" answers in a row (default 2) |
| Staff take over | the **Take over** button in the inbox |

**Then:**
- The AI stops answering that conversation; the customer's messages still reach the inbox.
- The status becomes *waiting on staff*, and the list shows **Wants a person**.
- Staff are alerted:
  - a live toast in every open inbox, with an **Open** button;
  - a bell notification;
  - an email to the owner (and the assigned team member) when nobody has the inbox open.
- The visitor sees "Connecting you to a team member…" (your text), plus the **expected wait**. That is the median time your team took to answer a handover in the last 30 days, or "our team is not online right now" when nobody is online.
- Staff reply from the inbox. The visitor's chat shows it within about 2 seconds, and the banner changes to "You are chatting with our team". Staff replies on WhatsApp are sent immediately, as before.
- **Return to AI** (or switching to "AI handles"):
  - the visitor is told they are back with the assistant;
  - the AI answers again with the **whole conversation**, staff replies included.

The owner's own test chat in the dashboard is never handed over.

## How it works

| | |
|---|---|
| `server/handover/detect.ts` | Pure trigger detection; unit tests in `server/tests/handover-detect.test.ts` |
| `server/handover/service.ts` | Settings, `startHandover` (idempotent; alerts staff), `takeOver`, `returnToAi`, `chatState`, the wait estimate, `isAiPaused` |
| Chat engine (`server/modules/chat/chat-engine.ts`) | Before any AI work: if a person handles the chat, or the message triggers a handover, there is no AI call. The message is saved and the answer carries a `handover` object (also in the SSE stream). The "no answer found" branch counts misses for low confidence. |
| Website chat page | Reads `handover` from the answer and from the history call (`GET /api/chatbots/:id/messages`), shows the banner, and polls every 2 s while a person handles the chat (4 s otherwise). |
| Data (migrations `0014`, `0015`) | `conversations.handover_at` and `handover_reason`; `handover_events` (requested / answered / ended, where the first staff message stamps "answered" through a trigger); `workspaces.handover_settings`. Notices are chat messages with `sources [{type:"handover"}]` and count as system messages. |

**AI paused** means `conversations.handled_by = 'human'`. The future WhatsApp AI (CHT-01) calls `isAiPaused()` and `detectHandover()` the same way.

**API (`/api/conversations`):**
- `POST /:id/take-over`
- `POST /:id/return-to-ai`
- `GET` and `PUT /handover-settings` (PUT is owner only)
- conversations include `handoverAt` and `handoverReason`.

## Tested

**End to end, 33 / 33:**
- "I want to talk to a person": the visitor sees the notice and the wait, and staff are alerted live in about 0.08 s;
- the AI stays quiet, there is no double handover, and staff replies reach the visitor;
- return to AI with full context (the bot recalled the garage parking a staff member had mentioned);
- the keyword, upset-customer and low-confidence triggers;
- take over, the AI switch, handover switched off, and the owner preview never handing over;
- the wait estimate when online and offline, and account isolation.

**Browser, 10 / 10:** a real visitor in the chat widget and staff in the inbox, from the request to the reply (about 2.5 s), Return to AI, and the AI answering with context.

**Unit tests:** 21 detection tests.

## Notes

- The wait estimate counts staff online on this server instance (open inboxes). With several app instances it is a lower bound.
- Website chat staff replies arrive by polling (about 2 s). A push channel for the public widget could make that instant later.
