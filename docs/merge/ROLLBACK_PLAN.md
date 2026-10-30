# PLT-02 — Production cutover and rollback plan

How PaiChat users move to the merged platform, and how to go back safely at any step.
Rehearsed on staging on 30 Oct 2026: see [ROLLOUT_REHEARSAL_REPORT.md](ROLLOUT_REHEARSAL_REPORT.md).

## The idea in one paragraph

The old PaiChat (and the old PaiCall, if it is still live) are **never changed**. During a short maintenance window we take fresh copies of their databases, build a **new** merged database from those copies, switch the merged app to it, and then point the PaiChat domain at the merged server. Going back means pointing the domain back and reopening the old systems, which were only paused. The only data that can be lost on rollback is what users created on the new system after the switch. Step R3 saves that first.

| | Where |
|---|---|
| Merged app | merged server (address in the local deploy notes, not in git), systemd service `paicall-merged`, folder `~/paicall-merged` |
| Merged database | `paicall_merged` (PostgreSQL 16 + pgvector) on the same server |
| Old PaiChat | `paichat.pro`, database `chetti` |
| Old PaiCall | database `agentlabs` |

**Never run `npm run db:push`** at any step. It would drop `sip_phone_numbers.trunk_id`. Only the SQL files in `migrations-merge/` are used.

## Before the window (1–2 days ahead)

- [ ] The merged server has a domain with HTTPS. Without it, customer widgets on `https://` websites cannot load, and the cookie setting `COOKIE_SECURE=false` must be removed once HTTPS is on.
- [ ] DNS TTL of `paichat.pro` lowered to 300 seconds, so both the switch and a rollback take effect within minutes.
- [ ] The staging rehearsal passes on the latest code (`ROLLOUT_REHEARSAL_REPORT.md`).
- [ ] The email to PaiChat users is approved: date and time of the window, "log in at the same address with the same password", and support contact.
- [ ] A go/no-go owner and a rollback deadline are agreed. Recommended: decide within 2 hours of the switch.
- [ ] Disk space on the merged server for two extra database copies (each is a few MB today).

## Cutover steps

Times are a guide. The data is small, so steps 1–6 take about 20 minutes.

### 1. Pause writes on the old systems
Put the old PaiChat (and the old PaiCall, if live) into maintenance mode, or stop their app processes. Leave their databases running. From now on nothing new is written there.

### 2. Fresh production dumps
On the old database server:
```bash
pg_dump -Fc -d chetti    -f chetti-cutover.dump
pg_dump -Fc -d agentlabs -f agentlabs-cutover.dump     # old PaiCall
```
Copy both to the merged server and keep a second copy off the server.

### 3. Back up the current merged database (rollback point R0)
```bash
sudo -u postgres pg_dump -Fc -d paicall_merged -f ~/backups/paicall_merged-before-cutover.dump
sudo -u postgres pg_restore -l ~/backups/paicall_merged-before-cutover.dump > /dev/null && echo backup OK
```

### 4. Build the new merged database next to the current one
```bash
sudo -u postgres createdb -O paicall_merged paicall_merged_new
sudo -u postgres psql -d paicall_merged_new -c "CREATE EXTENSION IF NOT EXISTS vector"
sudo -u postgres pg_restore -d paicall_merged_new --no-owner --role=paicall_merged agentlabs-cutover.dump
sudo -u postgres createdb chetti_cutover && sudo -u postgres pg_restore -d chetti_cutover --no-owner chetti-cutover.dump

cd ~/paicall-merged
for f in migrations-merge/0001_*.sql migrations-merge/0002_*.sql migrations-merge/0003_*.sql; do
  psql "$NEW_DB_URL" -v ON_ERROR_STOP=1 -f "$f"
done
SOURCE_DATABASE_URL="$CHETTI_CUTOVER_URL" DATABASE_URL="$NEW_DB_URL" npx tsx scripts/migrate-paichat-data.ts --dry-run
SOURCE_DATABASE_URL="$CHETTI_CUTOVER_URL" DATABASE_URL="$NEW_DB_URL" npx tsx scripts/migrate-paichat-data.ts
```
The script runs in one transaction and only commits when every row count, embedding and password matches. **If it prints anything other than `verification: all row counts, embeddings and passwords match` / `COMMITTED`, stop here and go to R1.**

Record the row counts of every table (the same query as in the rehearsal) and attach them to the card.

### 5. Switch the app to the new database
```bash
sudo systemctl stop paicall-merged
sudo -u postgres psql -c "ALTER DATABASE paicall_merged RENAME TO paicall_merged_precutover"
sudo -u postgres psql -c "ALTER DATABASE paicall_merged_new RENAME TO paicall_merged"
sudo systemctl start paicall-merged
journalctl -u paicall-merged -n 50 --no-pager      # look for "serving on port"
```

### 6. Smoke test before DNS
On the merged server's own address:
- [ ] Log in as a PaiChat user with their **old PaiChat password**. Someone who has both accounts can use either password.
- [ ] Their chatbots, knowledge and conversations are there.
- [ ] `/chatbot/<id>` of an existing bot opens and answers.
- [ ] An existing API key (starts with `cbai_`) works: `curl -X POST https://<merged-domain>/api/v1/chat -H "X-API-Key: <key>" -H "Content-Type: application/json" -d '{"chatbot_id":"<id>","message":"hi"}'`
- [ ] A PaiCall user logs in, and agents, calls and billing look normal.

### 7. Point the domain
Change the DNS of `paichat.pro` to the merged server (or add a 301 redirect from the old server to the new domain). Once DNS has switched:
- [ ] An existing widget embedded on a customer website loads and answers.
- [ ] Send the user email.

### 8. Close
Keep the old systems paused, not deleted, for at least 14 days. Keep `paicall_merged_precutover` and all dumps for at least 30 days.

## Rollback

Choose the first row that matches the situation.

| Situation | Do |
|---|---|
| Step 4 fails (before the switch) | **R1** |
| Problems after step 5, before DNS changed | **R2** |
| Problems after DNS changed | **R3**, then **R2** |
| The merged database itself is damaged | **R4** |

**R1 — Abort before the switch.** Nothing has changed for users.
```bash
sudo -u postgres dropdb paicall_merged_new; sudo -u postgres dropdb chetti_cutover
```
Take the old systems out of maintenance. Fix the cause using the logs, re-run the staging rehearsal, and plan a new window.

**R2 — Switch the app back.**
```bash
sudo systemctl stop paicall-merged
sudo -u postgres psql -c "ALTER DATABASE paicall_merged RENAME TO paicall_merged_failed"
sudo -u postgres psql -c "ALTER DATABASE paicall_merged_precutover RENAME TO paicall_merged"
sudo systemctl start paicall-merged
```
If DNS was not changed yet, take the old systems out of maintenance. Done.

**R3 — Point the domain back (after DNS changed).**
1. Before switching anything, save what users created on the new system since the switch, so it can be re-entered on the old system:
   ```sql
   -- on paicall_merged, with :t = the time of step 7
   COPY (SELECT * FROM chat_messages WHERE created_at > :'t') TO STDOUT WITH CSV HEADER;
   COPY (SELECT * FROM chat_leads    WHERE created_at > :'t') TO STDOUT WITH CSV HEADER;
   COPY (SELECT id, email, created_at FROM users WHERE created_at > :'t') TO STDOUT WITH CSV HEADER;
   ```
2. Change the DNS of `paichat.pro` back to the old PaiChat server. With TTL 300, this takes effect within minutes.
3. Take the old PaiChat (and old PaiCall) out of maintenance.
4. Do R2 on the merged server so it is back to its pre-cutover state.
5. Tell users. Re-enter any saved data by hand if needed. Today's volumes are small.

**R4 — Restore the merged database from a dump.**
```bash
sudo systemctl stop paicall-merged
sudo -u postgres dropdb paicall_merged
sudo -u postgres createdb -O paicall_merged paicall_merged
sudo -u postgres pg_restore -d paicall_merged --no-owner --role=paicall_merged ~/backups/paicall_merged-before-cutover.dump
sudo systemctl start paicall-merged
```

## What has been tested

| Part | Tested | Result |
|---|---|---|
| Fresh build: restore, migrations 0001–0003, dry run, real run, re-run | staging, 30 Oct | ✅ |
| Restore of the pre-rollout backup (R2/R4): every table back to its exact row count, chat tables and new columns gone | staging, 30 Oct | ✅ |
| Rollout again after a rollback | staging, 30 Oct | ✅ |
| DNS switch and switch back (R3) | **not yet**: needs the domain | — |
| Smoke test on the server with a real PaiChat account, old API key and live widget | **not yet**: needs the domain and an account owner's login | — |
