-- Anonymous feedback from POST /api/feedback (no account). Safe to run more than once.
CREATE TABLE IF NOT EXISTS "chat_anonymous_feedback" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text,
	"message" text NOT NULL,
	"rating" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
