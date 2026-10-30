# PLT-05 — Unified contact record: how it works and migration report

**Date:** 30 Oct 2026

## How it works

- `global_contacts`: one record per person per account (name, company, tags, custom fields, consent per channel, owner).
- `global_contact_identities`: the person's phones and emails. A phone (matched on its last 10 digits, like the CRM) or an email (lowercase) belongs to **one** contact per account. That is the matching rule.
- `global_contact_merges`: the audit record for every manual merge: who merged, why, a snapshot of the merged contact, and what moved.
- Existing tables keep their data. They gain one column, `global_contact_id`: `contacts` (a campaign's contact rows, which now act as the link from campaign to person), `leads`, `chat_leads`, `appointments`, `form_submissions`, `calls`, `twilio_openai_calls`, `plivo_calls`, `sip_calls`, and `messaging_conversations` (Messaging plugin).
- Linking happens in the database (triggers in `migrations/0002`, `0003`), so every insert path is covered: app, plugins, API, MCP.
- If a row's phone belongs to one person and its email to another, it goes to the phone's person, and the two can be merged on the contact page.

| Where | What |
|---|---|
| Contacts → **People** (default) | One row per person, search by name, company or any phone or email format |
| `/app/contacts/:id` | Phones and emails, tags, consent, campaigns, timeline across all channels, Merge, merge history |
| Contacts → Campaign contacts | The previous per-campaign list, unchanged |
| Public chat page | The lead form has an optional phone field and saves the chat session, so a website chat and a later call land on one person |
| API | `/api/global-contacts` (list, get, timeline, edit, identities, merge, merges, duplicates). Contacts, leads, calls and appointments return `globalContactId` |
| MCP | New `find_contacts` and `get_contact` (with timeline). `list_leads`, `list_calls` and `list_appointments` return `globalContactId` |

## Migration report (production data)

Rehearsed on staging built from the production backups (19 Oct) with the full chain: PaiChat merge → baseline adoption → `0001` → `0002` → `0003`.

| Table | Rows before | Rows after | Linked to a person |
|---|---:|---:|---|
| contacts (campaign) | 2 | 2 | 2 / 2 |
| leads (CRM) | 1 | 1 | 1 / 1 |
| chat_leads | 0 | 0 | — |
| appointments | 2 | 2 | 2 / 2 |
| calls | 5 | 5 | 3 / 5 (the other 2 have no number recorded) |
| twilio_openai_calls | 4 | 4 | 4 / 4 |
| global_contacts (new) | — | 5 | |
| global_contact_identities (new) | — | 8 | |
| Every other table | unchanged | unchanged | |

- **No data lost or changed:** a fingerprint of every column of every row in these tables, except the new link, is identical before and after.
- Real data matched across formats: one person's campaign number `923281668476`, appointment number `03281668476` and email ended up as one person.
- The migration checks itself: if any existing contact, lead, chat lead or appointment with a usable phone, email or name were left unlinked, it rolls back.

## Tests

| | Result |
|---|---|
| Database behaviour: matching across formats, accounts isolated, merge rules, consent "opted out" wins | 16 / 16 |
| 20 pairs of simultaneous inserts of the same new number → one person each | ✅ |
| End to end through the app: CSV upload, public chat lead, timeline, merge and audit, API, MCP with an API key, isolation, account deletion | 29 / 29 |
| Browser: People view, contact page, tags, consent, merge from the UI, chat lead form | 12 / 12 |
| Empty database (fresh install) incl. Messaging plugin created afterwards | ✅ |
| Schema and migrations in sync, type check, unit tests | ✅ / 0 errors / 74 / 74 |

Found and fixed during testing: deleting an account failed. Clearing the link on deleted contacts re-triggered linking, which tried to create a contact for the account being deleted. Fixed in `0003`: a link that is cleared stays cleared.
