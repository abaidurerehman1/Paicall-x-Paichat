-- Agents hang up by themselves when the call is done (the ElevenLabs end_call tool). It was off by default,
-- so most agents kept the line open after saying goodbye. On by default now, and switched on for existing
-- agents (the setting still lets an owner turn it off). Their ElevenLabs agents get the tool from the
-- startup backfill in server/services/end-call-tool.ts.
ALTER TABLE "agents" ALTER COLUMN "end_conversation_enabled" SET DEFAULT true;
--> statement-breakpoint
UPDATE "agents" SET "end_conversation_enabled" = true WHERE "end_conversation_enabled" IS NOT TRUE;
