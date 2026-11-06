/** CAL-09: answering-machine helpers shared by the server and the campaign settings (pure; unit-tested). */

/** Twilio AnsweredBy (machine_end_beep, machine_end_silence, machine_end_other, machine_start, fax) or Plivo "machine". */
export function isMachine(answeredBy: string | null | undefined): boolean {
  return /^(machine|fax)/i.test(String(answeredBy ?? "").trim());
}

export interface VoicemailVars { firstName: string; lastName: string; custom: Record<string, unknown>; agentName: string }

/**
 * The message with {{first_name}}, {{last_name}}, {{name}}, {{agent_name}} and custom-field {{keys}} filled in.
 * Unknown variables are dropped, and the space left behind is tidied ("Hi {{first_name}}," → "Hi,").
 */
export function fillVoicemail(text: string, v: VoicemailVars): string {
  const known: Record<string, string> = {
    first_name: v.firstName, last_name: v.lastName, name: [v.firstName, v.lastName].filter(Boolean).join(" "), agent_name: v.agentName,
  };
  for (const [k, val] of Object.entries(v.custom ?? {})) if (val !== null && val !== undefined) known[k.toLowerCase()] = String(val);
  return String(text ?? "")
    .replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, k: string) => known[k.toLowerCase()] ?? "")
    .replace(/\s+([,.!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}
