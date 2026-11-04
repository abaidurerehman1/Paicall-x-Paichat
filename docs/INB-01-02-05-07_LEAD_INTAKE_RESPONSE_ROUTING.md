# INB-01, INB-02, INB-05, INB-07: lead intake, instant response, routing

Everything is under **CRM → Lead intake** (`/app/crm/inbound`), in three tabs: **Sources**, **Instant response** and **Routing**. Each lead's own details are in the CRM lead drawer.

| Card | What it does |
|---|---|
| INB-01 | Any system can send leads in: an API, or one webhook URL per source with field mapping. Source and UTM are kept, and duplicates update the existing lead. |
| INB-02 | Website forms (embedded or captured) and chatbot leads go into the CRM, with spam protection. Existing chat leads are migrated. |
| INB-05 | A new lead is answered in seconds on the right channel, with fallbacks and a separate after-hours flow. Response time is recorded per lead. |
| INB-07 | A lead goes to a sales rep by rule (round robin or fewest open leads). Reps who are off shift or away are skipped. An SLA reassigns the lead and sends an alert. |

## INB-01: sending leads in

### API (other systems)

```
POST /api/v1/leads
Authorization: Bearer <API key with the leads:write scope>     (Settings → Developer)
Content-Type: application/json

{ "name": "Sara Khan", "phone": "+971501112222", "email": "sara@example.com",
  "utm_source": "facebook", "utm_campaign": "spring", "message": "Interested in a villa",
  "sourceId": "<optional: a Lead intake source>" }
```

| Response | Meaning |
|---|---|
| `201 { leadId, created: true, contactId }` | A new lead |
| `200` with `created: false` | The same person's open lead was updated |
| `400` | No valid phone or email |
| `401` / `403` | Bad key, or missing scope |
| `429` | The key's rate limit |

### Webhook URL (Zapier, Make, ad platforms, any form tool)

1. In **Sources**, add a **Webhook URL** source, for example "Facebook ads (Zapier)".
2. Copy its private URL, `POST /api/public/leads/<token>`. It accepts JSON or form fields.
3. **New URL** makes a new address; the old one stops working at once.

**Zapier:** *Webhooks by Zapier → POST*, URL = the source URL, payload type **JSON**, data = the fields below.

**Make:** *HTTP → Make a request*, method POST, body type JSON.

### Fields recognised automatically (any of these names)

| Lead field | Names |
|---|---|
| name | `name`, `full_name`, `fullName`, `your-name` (split into first / last name) |
| firstName / lastName | `first_name`, `last_name`, `given_name`, `family_name` … |
| phone | `phone`, `phone_number`, `mobile`, `tel`, `whatsapp` (any format; `+` or `00` keeps the country code) |
| email | `email`, `email_address` … |
| company, message | `company`; `message`, `notes`, `comments`, `enquiry` |
| language, country, city, product | `language`; `country`; `city`; `product`, `service`, `interest` |
| value | `value`, `budget`, `amount`, `deal_value` (`250k`, `1.5M`, `AED 1,500,000`) |
| externalId | `external_id`, `lead_id`, `leadgen_id`, `id`: the same id twice is one lead |
| UTM | `utm_source` … `utm_content`, or a `utm` object, or read from `page_url` |
| formName, pageUrl, referrer | `form_name`; `page_url`, `landing_page`; `referrer` |

- **Facebook / Google lead forms:** `field_data` / `user_column_data` answers are read too.
- **Other fields** are kept as custom fields on the lead.
- **Unusual payloads:** map a field to a path in the source, e.g. phone ← `data.contact.mobile`. If the path isn't in a payload, the usual names still work.

### Duplicates

Before creating a lead, the system looks for one that already exists, in this order:
1. The same sender id (`externalId`).
2. An open lead of the same person (phone or email) from the last 90 days.

If it finds one, it updates that lead instead of creating another:
- missing details are filled in;
- the first source and UTM are kept (first touch);
- every submission is listed in the lead's history.

The contact is always one person: the platform links phone and email (PLT-05).

### Lead created event

A new lead fires **lead created** for automations (PLT-09), with its source (`api`, `webhook`, `website_form` or `chat`).

## INB-02: website forms and chatbot leads

### Website form

1. In **Sources**, add a **Website form**.
2. Choose its fields and texts.
3. Paste the code on the site:

```html
<!-- a ready-made form -->
<div data-paicall-form="FORM_TOKEN"></div>
<script src="https://YOUR-APP/lead-form.js" async></script>

<!-- or capture your own form (field names as above) -->
<form data-paicall-capture="FORM_TOKEN" data-paicall-success="Thanks!"> … </form>
<script src="https://YOUR-APP/lead-form.js" async></script>
```

Each lead gets source "Website form", the form's name, the page URL, the referrer and its UTM tags.

**Spam protection**

| Protection | How it works |
|---|---|
| Honeypot | A hidden field |
| Timing | A form sent in under 2 seconds is spam |
| Rate limit | 10 submissions per visitor per 10 minutes |
| Allowed websites | Optional; `*.example.com` allows subdomains |
| Captcha | Optional: Cloudflare Turnstile site key and secret |

Spam gets a normal-looking answer, so bots learn nothing, and nothing is stored.

### Chatbot

- When the website chatbot collects details, a CRM lead is created with source "Website chat", phone, any extra fields, and a link to the **chat transcript**.
- Migration `0047` turned the existing chat leads into CRM leads, once, without starting automations.

## INB-05: instant response

Settings are in the **Instant response** tab.

**Business hours** (workspace time zone) decide the flow:
- **in hours:** for example AI call, then WhatsApp, then SMS, then email;
- **after hours:** for example WhatsApp or SMS with the after-hours text.

**Channels in order:** when one can't reach the lead, the next is tried at once.

| Channel | What happens |
|---|---|
| AI call | The chosen campaign's agent and number call the lead. Not answered within *N* minutes (setting), or outside the lead's calling hours: the next channel. |
| WhatsApp | An approved template (Meta's rule for first contact), optionally with the first name as `{{1}}`, and an after-hours template. |
| SMS / email | Texts with `{{firstName}}`, `{{name}}`, `{{company}}`; separate after-hours texts. |

**Rules and sending**
- **Different channels per source** (e.g. Facebook leads: WhatsApp first).
- **Optional delay** of 0–600 seconds before the first answer.
- **Shared senders:** messages go through the same senders as automations, so do-not-call lists, opt-outs, consent and calling hours apply. Everything is recorded in the inbox. An answer to an enquiry the person just sent counts as transactional.
- **Repeat enquiries:** a repeat from the same person isn't answered twice on the same day.
- **Already contacted:** the response stops if someone has already contacted the lead.

**Recorded per lead:** the first response (channel, time, seconds), and each channel tried with its result. If nothing worked, the owner is told.

## INB-07: routing

### Reps

The owner and team members can be reps. For each rep you can set:
- working hours (workspace time zone);
- **Away**;
- the languages, countries and products they cover;
- an optional maximum number of open leads.

### Rules

- The first matching rule wins.
- A rule can match on source, language, country, product and value range.
- Its reps share leads by **round robin** or **fewest open leads**.
- A rep who is off shift, away, at their limit or not covering the lead is skipped.

### Settings

| Setting | Options |
|---|---|
| When to assign | Every new lead, or once the AI qualifies it (hot / warm / booked, for call leads) |
| When nobody is available | Wait for the next rep on shift, or give the lead to the owner |
| **SLA** | If the lead isn't contacted within *N* minutes, it goes to the next rep and the owner is alerted. After *maxReassignments*, it is escalated to the owner. |

**Counts as contacted:** the stage moved on, a person messaged the lead, or **Mark contacted** was pressed.

**Notifications:** the rep is told in the app and by email.

**Records:** every assignment is kept. Leads created before routing was switched on are left alone.

**New notification types** (Settings → Notifications): New lead, Lead assigned, Lead not contacted in time.

## API (signed in)

All under `/api/inbound` (team permission: CRM):

| Area | Endpoints |
|---|---|
| Sources | `GET POST /sources` · `PATCH DELETE /sources/:id` · `POST /sources/:id/rotate` |
| Settings | `GET PUT /response` · `GET PUT /routing` |
| Reps | `GET POST /reps` · `PATCH DELETE /reps/:id` |
| Rules | `GET POST /rules` · `PATCH DELETE /rules/:id` · `PUT /rules/order` |
| Leads | `GET /leads/:id` · `POST /leads/:id/contacted` · `POST /leads/:id/assign` |

**Public:**
- `POST /api/v1/leads`
- `POST /api/public/leads/:token`
- `GET POST /api/public/lead-forms/:token`
- `/lead-form.js`

## Data

Migration `0047`:

| Table / column | Purpose |
|---|---|
| `lead_sources` | Sources, with token, mapping, form, allowed sites and captcha (the secret is encrypted) |
| `lead_touches` | Every submission, with its attribution |
| `lead_response_runs`, `lead_response_attempts` | The instant response per lead |
| `sales_reps`, `lead_routing_rules`, `lead_assignments` | Routing |
| `leads` | New columns: `source_id`, `source_label`, `attribution`, `external_ref`, `conversation_id`, `language`, `country`, `product`, `deal_value`, `first_response_*`, `response_seconds`, `assigned_rep_id`, `assigned_at`, `contacted_at`, `reassignments` |
| `workspaces` | New columns: `lead_response_settings`, `lead_routing_settings` |
| API scope | `leads:write` |

## Code

| File | Contents |
|---|---|
| `shared/inbound.ts` | Payload reading, spam, hours, response plan, routing (unit-tested in `server/tests/inbound.test.ts`) |
| `server/inbound/` | `sources.ts`, `intake.ts`, `response.ts`, `routing.ts`, `routes.ts`, `jobs.ts` |
| `server/outreach/channels.ts` | Email / SMS / WhatsApp / call senders, shared with automations (PLT-09) |
| `client/public/lead-form.js` | The website snippet |
| `client/src/pages/LeadIntakePage.tsx`, `client/src/components/inbound/LeadInboundPanel.tsx` | The UI |
