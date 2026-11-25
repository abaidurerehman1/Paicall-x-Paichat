# PRO-02, PRO-03, PRO-04, PRO-06: prospect searches, review, connectors and outreach

| Card | What it does | Where |
|---|---|---|
| PRO-02 | Prospects are kept apart from customers. They are grouped by search brief and de-duplicated, and reviewed before any outreach: filters, bulk approve / reject, edit, merge, export, and each prospect's history and next action | **CRM → Prospecting → Searches / Prospects**, and each search's page |
| PRO-03 | A brief in plain words becomes criteria you can edit, then the sources that fit, then a draft campaign: a tailored agent and script, a proposal, the sequence's messages, channels and a daily volume | **New search**, and the search's **Campaign** tab |
| PRO-04 | Connectors to the allowed sources (Google Places, Companies House, Apify as the B2B provider, licensed property feeds, your own CSV / Excel). Each provider's limits are respected, and usage is metered and charged in credits per workspace | Searches, **Find emails**, **Details from Google**, the **Usage** tab · Admin → Prospecting |
| PRO-06 | Multi-channel sequences for approved prospects: Day 0 email → Day 1 WhatsApp / SMS → Day 3 AI call → Day 7 email. Personalised, with a daily cap and Stop. They stop automatically on a reply, an opt-out or a booked meeting | **Create the campaign** (the CMP-03 builder) |

## PRO-02: the prospect database and the review screen

**Statuses:**
- new → reviewed → approved → contacted → replied → interested → meeting booked → won / lost;
- also rejected and opted out.
- Users set new, reviewed, approved, rejected, interested, won and lost.
- Outreach sets contacted (when the sequence starts), replied, meeting booked, won (the lead reached a won stage) and opted out.
- Once outreach has started, a prospect can't go back to a review status.
- **Only approved prospects are ever contacted.** The campaign takes only `approved` ones, and an opted-out prospect can never be changed.

**De-duplication:** a new record is merged into an existing prospect when they share:
- an email, a phone number (last 10 digits), a listing ID (per source), a Google place or a company number;
- or, for companies, the company name (without Ltd / LLC / FZE …) or the website.

The values are added to the existing prospect (with their own source and date) and the search is linked to it. Running a search again adds nothing twice. **Merge** joins duplicates by hand: values, searches, history and campaigns move to the prospect kept.

**Review screen** (a search's Review tab, or Prospecting → Prospects):

| Feature | Detail |
|---|---|
| Status chips | Counts per status |
| Filters | Text, location (area / city / address), property type, category, bedrooms from / to, price from / to, reachable (email or phone), and any other captured field ("contains") |
| Bulk actions | Approve, reject, mark reviewed (selected rows); **Approve all N** (everything matching the filters) |
| Merge, Export | Export gives a CSV with status, source, capture date and every field |
| Next action | Per row: "Review the details", "Approve or reject", "Add an email or phone number", the next step of the sequence and when, "Read the reply", "Book a meeting" … |

**A prospect** (click a row):
- every value with its source, link and capture date (and expiry);
- **Edit**: new values are kept with source *Typed in by you*, the user and the date; the old ones stay;
- **Find emails** (Apify);
- **Details from Google** for a place (shown live, not stored);
- the campaigns it is in;
- **the full history** in one timeline: found, more details, status changes, edits, merges, sequence steps, every message sent and every reply.

## PRO-03: brief → criteria → sources → draft campaign

1. **New search** → type the brief, e.g. *"Find 1-bedroom apartments for rent in Business Bay and prepare a campaign offering owners our holiday-home management"* → **Read my brief**.
2. The AI reads it into criteria (`PROSPECT_BRIEF_MODEL`, default gpt-4o-mini). Rules in `shared/prospecting.ts` fill in anything it left out, and read the brief alone when the AI is unavailable.
   - Example result: *Property owners · Business Bay (AE) · apartment · 1 bedroom · for rent*.
   - Offer: *our holiday-home management*.
3. You check and change any criterion: target, locations, country, property type, rent / sale, bedrooms, price, currency, category, keywords, how many.
4. **Sources:** only allowed ones are listed. Each says why it fits, or why it can't be used yet (not connected, waiting for a contract, other region). Recommended ones are ticked. Property portals are never offered (PRO-01).
5. **Save and search** (or save without running). The search page shows each source's progress: found, new, already known (merged), opted out, refused, calls and credits.
6. **Campaign tab → Prepare with AI.** It drafts, in your brand voice and without inventing facts:
   - the calling agent's name, persona, first sentence and script;
   - a short proposal;
   - the first email, the WhatsApp / SMS follow-up and the last email;
   - channels: WhatsApp if you have an approved template, otherwise SMS;
   - a daily volume (50).
   Everything is editable. Without AI you get a plain template from the brief.
7. **Create this agent:** a new agent with the draft's persona, script, proposal and first sentence. It copies the voice, engine and phone settings of one of your agents. Test it in the Agent sandbox (AGT-06).
8. **Create the campaign:** a draft prospect campaign in the campaign builder.

**Nothing is sent until the prospects are approved and the campaign is launched and approved** (PLT-07, action *Launch a messaging campaign*).

## PRO-04: connectors, limits and usage

| Source | Connector | Stored | Default status |
|---|---|---|---|
| **Google Places** (`google_places`) | Places API (New) Text Search, one query per area (≤ 60 places each). The request asks only for `places.id,places.location` | Place ID; location for 30 days (Google's terms, PRO-01). Name, address, phone and website are shown live (**Details from Google**, metered) and never stored | Allowed |
| **Companies House** (`companies_house`) | Advanced company search: active companies by area and industry (SIC codes chosen from the category, e.g. property → 68100, 68209, 68310, 68320) | Name, number, address, city, SIC | Allowed |
| **Apify** (`apify`), the B2B provider (replaced Hunter on 25 Nov 2026) | The *Google Maps Scraper* finds businesses by category and area, with the emails on their websites (one run per area, capped in time and cost). The *Contact Details Scraper* (**Find emails**) reads a company's own website and adds its best email (a person's address on the company's domain first) and a phone when missing. Only starting a run is billed; following it and reading results are free; a run that doesn't end in time is aborted | Company, email, phone, website, address, city, country, industry | Under review until an admin allows it (lawful basis for outreach confirmed) |
| **Licensed property feed** (`property_feed`, or any source of type *Licensed feed*) | A partner's JSON / CSV feed or API, read once per search (kept 10 minutes) and filtered by area, type, bedrooms, rent / sale and price. Each listing becomes a prospect (owner / agent) with its listing ID | Listing fields, owner contact | Under review: needs a data agreement |
| **Your own lists** (`user_import`) | CSV or Excel (.xlsx), into a search or the general list. Columns are recognised by name (owner, mobile, community, beds, purpose, asking price, reference …) | Everything | Allowed |
| **Typed in by you** (`manual_entry`) | Edits on a prospect | Everything | Allowed |

**Limits and quotas:**
- Every provider call goes through the source's limits (PRO-01, shared by all accounts).
- A per-minute limit waits (up to about a minute). A per-day limit stops the call before it reaches the provider.
- A provider's own `429 Too Many Requests` is honoured (Retry-After, up to 2 retries) and not charged. A server error is retried once. Calls time out (20 s; 30 s for feeds).
- Bad keys give a clear message ("refused the API key").

**Usage and billing:**
- Each workspace's calls, new prospects, credits and the provider's cost go to `prospect_usage`, per search, source and action (search / enrich / details / import).
- Credits are taken from the workspace's balance as the search goes (`credit_transactions`, type `usage`, "Prospecting: <source>").
- Prices per source, in Admin → Prospecting: credits per API call, credits per new prospect, provider cost per call.
  - Defaults: Google Places 1 credit per call ($0.035); Apify 1 credit per run + 0.1 per prospect added (about $0.01 per run); the others free.
- A search stops before calling a paid source when the balance can't cover it ("Not enough credits").
- Users see **Prospecting → Usage** (per source and month, and the balance) and each search's Usage tab. Admins see usage per workspace with the provider cost.

**Admin → Prospecting → Source matrix → edit a source:**
- credits per call / per prospect and provider cost;
- the **API key** (stored encrypted with `INTEGRATIONS_ENCRYPTION_KEY`; never shown again; can be removed);
- for licensed feeds: the URL, format, where the list is in the JSON, the key header and the field mapping (`{"listing_id": "ref", "area": "community.name", "phone": "owner.phone"}`).

Env fallbacks for the keys: `GOOGLE_PLACES_API_KEY`, `COMPANIES_HOUSE_API_KEY`, `APIFY_API_TOKEN`.

## PRO-06: outreach sequences

A prospect campaign is a CMP-03 messaging campaign whose audience is the **approved prospects of a search**. It runs on the automation engine (PLT-09) with the channel services, so consent and suppressions (CMP-02), send windows in each person's time zone, caps (CMP-07), tracking and the report (CMP-06) all apply.

- **Sequence:** Day 0 email → Day 1 WhatsApp (an approved template) or SMS → Day 3 AI call (a call campaign's agent and number) → Day 7 last email, for the chosen channels. It can be edited in the builder like any campaign.
- **Personalisation:**
  - `{{contact.firstName}}`, `{{contact.company}}`;
  - `{{contact.customFields.area / property_type / bedrooms / price / listing_id / listing_url / industry / website}}`, from the prospect's fields;
  - `{{contact.customFields.intro}}`, one opening line the AI writes per prospect from its own facts (`PROSPECT_INTRO_MODEL`; otherwise a plain line such as "I saw your 1-bedroom apartment in Business Bay listed for rent").
  - The preview shows a prospect's messages before anyone is contacted.
- **Daily cap:** up to *N* new prospects start per day, in the workspace's time zone (Audience tab, 1 to 1,000). The rest wait for the next day. Prospects approved later join on a later day.
- **Starting a prospect:**
  1. The PRO-01 opt-out list is checked.
  2. Consent and suppressions are checked on each channel the sequence uses. A prospect blocked on all of them, or with no email / phone for them, is **skipped with the reason** (shown on the prospect and counted in the audience).
  3. Otherwise the prospect is matched to (or becomes) a CRM contact tagged `prospect`, with its fields, and the status becomes *Contacted*.
- **Stop:** **Pause** (the search's Campaign tab or the builder) stops every pending step at once: a paused automation's runs are not picked up, even when due. Resume continues where each person was. Cancel ends it.
- **Automatic stop:** a reply (not an out-of-office), an unsubscribe, a booked meeting or becoming a customer stops that prospect's sequence, whatever the campaign's stop rules say.
  - **Reply:** status *Replied*, and the owner is notified (new notification type *Prospect replied*, also on a booked meeting).
  - **Unsubscribe:** the prospect is opted out forever (PRO-01). Every detail is deleted, and the record stays as *Opted out* for the campaign's numbers.

## API (`/api/prospecting`)

| Endpoint | |
|---|---|
| `POST /briefs/interpret { brief }` | criteria, offer, sources (nothing saved) |
| `GET POST /searches` · `GET PUT DELETE /searches/:id` | POST `{ name?, brief?, criteria, sourceKeys, intent?, run? }` |
| `POST /searches/:id/run · /cancel · /import (file)` | run again, stop, CSV / Excel into the search |
| `POST PUT /searches/:id/draft` · `POST /searches/:id/campaign` | the draft campaign; `{ callCampaignId?, whatsappTemplate?, fromPhoneNumberId?, draft? }` → `{ campaignId }` |
| `GET /prospects?…` · `GET /prospects/export.csv?…` | filters: `searchId, status, source, q, area, city, country, propertyType, listingType, industry, bedroomsMin/Max, priceMin/Max, reachable, field + value`; `sort=score\|name`, `page`, `pageSize` |
| `POST /prospects/status { ids \| filters, status, note? }` · `POST /prospects/merge { keepId, ids }` | review |
| `GET PUT DELETE /prospects/:id` · `POST /prospects/:id/enrich` · `GET /prospects/:id/live` | details, edit `{ fields }`, Find emails, Google details |
| `GET /usage?months` | the workspace's usage and balance |
| Admin: `PUT /api/admin/prospecting/sources/:key` (+ `creditsPerCall, creditsPerResult, costPerCallUsd, apiKey, connectorConfig`) · `GET /api/admin/prospecting/usage` | |
| Campaigns: `PUT /api/messaging-campaigns/:id { dailyCap }` | prospect campaigns |

## Data (migration `0059`)

| Table / column | Purpose |
|---|---|
| `prospect_searches` | Brief, criteria, sources, status, progress, draft campaign |
| `prospect_search_members` | Which prospects a search found |
| `prospect_events` | History |
| `prospect_usage` | Usage and credits per workspace |
| `prospect_enrollments` | Prospects a campaign started or skipped; the daily cap counts these |
| `prospects.fields / dedupe_keys / score / contact_id / status_changed_at / updated_at` | Current values (for filters), de-duplication keys, completeness, the linked contact |
| `prospect_sources.credits_per_call / credits_per_result / cost_per_call_usd / api_key_enc / connector_config` | Connector settings and price |
| `messaging_campaigns.prospect_search_id / daily_cap` | Prospect campaigns |
| New source rows | `manual_entry` (allowed); `hunter` (replaced by `apify` in migration 0070) and `property_feed` (under review). **The matrix changed, so the PRO-01 sign-off must be recorded again.** |

## Settings (env, all optional)

| Variable | Default | Purpose |
|---|---|---|
| `GOOGLE_PLACES_API_KEY` · `COMPANIES_HOUSE_API_KEY` · `APIFY_API_TOKEN` | — | Provider keys when not set in Admin |
| `GOOGLE_PLACES_API_BASE` · `COMPANIES_HOUSE_API_BASE` · `APIFY_API_BASE` | the providers' URLs | Tests / proxies |
| `PROSPECT_BRIEF_MODEL` · `PROSPECT_INTRO_MODEL` · `CAMPAIGN_COPY_MODEL` | gpt-4o-mini | Brief reading, opening lines, the draft |
| `PROSPECT_SEARCH_JOB_MS` | 3 s | Search job interval (searches survive a restart) |

## Limits and notes

- Google's terms allow storing only the place ID. A business found on Google can be contacted once its email comes from **Find emails** (from its website, read live) or someone types it in. Its phone number from Google is shown, not stored.
- Property listings come only from a partner feed under a data agreement. Without one, upload your own list (CSV / Excel) into the search.
- *Interested* is set by hand (reply classification and booking replies are PRO-07).
- Searches run one at a time per server.

## Code

| File | Contents |
|---|---|
| `shared/prospecting.ts` | Statuses, criteria, brief rules, source choice, SIC codes, de-duplication keys, listing filter, feed mapping, next action, the draft and its sequence |
| `server/prospecting/records.ts` | Capture with de-duplication; filters, status, edit, merge, export, history |
| `server/prospecting/searches.ts` | Brief, searches, the job, enrich, live details, draft, campaign |
| `server/prospecting/connectors/` | `http.ts` (metered requests, retries), `google-places.ts`, `companies-house.ts`, `apify.ts`, `property-feed.ts`, `index.ts` |
| `server/prospecting/metering.ts` | Limits, credits, usage |
| `server/prospecting/outreach.ts` | Enrolment with the daily cap, preview, reply / booking / opt-out handling |
| `server/prospecting/suppression.ts` | Opt-outs now stop outreach first; outreach opt-outs keep an empty "Opted out" record |
| `server/messaging-campaigns/service.ts` | Prospect campaigns (audience, preview, checks, go-live, scheduler) |
| `server/automations/dispatcher.ts` | Prospect events |
| UI | `pages/ProspectingPage.tsx` (Searches, Prospects, Sources, Opt-outs, Usage), `pages/ProspectSearchPage.tsx`, `components/prospecting/ProspectReview.tsx`, `components/prospecting/NewSearch.tsx`, the builder's prospect audience, `components/admin/AdminProspecting.tsx` (connector, price, usage) |

## Tests

- **Unit** (`server/tests/pro02-03-04-06.test.ts`, 15 tests): the example brief and other briefs, source choice, SIC codes, de-duplication keys, statuses, next action, listing filter and feed mapping, the draft and its sequence, the opening line.
- **End to end** (53 checks, mock AI, providers and email):
  - the brief by AI and by rules;
  - search, de-duplication, re-run, filters, bulk and filtered approve, edit, history, export, import;
  - Places (429 retry, IDs only, live details), Companies House (SIC), Apify (business search and Find emails), day quota, credits and no credits, admin usage, merge;
  - the draft, campaign, checks, preview, approval;
  - daily cap, suppression skip, personalisation, the next day, reply stop and notification, unsubscribe opt-out, Stop.
- **Browser:** 18 checks.
- **Regression:**
  - PRO-01: API 32, service 23, browser 13;
  - CMP: 40 + 14 browser;
  - PLT-09: 31 + 38;
  - INB / CRM: 48.
