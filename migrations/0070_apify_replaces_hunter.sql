-- PRO-04: Apify replaces Hunter as the B2B data provider (server/prospecting/connectors/apify.ts).
-- Apify starts "under review", like every new data partner: an admin allows it in Admin → Prospecting. The token comes
-- from APIFY_API_TOKEN (or is pasted there).
INSERT INTO prospect_sources
  (key, name, category, status, access_method, industries, regions, domains, terms_url, terms_checked_at, robots_note, conditions,
   field_retention, rate_per_minute, rate_per_day, personal_data, notes, credits_per_call, credits_per_result, cost_per_call_usd)
VALUES
  ('apify', 'Apify (business finder)', 'data_partner', 'under_review',
   'Apify API with the platform''s token: the Google Maps Scraper finds businesses by category and area, with the emails on their websites; the Contact Details Scraper (Find emails) reads a company''s own website.',
   '{}', '{}', '{apify.com,api.apify.com,google.com}', 'https://docs.apify.com/legal/general-terms-and-conditions', '2026-11-25',
   'Runs on Apify: public business listings and the companies'' own websites only.',
   'Business contact details only. Allow it once the lawful basis for outreach (legitimate interest) is recorded and the terms of the listings and websites used have been checked.',
   '{"*": null}', 60, 2000, true,
   'Apify bills per place or page found (about $0.004-0.01 each); each run is capped in time and cost. Following a run and reading its results is free.',
   1, 0.1, 0.01)
ON CONFLICT (key) DO NOTHING;
--> statement-breakpoint
-- Hunter is no longer used. Its row stays only as the source of the prospects already found with it (their data points
-- keep pointing at it): the app never lists, offers or uses it (server/prospecting/policy.ts RETIRED_SOURCES), and its
-- stored key is removed.
UPDATE prospect_sources
SET status = 'not_allowed', api_key_enc = NULL,
    conditions = 'No longer used: Apify replaced Hunter on 25 Nov 2026. Kept as the source of prospects found with it.',
    updated_at = now()
WHERE key = 'hunter';
