# PRO-05, PRO-07, CMP-08, INB-04: web research, prospect replies, email designer, ad lead forms

| Card | What it does | Where |
|---|---|---|
| PRO-05 | An AI reads allow-listed public company websites (robots.txt, throttled, identifies itself), extracts business contact facts with a confidence, the page and the words, and queues uncertain ones for review. Jobs stop instantly | **Prospecting → Web research**, and each search's **Web research** tab |
| PRO-07 | Prospects' replies: classified, the prospect's status updated, interested people offered free times from the calendar, questions answered from the knowledge base (per policy), the picked time booked, unsubscribes honoured forever, hot replies alerted | **Prospecting → Reply handling**; the prospect's history and meetings |
| CMP-08 | A block email designer with a brand kit (logo, colours, font, footer, social links), saved designs, AI "write this section", a live desktop / mobile preview, email-client checks and test sends; designs are used by campaigns and automations | **Campaigns → Email designs**; the email step of the campaign builder and of automations |
| INB-04 | Leads from Google Ads, TikTok and LinkedIn lead forms, each with its own verified webhook, into the CRM with the ad's attribution | **CRM → Lead intake → Sources → New source** |

## PRO-05: web research

**Allow-list.** A job reads only the websites it was given: typed in, or the website of each prospect chosen (the search's **Research the N prospects with a website**). Links to any other site are never followed. Blocked domains (PRO-01) are refused when the job is created.

**Politeness and safety:**
- the source *Public company websites* must be **Allowed** by the admin (it is *under review* by default);
- robots.txt is checked before every page for `PaiCallProspectingBot` (an unreadable robots.txt means "no");
- the user agent names the bot and the opt-out page;
- the source's rate limits are shared by all accounts (30 a minute, 5,000 a day);
- at least 2 s between pages of the same site (`PROSPECT_RESEARCH_HOST_DELAY_MS`);
- at most 6 pages a site: home, then contact, about, team, imprint, services;
- HTML only, 2 MB, 15 s per page;
- every address and redirect must be public (no internal addresses), and the connection is pinned to the checked IP;
- https first, http only for a site with no https.

**Extraction and evidence:**
- Emails and phones come from mailto / tel links without AI (an email counts only on the company's own domain).
- The AI (`PROSPECT_RESEARCH_MODEL`) returns facts (company, email, phone, name, title, address, city, country, industry), each with a confidence, the page and the exact words.
- **A fact is kept only when it is on the page it cites.** When only the quoted words match, the confidence drops to 60. Everything else is dropped.
- Each fact stored on a prospect has **its page as the source URL** (shown with a link on the prospect). A typed-in site becomes a prospect.

**Review:** facts at or above the job's confidence (80 by default) are added at once. Lower ones wait in **To review** with the page and the quote. **Add to prospect** or **Reject**. Opted-out people are refused.

**Stop:** **Stop** marks the job stopped and aborts the page being read; nothing more is fetched. A job interrupted by a restart resumes. The owner is notified when a job finishes.

## PRO-07: reply handling

Replies to prospect campaigns are linked and classified by CMP-05:
- interested, question, not now, not interested, unsubscribe, wrong person;
- out-of-office replies are ignored.

For a contacted prospect:

| Reply | What happens |
|---|---|
| **Interested** | Status *Interested*, a **hot alert** to the owner (push), and at once (the reply job runs every few seconds) an answer in the same channel with **3 free times** from the calendar (INB-10: working hours, appointments, the staff calendar's busy times; not within 2 hours; different days, morning and afternoon) |
| **Picks a time** ("2", "option 1", "the second", "Tuesday 2pm") | Checked against the calendar again, **booked** (the INB-10 job puts it on the staff's Google / Outlook calendar and sends reminders), confirmed in the thread with the reschedule link. Status *Meeting booked*; the owner is alerted. Unclear answers are never guessed |
| **Question** | Answered **from the knowledge base only** (nothing invented; no answer when the knowledge has nothing on it), with meeting times. Per policy: at once, **after approval** (PLT-07 action *Answer a prospect's reply*), or never |
| **Not interested / wrong person** | Status *Lost* |
| **Not now** | Status stays *Replied* |
| **Unsubscribe** ("remove me", STOP) | The address is suppressed on that channel (CMP-02), and the prospect is **opted out forever** (PRO-01: details deleted, the record stays as *Opted out*) |

Every reply stops the prospect's sequence (PRO-06). **Prospecting → Reply handling** controls:
- whether the AI answers at all;
- answering questions (at once / after approval / never);
- offering times;
- booking the picked time;
- the meeting's name and length.

The prospect shows its **Meetings** (with "on the calendar") and the history: reply read as…, times offered, answered, booked.

## CMP-08: email designer

**Blocks:** logo, heading, text (**bold**, *italic*, [links](https://…), `{{contact.firstName|there}}`), button, image, two columns, divider, space, footer. Blocks can be dragged (or moved with arrows), and each has its settings. **Write with AI** writes the selected heading, text, button or columns in the brand voice (`CAMPAIGN_COPY_MODEL`).

**Starters:** announcement, offer with image, newsletter, blank.

**Brand kit** (once per workspace):
- logo (upload PNG / JPEG / GIF / WebP up to 2 MB; the file content is checked; SVG is refused because most email apps don't show it);
- colours, font (web-safe), footer text, postal address, social links.

**Rendering for email clients:**
- table layout 600 px, every style inline;
- mobile: columns stack, images scale, side padding shrinks, long words wrap;
- Outlook: conditional wrapper and VML buttons;
- hidden preview line, alt text, a plain-text part;
- absolute image and link addresses;
- no flex / grid / scripts.

**Checks** in the designer:
- size (Gmail clips over 102 KB);
- unsupported features, images without alt text, buttons without links, image-only emails, the text / image ratio, a missing preview line.
- Errors block campaign use; warnings don't.

**Preview** shows a sample person (desktop and 375 px mobile). **Send a test** sends to any address with "[Test]".

**Using a design:**
- campaign builder → email step → **Design** (or plain email);
- automation → Send email → **Design**.

At sending, the person's details are filled in, links are tracked and the open pixel added (CMP-06), and the unsubscribe footer appended. The campaign checks also check the design. A design used by a live campaign or automation can't be deleted.

**Rendering tool:** the layout is checked automatically in a browser engine at 600 and 375 px. Before go-live, check a test send in **Litmus or Email on Acid** (Gmail, Outlook desktop / 365, Apple Mail, iOS, Android). See "Not in this card".

## INB-04: ad lead forms

**Lead intake → Sources → New source:** *Google Ads lead forms*, *TikTok lead ads* or *LinkedIn lead gen forms*. Open it to see the webhook URL, the key / secret and the platform's steps.

| Platform | Setup | Check |
|---|---|---|
| **Google Ads** | Lead form asset → Lead delivery → Webhook: paste the URL and the **key** shown | Each lead carries `google_key`, which must match (constant-time compare). **Send test data** creates a test lead marked *Test lead* |
| **TikTok** | Leads Center → CRM integration / webhook: the URL, header `Authorization: Bearer <secret>` | The secret must match. Fields as a list or an object are both read |
| **LinkedIn** | Needs **Lead Sync API** access for your LinkedIn developer app. Paste the app's client secret and an access token (scope `r_marketing_leadgen_automation`) into the source; add the URL in the app's webhooks | The validation challenge is answered (HMAC-SHA256 with the client secret). Notifications must carry a valid `X-LI-Signature`. Each new lead is then read from the Lead Sync API (`LINKEDIN_API_VERSION`). A refused token shows on the source |

**Attribution** on the lead:
- `utm_source` (google / tiktok / linkedin), `utm_medium` (cpc / paid_social), `utm_campaign` (campaign name or id), `utm_content` (ad), `utm_term` (ad group);
- plus `attribution.ad`: platform, campaign / ad group / ad / form ids and names, click id (gclid), test.
- It shows on the lead (badges), and other answers become custom fields.

Each platform's lead id is the lead's external reference, so a lead sent twice stays one lead. Leads go through the usual intake (routing, instant response, owner alert).

## API

| Area | Endpoints |
|---|---|
| Research (`/api/prospecting`) | `GET POST /research` (`{ prospectIds?, domains?, searchId?, minConfidence? }`) · `GET /research/:id` · `POST /research/:id/stop` · `GET /research-findings?status&jobId&searchId` · `POST /research-findings/decide { ids, decision }` |
| Replies | `GET PUT /api/prospecting/reply-policy` |
| Designs (`/api/email-designs`) | `GET PUT /brand-kit` · `GET POST /` · `GET PUT DELETE /:id` · `POST /preview` · `POST /ai-section` · `POST /images` · `POST /test` |
| Ad leads | Public: `POST /api/public/ad-leads/google/:token` · `POST /api/public/ad-leads/tiktok/:token` · `GET POST /api/public/ad-leads/linkedin/:token`. Owner: `GET /api/inbound/sources/:id/ad-setup` · `PUT /api/inbound/sources/:id/ad-settings` |

## Data (migration `0060`)

| Table / column | Purpose |
|---|---|
| `prospect_research_jobs`, `prospect_research_findings` | PRO-05 |
| `prospect_meeting_offers` | PRO-07 times offered and the booking |
| `workspaces.prospect_reply_policy` | PRO-07 |
| `email_designs`, `workspaces.brand_kit` | CMP-08 (uploaded images: `client/public/uploads/email-images/`, served publicly) |
| `lead_sources.secrets_enc` | INB-04 keys and tokens, encrypted |

## Settings (env, all optional)

| Variable | Default | Purpose |
|---|---|---|
| `PROSPECT_RESEARCH_MODEL` · `PROSPECT_REPLY_MODEL` | gpt-4o-mini | Extraction; answers |
| `PROSPECT_RESEARCH_JOB_MS` · `PROSPECT_RESEARCH_HOST_DELAY_MS` | 3 s · 2 s | Job interval; pause between pages of a site |
| `LINKEDIN_API_BASE` · `LINKEDIN_API_VERSION` | api.linkedin.com · 202501 | Lead Sync API |
| `REPLY_JOB_MS` | 5 s | How fast replies are handled |

## Not in this card / limits

- **Email client rendering** was verified automatically in a browser engine (600 / 375 px) and by HTML rules (no flex / grid, VML buttons, inline styles). The card's "test with a rendering tool" (Litmus / Email on Acid) needs an account for that service: run it on staging with a test send.
- **LinkedIn** works only after LinkedIn grants Lead Sync API access. TikTok's payload format is accepted in its known shapes: check the first real test lead.
- **Web research** is one job at a time per server, and only sites the user lists.
- Answers to WhatsApp replies are sent as free text in the 24-hour window (the person just wrote).

## Tests

- **Unit** (`server/tests/pro05-07-cmp08-inb04.test.ts`, 16 tests):
  - page reading, allow-list, page choice, evidence check, rule findings;
  - design rendering, safety and checks;
  - Google / TikTok / LinkedIn payloads and attribution;
  - meeting times, picking a time, statuses, policy.
- **End to end** (45 checks): Google (key, test lead, attribution, dedupe), TikTok (secret), LinkedIn (challenge, signature, API); brand kit, image upload, AI section, preview, test send, a campaign with a design (tracking, footer, plain text), delete protection, automation; research (source not allowed, blocked domain, allow-list, robots.txt, throttle, user agent, evidence, hallucination dropped, review, Stop); replies (interested → times in seconds, hot alert, booking by "2", meeting on the prospect, knowledge-base answer, approval mode, unsubscribe).
- **Browser** (16 checks): designer (starter, AI, preview, drag, mobile), the email laid out at 600 / 375 px, the ad source setup, research and review, reply settings.
- **Regression:** listed in the batch report.
