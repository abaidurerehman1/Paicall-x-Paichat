# CHT-01 — WhatsApp Business channel (Cloud API)

Two-way WhatsApp: customers message the business, the AI answers from the knowledge base, staff step in from the inbox, and templates cover messages outside the 24-hour window.

## For the workspace: Settings → Messaging

1. **Continue with Facebook:** log in, pick or create the WhatsApp Business account and number. No developer is needed. The card then shows the number, its name and its quality rating.
   The manual form (phone number id + token from a developer's own Meta app) still works.
2. **AI replies on WhatsApp:** switch on and choose the chatbot whose knowledge base answers.
3. **WhatsApp templates:**
   - **New template**: body with `{{1}}`-style variables plus examples, optional header, footer and quick-reply buttons;
   - submit it for Meta's review, see the status (pending / approved / rejected), delete it;
   - you get a notification when Meta decides.
4. **WhatsApp usage:** messages and cost this month by Meta category.

**What customers get:**
- **An answer within seconds:** about 2 s for text, about 4 s for a voice note including transcription. Several quick messages get one answer.
- **Voice notes** are transcribed and answered.
- **Images and documents** are kept privately and shown in the inbox.
- **Location** is understood.
- **STOP** unsubscribes them, with a confirmation, and after that nothing is sent to them, AI or staff. **START** subscribes them again. Writing first records their opt-in.
- **Handover (CHT-04):** asking for a person, keywords, an upset tone, or the AI unable to answer twice hands the conversation to staff, who get an alert. The AI is quiet until "Return to AI". A staff reply from the inbox also takes over.
- **24-hour rule:** outside it, only approved templates can be sent. This is checked before anything reaches Meta, for every sender: inbox, AI, automations and calls.
- **Buttons:** approval requests (PLT-07) arrive as Approve / Reject buttons, and a tap decides.

## For the platform (once)

Create a Meta app with **WhatsApp** and **Facebook Login for Business**, and an Embedded Signup configuration. Then set:

| Env | |
|---|---|
| `META_APP_ID`, `META_APP_SECRET` | the app |
| `META_ES_CONFIG_ID` | Embedded Signup configuration id |
| `META_WEBHOOK_VERIFY_TOKEN` | any secret; in the app's WhatsApp webhook settings, use callback `<APP_URL>/api/webhooks/messaging/meta` and subscribe `messages`, `message_template_status_update` and `phone_number_quality_update` |
| `WHATSAPP_RATES` (optional) | USD per message by category, e.g. `{"marketing":0.025,"utility":0.004,"authentication":0.0035,"service":0}` (these are the defaults) |

## How it works

| | |
|---|---|
| `server/whatsapp/signup.ts` | Embedded Signup. It exchanges the code for a business token, reads the number, subscribes the app to the account's webhooks, registers the number with a generated PIN (stored encrypted), and saves the connection. |
| Plugin webhook `/api/webhooks/messaging/meta` | One URL for every Embedded Signup number. It checks the platform app secret's signature, then routes each change by phone number id (or WhatsApp Business account for account events). Manual connections keep `/meta/:token`. |
| `server/whatsapp/inbound.ts` | STOP / START and opt-in (contact consent, PLT-05); media to `data/whatsapp-media/<account>/` (private); Whisper transcription; handover rules; the AI answer. That answer goes through the chat engine (`runChat` with `trustedChannel`), uses the same knowledge search, and counts against the monthly message quota. It is delayed 1.2 s to batch bursts, runs one at a time per conversation, and is checked again for a staff takeover right before sending. |
| Plugin `assertSendable()` | Opt-out and the 24-hour window, checked on every send (text, buttons, templates). |
| `server/whatsapp/usage.ts` | Pricing from delivery statuses into `whatsapp_message_usage` (once per message), the monthly summary, and quality and template notifications. |
| Statuses | sent / delivered / read / failed per message (never moving backwards), shown in the inbox thread. |
| Data | migration `0016` (`whatsapp_message_usage`); `0017` (settings columns: connection type, quality rating, PIN, AI on/off and chatbot; new conversations start "AI handles" when the AI is on). The plugin's own SQL adds the same columns on fresh installs. |

**API (`/api/whatsapp`):**
- `GET /embedded-config`, `POST /embedded-signup`
- `GET` and `PUT /ai`
- `GET`, `POST` and `DELETE /templates`
- `GET /usage`
- `GET /media/:messageId`

## Tested

**End to end, 47 / 47**, against a fake Meta Graph API (`META_GRAPH_BASE_URL`, local only), with real OpenAI for answers and transcription:
- **Connecting:** signup, subscribed app and registration, the token encrypted, and webhook security.
- **AI answers:** grounded in the knowledge base (about 2.1 s).
- **Statuses and costs:** delivered and read stored, and costs metered.
- **24-hour rule:** enforced, with templates still allowed.
- **Voice notes:** a voice note made with text-to-speech, transcribed and answered from the knowledge base (about 4.1 s), and playable only by the owner.
- **Buttons:** approval buttons, and a tap decides.
- **Handover, opt-out and templates:** handover with the AI quiet, STOP / START, template submit / status / delete.
- **Monitoring and media:** the quality warning, and image storage.

**Browser, 7 / 7:**
- connect card and quality;
- AI switch;
- new template;
- voice note playing in the inbox.

## Not in this card

- **Several numbers per workspace:** every send path, including in-call tools, uses the account's one number. Supporting several needs a number chosen per conversation and is a follow-up.
- **The "AI employee"** (AGT-01) does not exist yet. The AI is a chatbot and its knowledge base, and can move to the AI employee when it exists.
- **Outbound media and list messages** from the inbox, and charging the metered cost to credits (billing).
- **The real Meta popup and a real number** need the platform's Meta app and an HTTPS domain. Everything up to Meta was tested against the fake Graph API.
