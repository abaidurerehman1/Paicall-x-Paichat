/**
 * What to tell the person when a campaign can't start or resume. A calling provider's refusal says what is wrong
 * (and is safe to show), so it is passed on, with a clear next step for known cases; anything else stays generic.
 */
const ELEVENLABS_BATCH_TERMS =
  "ElevenLabs needs its batch calling terms accepted first: in your ElevenLabs account open Agents Platform → Batch calling, " +
  "start a batch call and accept the Terms & Conditions (you don't need to send it). Then try again.";

export function launchErrorMessage(error: any, fallback: string): { status: number; message: string } {
  const message = typeof error?.message === "string" ? error.message : "";

  // CAL-02: the AI disclosure could not be put on the agent.
  if (message.startsWith("Could not add the AI disclosure")) return { status: 500, message };

  if (error?.code === "EXTERNAL_SERVICE_ERROR") {
    // "ElevenLabs Batch API error: 403 - Please accept …" → "Please accept …"
    const reason = message.replace(/^.*?error:\s*\d{3}\s*-\s*/i, "").trim() || message;
    if (/batch/i.test(message) && /terms\s*(&|and)\s*conditions/i.test(reason)) return { status: 502, message: ELEVENLABS_BATCH_TERMS };
    return { status: 502, message: `${error.serviceName || "The calling provider"} refused the calls: ${reason}` };
  }

  return { status: 500, message: fallback };
}
