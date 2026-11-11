# CMP-03, CMP-04, CMP-06, CMP-07: messaging campaigns, sequences, tracking, sending limits

| Card | What it does | Where |
|---|---|---|
| CMP-03 | Campaign builder: audience (lists / segments in and out, or upload a file), objective and offer, a sequence written by AI in the brand voice, an exact preview per person, test sends, checks, approval, schedule | **Campaigns → Messaging campaigns** |
| CMP-04 | Multi-step sequences with conditions (opened / clicked / replied / delivered), waits, AI calls and tasks. Each send keeps to a window in the person's own time zone (business days option). Stop rules: reply, unsubscribe, booked, became customer | The builder's **Messages** tab (and the automation builder) |
| CMP-06 | Delivery and engagement per step and channel: sent, delivered, read, opened, clicked, replied, interested, unsubscribed, bounced, spam complaints, failed. Appointments and won deals are attributed to the campaign | The campaign's **Report** tab |
| CMP-07 | Plan caps (marketing messages per hour / day; over the cap waits, never dropped), banned words and spam score before launch, and auto-pause above 5% bounces or 0.3% complaints with an owner alert and admin review | Checks tab · Admin → Communications → **Sending reviews** |

## How a campaign runs

A campaign is built into an automation (PLT-09), so the engine that runs automations runs campaigns.

**Lifecycle:** `draft` → **Launch** → `pending_approval` (PLT-07, action "Launch a messaging campaign"; the default is *needs approval*) → `scheduled` → `running` → `completed`. It can also be `paused` or `cancelled`.

**Before launch:**
- **Launch** first runs every check. Blocking failures stop it, with the list.
- Only drafts can be edited. **Back to draft** withdraws the approval request.
- A rejected or expired approval returns the campaign to draft with the note.

**At the start time:**
- The automation is published and everyone in the audience (included lists minus left-out lists) is enrolled, once.
- From then on each message respects:
  - the send window in the person's time zone;
  - consent and suppressions (CMP-02);
  - the sending limits (CMP-07);
  - the stop rules.

## CMP-03: the builder

| Tab | |
|---|---|
| **1. Audience** | Tick lists and segments to include and to leave out (for example existing clients). Or **Upload a file**: a new list is created and the CAL-03 import wizard opens. Shows the number of people and how many are reachable per channel after consent and opt-outs. |
| **2. Messages** | Objective and offer. Steps: Email (subject and text), SMS, WhatsApp (an approved template and its variables), AI call (a call campaign's agent and number), Wait (hours / days), Condition, Task. **Write all with AI** or **AI** per step. Email gets 3 subject lines to choose from. Then the send window, business days, and stop rules. |
| **3. Preview & test** | Choose a person: each message exactly as they get it, with tokens filled in, links, the unsubscribe footer (email) and the STOP line (SMS). **Send test** sends one step to your address with "[Test]" in front. |
| **4. Launch** | Every check, then the start time (empty = as soon as approved) and **Launch**. |

**Personalisation:** `{{contact.firstName}}`, `{{contact.lastName}}`, `{{contact.name}}`, `{{contact.company}}`, `{{contact.email}}`, `{{contact.phone}}`, `{{contact.customFields.<field>}}`, `{{lead.stage}}`. Add a fallback after a bar, for example `{{contact.firstName|there}}`. Unknown tokens (typos) fail the check.

**Brand voice** (Messaging campaigns → Brand voice): tone, who you write to, always / never rules, an email signature and an example. The AI writes 60–150 word emails or ≤300-character SMS:
- without spam phrases, capitals or link shorteners;
- with one call to action;
- inventing nothing beyond the brief.
Model: `CAMPAIGN_COPY_MODEL` (default gpt-4o-mini).

**Checks:**

| Check | Blocks |
|---|---|
| Audience has people | ✓ |
| At least one message or call | ✓ |
| Email: a verified sending domain (CMP-01) | ✓ |
| SMS: a sending number | ✓ |
| WhatsApp: the template exists, is approved, all variables filled | ✓ |
| AI call: the call campaign exists | ✓ |
| Each message written | ✓ |
| Banned words (the platform's list) · spam score ≥ 6/10 | ✓ |
| Unknown personalisation tokens | ✓ |
| Spam score 3–5 | warning |
| Consent / unsubscribe, sending limits (with the estimated days to send everything) | info |

## CMP-04: sequences in the engine

- **Conditions on engagement:** a condition step continues only if an earlier message of the same person was (or wasn't) opened, clicked, replied or delivered. Opens and clicks apply to email only.
  - It is built as an automation rule `engagement.<step>.opened` = true (also clicked / replied / delivered / read / bounced / complained / failed).
  - Any automation can use these rules in the automation builder.
- **Send window in the person's time zone:**
  - the zone recorded for the person (`global_contacts.timezone`), else their phone number's zones, else the account's;
  - with several zones (e.g. a US number), the message waits until the window is open in all of them;
  - a message outside the window waits (it is never dropped) and goes when the window opens. **Business days only** = Monday to Friday.
  - Fix: the engine used to read only a custom field for the time zone.
- **Stop rules:**
  - reply (automatic out-of-office replies don't count);
  - unsubscribe;
  - booked an appointment;
  - **became a customer**: the person's lead reaches a "won" stage (the lead funnel's won stages; new database event `lead_stage_changed`). This rule is also available in the automation builder.
- **WhatsApp template variables:** the WhatsApp step now sends the template's `{{1}}`, `{{2}}`… with personalisation.
- Waits between steps are exact; every message step checks the window again when it runs.

## CMP-06: tracking and the report

| Event | How it's captured |
|---|---|
| Email opened | A 1×1 image at `/t/o/<token>.gif` in every marketing email an automation or campaign sends |
| Email clicked | Links point to `/t/c/<token>`, which records the click and redirects. The target URL is inside the signed token, so the link can't be redirected elsewhere. The unsubscribe link is never rewritten. |
| Email delivered / bounced / spam complaint | The email provider's webhook (CMP-01), recorded against the step |
| SMS delivered / failed | Carrier delivery reports: Twilio `StatusCallback`, Plivo `url` → `/api/webhooks/sms-status/:provider` (signed per account) |
| WhatsApp sent / delivered / read / failed | Meta's statuses on the message (already stored) |
| Replied · interested | CMP-05 campaign replies (automatic replies left out), counted on the last step sent before the reply |
| Unsubscribed | An unsubscribe / STOP on that channel within 7 days after a step |

**Branded tracking domain:** links and the pixel use the app's domain. With `TRACKING_BRANDED_DOMAINS=on` they use the workspace's `links.<domain>` from the CMP-01 DNS records instead. That host must reach the app over HTTPS.

**Report:**
- per step and per channel: sent, delivered (and %), opened, clicked, read, replied, interested, unsubscribed, bounced, spam, failed, appointments, deals;
- people enrolled, still in the sequence, and why people left (replied, unsubscribed, booked, customer).

**Attribution (last touch):**
- an appointment the person books within **7 days** after a campaign message belongs to the campaign, and to that message's step;
- the same for a lead reaching a won stage within **30 days**, with its deal value.

## CMP-07: limits and abuse protection

**Caps:**
- Marketing messages (email, SMS, WhatsApp) per workspace per hour and per day: `plans.max_messages_per_hour` / `max_messages_per_day`. Null uses `MESSAGES_PER_HOUR` / `MESSAGES_PER_DAY`, defaulting to 2,000 / 10,000.
- They are counted atomically (`messaging_quota_usage`).
- **Over the cap a message is queued:** the step waits for the next hour or day (UTC) and is sent then.
- Email also keeps the per-domain throttle and warm-up (CMP-01). Transactional messages are not capped.

**Content:**
- **Banned words:** the platform's list (Admin → Calls → Banned words), whole words.
- **Spam score:** 0–10, from capitals, exclamation marks, spam phrases, link shorteners, too many links and repeated currency signs.
- Banned words or a score of 6+ block a campaign launch and block activating any automation with such a marketing message.

**Reputation:**
- Every 5 minutes, each live automation's (and campaign's) emails over the last 7 days are checked.
- With 40+ emails, a **bounce rate above 5%** or **complaints above 0.3%**:
  - pause it;
  - **alert the owner** (critical notification);
  - put it in **Admin → Communications → Sending reviews**.
- It can't resume (or be re-activated) until an admin **clears** it. An admin can also **block** it.

## API

| Area | Endpoints |
|---|---|
| `/api/messaging-campaigns` | `GET POST /` · `GET PUT /brand-voice` · `GET PUT DELETE /:id` · `GET /:id/audience` · `POST /:id/copy { stepKey?, instruction? }` · `GET /:id/preview?contactId` · `POST /:id/test { stepKey, to, contactId? }` · `GET /:id/checks` · `POST /:id/launch { scheduleAt? }` · `POST /:id/withdraw\|pause\|resume\|cancel` · `GET /:id/report` |
| Admin | `GET /api/admin/messaging-reviews` · `POST /api/admin/messaging-reviews/:automationId { decision: clear\|block, note? }` |
| Public | `GET /t/o/:token.gif` · `GET /t/c/:token` · `POST /api/webhooks/sms-status/:provider?u&s` |

## Data (migration `0058`)

| Table / column | Purpose |
|---|---|
| `messaging_campaigns` | CMP-03 |
| `message_events` | CMP-06 opens, clicks, provider delivery events per step |
| `messaging_quota_usage` · `plans.max_messages_per_hour / _per_day` | CMP-07 caps |
| `automations.paused_reason / review_status` | CMP-07 auto-pause and admin review |
| `workspaces.brand_voice` | CMP-03 |
| Trigger `auto_event_lead_stage` on `leads` | CMP-04 "became customer" (same safety as the other automation triggers) |

## Settings (env, all optional)

| Variable | Default | Purpose |
|---|---|---|
| `MESSAGES_PER_HOUR` / `MESSAGES_PER_DAY` | 2,000 / 10,000 | Caps when the plan has none |
| `CAMPAIGN_COPY_MODEL` | gpt-4o-mini | AI copy |
| `TRACKING_BRANDED_DOMAINS` | off | Use `links.<domain>` for tracked links and the pixel |
| `CAMPAIGN_SCHEDULER_MS` / `REPUTATION_JOB_MS` | 20 s / 5 min | Job intervals |

## Code

| File | Contents |
|---|---|
| `shared/messaging-campaigns.ts`, `server/messaging-campaigns/` (`service.ts`, `report.ts`, `routes.ts`) | CMP-03 builder, launch, approval, scheduler; CMP-06 report |
| `server/automations/` (`engine.ts`, `actions.ts`, `logic.ts`, `definition.ts`, `dispatcher.ts`) | CMP-04: time zones, engagement conditions, customer stop, WhatsApp variables, token fallbacks |
| `server/messaging-tracking/` (`tracking.ts`, `engagement.ts`, `routes.ts`), `server/sms/send.ts`, `server/bulk-email/webhooks.ts` | CMP-06 events |
| `shared/messaging-limits.ts`, `server/messaging-limits/service.ts`, `server/outreach/channels.ts` | CMP-07 |
| UI | `pages/MessagingCampaignsPage.tsx`, `pages/MessagingCampaignPage.tsx`, `components/admin/MessagingReviews.tsx`, automation editor (stop rule, WhatsApp variables, engagement hint) |
| Tests | `server/tests/cmp03-04-06-07.test.ts` (13 unit tests); end to end (40 checks: builder, approval, the 4-step sequence, window, reply / customer stop, tracking, report, attribution, caps, auto-pause and review); browser (14 checks) |
