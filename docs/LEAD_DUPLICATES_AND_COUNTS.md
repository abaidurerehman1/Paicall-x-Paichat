# Leads: one list, one lead per person, every channel

## One lead per person, from every channel

Every way a lead comes in now looks for **the person's open lead** first, through one lookup (`findOpenLeadOfPerson` in `server/inbound/intake.ts`). It matches the same phone in any format, or the same email, on a lead that isn't won, lost or closed and is less than 90 days old.

| Way in | Before | Now |
|---|---|---|
| Website chat, forms, ads, WhatsApp/SMS AI, API | Checked | Checked (same lookup) |
| Call campaigns | Only within the same campaign | **Any channel**: the call updates the person's lead |
| Incoming calls | Only against other incoming-call leads | **Any channel** |

When a call reaches an existing lead (`server/engines/crm/lead-processor.service.ts`):
- the lead **keeps where it first came from** (e.g. Website chat);
- it's **linked** to the campaign or incoming number, if it wasn't already;
- it takes the call's outcome, score and summary;
- the call is **added to its history** ("Call campaign", "Incoming call").

## WhatsApp, SMS and Messenger / Instagram leads

When the AI saves a lead with the **"Capture leads"** tool, the lead is labelled by the channel the person actually wrote on (`server/chat-tools/registry.ts`). Each channel has its own built-in source, made the first time and listed in **Lead intake → Sources**.

| Conversation on | Lead's channel |
|---|---|
| Website chat | Website chat |
| WhatsApp | WhatsApp |
| SMS | SMS |
| Messenger or Instagram | Messenger & Instagram |
| Email, voice | Website chat (unchanged) |

Before this, all of them were saved as "Website chat". If the person already has an open lead, it's updated and keeps where it first came from. No old data needed relabelling.

## Channel filter

**CRM → Leads → Filters → Channel** lists every channel: call campaigns, incoming calls, API, webhook, website form, website chat, Facebook/Instagram ads, email inbox, campaign replies, external CRM, Google Ads, TikTok and LinkedIn.

- **Calls** match the leads a campaign or incoming number **reached**, including a chat lead that was called later. Choosing a campaign narrows it to that campaign's leads.
- **Other channels** match where the lead came from.
- **Counts** (All Leads, the categories and the Kanban) follow the same filter.
- **Rule location:** `channelConditions()` in `server/storage/crm-storage.ts`; the list of channels is `LEAD_CHANNELS` in `shared/inbound.ts`.
- **Links can preset it:** `/app/crm?source=chat` opens the list filtered to Website chat.

## Chat Leads

**CRM → Leads is the only list of leads.**
- "Chat Leads" is removed from the menu.
- Its old address `/app/chat/leads` opens **CRM → Leads filtered to Website chat**.
- Chat sign-ups are still saved for the chatbot's analytics; they just have no separate page.

## Duplicate leads and the "All Leads" count

## Why there were duplicates

When the CRM was added, migration 0047 copied **every old website-chat sign-up** into the CRM as its own lead, one for each sign-up. Someone who filled the chat form three times therefore got three leads.

New leads don't do this. On the way in (`server/inbound/intake.ts`), the same email or phone **updates** the person's open lead instead of adding another.

## Merging duplicates

**CRM → Leads → Duplicates.** The button only shows when there are duplicates, and its number is how many extra leads there are.

**How the list is built:**
- each group is **one person's open leads**: the same contact, and not won, lost or closed;
- the **oldest** lead is chosen to keep, and you can pick any other instead;
- **Merge** turns the group into one lead.

**What merging does** (`server/inbound/merge.ts`, one transaction):
1. **Fills in the kept lead:**
   - name, phone, email, company, language, country, product and conversation are taken from the others when the kept lead doesn't have them;
   - custom fields and tags are combined, and the kept lead's own value wins;
   - calls are added up, flags are combined, and the earliest dates are kept.
2. **Moves the history** onto the kept lead: activities, notes, touches, assignments, response attempts, call outcomes, callbacks and campaign replies.
3. **Keeps once-only rows once:** some rows can exist only once per lead (the instant-response run, one alert per rule per day, one HubSpot link). For these the kept lead's row wins.
4. **Adds a timeline entry** saying which leads were merged, then **removes** the others.

**Refused:**
- a lead of another account;
- leads of different people;
- the kept lead also in the merge list;
- more than 20 leads at once.

**API:** `GET /api/inbound/leads/duplicates`, `POST /api/inbound/leads/merge { keepId, mergeIds }`.

## "All Leads" count

**The bug:** "All Leads" was the sum of the six AI categories (warm, hot, booked…). A lead that no call had categorised yet, such as a website-chat sign-up, a form or an import, was in the list but counted nowhere, so the card showed 0.

**Now:** it counts every lead the list shows, with the same source and phone filters (`CRMStorage.countAllLeads`). The six category cards are unchanged.

## Tests

- **End to end:** 21 checks.
  - grouping, with won leads and other accounts left out;
  - five refusals that change nothing;
  - filled fields, combined tags and fields, moved history, once-only rows;
  - the timeline entry and the counts.
- **Browser:** 7 checks.
  - the count, the button and the dialog;
  - merging, after which the button disappears.
- **Lead intake suite:** its "every chat lead is a CRM lead" check now accepts a person's earlier lead, since a repeat sign-up updates that lead and merging leaves one lead per person.
