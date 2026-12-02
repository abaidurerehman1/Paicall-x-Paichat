// Voice tone and personality choices, shared by the prompt template form (suggested tone /
// personality) and the agent pickers that a template's suggestions fill in, so a template always
// suggests a value the agent screens know.

export interface ToneOption {
  value: string;
  label: string;
  description: string;
  /** Set on the extra option optionsWithCurrent adds for a saved value outside the list. */
  custom?: boolean;
}

export const VOICE_TONE_OPTIONS: readonly ToneOption[] = [
  { value: "professional", label: "Professional", description: "Formal, polished, business-appropriate" },
  { value: "friendly", label: "Friendly", description: "Warm, approachable, personable" },
  { value: "warm", label: "Warm", description: "Kind, caring, reassuring" },
  { value: "empathetic", label: "Empathetic", description: "Understanding, compassionate, supportive" },
  { value: "confident", label: "Confident", description: "Assured, decisive, trustworthy" },
  { value: "calm", label: "Calm", description: "Steady, patient, unhurried" },
  { value: "casual", label: "Casual", description: "Relaxed, conversational, laid-back" },
  { value: "formal", label: "Formal", description: "Courteous, precise, by the book" },
];

export const PERSONALITY_OPTIONS: readonly ToneOption[] = [
  { value: "helpful", label: "Helpful", description: "Eager to assist and solve problems" },
  { value: "professional", label: "Professional", description: "Business-focused and efficient" },
  { value: "patient", label: "Patient", description: "Takes time to explain and understand" },
  { value: "empathetic", label: "Empathetic", description: "Listens and acknowledges feelings" },
  { value: "enthusiastic", label: "Enthusiastic", description: "Upbeat and excited to help" },
  { value: "energetic", label: "Energetic", description: "Lively and positive" },
  { value: "inquisitive", label: "Inquisitive", description: "Asks questions to understand needs" },
  { value: "curious", label: "Curious", description: "Interested in learning more" },
  { value: "direct", label: "Direct", description: "Gets to the point quickly" },
];

/**
 * The options to show for a field whose saved value may predate the list (older templates and
 * agents hold free text such as "Warm, confident, professional"): such a value is kept as an extra
 * option at the end, so it still shows as selected and is not lost on save.
 */
export function optionsWithCurrent(options: readonly ToneOption[], current: string | null | undefined): ToneOption[] {
  const value = current ?? "";
  if (!value.trim() || options.some((o) => o.value === value)) return [...options];
  return [...options, { value, label: value, description: "", custom: true }];
}
