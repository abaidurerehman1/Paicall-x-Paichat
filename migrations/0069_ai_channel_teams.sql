CREATE TABLE "ai_channel_teams" (
	"user_id" varchar NOT NULL,
	"channel" text NOT NULL,
	"chatbot_id" varchar NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "ai_channel_teams_user_id_channel_chatbot_id_pk" PRIMARY KEY("user_id","channel","chatbot_id")
);
--> statement-breakpoint
ALTER TABLE "ai_channel_teams" ADD CONSTRAINT "ai_channel_teams_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_channel_teams" ADD CONSTRAINT "ai_channel_teams_chatbot_id_chat_chatbots_id_fk" FOREIGN KEY ("chatbot_id") REFERENCES "public"."chat_chatbots"("id") ON DELETE cascade ON UPDATE no action;