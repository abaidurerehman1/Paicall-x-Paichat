# PRO-01 — Prospecting: approved data sources and compliance policy

**Status: DRAFT for approval.** This needs approval from the business owner and the legal advisor. It is a starting point based on each source's published terms, checked on 2 November 2026. It is not legal advice.

Sign-off is recorded in the product under **Admin → Prospecting → Source matrix sign-off**. Any later change to the matrix makes the sign-off stale.

## 1. Source matrix

Statuses:
- **Allowed**: offered in the product, within its conditions.
- **Under review**: not offered until a contract or approval is in place.
- **Not allowed**: never offered; its domains are blocked.

| Source | Type | Status | How we may use it | Storage | Rate limit | Terms |
|---|---|---|---|---|---|---|
| **Your own lists** (CSV / CRM export) | Customer's own data | **Allowed** | Upload of data the workspace already holds lawfully. The workspace is responsible for its lawful basis. | Kept | — | — |
| **Google Maps Platform, Places API** | Official API | **Allowed** | API only, with the platform key. No scraping of Maps or Search. Show Google attribution. Don't combine with a non-Google map. | Only `place_id` is kept. Lat/lng kept up to 30 days. Other details (name, phone, website) are fetched live, never stored. | 100 per minute, 20,000 per day | [Service Specific Terms](https://cloud.google.com/maps-platform/terms/maps-service-terms) |
| **Companies House API** (UK) | Public registry | **Allowed** | Official API. Officer names are personal data: legitimate interest, B2B only, minimal data. | Kept | 120 per minute (official limit: 600 per 5 minutes) | [Developer guidelines](https://developer.company-information.service.gov.uk/developer-guidelines) |
| **Yelp Fusion API** | Official API | Under review | Commercial use needs a Yelp Fusion Enterprise agreement. Free keys are for evaluation only. | Cache 24 hours at most. `yelp_id` kept. | 10 per minute, 500 per day | [Yelp Fusion FAQ](https://docs.developer.yelp.com/docs/fusion-faq) |
| **Licensed B2B data partners** (Apollo, ZoomInfo, Lusha, People Data Labs, …) | Data partner | Under review | Allowed once a contract and DPA confirm the partner's lawful basis, opt-out handling and permitted uses per country. One row per partner. | Per contract | Per contract | — |
| **Public company websites** (AI web research, PRO-05) | Web research | Under review | Company's own public site only. robots.txt is checked before every page. Business contact details only; no personal social profiles. | Kept | 30 per minute, 5,000 per day | — |
| **LinkedIn** | Social network | **Not allowed** | User Agreement §8.2 bars crawlers, bots and scraping, public profiles included. *LinkedIn v. hiQ* ended in a permanent injunction against hiQ. Manual research and typing in details by hand is fine. | — | — | [User Agreement](https://www.linkedin.com/legal/user-agreement) |
| **UAE property portals** (Bayut, Property Finder, dubizzle) | Marketplace | **Not allowed** | Only with a written partner or data agreement. Agents may use a portal's CRM API for their own listings. The terms pages could not be retrieved on 2 November 2026: legal to confirm. | — | — | — |
| **International property portals** (Zillow, Rightmove, Zoopla) | Marketplace | **Not allowed** | Terms prohibit automated extraction. Use licensed property data instead. | — | — | — |
| **Search engine result pages** (Google, Bing) | Marketplace | **Not allowed** | Automated queries are against their terms. Use official APIs instead. | — | — | — |
| **Facebook, Instagram, X** | Social network | **Not allowed** | Their terms prohibit automated collection. | — | — | — |

### Target sources per industry

| Industry | Use | Don't use |
|---|---|---|
| **Real estate** | Own lists; Places API (agencies, developers as businesses); Companies House (UK firms) | Property portals, unless under a data agreement |
| **Hospitality / holiday homes** | Own lists; Places API; Yelp (once agreed) | Booking platforms' websites |
| **Professional services / B2B** | Own lists; Companies House; licensed data partners (once contracted); company websites (once approved) | LinkedIn scraping |
| **Healthcare, clinics** | Own lists; Places API (practices as businesses) | Any patient data; individual practitioners' personal details beyond professional listings |

### Blocked domains

These domains are blocked in the product. A source's own official domains are allowed (e.g. `googleapis.com` for the Places API).

`linkedin.com`, `facebook.com`, `instagram.com`, `x.com`, `twitter.com`, `bayut.com`, `propertyfinder.ae`, `dubizzle.com`, `zillow.com`, `rightmove.co.uk`, `zoopla.co.uk`, `yelp.com` (website), `google.com` (search / maps pages), `bing.com`.

## 2. Privacy rules for personal contact data

**Lawful basis**
- **B2B prospecting:** in the EU and UK the basis is legitimate interest (GDPR Art. 6(1)(f)). It needs a documented balancing test per campaign type.
- **Consumers:** prospecting of private individuals needs consent.

**Rules per law**

| Law | What it means for us |
|---|---|
| **GDPR (EU) / UK GDPR** | **Telling people:** they must be told within a month of collection, at the latest at first contact (Art. 14). Tell them where the data came from and how to opt out. **Objections:** an objection to direct marketing must always be honoured (Art. 21), which is our permanent opt-out list. **Keep data to a minimum:** collect only what the outreach needs. |
| **UK PECR** | **Email:** marketing email to corporate addresses is allowed with an opt-out. Sole traders and partnerships need consent. **Calls:** screen against TPS / CTPS (see CAL-01). |
| **UAE PDPL** (Federal Decree-Law 45/2021) | **Consent:** the prevailing reading is that direct marketing needs prior consent. **Objection:** people have an explicit right to object to direct marketing and stop it. **Not yet in force in full:** the executive regulations, which set penalties and procedures, had not been issued in any traceable form as of 2 November 2026. Plan for consent-first and re-check with the legal advisor. |
| **US** | **Email:** CAN-SPAM (opt-out within 10 business days, a physical address). **Calls and texts:** TCPA and state laws (see CAL-02). |

**Retention**
- Prospect data that is never turned into a customer relationship should not be kept for more than 12 months; the legal advisor to confirm.
- Fields from a source with a storage limit are deleted automatically when it ends (e.g. Places lat/lng after 30 days, Yelp content after 24 hours).

## 3. How the product enforces this

| Rule | Where |
|---|---|
| **Only allowed sources are offered** | `GET /api/prospecting/sources` returns status `allowed` only. Every capture goes through `assertSourceUse()`, which refuses sources that are under review or not allowed. |
| **Blocked domains** | `assertSourceUse()` refuses source URLs on a blocked domain or its subdomains. Admins edit the list in Admin → Prospecting. |
| **robots.txt** | Web-research sources check robots.txt before each page. Disallowed pages are refused, and an unreadable robots.txt counts as "disallowed". |
| **Per-source rate limits** | `takeSourceQuota()` / `withSourceQuota()` count calls per minute and per day across all accounts. A call over the limit is refused with a retry time. |
| **Source and capture date on every data point** | `prospects` has source, source URL, record id and capture date, all required. Each value is a `prospect_data_points` row with its own source, URL, capture date and expiry. There is no other way to store prospect data (`captureProspect()`). |
| **Storage limits per source** | Fields a source doesn't let us keep are dropped at capture. Others get an expiry, and an hourly job deletes expired values. |
| **Opt-out, honoured forever** | `prospect_suppressions` keeps only a SHA-256 hash and a masked hint, never the raw value. Adding an opt-out deletes every prospect record holding that email, phone, domain or LinkedIn URL. Later captures of it are refused. An opt-out cannot be deleted. |
| **Who can opt someone out** | Opt-outs come from three places: the workspace's own list, the admin's platform-wide list, and the public page `/prospecting/opt-out`, which applies to every workspace. |
| **Matrix sign-off** | The business owner and the legal advisor sign off a version (a fingerprint of the matrix and blocked domains). Any change makes the sign-off stale until they approve again. |

**Code**
- `server/prospecting/`: `policy.ts`, `records.ts`, `suppression.ts`, `identity.ts`, `routes.ts`.

**Database**
- Migrations `0020`–`0022`.

**Screens**
- **App → CRM → Prospecting:** approved sources, prospects (with each value's source and date), opt-outs.
- **Admin → Prospecting:** sign-off, source matrix, blocked domains, platform opt-outs.

## 4. Sign-off

| Role | Name | Date | Matrix version |
|---|---|---|---|
| Business owner | | | |
| Legal advisor | | | |

(Recorded in the product; this table is for the written copy.)

## 5. Tested

- **Unit tests (vitest, 8):**
  - identifiers: normalising, hashing, masking;
  - blocked-domain matching;
  - field storage limits;
  - robots.txt: agent groups, longest match, wildcards, `$`.
- **API end to end (32 / 32):**
  - **Sources:**
    - workspaces only see allowed sources, with their conditions;
    - admins see the whole matrix.
  - **Provenance:** an own-list import stores the source, file and capture date on the record and on every value.
  - **Opt-outs:**
    - an opt-out deletes existing data and blocks re-adding, including other email formats and company-domain opt-outs;
    - only a hash is stored;
    - opt-outs can't be deleted;
    - public opt-outs apply in every workspace.
  - **Sign-off:** both roles sign off, and any matrix change makes the sign-off stale.
  - **Admin:** status edits, blocked domains.
- **Service checks (23 / 23):**
  - **Google Places:** only `place_id` and lat/lng are stored, and lat/lng expire after 30 days.
  - **Blocking:**
    - not-allowed, under-review and unknown sources are refused;
    - blocked domains and their subdomains are refused, but a source's own official API domain is allowed;
    - robots.txt is applied, and an unreadable file blocks.
  - **Limits and storage:**
    - per-minute and per-day rate limits, and a refused call uses nothing;
    - expired values are purged;
    - re-capture adds to the record instead of duplicating it;
    - stored times are UTC, whatever the server's time zone.
- **Browser (13 / 13):**
  - **Workspace:**
    - the public opt-out page;
    - only allowed sources shown;
    - each value's source and date;
    - an opt-out removes the record.
  - **Admin:** sign-off, which goes stale on change; blocking a domain; the platform opt-out list.

## 6. Not in this card

- **Connectors** to the allowed sources: PRO-04.
- **The web-research agent:** PRO-05, which uses `assertSourceUse` with robots.txt.
- **Prospect search and review screens:** PRO-02.
- **Opt-out by reply** to outreach: PRO-07 / CMP-02. They call `suppress()`.
