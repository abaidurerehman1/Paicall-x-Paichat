-- PLT-05: link every person-bearing row to one global contact, in the database itself, so
-- every insert path (app, plugins, API, MCP, raw SQL) is covered.
--
-- Matching rule (same as server/services/call-matcher.ts): phone = last 10 digits,
-- email = lowercase. One phone / email belongs to one contact per account
-- (uq_global_contact_identities_user_type_key). If a row's phone belongs to contact A and its
-- email to contact B, the row goes to A and the two can be merged by hand (gc_merge).
--
-- Re-runnable: CREATE OR REPLACE, DROP TRIGGER IF EXISTS, backfill only touches rows that are
-- not linked yet. Existing rows are not changed apart from global_contact_id.

-- ── Normalisation ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION gc_phone_key(raw text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN length(d) >= 7 THEN right(d, 10) END
  FROM (SELECT regexp_replace(coalesce(raw, ''), '\D', '', 'g') AS d) x
$$;
--> statement-breakpoint
-- Shown value: E.164 when the number carries a country code, otherwise the digits as entered.
CREATE OR REPLACE FUNCTION gc_phone_value(raw text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN length(d) < 7 THEN NULL
    WHEN btrim(coalesce(raw, '')) ~ '^\+' THEN '+' || d
    WHEN d ~ '^00' THEN '+' || substr(d, 3)
    WHEN d ~ '^0' THEN d                 -- national format: country unknown
    WHEN length(d) >= 11 THEN '+' || d   -- country code without "+"
    ELSE d
  END
  FROM (SELECT regexp_replace(coalesce(raw, ''), '\D', '', 'g') AS d) x
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION gc_email_key(raw text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN lower(btrim(coalesce(raw, ''))) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN lower(btrim(raw)) END
$$;
--> statement-breakpoint
-- A merged contact points at the one it was merged into; follow that chain.
CREATE OR REPLACE FUNCTION gc_follow_merge(p_id varchar) RETURNS varchar
LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_id varchar := p_id;
  v_next varchar;
  i int := 0;
BEGIN
  WHILE v_id IS NOT NULL AND i < 20 LOOP
    SELECT merged_into_id INTO v_next FROM global_contacts WHERE id = v_id;
    EXIT WHEN v_next IS NULL;
    v_id := v_next;
    i := i + 1;
  END LOOP;
  RETURN v_id;
END $$;
--> statement-breakpoint
-- ── Attach identities and missing details to a contact ───────────────────────────────
CREATE OR REPLACE FUNCTION gc_attach(p_contact varchar, p_user varchar, p_phone text, p_email text,
                                     p_first text, p_last text, p_name text, p_company text, p_source text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_pkey text := gc_phone_key(p_phone);
  v_ekey text := gc_email_key(p_email);
  v_pval text := gc_phone_value(p_phone);
  v_first text := nullif(btrim(p_first), '');
  v_last text := nullif(btrim(p_last), '');
  v_name text := coalesce(nullif(btrim(p_name), ''), nullif(btrim(concat_ws(' ', v_first, v_last)), ''));
BEGIN
  IF v_pkey IS NOT NULL THEN
    INSERT INTO global_contact_identities (contact_id, user_id, type, value, match_key, is_primary, source)
    VALUES (p_contact, p_user, 'phone', v_pval, v_pkey,
            NOT EXISTS (SELECT 1 FROM global_contact_identities WHERE contact_id = p_contact AND type = 'phone'), p_source)
    ON CONFLICT (user_id, type, match_key) DO UPDATE
      -- learn the international form of a number first seen in national format
      SET value = CASE WHEN EXCLUDED.value LIKE '+%' AND global_contact_identities.value NOT LIKE '+%'
                       THEN EXCLUDED.value ELSE global_contact_identities.value END;
  END IF;
  IF v_ekey IS NOT NULL THEN
    INSERT INTO global_contact_identities (contact_id, user_id, type, value, match_key, is_primary, source)
    VALUES (p_contact, p_user, 'email', v_ekey, v_ekey,
            NOT EXISTS (SELECT 1 FROM global_contact_identities WHERE contact_id = p_contact AND type = 'email'), p_source)
    ON CONFLICT (user_id, type, match_key) DO NOTHING;
  END IF;
  UPDATE global_contacts c SET
    first_name = coalesce(c.first_name, v_first),
    last_name = coalesce(c.last_name, v_last),
    display_name = coalesce(c.display_name, v_name),
    company = coalesce(c.company, nullif(btrim(p_company), '')),
    primary_phone = coalesce((SELECT value FROM global_contact_identities WHERE contact_id = c.id AND type = 'phone' ORDER BY is_primary DESC, created_at LIMIT 1), c.primary_phone),
    primary_email = coalesce((SELECT value FROM global_contact_identities WHERE contact_id = c.id AND type = 'email' ORDER BY is_primary DESC, created_at LIMIT 1), c.primary_email),
    updated_at = now()
  WHERE c.id = p_contact;
END $$;
--> statement-breakpoint
-- ── Find or create the contact for a phone / email ───────────────────────────────────
CREATE OR REPLACE FUNCTION gc_resolve(p_user varchar, p_phone text, p_email text, p_first text, p_last text,
                                      p_name text, p_company text, p_source text,
                                      p_create_without_identity boolean DEFAULT false)
RETURNS varchar LANGUAGE plpgsql AS $$
DECLARE
  v_pkey text := gc_phone_key(p_phone);
  v_ekey text := gc_email_key(p_email);
  v_name text := coalesce(nullif(btrim(p_name), ''), nullif(btrim(concat_ws(' ', nullif(btrim(p_first), ''), nullif(btrim(p_last), ''))), ''));
  v_id varchar;
BEGIN
  IF p_user IS NULL THEN RETURN NULL; END IF;
  IF v_pkey IS NULL AND v_ekey IS NULL AND NOT (p_create_without_identity AND v_name IS NOT NULL) THEN
    RETURN NULL;
  END IF;
  -- Serialise concurrent inserts of the same phone / email (always phone before email).
  IF v_pkey IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtext('gc:' || p_user || ':phone:' || v_pkey)); END IF;
  IF v_ekey IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtext('gc:' || p_user || ':email:' || v_ekey)); END IF;

  IF v_pkey IS NOT NULL THEN
    SELECT contact_id INTO v_id FROM global_contact_identities WHERE user_id = p_user AND type = 'phone' AND match_key = v_pkey;
  END IF;
  IF v_id IS NULL AND v_ekey IS NOT NULL THEN
    SELECT contact_id INTO v_id FROM global_contact_identities WHERE user_id = p_user AND type = 'email' AND match_key = v_ekey;
  END IF;
  v_id := gc_follow_merge(v_id);

  IF v_id IS NULL THEN
    INSERT INTO global_contacts (user_id, display_name, first_name, last_name, company, source, last_activity_at)
    VALUES (p_user, v_name, nullif(btrim(p_first), ''), nullif(btrim(p_last), ''), nullif(btrim(p_company), ''), p_source, now())
    RETURNING id INTO v_id;
  END IF;
  PERFORM gc_attach(v_id, p_user, p_phone, p_email, p_first, p_last, p_name, p_company, p_source);
  RETURN v_id;
END $$;
--> statement-breakpoint
-- Keep the row's current contact when it is valid for this account (explicit links, merges,
-- updates); otherwise resolve from the phone / email.
CREATE OR REPLACE FUNCTION gc_link(p_user varchar, p_current varchar, p_phone text, p_email text, p_first text, p_last text,
                                   p_name text, p_company text, p_source text, p_create_without_identity boolean,
                                   p_activity timestamptz DEFAULT now())
RETURNS varchar LANGUAGE plpgsql AS $$
DECLARE
  v_id varchar;
BEGIN
  IF p_user IS NULL THEN RETURN NULL; END IF;
  IF p_current IS NOT NULL THEN
    SELECT id INTO v_id FROM global_contacts WHERE id = gc_follow_merge(p_current) AND user_id = p_user;
  END IF;
  IF v_id IS NOT NULL THEN
    PERFORM gc_attach(v_id, p_user, p_phone, p_email, p_first, p_last, p_name, p_company, p_source);
  ELSE
    v_id := gc_resolve(p_user, p_phone, p_email, p_first, p_last, p_name, p_company, p_source, p_create_without_identity);
  END IF;
  IF v_id IS NOT NULL THEN
    -- last_activity_at is timestamp without time zone, like the other app tables
    UPDATE global_contacts SET last_activity_at = coalesce(p_activity, now())::timestamp
    WHERE id = v_id AND (last_activity_at IS NULL OR last_activity_at < coalesce(p_activity, now())::timestamp);
  END IF;
  RETURN v_id;
END $$;
--> statement-breakpoint
-- ── Trigger functions (BEFORE INSERT OR UPDATE) ──────────────────────────────────────
-- Each returns early on updates that change neither the person's details nor the link, so
-- frequent status updates (calls) stay cheap.
CREATE OR REPLACE FUNCTION gc_trg_contacts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.global_contact_id IS NOT NULL AND NEW.global_contact_id IS NOT DISTINCT FROM OLD.global_contact_id
     AND NEW.phone IS NOT DISTINCT FROM OLD.phone AND NEW.email IS NOT DISTINCT FROM OLD.email THEN RETURN NEW; END IF;
  NEW.global_contact_id := gc_link((SELECT user_id FROM campaigns WHERE id = NEW.campaign_id), NEW.global_contact_id,
    NEW.phone, NEW.email, NEW.first_name, NEW.last_name, NULL, NULL, 'campaign', true, coalesce(NEW.created_at, now()));
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION gc_trg_leads() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.global_contact_id IS NOT NULL AND NEW.global_contact_id IS NOT DISTINCT FROM OLD.global_contact_id
     AND NEW.phone IS NOT DISTINCT FROM OLD.phone AND NEW.email IS NOT DISTINCT FROM OLD.email THEN RETURN NEW; END IF;
  NEW.global_contact_id := gc_link(NEW.user_id, NEW.global_contact_id, NEW.phone, NEW.email, NEW.first_name, NEW.last_name,
    NULL, NEW.company, 'crm', true, coalesce(NEW.created_at, now()));
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION gc_trg_chat_leads() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.global_contact_id IS NOT NULL AND NEW.global_contact_id IS NOT DISTINCT FROM OLD.global_contact_id
     AND NEW.phone IS NOT DISTINCT FROM OLD.phone AND NEW.email IS NOT DISTINCT FROM OLD.email THEN RETURN NEW; END IF;
  NEW.global_contact_id := gc_link((SELECT user_id FROM chat_chatbots WHERE id = NEW.chatbot_id), NEW.global_contact_id,
    NEW.phone, NEW.email, NULL, NULL, NEW.name, NULL, 'chat', true, coalesce(NEW.created_at, now()));
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION gc_trg_appointments() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.global_contact_id IS NOT NULL AND NEW.global_contact_id IS NOT DISTINCT FROM OLD.global_contact_id
     AND NEW.contact_phone IS NOT DISTINCT FROM OLD.contact_phone AND NEW.contact_email IS NOT DISTINCT FROM OLD.contact_email THEN RETURN NEW; END IF;
  NEW.global_contact_id := gc_link(NEW.user_id, NEW.global_contact_id, NEW.contact_phone, NEW.contact_email, NULL, NULL,
    NEW.contact_name, NULL, 'appointment', true, coalesce(NEW.created_at, now()));
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION gc_trg_form_submissions() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.global_contact_id IS NOT NULL AND NEW.global_contact_id IS NOT DISTINCT FROM OLD.global_contact_id
     AND NEW.contact_phone IS NOT DISTINCT FROM OLD.contact_phone THEN RETURN NEW; END IF;
  NEW.global_contact_id := gc_link((SELECT user_id FROM forms WHERE id = NEW.form_id), NEW.global_contact_id,
    NEW.contact_phone, NULL, NULL, NULL, NEW.contact_name, NULL, 'form', true, coalesce(NEW.submitted_at, now()));
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Calls: the other party is the "to" number on outbound calls and the "from" number on
-- inbound ones. A campaign call inherits its campaign contact's person. No contact is
-- created for a call without a usable number.
CREATE OR REPLACE FUNCTION gc_trg_calls() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_dir text;
  v_number text;
  v_current varchar := NEW.global_contact_id;
BEGIN
  IF TG_TABLE_NAME = 'calls' THEN
    v_dir := NEW.call_direction;
  ELSIF TG_TABLE_NAME = 'sip_calls' THEN
    v_dir := NEW.direction;
  ELSE
    v_dir := NEW.call_direction;
  END IF;
  IF TG_TABLE_NAME = 'calls' THEN
    v_number := CASE WHEN coalesce(v_dir, '') ILIKE 'in%' THEN NEW.from_number ELSE coalesce(NEW.to_number, NEW.phone_number) END;
  ELSE
    v_number := CASE WHEN coalesce(v_dir, '') ILIKE 'in%' THEN NEW.from_number ELSE NEW.to_number END;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.global_contact_id IS NOT NULL AND NEW.global_contact_id IS NOT DISTINCT FROM OLD.global_contact_id
     AND NEW.from_number IS NOT DISTINCT FROM OLD.from_number AND NEW.to_number IS NOT DISTINCT FROM OLD.to_number
     AND NEW.contact_id IS NOT DISTINCT FROM OLD.contact_id THEN RETURN NEW; END IF;
  IF v_current IS NULL AND NEW.contact_id IS NOT NULL THEN
    SELECT global_contact_id INTO v_current FROM contacts WHERE id = NEW.contact_id;
  END IF;
  NEW.global_contact_id := gc_link(NEW.user_id, v_current, v_number, NULL, NULL, NULL, NULL, NULL, 'call', false,
    coalesce(NEW.created_at, now()));
  RETURN NEW;
END $$;
--> statement-breakpoint
-- WhatsApp conversations (Messaging plugin table, may not exist yet).
CREATE OR REPLACE FUNCTION gc_trg_messaging_conversations() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.global_contact_id IS NOT NULL AND NEW.global_contact_id IS NOT DISTINCT FROM OLD.global_contact_id
     AND NEW.contact_phone IS NOT DISTINCT FROM OLD.contact_phone AND NEW.contact_name IS NOT DISTINCT FROM OLD.contact_name THEN RETURN NEW; END IF;
  NEW.global_contact_id := gc_link(NEW.user_id, NEW.global_contact_id, NEW.contact_phone, NULL, NULL, NULL, NEW.contact_name,
    NULL, 'whatsapp', true, coalesce(NEW.last_message_at, NEW.created_at, now()));
  RETURN NEW;
END $$;
--> statement-breakpoint
-- Called by the Messaging plugin's migration too, so a table created later is covered.
CREATE OR REPLACE FUNCTION gc_install_messaging_link() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF to_regclass('public.messaging_conversations') IS NULL THEN RETURN; END IF;
  ALTER TABLE messaging_conversations ADD COLUMN IF NOT EXISTS global_contact_id varchar;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'messaging_conversations_global_contact_id_fk') THEN
    ALTER TABLE messaging_conversations ADD CONSTRAINT messaging_conversations_global_contact_id_fk
      FOREIGN KEY (global_contact_id) REFERENCES global_contacts(id) ON DELETE SET NULL;
  END IF;
  CREATE INDEX IF NOT EXISTS idx_messaging_conversations_global_contact_id ON messaging_conversations(global_contact_id);
  DROP TRIGGER IF EXISTS gc_link_messaging_conversations ON messaging_conversations;
  CREATE TRIGGER gc_link_messaging_conversations BEFORE INSERT OR UPDATE ON messaging_conversations
    FOR EACH ROW EXECUTE FUNCTION gc_trg_messaging_conversations();
  UPDATE messaging_conversations SET global_contact_id = NULL WHERE global_contact_id IS NULL;
END $$;
--> statement-breakpoint
-- ── Triggers ──────────────────────────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS gc_link_contacts ON contacts;
--> statement-breakpoint
CREATE TRIGGER gc_link_contacts BEFORE INSERT OR UPDATE ON contacts FOR EACH ROW EXECUTE FUNCTION gc_trg_contacts();
--> statement-breakpoint
DROP TRIGGER IF EXISTS gc_link_leads ON leads;
--> statement-breakpoint
CREATE TRIGGER gc_link_leads BEFORE INSERT OR UPDATE ON leads FOR EACH ROW EXECUTE FUNCTION gc_trg_leads();
--> statement-breakpoint
DROP TRIGGER IF EXISTS gc_link_chat_leads ON chat_leads;
--> statement-breakpoint
CREATE TRIGGER gc_link_chat_leads BEFORE INSERT OR UPDATE ON chat_leads FOR EACH ROW EXECUTE FUNCTION gc_trg_chat_leads();
--> statement-breakpoint
DROP TRIGGER IF EXISTS gc_link_appointments ON appointments;
--> statement-breakpoint
CREATE TRIGGER gc_link_appointments BEFORE INSERT OR UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION gc_trg_appointments();
--> statement-breakpoint
DROP TRIGGER IF EXISTS gc_link_form_submissions ON form_submissions;
--> statement-breakpoint
CREATE TRIGGER gc_link_form_submissions BEFORE INSERT OR UPDATE ON form_submissions FOR EACH ROW EXECUTE FUNCTION gc_trg_form_submissions();
--> statement-breakpoint
DROP TRIGGER IF EXISTS gc_link_calls ON calls;
--> statement-breakpoint
CREATE TRIGGER gc_link_calls BEFORE INSERT OR UPDATE ON calls FOR EACH ROW EXECUTE FUNCTION gc_trg_calls();
--> statement-breakpoint
DROP TRIGGER IF EXISTS gc_link_twilio_openai_calls ON twilio_openai_calls;
--> statement-breakpoint
CREATE TRIGGER gc_link_twilio_openai_calls BEFORE INSERT OR UPDATE ON twilio_openai_calls FOR EACH ROW EXECUTE FUNCTION gc_trg_calls();
--> statement-breakpoint
DROP TRIGGER IF EXISTS gc_link_plivo_calls ON plivo_calls;
--> statement-breakpoint
CREATE TRIGGER gc_link_plivo_calls BEFORE INSERT OR UPDATE ON plivo_calls FOR EACH ROW EXECUTE FUNCTION gc_trg_calls();
--> statement-breakpoint
DROP TRIGGER IF EXISTS gc_link_sip_calls ON sip_calls;
--> statement-breakpoint
CREATE TRIGGER gc_link_sip_calls BEFORE INSERT OR UPDATE ON sip_calls FOR EACH ROW EXECUTE FUNCTION gc_trg_calls();
--> statement-breakpoint
-- ── Merge two contacts (manual merge, audited) ────────────────────────────────────────
-- Moves every identity and linked row from p_merge to p_keep, combines tags / custom fields
-- (p_keep wins on conflicts) and consent ("denied" wins), marks p_merge as merged and writes
-- a global_contact_merges row with a snapshot of p_merge. Returns the merge record id.
CREATE OR REPLACE FUNCTION gc_merge(p_keep varchar, p_merge varchar, p_by_user varchar, p_by_member uuid, p_reason text)
RETURNS varchar LANGUAGE plpgsql AS $$
DECLARE
  k global_contacts%ROWTYPE;
  m global_contacts%ROWTYPE;
  v_snapshot jsonb;
  v_counts jsonb := '{}'::jsonb;
  v_n int;
  v_table text;
  v_consent jsonb;
  v_key text;
  v_id varchar;
BEGIN
  IF p_keep = p_merge THEN RAISE EXCEPTION 'gc_merge: cannot merge a contact into itself'; END IF;
  -- Lock both rows in a fixed order to avoid deadlocks between two merges.
  PERFORM 1 FROM global_contacts WHERE id IN (p_keep, p_merge) ORDER BY id FOR UPDATE;
  SELECT * INTO k FROM global_contacts WHERE id = p_keep;
  SELECT * INTO m FROM global_contacts WHERE id = p_merge;
  IF k.id IS NULL OR m.id IS NULL THEN RAISE EXCEPTION 'gc_merge: contact not found'; END IF;
  IF k.user_id <> m.user_id THEN RAISE EXCEPTION 'gc_merge: contacts belong to different accounts'; END IF;
  IF k.merged_into_id IS NOT NULL OR m.merged_into_id IS NOT NULL THEN RAISE EXCEPTION 'gc_merge: contact was already merged'; END IF;

  v_snapshot := jsonb_build_object(
    'contact', to_jsonb(m),
    'identities', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.created_at) FROM global_contact_identities i WHERE i.contact_id = p_merge), '[]'::jsonb));

  UPDATE global_contact_identities SET contact_id = p_keep, is_primary = false WHERE contact_id = p_merge;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('identities', v_n);

  FOREACH v_table IN ARRAY ARRAY['contacts', 'leads', 'chat_leads', 'appointments', 'form_submissions',
                                 'calls', 'twilio_openai_calls', 'plivo_calls', 'sip_calls', 'messaging_conversations'] LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL
       AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = v_table AND column_name = 'global_contact_id') THEN
      EXECUTE format('UPDATE %I SET global_contact_id = $1 WHERE global_contact_id = $2', v_table) USING p_keep, p_merge;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      IF v_n > 0 THEN v_counts := v_counts || jsonb_build_object(v_table, v_n); END IF;
    END IF;
  END LOOP;

  v_consent := k.consent;
  FOR v_key IN SELECT jsonb_object_keys(m.consent) LOOP
    IF NOT (v_consent ? v_key) OR (m.consent -> v_key ->> 'status') = 'denied' THEN
      v_consent := v_consent || jsonb_build_object(v_key, m.consent -> v_key);
    END IF;
  END LOOP;

  UPDATE global_contacts SET
    first_name = coalesce(k.first_name, m.first_name),
    last_name = coalesce(k.last_name, m.last_name),
    display_name = coalesce(k.display_name, m.display_name),
    company = coalesce(k.company, m.company),
    tags = ARRAY(SELECT DISTINCT unnest(k.tags || m.tags) ORDER BY 1),
    custom_fields = m.custom_fields || k.custom_fields,
    consent = v_consent,
    owner_member_id = coalesce(k.owner_member_id, m.owner_member_id),
    last_activity_at = greatest(k.last_activity_at, m.last_activity_at),
    primary_phone = coalesce(k.primary_phone, m.primary_phone),
    primary_email = coalesce(k.primary_email, m.primary_email),
    updated_at = now()
  WHERE id = p_keep;

  UPDATE global_contacts SET merged_into_id = p_keep, updated_at = now() WHERE id = p_merge;
  UPDATE global_contacts SET merged_into_id = p_keep WHERE merged_into_id = p_merge;

  INSERT INTO global_contact_merges (user_id, kept_contact_id, merged_contact_id, merged_snapshot, moved_counts,
                                     merged_by_user_id, merged_by_member_id, reason)
  VALUES (k.user_id, p_keep, p_merge, v_snapshot, v_counts, p_by_user, p_by_member, p_reason)
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;
--> statement-breakpoint
-- ── Link existing rows (richest records first, so names and companies come from the CRM) ──
-- Touching global_contact_id fires the BEFORE UPDATE triggers above, which do the linking.
UPDATE leads SET global_contact_id = NULL WHERE global_contact_id IS NULL;
--> statement-breakpoint
UPDATE contacts SET global_contact_id = NULL WHERE global_contact_id IS NULL;
--> statement-breakpoint
UPDATE appointments SET global_contact_id = NULL WHERE global_contact_id IS NULL;
--> statement-breakpoint
UPDATE chat_leads SET global_contact_id = NULL WHERE global_contact_id IS NULL;
--> statement-breakpoint
UPDATE form_submissions SET global_contact_id = NULL WHERE global_contact_id IS NULL;
--> statement-breakpoint
UPDATE calls SET global_contact_id = NULL WHERE global_contact_id IS NULL;
--> statement-breakpoint
UPDATE twilio_openai_calls SET global_contact_id = NULL WHERE global_contact_id IS NULL;
--> statement-breakpoint
UPDATE plivo_calls SET global_contact_id = NULL WHERE global_contact_id IS NULL;
--> statement-breakpoint
UPDATE sip_calls SET global_contact_id = NULL WHERE global_contact_id IS NULL;
--> statement-breakpoint
SELECT gc_install_messaging_link();
--> statement-breakpoint
-- ── Verify: every existing person row with a usable phone, email or name is linked ────
DO $$
DECLARE
  v_missing int;
BEGIN
  SELECT
    (SELECT count(*) FROM contacts WHERE global_contact_id IS NULL
       AND (gc_phone_key(phone) IS NOT NULL OR gc_email_key(email) IS NOT NULL OR nullif(btrim(concat_ws(' ', first_name, last_name)), '') IS NOT NULL))
  + (SELECT count(*) FROM leads WHERE global_contact_id IS NULL
       AND (gc_phone_key(phone) IS NOT NULL OR gc_email_key(email) IS NOT NULL OR nullif(btrim(concat_ws(' ', first_name, last_name)), '') IS NOT NULL))
  + (SELECT count(*) FROM chat_leads l JOIN chat_chatbots b ON b.id = l.chatbot_id WHERE l.global_contact_id IS NULL
       AND (gc_phone_key(l.phone) IS NOT NULL OR gc_email_key(l.email) IS NOT NULL OR nullif(btrim(l.name), '') IS NOT NULL))
  + (SELECT count(*) FROM appointments WHERE global_contact_id IS NULL
       AND (gc_phone_key(contact_phone) IS NOT NULL OR gc_email_key(contact_email) IS NOT NULL OR nullif(btrim(contact_name), '') IS NOT NULL))
  INTO v_missing;
  IF v_missing > 0 THEN
    RAISE EXCEPTION 'PLT-05 backfill: % person row(s) could not be linked to a global contact', v_missing;
  END IF;
END $$;
