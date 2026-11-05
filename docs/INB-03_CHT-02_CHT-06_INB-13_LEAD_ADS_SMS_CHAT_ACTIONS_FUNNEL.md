# INB-03, CHT-02, CHT-06, INB-13: lead ads, two-way SMS, chatbot actions, funnel analytics

| Card | What it does | Where |
|---|---|---|
| INB-03 | Leads from Facebook / Instagram lead forms arrive in the CRM in real time and get the instant response. Each form has its own field mapping. Expired access asks the owner to reconnect. | CRM → Lead intake → Sources → *Facebook & Instagram lead ads* |
| CHT-02 | Texts to the account's numbers (Twilio or Plivo) go into the Inbox and the AI answers. STOP stops every SMS to that number at once. Every SMS is metered per workspace. | Settings → Messaging → *SMS* |
| CHT-06 | Chatbots can take actions: book appointments, capture leads, check bookings, report issues, hand over to a person. Approval rules apply to chat and voice, and each action is logged in the conversation. | Chatbots → ⋮ → Advanced builder → *Actions* |
| INB-13 | Response times, qualification, appointments, conversion and lost reasons, by source / channel / salesperson / AI agent, for any date range. | CRM → Lead intake → *Funnel* |

## INB-03: Facebook & Instagram lead ads

### Admin setup (once per install)

The same Meta app as WhatsApp works.

1. **Facebook Login for Business:** add the valid OAuth redirect URI `<APP_URL>/api/integrations/oauth/callback`.
2. **Permissions** (App Review for live use):
   - `pages_show_list`
   - `pages_read_engagement`
   - `pages_manage_metadata`
   - `pages_manage_ads`
   - `leads_retrieval`
3. **Webhooks → Page:**
   - Callback `<APP_URL>/api/webhooks/messaging/meta`, with the same verify token as WhatsApp.
   - Subscribe the **leadgen** field.
4. Set `META_APP_ID` / `META_APP_SECRET`, or Admin → Integrations → *Facebook & Instagram lead ads*.

### Owner

1. Lead intake → Sources → **Connect Facebook**, and choose the pages.
   - On Meta's side: Business Suite → Leads access → give the app access to the page's leads.
2. Each page's lead forms are listed. **Switch a form on** and:
   - it gets its own lead source, labelled "Facebook lead ads: *form name*";
   - its page is subscribed to the `leadgen` webhook.
3. **Field mapping:** pick which lead field each form question fills.
   - The standard questions (name, email, phone, company, city, country) are mapped automatically.
   - Unmapped questions stay as custom fields.
4. **Import last N days** (1–90) brings in leads from before the form was switched on.

### How a lead flows

1. Meta posts `leadgen` to the webhook. The signature (`x-hub-signature-256`) is checked; page events are handled here and WhatsApp events pass on to WhatsApp.
2. The lead is read with the page token and goes through intake (INB-01):
   - dedupe by lead id;
   - attribution: platform (facebook / instagram), campaign, ad set, ad;
   - instant response (INB-05), routing (INB-07) and qualification (INB-06).
3. In tests, it reaches the CRM in about 1 second.

**Catch-up:** each sync (every 15 min) also reads leads newer than the last one received, in case a webhook was missed. Imported or caught-up leads older than 2 hours keep their original time and get **no** instant reply.

**Tokens:**
- Meta issues no refresh token. The login is exchanged for a long-lived token of about 60 days.
- If access lapses or is revoked (Graph error 190), the connection turns red and the owner is notified once. Integrations and Lead intake both show **Reconnect Facebook**.

**Switching off:** turning a form off, or switching off its source, stops its leads. The last form of a page also unsubscribes the page.

## CHT-02: two-way SMS

**Settings → Messaging → SMS:**
- **AI answers:** the chatbot replies, with the same knowledge, handover (CHT-04) and qualification (INB-06) rules as WhatsApp.
  - Replies are plain text, cut to *Longest AI reply* segments (default 3).
  - Several quick texts get one answer.
- **Default sending number:** used for new conversations. Replies always go from the number the person texted.
- **Numbers that receive SMS → Connect incoming SMS:**
  - Twilio: sets the number's SMS URL.
  - Plivo: sets the number's application message URL, creating the application if needed.
  - The URLs are shown for setting them by hand:
    - Twilio: `POST <APP_URL>/api/webhooks/twilio/sms` (signed with `X-Twilio-Signature`)
    - Plivo: `POST <APP_URL>/api/webhooks/plivo/sms` (signed with V3 / V2, using the number's credential; unsigned requests are refused)
- **Sender registration by country:** notes for US 10DLC / toll-free, Canada, UK & Europe, UAE & Saudi Arabia, India DLT, and Australia.

**Keywords:**

| Text | Effect |
|---|---|
| STOP, UNSUBSCRIBE, CANCEL, END, QUIT… | The number is suppressed for **all** SMS at once: AI, staff replies, automations, reminders, notifications and dispatch. A confirmation is sent where the provider doesn't send one (Plivo, and Twilio numbers outside the US / Canada). |
| START, UNSTOP | Lifts it |
| HELP, INFO | The business's help text, where the provider doesn't answer it |

**One sender:** every SMS goes through the same compliance check and metering:
- Lead intake instant response
- Automations
- Appointment reminders
- Inbox replies
- Staff dispatch
- Notifications

**Metering:**
- Each message, in or out, is stored once in `sms_usage`, with its segments and cost.
- Segments: GSM-7 is 160 characters per segment (153 when split); emoji or non-Latin text is 70 (67 when split).
- Cost uses the rate card `SMS_RATES`, USD per segment, longest matching prefix, e.g. `{"default":{"outbound":0.0079,"inbound":0.0079},"+44":{"outbound":0.04}}`.
- Shown as *SMS usage this month*; available from `GET /api/sms/usage?month=YYYY-MM`.

## CHT-06: chatbot actions

**Chatbots → ⋮ → Advanced builder → Actions:** choose what the chatbot may do. Off by default.

| Action | What happens | Safeguards |
|---|---|---|
| Book appointments | `check_availability` (free times, INB-10), then `book_appointment` | Checked again under a lock at booking; at most 3 per conversation; a confirmation and reminders follow (INB-10) |
| Capture leads | `create_or_update_lead`, through intake (INB-01) | One lead per conversation, updated as details come in |
| Check bookings | `lookup_booking`: their appointment or stay | On SMS / WhatsApp, only the number they wrote from. On the website, only with their phone or email **and** the booking's date, so they can't look up other people's bookings. |
| Report issues | `report_issue`: a maintenance ticket on their current stay (holiday homes); otherwise the team is alerted | At most 3 per conversation per day |
| Hand over to a person | `handover_to_human` (CHT-04) | — |

**Channels:**
- Actions work in website chat (widget / public link), WhatsApp and SMS.
- They don't run in the dashboard preview.
- On SMS / WhatsApp, the phone used is the one the person wrote from; the AI can't change it.

**Permissions (approval rules, PLT-07):** every action is an `agent.*` action in Approvals → rules, set per chatbot or voice agent.

| Mode | Effect |
|---|---|
| Autonomous | Runs |
| Forbidden | Not offered to the AI at all |
| Needs approval | An approval request is created and the person is told it will be confirmed. Once approved it runs (e.g. the appointment is booked). Read-only actions are simply not offered. |

Voice agents' booking (both engines) checks the same `agent.book_appointment` rule first.

**Logged:** each action appears in the conversation as an *AI action* line (done / waiting for approval / not done). It shows in the Inbox, is never sent to the person, and is never fed back to the AI.

## INB-13: funnel analytics

**Lead intake → Funnel:**
- **Date range:** any, up to 366 days, in the account's time zone. The trend is per day up to 62 days, then per week.
- **Split by:** lead source, first response channel, salesperson (INB-07 rep) or AI agent (the campaign's or incoming number's agent).

| Metric | Meaning |
|---|---|
| Leads | Created in the range (spam excluded; imported Meta leads at their real time) |
| Answered, first response median / p90 | INB-05 response times |
| Qualified | INB-06 status `qualified` |
| Booked | An appointment for the person after the lead came in (not cancelled) |
| Won | In a **won** stage |
| Lost | In a **lost** stage, or with a lost reason |

**Won / lost stages:** chosen per account (the default lists cover won / converted and lost / not interested / no answer).

**Lost reasons:**
- Set on the lead (CRM drawer → Lost reason): No response (set by INB-09), Not interested, Price, Timing, Chose a competitor, Not qualified, Wrong / unreachable contact, or Other.
- Reported overall and per group.

## API

**Signed in:**

| Area | Endpoints |
|---|---|
| `/api/meta-leads` (CRM) | `GET /` · `POST /refresh` · `PUT /forms/:id { enabled }` · `PUT /forms/:id/mapping { leadField: questionKey }` · `POST /forms/:id/import { days }` |
| `/api/sms` (Conversations) | `GET PUT /settings` · `GET /numbers` · `POST /numbers/:id/connect` · `GET /usage?month` |
| `/api/inbound` (CRM) | `GET /funnel?from&to&by` · `GET PUT /funnel/settings` · `GET /funnel/stages` · `PUT /leads/:id/lost-reason { reason }` |
| `/api/chat-platform/chatbots/:id` | `PATCH { tools: [...] }` |

**Webhooks:**
- `POST /api/webhooks/messaging/meta` (object `page`)
- `POST /api/webhooks/twilio/sms`
- `POST /api/webhooks/plivo/sms`

## Data

Migration `0050`:

| Table / column | Purpose |
|---|---|
| `meta_lead_pages` | Pages of a Meta connection: page token (encrypted), subscribed, last error |
| `meta_lead_forms` | Lead forms: questions, on / off, its lead source, counts, backfill time |
| `sms_usage` | Every SMS in / out: segments, encoding, unit cost, cost |
| `chat_chatbot_settings.tools` | The chatbot's actions |
| `workspaces.lead_funnel_settings`, `workspaces.sms_settings` | Won / lost stages; SMS AI settings |
| `lead_sources.kind` | New kind `meta_lead_ads` (created only by switching a form on; not a public webhook URL) |

## Code

| File | Contents |
|---|---|
| `server/meta-leads/` | `service.ts` (pages, forms, webhook leads, import, catch-up, token handling) and `routes.ts` |
| `server/integrations/providers/meta-lead-ads.ts` | The integration (connect, long-lived token, sync) |
| `server/sms/` | `send.ts` (the one SMS sender), `inbound.ts` (keywords, Inbox, AI), `numbers.ts`, `usage.ts`, `routes.ts` |
| `server/chat-tools/registry.ts` | The actions, permissions, approvals executor and voice gate; tool loop in `server/modules/chat/chat-engine.ts` |
| `server/inbound/funnel.ts` | The funnel report |
| `shared/sms.ts`, `shared/chat-tools.ts`, `shared/funnel.ts`, `shared/meta-leads.ts` | Rules (unit-tested in `server/tests/sms.test.ts` and `server/tests/inbound-funnel.test.ts`) |
| `client/src/components/inbound/MetaLeadAdsCard.tsx`, `FunnelTab.tsx`, `client/src/components/messaging/SmsChannel.tsx` | The UI |
