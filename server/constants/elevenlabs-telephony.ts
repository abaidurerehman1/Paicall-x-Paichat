/**
 * Twilio Voice URL for ElevenLabs Conversational AI native Twilio integration.
 * This URL is fixed by ElevenLabs — it is never derived from APP_DOMAIN.
 * Inbound routing is configured in ElevenLabs (agent ↔ phone, inbound enabled);
 * APP_DOMAIN only affects your server’s conversation.completed webhook.
 */
export const ELEVENLABS_NATIVE_TWILIO_VOICE_URL =
  "https://api.elevenlabs.io/twilio/inbound_call" as const;
