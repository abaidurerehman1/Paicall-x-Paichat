# CMP-01 / CMP-02 — Bulk email sending, unsubscribe, suppression and consent

**Two email streams**
- **Marketing and outreach:** goes out on a **separate bulk stream**, from each workspace's own verified domain.
- **System email** (logins, invoices, notifications): stays on the existing transport (`server/services/email-service.ts`), untouched.

**Checks before every send:** every marketing or outreach message on email, SMS or WhatsApp passes one pre-send check: suppression lists, opt-outs and consent.

## For the workspace

### Settings → Email Sending (`/app/email-sending`)

1. **Add a domain:**
   - Use a subdomain such as `mail.yourcompany.com`, plus the sender name and address.
   - The wizard lists the records to publish, each with a copy button:
     - **SPF** (TXT) and **return path** (MX) on `send.<domain>`;
     - **DKIM** (TXT, `resend._domainkey`);
     - **DMARC** (`_dmarc`);
     - the optional **tracking domain** (`links.<domain>` CNAME to the app; used by link tracking in CMP-06).
2. **Check DNS:**
   - The provider is asked to verify the domain, and every record is looked up in DNS. Each shows *Found*, *Missing* or *Different value*, with what was found.
   - The domain becomes **Verified** when the provider has verified it **and** DMARC is published. Gmail and Yahoo require DMARC for bulk senders.
3. **Warm-up:** the daily cap rises over 14 days: 50, 100, 200, 400 … 50,000, then no cap. The panel shows today's cap, sends so far and good-practice tips. There is also a per-minute throttle (default 60, max 600).
4. **Send a test:** sends from the domain with the unsubscribe link and headers.
5. **Recent sends:** each message with its status (sent, delivered, bounced, complained, blocked, failed).

### Settings → Unsubscribes & Consent (`/app/messaging-consent`)

**Suppression lists**
- **Lists:** **All channels** (global), **Email**, **SMS** and **WhatsApp**, with search, import (CSV: `address` or `email` / `phone`, optional `channel` and `reason`), export, and add.
- **What each entry stops:**
  - An *unsubscribe* stops marketing only.
  - **STOP**, a **hard bounce**, a **spam complaint** or a staff entry stops every message on that channel.
- **Who can remove entries:**
  - Staff can remove only entries they added or imported.
  - Unsubscribes, STOPs, bounces and complaints can't be removed by staff. The person can resubscribe themselves (preference centre, or START by text).

**Consent settings**
- **Require opt-in** for email, SMS or WhatsApp marketing. Off by default: marketing is then allowed unless the person opted out. For SMS and WhatsApp, turning it on is recommended (TCPA, UAE PDPL).
- **Double opt-in for email:** a confirmation email; consent counts only after the link is clicked (valid for 7 days).

### Contact page → Messaging consent

- **Current state:** per channel (opted in / opted out / awaiting confirmation / not recorded, plus *Suppressed*).
- **History (the proof):** every opt-in and opt-out with method, source, proof, IP and browser.
- **Record:** add consent by hand with a source and proof.
- **Export:** a CSV of the whole consent and suppression record for that person.

### Automations

Email, SMS and WhatsApp steps have a **Message type**:

- **Marketing (default):**
  - respects unsubscribes, opt-outs and the opt-in setting;
  - email gets the unsubscribe link and headers;
  - SMS gets "Reply STOP to opt out." unless the text already mentions STOP.
- **Transactional:** for messages the person needs (e.g. a booking confirmation). Only STOP, bounces, complaints and staff entries block it.

**Which stream automation emails use**
- **With a verified domain:** automation emails go out on the bulk stream from it. If the domain's limit is reached, the step waits and retries.
- **Without one:** they still go from the platform sender, as before, with the pre-send check and the unsubscribe link.

**Inbox replies** are transactional: only STOP, bounces, complaints and staff entries block them.

## What contacts get

- **Every marketing email:**
  - an RFC 8058 **one-click unsubscribe** (`List-Unsubscribe: <…/u/<token>>`, `List-Unsubscribe-Post: List-Unsubscribe=One-Click`). Mail apps' "Unsubscribe" button works without opening anything;
  - a footer link to the **preference centre** (`/u/<token>`).
- **Preference centre:**
  - Opening the link unsubscribes at once.
  - The page confirms it and offers "Resubscribe" (not after a bounce or complaint).
  - Tokens are signed (HMAC) and can't be forged or altered.
- **SMS:** **STOP** (also STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT) suppresses SMS for that workspace, and **START** / UNSTOP lifts it. A plain "yes" deliberately doesn't resubscribe.
- **WhatsApp:** STOP / START do the same for WhatsApp (and, as in CAL-01, STOP also adds the number to the do-not-call list).

## For the platform (once)

| Setting | |
|---|---|
| `BULK_EMAIL_API_KEY` | API key of the bulk stream. Use a **separate Resend account / key** from system email, so marketing reputation can't affect logins and invoices. It falls back to `RESEND_API_KEY`, with a warning. |
| `BULK_EMAIL_WEBHOOK_SECRET` | In Resend → Webhooks, add `<APP_URL>/api/webhooks/bulk-email/resend` with events `email.bounced`, `email.complained`, `email.delivered`, `email.delivery_delayed`. Paste its signing secret (`whsec_…`) here. |
| `MESSAGING_LINK_SECRET` (optional) | Signs unsubscribe and confirmation links. Defaults to a key derived from `JWT_SECRET`. |
| Twilio numbers | Set each number's **"A message comes in"** webhook to `<APP_URL>/api/webhooks/twilio/sms` (HTTP POST). Requests are checked with the Twilio signature, like the voice webhooks. |
| Tracking domain | The `links.<domain>` CNAME points to the app host. Serving it over HTTPS needs a certificate for each customer domain (e.g. on-demand TLS at the proxy). That is needed before CMP-06 uses it for links. |

## How it works

| Part | Where |
|---|---|
| Provider interface, Resend over HTTP, Svix webhook signature | `server/bulk-email/provider.ts` (SES / SendGrid / Mailgun can implement the same interface) |
| Domain wizard, DNS checks (`dns` module), warm-up, throttle | `server/bulk-email/domains.ts` |
| Send path: pre-check, throttle, unsubscribe headers and footer, provider, log | `server/bulk-email/send.ts` (`sendBulkEmail`, `sendBroadcast` for campaigns) |
| Bounces / complaints become suppressions; message status never moves backwards | `server/bulk-email/webhooks.ts` |
| Suppression lists, resubscribe rules, import / export | `server/messaging-compliance/suppressions.ts` |
| Consent history and the contact's current consent, settings, proof export | `server/messaging-compliance/consent.ts` |
| Pre-send check (bulk) | `server/messaging-compliance/precheck.ts` |
| Addresses, signed link tokens, STOP / START words | `server/messaging-compliance/addresses.ts` |
| API, public pages, SMS webhook | `server/messaging-compliance/routes.ts`, `server/bulk-email/routes.ts` |
| Data | Migration `0023`: `messaging_suppressions`, `consent_events`, `email_sending_domains`, `email_domain_usage`, `bulk_email_messages`, `workspaces.messaging_consent` |

**How the pieces connect**
- **Consent:** when a person opts out (unsubscribe, STOP, complaint), their contact's consent for that channel is set to *denied*. So the checks that already existed agree at once: the automation engine's consent skip and the WhatsApp plugin's opt-out check. Bounces and staff entries live only on the suppression list, because they aren't the person's choice.
- **Matching:** emails are matched in lower case; phones on their last 10 digits, the same key as the CRM and the DNC list.

## Tested

- **Unit tests (vitest, 15):**
  - **Addresses and links:**
    - address normalising;
    - signed tokens (forgery, tampering, expiry);
    - STOP / START words (a plain "yes" doesn't resubscribe).
  - **Pre-send check:**
    - unsubscribe vs STOP / bounce;
    - global vs per-channel lists;
    - opt-out and required opt-in.
  - **The card's automated test:** *a campaign never sends to suppressed contacts*. `sendBroadcast` with unsubscribed, complained, globally suppressed and opted-out recipients sends only to the allowed ones.
  - **Email content and domains:**
    - RFC 8058 headers and footer;
    - DNS record building and checks;
    - warm-up schedule;
    - Svix signature.
- **End to end over HTTP (44 / 44)**, against a fake Resend and DNS overrides:
  - **Domain setup:**
    - wizard records;
    - one domain per workspace;
    - all records missing → provider verified but no DMARC (not ready) → verified;
    - sending from the domain;
    - one-click headers and links;
    - warm-up counters.
  - **Unsubscribe and preferences:**
    - a one-click POST unsubscribes and the next send is blocked immediately;
    - transactional email is still allowed;
    - the preference centre (masked address, resubscribe, forged link refused).
  - **Bounces and complaints:**
    - hard-bounce and complaint webhooks suppress the address;
    - a soft bounce doesn't;
    - a bad signature is rejected.
  - **Suppression lists:**
    - a global list blocks every channel;
    - bounces can't be removed by staff;
    - import and export;
    - lists are separate per workspace.
  - **SMS STOP / START:**
    - STOP suppresses SMS only;
    - a plain "yes" is ignored;
    - START lifts it.
  - **Consent:**
    - consent recording;
    - the history;
    - CSV proof export;
    - required opt-in.
- **Service checks (12 / 12):**
  - **Automations:**
    - a marketing email goes on the bulk stream with one-click unsubscribe;
    - an unsubscribed contact is skipped, while a transactional step still reaches them;
    - SMS STOP blocks the SMS step but not WhatsApp.
  - **WhatsApp:** STOP and START, on that channel only.
  - **Double opt-in:** the confirmation link, an expired link, and one "confirmed" event.
- **Browser (14 / 14):**
  - **Email Sending wizard:** missing → verified, warm-up panel, test send.
  - **Preference centre (signed out):** the unsubscribe link, then resubscribe.
  - **Unsubscribes & Consent:** suppression lists (add, export) and consent settings.
  - **Contact page:** consent history, record and export.

## Not in this card

| Feature | Card |
|---|---|
| Campaign builder | CMP-03 |
| Sequences | CMP-04 |
| Inbound reply handling | CMP-05 |
| Open / click tracking on the tracking domain, campaign analytics | CMP-06 |
| Plan-based caps, auto-pause on high bounce / complaint rates | CMP-07 |
| Template designer | CMP-08 |
| Inbound SMS into the inbox (only STOP / START is handled here) | CMP-05 |

**Needs real accounts:**
- **Bulk sending:** the real provider account (Resend) and a real domain for the end-to-end demo on staging.
- **SMS STOP:** each Twilio number's SMS webhook URL must be set.
