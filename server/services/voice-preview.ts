/**
 * OpenAI voice samples (Agents → Voice → preview) are made with gpt-4o-mini-tts, which has no speed setting:
 * a pace other than normal is asked for in words.
 */

/** How to ask the preview voice for a pace other than normal (null at normal speed). */
export function previewPace(speed: unknown): string | null {
  const n = Number(speed);
  if (!Number.isFinite(n) || Math.abs(n - 1) < 0.05) return null;
  return `Speak at about ${Math.round(n * 100) / 100} times your normal pace (${n < 1 ? "slower" : "faster"} than usual).`;
}
