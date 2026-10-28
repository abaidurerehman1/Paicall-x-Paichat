-- Chat platform (merged from PaiChat): tables + two user columns.
-- Safe to run more than once. Only touches chat_* tables and adds two columns to users.
-- Do NOT use `drizzle-kit push` on this database: it also wants to apply ~35 unrelated
-- pre-existing differences, including DROP COLUMN sip_phone_numbers.trunk_id.
-- Requires the pgvector extension to be installed on the PostgreSQL server.

BEGIN;

CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "chat_onboarding_completed" boolean DEFAULT false NOT NULL;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "legacy_chat_password" text;

CREATE TABLE IF NOT EXISTS "chat_chatbots" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL CONSTRAINT "chat_chatbots_user_id_users_id_fk" REFERENCES "users"("id") ON DELETE cascade,
	"name" text NOT NULL,
	"description" text,
	"system_prompt" text,
	"model" text DEFAULT 'gpt-4o-mini',
	"temperature" real DEFAULT 0.2,
	"max_tokens" integer DEFAULT 1024,
	"chatbot_type" text DEFAULT 'knowledge',
	"status" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "chat_chatbot_settings" (
	"chatbot_id" varchar PRIMARY KEY NOT NULL CONSTRAINT "chat_chatbot_settings_chatbot_id_chat_chatbots_id_fk" REFERENCES "chat_chatbots"("id") ON DELETE cascade,
	"welcome_message" text DEFAULT 'Hi! How can I help?',
	"primary_color" text DEFAULT '#0f766e',
	"is_public" boolean DEFAULT true NOT NULL,
	"embed_enabled" boolean DEFAULT true NOT NULL,
	"bubble_style" text DEFAULT 'rounded',
	"lead_capture_enabled" boolean DEFAULT false,
	"avatar_url" text,
	"appearance" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "chat_knowledge_base" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL CONSTRAINT "chat_knowledge_base_user_id_users_id_fk" REFERENCES "users"("id") ON DELETE cascade,
	"chatbot_id" varchar CONSTRAINT "chat_knowledge_base_chatbot_id_chat_chatbots_id_fk" REFERENCES "chat_chatbots"("id") ON DELETE set null,
	"file_name" text NOT NULL,
	"file_type" text NOT NULL,
	"file_url" text,
	"source_content" text,
	"status" text DEFAULT 'pending',
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "chat_chatbot_knowledge" (
	"chatbot_id" varchar NOT NULL CONSTRAINT "chat_chatbot_knowledge_chatbot_id_chat_chatbots_id_fk" REFERENCES "chat_chatbots"("id") ON DELETE cascade,
	"knowledge_id" varchar NOT NULL CONSTRAINT "chat_chatbot_knowledge_knowledge_id_chat_knowledge_base_id_fk" REFERENCES "chat_knowledge_base"("id") ON DELETE cascade,
	CONSTRAINT "chat_chatbot_knowledge_chatbot_id_knowledge_id_pk" PRIMARY KEY("chatbot_id","knowledge_id")
);

CREATE TABLE IF NOT EXISTS "chat_knowledge_chunks" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"knowledge_id" varchar NOT NULL CONSTRAINT "chat_knowledge_chunks_knowledge_id_chat_knowledge_base_id_fk" REFERENCES "chat_knowledge_base"("id") ON DELETE cascade,
	"user_id" varchar NOT NULL CONSTRAINT "chat_knowledge_chunks_user_id_users_id_fk" REFERENCES "users"("id") ON DELETE cascade,
	"content" text NOT NULL,
	"chunk_index" integer DEFAULT 0 NOT NULL,
	"token_count" integer,
	"embedding" vector(1536),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "chat_chatbot_products" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chatbot_id" varchar NOT NULL CONSTRAINT "chat_chatbot_products_chatbot_id_chat_chatbots_id_fk" REFERENCES "chat_chatbots"("id") ON DELETE cascade,
	"name" text NOT NULL,
	"description" text,
	"price" text,
	"url" text,
	"image_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "chat_messages" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chatbot_id" varchar NOT NULL CONSTRAINT "chat_messages_chatbot_id_chat_chatbots_id_fk" REFERENCES "chat_chatbots"("id") ON DELETE cascade,
	"user_id" varchar CONSTRAINT "chat_messages_user_id_users_id_fk" REFERENCES "users"("id") ON DELETE set null,
	"session_id" text,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb,
	"feedback" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "chat_leads" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chatbot_id" varchar NOT NULL CONSTRAINT "chat_leads_chatbot_id_chat_chatbots_id_fk" REFERENCES "chat_chatbots"("id") ON DELETE cascade,
	"name" text,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "chat_usage" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL CONSTRAINT "chat_usage_user_id_users_id_fk" REFERENCES "users"("id") ON DELETE cascade,
	"chatbot_id" varchar CONSTRAINT "chat_usage_chatbot_id_chat_chatbots_id_fk" REFERENCES "chat_chatbots"("id") ON DELETE set null,
	"date" date DEFAULT CURRENT_DATE NOT NULL,
	"messages_used" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "chat_usage_user_chatbot_date_key" UNIQUE("user_id","chatbot_id","date")
);

CREATE TABLE IF NOT EXISTS "chat_api_keys" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL CONSTRAINT "chat_api_keys_user_id_users_id_fk" REFERENCES "users"("id") ON DELETE cascade,
	"name" text DEFAULT 'Default' NOT NULL,
	"key_prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_chat_chatbots_user_id" ON "chat_chatbots" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "idx_chat_knowledge_base_user_id" ON "chat_knowledge_base" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "idx_chat_knowledge_chunks_knowledge_id" ON "chat_knowledge_chunks" USING btree ("knowledge_id");
CREATE INDEX IF NOT EXISTS "idx_chat_knowledge_chunks_embedding" ON "chat_knowledge_chunks" USING hnsw ("embedding" vector_cosine_ops);
CREATE INDEX IF NOT EXISTS "idx_chat_messages_chatbot_id" ON "chat_messages" USING btree ("chatbot_id");
CREATE INDEX IF NOT EXISTS "idx_chat_messages_session" ON "chat_messages" USING btree ("chatbot_id","session_id");
CREATE INDEX IF NOT EXISTS "idx_chat_leads_chatbot" ON "chat_leads" USING btree ("chatbot_id");
CREATE INDEX IF NOT EXISTS "idx_chat_leads_created" ON "chat_leads" USING btree ("created_at");
CREATE INDEX IF NOT EXISTS "idx_chat_api_keys_hash" ON "chat_api_keys" USING btree ("key_hash");

COMMIT;
