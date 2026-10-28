-- Chat allowances on PaiCall's existing plans (pricing unchanged: Free $0, Pro $49).
-- Safe to run more than once. Only adds columns; sets values for the 'free' and 'pro'
-- plans only where they still hold the column defaults, so an admin's later edits stay.

BEGIN;

ALTER TABLE "plans" ADD COLUMN IF NOT EXISTS "chat_max_chatbots" integer DEFAULT 1 NOT NULL;
ALTER TABLE "plans" ADD COLUMN IF NOT EXISTS "chat_max_messages" integer DEFAULT 500 NOT NULL;
ALTER TABLE "plans" ADD COLUMN IF NOT EXISTS "chat_embed_enabled" boolean DEFAULT false NOT NULL;
ALTER TABLE "plans" ADD COLUMN IF NOT EXISTS "chat_api_enabled" boolean DEFAULT false NOT NULL;

-- Pro: PaiChat's Pro allowance, plus publishing (widget, public link) and the chat API.
UPDATE "plans"
SET "chat_max_chatbots" = 5, "chat_max_messages" = 15000, "chat_embed_enabled" = true, "chat_api_enabled" = true
WHERE "name" = 'pro'
  AND "chat_max_chatbots" = 1 AND "chat_max_messages" = 500
  AND "chat_embed_enabled" = false AND "chat_api_enabled" = false;

-- Free keeps the column defaults: 1 chatbot, 500 messages/month, dashboard only.

COMMIT;
