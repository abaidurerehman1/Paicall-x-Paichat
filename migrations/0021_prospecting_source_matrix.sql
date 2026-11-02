-- PRO-01: the first version of the prospecting source matrix and the blocked-domain list.
-- Terms were checked on 2026-11-02 (see docs/PRO-01_PROSPECTING_SOURCE_POLICY.md). This is a
-- DRAFT for the business owner and the legal advisor to approve in Admin → Prospecting; it is
-- not legal advice. Only sources with status 'allowed' are offered in the product.
-- ON CONFLICT DO NOTHING: admins' later edits are never overwritten by a re-run.

INSERT INTO prospect_sources
  (key, name, category, status, access_method, industries, regions, domains, terms_url, terms_checked_at, robots_note, conditions, field_retention, rate_per_minute, rate_per_day, personal_data, notes)
VALUES
  ('user_import', 'Your own lists (CSV / CRM export)', 'user_export', 'allowed',
   'Upload of a list the workspace already holds lawfully (own CRM, event sign-ups, customers).',
   '{}', '{}', '{}', NULL, '2026-11-02', 'Not applicable (no crawling).',
   'The workspace confirms it collected the data lawfully and may use it for outreach (consent or legitimate interest), and records where each list came from.',
   '{"*": null}', NULL, NULL, true,
   'Source and capture date are the file name and upload time.'),

  ('google_places', 'Google Maps Platform – Places API', 'official_api', 'allowed',
   'Official Places API with the platform''s API key. No scraping of Google Maps or Google Search.',
   '{}', '{}', '{google.com,googleapis.com}',
   'https://cloud.google.com/maps-platform/terms/maps-service-terms', '2026-11-02',
   'Use the API only; robots.txt and the Google Terms forbid automated access to maps.google.com.',
   'Only the place ID may be stored. Latitude / longitude may be cached for up to 30 days. Other place details (name, phone, website, address) must be fetched live when needed and not stored. Show Google attribution; do not use Places content with a non-Google map.',
   '{"*": 0, "place_id": null, "lat": 30, "lng": 30}', 100, 20000, false,
   'Business listings only. A strict reading of the Service Specific Terms allows no caching beyond place_id; the legal advisor should confirm.'),

  ('companies_house', 'Companies House API (UK company register)', 'public_registry', 'allowed',
   'Official REST API with a free API key.',
   '{}', '{GB}', '{company-information.service.gov.uk,find-and-update.company-information.service.gov.uk}',
   'https://developer.company-information.service.gov.uk/developer-guidelines', '2026-11-02',
   'Use the API, not the website.',
   'Max 600 requests per 5 minutes (HTTP 429 above). Officer names are personal data: process under legitimate interest for B2B only, and keep the data minimal.',
   '{"*": null}', 120, NULL, true,
   'Confirm the re-use licence (Open Government Licence) with the legal advisor.'),

  ('yelp_fusion', 'Yelp Fusion API', 'official_api', 'under_review',
   'Yelp Fusion API (commercial use needs a Yelp Fusion Enterprise agreement).',
   '{}', '{US,CA,GB}', '{yelp.com,api.yelp.com}',
   'https://docs.developer.yelp.com/docs/fusion-faq', '2026-11-02',
   'Scraping yelp.com is not permitted; API only.',
   'Free keys are for evaluation only. Content may be cached for 24 hours at most; display requirements apply.',
   '{"*": 1, "yelp_id": null}', 10, 500, false,
   'Offer only after a commercial agreement with Yelp is signed.'),

  ('licensed_data_partner', 'Licensed B2B data partner (e.g. Apollo, ZoomInfo, Lusha, People Data Labs)', 'data_partner', 'under_review',
   'The partner''s API under a signed contract and data processing agreement.',
   '{}', '{}', '{}', NULL, '2026-11-02', 'Not applicable (licensed feed).',
   'Allowed once a contract and DPA confirm the partner''s lawful basis, opt-out handling and permitted uses in each target country.',
   '{"*": null}', NULL, NULL, true,
   'Add one row per partner when contracted.'),

  ('company_websites', 'Public company websites (AI web research)', 'web_research', 'under_review',
   'Reading a company''s own public website, respecting robots.txt and the blocked-domain list.',
   '{}', '{}', '{}', NULL, '2026-11-02',
   'robots.txt is checked before every page; pages it disallows are not read.',
   'Business contact details only (generic or role addresses, switchboard numbers). No personal social profiles. Low request rate per site.',
   '{"*": null}', 30, 5000, true,
   'Built in PRO-05; to be approved before it is offered.'),

  ('linkedin', 'LinkedIn', 'marketplace', 'not_allowed',
   'None. Scraping, bots and browser extensions are prohibited (User Agreement §8.2), public profiles included.',
   '{}', '{}', '{linkedin.com}', 'https://www.linkedin.com/legal/user-agreement', '2026-11-02',
   'Automated access prohibited.',
   'Not allowed. Users may research manually on LinkedIn and enter what they need by hand.',
   '{"*": 0}', NULL, NULL, true,
   'LinkedIn v. hiQ ended with a permanent injunction against hiQ.'),

  ('property_portals_uae', 'UAE property portals (Bayut, Property Finder, dubizzle)', 'marketplace', 'not_allowed',
   'None without a written partner / API agreement. Agents may use the portal''s CRM API for their own listings only.',
   '{real_estate}', '{AE}', '{bayut.com,propertyfinder.ae,dubizzle.com}', NULL, '2026-11-02',
   'Not crawled.',
   'Not allowed. Terms pages could not be retrieved on 2026-11-02; confirm with the legal advisor. Change to allowed only with a signed data agreement.',
   '{"*": 0}', NULL, NULL, true, NULL),

  ('property_portals_intl', 'International property portals (Zillow, Rightmove, Zoopla)', 'marketplace', 'not_allowed',
   'None without a data licence.',
   '{real_estate}', '{US,GB}', '{zillow.com,rightmove.co.uk,zoopla.co.uk}', NULL, '2026-11-02',
   'Not crawled.',
   'Not allowed: their terms prohibit automated extraction. Use licensed property data instead.',
   '{"*": 0}', NULL, NULL, true, NULL),

  ('search_engines', 'Search engine result pages (Google, Bing)', 'marketplace', 'not_allowed',
   'None. Automated queries to search engines are against their terms.',
   '{}', '{}', '{google.com,bing.com}', NULL, '2026-11-02',
   'Disallowed by robots.txt and terms.',
   'Not allowed. Use official APIs (Places) or licensed data.',
   '{"*": 0}', NULL, NULL, true, NULL),

  ('social_networks', 'Facebook, Instagram, X', 'marketplace', 'not_allowed',
   'None. Their terms prohibit automated collection.',
   '{}', '{}', '{facebook.com,instagram.com,x.com,twitter.com}', NULL, '2026-11-02',
   'Automated access prohibited.',
   'Not allowed.',
   '{"*": 0}', NULL, NULL, true, NULL)
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
INSERT INTO prospect_blocked_domains (domain, reason) VALUES
  ('linkedin.com', 'LinkedIn User Agreement §8.2 prohibits scraping and automated collection'),
  ('facebook.com', 'Meta terms prohibit automated collection'),
  ('instagram.com', 'Meta terms prohibit automated collection'),
  ('x.com', 'X terms prohibit scraping without consent'),
  ('twitter.com', 'X terms prohibit scraping without consent'),
  ('bayut.com', 'Property portal: no data agreement'),
  ('propertyfinder.ae', 'Property portal: no data agreement'),
  ('dubizzle.com', 'Classifieds portal: no data agreement'),
  ('zillow.com', 'Property portal: terms prohibit automated extraction'),
  ('rightmove.co.uk', 'Property portal: terms prohibit automated extraction'),
  ('zoopla.co.uk', 'Property portal: terms prohibit automated extraction'),
  ('yelp.com', 'Website scraping not permitted (use the Yelp Fusion API under agreement)'),
  ('google.com', 'Search and Maps pages: automated access not permitted (use the Places API)'),
  ('bing.com', 'Search pages: automated access not permitted')
ON CONFLICT (domain) DO NOTHING;
