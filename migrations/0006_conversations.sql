CREATE TABLE "conversation_messages" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" varchar NOT NULL,
	"user_id" varchar NOT NULL,
	"direction" text NOT NULL,
	"sender_type" text NOT NULL,
	"sender_id" varchar,
	"kind" text DEFAULT 'text' NOT NULL,
	"body" text,
	"attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"transcript" jsonb,
	"provider" text,
	"provider_message_id" text,
	"delivery_status" text,
	"error" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"occurred_at" timestamp DEFAULT now() NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "uq_conversation_messages_source" UNIQUE("source_type","source_id")
);
--> statement-breakpoint
CREATE TABLE "conversation_participants" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" varchar NOT NULL,
	"type" text NOT NULL,
	"ref_id" text NOT NULL,
	"display_name" text,
	"joined_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "uq_conversation_participants" UNIQUE("conversation_id","type","ref_id")
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar NOT NULL,
	"channel" text NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"global_contact_id" varchar,
	"contact_name" text,
	"contact_address" text,
	"agent_type" text,
	"agent_id" varchar,
	"status" text DEFAULT 'open' NOT NULL,
	"handled_by" text DEFAULT 'ai' NOT NULL,
	"assignee_type" text,
	"assignee_id" varchar,
	"subject" text,
	"last_message_at" timestamp DEFAULT now() NOT NULL,
	"last_message_preview" text,
	"last_direction" text,
	"message_count" integer DEFAULT 0 NOT NULL,
	"unread_count" integer DEFAULT 0 NOT NULL,
	"closed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "uq_conversations_source" UNIQUE("user_id","source_type","source_id")
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "conversation_retention_days" integer;--> statement-breakpoint
ALTER TABLE "conversation_messages" ADD CONSTRAINT "conversation_messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_global_contact_id_global_contacts_id_fk" FOREIGN KEY ("global_contact_id") REFERENCES "public"."global_contacts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_conversation_messages_order" ON "conversation_messages" USING btree ("conversation_id","occurred_at","id");--> statement-breakpoint
CREATE INDEX "idx_conversation_messages_provider_id" ON "conversation_messages" USING btree ("provider_message_id") WHERE provider_message_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_conversation_participants_ref" ON "conversation_participants" USING btree ("type","ref_id");--> statement-breakpoint
CREATE INDEX "idx_conversations_open_inbox" ON "conversations" USING btree ("user_id","last_message_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE status <> 'closed';--> statement-breakpoint
CREATE INDEX "idx_conversations_user_last" ON "conversations" USING btree ("user_id","last_message_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_conversations_contact" ON "conversations" USING btree ("global_contact_id","last_message_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_conversations_assignee" ON "conversations" USING btree ("assignee_id") WHERE assignee_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_chat_leads_session" ON "chat_leads" USING btree ("chatbot_id","session_id");