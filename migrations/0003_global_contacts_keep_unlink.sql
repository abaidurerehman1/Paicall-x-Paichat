-- PLT-05 fix: when a global contact is deleted (for example when its account is deleted),
-- ON DELETE SET NULL clears global_contact_id on the linked rows. The update triggers from
-- 0002 treated that as "not linked yet" and created a new contact for the same account,
-- which made deleting an account fail with a foreign-key error.
--
-- Each table now has two triggers: one for INSERT (always links) and one for UPDATE that
-- does not fire when the link changes from a contact to NULL. Linking rules are unchanged.
DO $$
DECLARE
  t text;
  fn text;
BEGIN
  FOR t, fn IN SELECT * FROM (VALUES
      ('contacts', 'gc_trg_contacts'), ('leads', 'gc_trg_leads'), ('chat_leads', 'gc_trg_chat_leads'),
      ('appointments', 'gc_trg_appointments'), ('form_submissions', 'gc_trg_form_submissions'),
      ('calls', 'gc_trg_calls'), ('twilio_openai_calls', 'gc_trg_calls'), ('plivo_calls', 'gc_trg_calls'),
      ('sip_calls', 'gc_trg_calls'), ('messaging_conversations', 'gc_trg_messaging_conversations')) v(t, fn)
  LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', 'gc_link_' || t, t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', 'gc_link_' || t || '_ins', t);
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', 'gc_link_' || t || '_upd', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION %I()', 'gc_link_' || t || '_ins', t, fn);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW
                    WHEN (NOT (OLD.global_contact_id IS NOT NULL AND NEW.global_contact_id IS NULL))
                    EXECUTE FUNCTION %I()', 'gc_link_' || t || '_upd', t, fn);
  END LOOP;
END $$;
--> statement-breakpoint
-- The Messaging plugin calls this when it creates its table later: install the same pair.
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
  DROP TRIGGER IF EXISTS gc_link_messaging_conversations_ins ON messaging_conversations;
  DROP TRIGGER IF EXISTS gc_link_messaging_conversations_upd ON messaging_conversations;
  CREATE TRIGGER gc_link_messaging_conversations_ins BEFORE INSERT ON messaging_conversations
    FOR EACH ROW EXECUTE FUNCTION gc_trg_messaging_conversations();
  CREATE TRIGGER gc_link_messaging_conversations_upd BEFORE UPDATE ON messaging_conversations
    FOR EACH ROW WHEN (NOT (OLD.global_contact_id IS NOT NULL AND NEW.global_contact_id IS NULL))
    EXECUTE FUNCTION gc_trg_messaging_conversations();
  UPDATE messaging_conversations SET global_contact_id = NULL WHERE global_contact_id IS NULL;
END $$;
