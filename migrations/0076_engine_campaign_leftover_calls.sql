-- Twilio + OpenAI and Plivo + OpenAI campaign runs used to create a `calls` row per contact up front. Those engines
-- record the real call in their own table (twilio_openai_calls / plivo_calls), so the up-front row was never updated:
-- it stayed "pending" for ever (a phantom call on the Calls page, "Pending calls" that never cleared on the campaign).
-- Runs no longer create them; this removes the ones left behind, with the flow runs that pointed at them.
-- Only rows that were never dialled: still pending, no provider call ID.
DELETE FROM flow_executions
WHERE call_id IN (
  SELECT id FROM calls
  WHERE status = 'pending'
    AND twilio_sid IS NULL
    AND metadata ->> 'batchCall' = 'true'
    AND metadata ->> 'telephonyProvider' IN ('twilio_openai', 'plivo')
);--> statement-breakpoint
DELETE FROM calls
WHERE status = 'pending'
  AND twilio_sid IS NULL
  AND metadata ->> 'batchCall' = 'true'
  AND metadata ->> 'telephonyProvider' IN ('twilio_openai', 'plivo');
