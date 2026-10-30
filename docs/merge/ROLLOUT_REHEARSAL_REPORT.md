# PLT-02 — Staging rehearsal report: PaiChat → PaiCall rollout

**Date:** 30 Oct 2026 · **Result:** passed, no data lost, rollback verified

## What was rehearsed

Staging was built from the production backups (`original-backups-20261019.zip`) in separate databases, so no live system was touched:

| Staging database | Restored from | Contents |
|---|---|---|
| `stg_paicall` | `paicall/database/agentlabs.sql` (PaiCall production, before the merge) | 91 tables, 10 users |
| `stg_chetti` | the `chetti` database inside `paichat-all-databases.sql` (PaiChat production) | 16 tables, 8 users |

Steps, in the same order as the production runbook ([ROLLBACK_PLAN.md](ROLLBACK_PLAN.md)):

1. pgvector checked: available (staging 0.8.7, merged server 0.6.0).
2. Row counts of every table recorded **before**.
3. Full backup of PaiCall (`pg_dump -Fc`, 353 KB), checked readable with `pg_restore -l`. This is the rollback point.
4. `migrations-merge/0001` → `0002` → `0003` applied.
5. `scripts/migrate-paichat-data.ts --dry-run`: every check passed, **nothing saved** (0 chatbots afterwards).
6. The same script for real: committed.
7. The script again: **0 rows inserted** (safe to re-run).
8. Row counts of every table recorded **after**.
9. **Rollback**: database dropped and restored from the step 3 backup.
10. Roll forward again from the restored state: identical result.

`npm run db:push` was not used at any point.

## Row counts per table

### PaiChat (source) → merged PaiCall

| PaiChat table | Rows | Merged table | Rows after | |
|---|---:|---|---:|---|
| users | 8 | users | 4 linked + 4 new | ✅ |
| chatbots | 3 | chat_chatbots | 3 | ✅ |
| chatbot_settings | 3 | chat_chatbot_settings | 3 | ✅ |
| knowledge_base | 5 | chat_knowledge_base | 5 | ✅ |
| chatbot_knowledge | 2 | chat_chatbot_knowledge | 2 | ✅ |
| knowledge_chunks | 131 (all with embeddings) | chat_knowledge_chunks | 131 (all with embeddings) | ✅ |
| chatbot_products | 0 | chat_chatbot_products | 0 | ✅ |
| messages | 126 | chat_messages | 126 | ✅ |
| leads | 0 | chat_leads | 0 | ✅ |
| usage | 10 | chat_usage | 10 | ✅ |
| api_keys | 1 | chat_api_keys | 1 | ✅ |
| feedback_submissions | 3 | user_feedback | 3 | ✅ |
| user_roles | 8 (all "user") | users.role | "user" (an admin role would become "admin") | ✅ |
| email_verifications | 3 | — | not copied (short-lived codes) | by design |
| password_resets | 2 | — | not copied (short-lived codes) | by design |
| webhook_events | 0 | — | not copied (empty) | by design |

### PaiCall tables

| | Before | After |
|---|---:|---:|
| users | 10 | 14 (10 PaiCall + 4 new from PaiChat) |
| user_feedback | 0 | 3 |
| The other 89 existing tables | unchanged | unchanged (row for row) |
| New chat tables | — | 11 (`chat_*`, incl. 3 that are empty, as in PaiChat) |
| Total tables | 91 | 102 |

## Checks on the migrated data

| Check | Result |
|---|---|
| Chatbot IDs identical to PaiChat (widget embeds, `/chatbot/:id` links) | ✅ 3 / 3 |
| API key IDs and key hashes identical (old keys on `/v1/chat`) | ✅ 1 / 1 |
| Every PaiChat password still valid on the merged account | ✅ 8 / 8 |
| Users with both accounts keep both passwords (`legacy_chat_password`) | ✅ 4 / 4 |
| Knowledge embeddings copied | ✅ 131 / 131 |
| Dry run leaves the database unchanged | ✅ |
| Second run inserts nothing | ✅ |

## Rollback test

| Check after restoring the pre-rollout backup | Result |
|---|---|
| Row count of every one of the 91 tables equals the "before" count | ✅ |
| `chat_*` tables present | 0 ✅ |
| `users.legacy_chat_password` column present | no ✅ |
| Rollout run again from the restored state gives identical counts | ✅ |

## Merged server compared with the rehearsal

Every migrated table on the server matches the rehearsal row for row (users 14, chatbots 3, knowledge 5 / 131 chunks, API keys 1, usage 10, feedback 3).

The only differences are rows created on the server **after** the migration, by the project owner's own testing (no customer data): 2 chat messages (28 Oct), 1 agent, 1 agent version and 1 flow (29 Oct), and 2 login sessions.

### Live checks on the merged server (30 Oct, read-only, no messages sent)

| Check | Result |
|---|---|
| `/widget.js` and `/widget-chat.html` served | ✅ 200 |
| Each of the 3 migrated bots: `/api/chatbots/:id` and the public `/chatbot/:id` page | ✅ 3 / 3 |
| Cross-site access for widgets (CORS preflight from another website) | ✅ allowed |
| A "customer website" using PaiChat's **script embed** snippet, pointed at the merged server: chat window opens with the bot and its greeting | ✅ |
| The same with PaiChat's **iframe embed** snippet | ✅ |
| `/api/v1/chat` with a fake key / no key | ✅ 401 (rejected) |

Customer websites embed the address `paichat.pro`. Their widgets switch to the merged server automatically when that domain points to it, as long as the merged server serves `paichat.pro` over HTTPS.

## Still to do before production

- **Fresh data at cutover.** This rehearsal and the merged server use data up to the 19 Oct backups. At cutover, staging must be rebuilt from fresh production dumps taken during the maintenance window (see the runbook). The data script only adds missing rows. It does not update rows that changed since (for example, an edited chatbot), so re-running it on top of old data is not enough.
- **End-to-end check with a real account on the server:** a PaiChat login with its old password, an old API key on `/v1/chat`, and a widget embedded on a real website. The widget check needs the server on an HTTPS domain, because browsers block an `http://` widget on an `https://` website.
- **Domain, DNS and user email** for the cutover.
