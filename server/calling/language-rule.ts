/**
 * The language rule an OpenAI voice agent follows, added at the end of its instructions on every call.
 *
 * Without one, an English agent had nothing keeping it in English: on a noisy line it heard a few unclear words as
 * another language and carried on in Spanish. With detection on, the old rule ("always answer in the caller's
 * language") switched on the same kind of misheard word.
 */
const NAMES: Record<string, string> = {
  en: "English", es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese", nl: "Dutch", pl: "Polish",
  ru: "Russian", tr: "Turkish", ar: "Arabic", hi: "Hindi", ur: "Urdu", bn: "Bengali", zh: "Chinese", ja: "Japanese",
  ko: "Korean", id: "Indonesian", ms: "Malay", th: "Thai", vi: "Vietnamese", sv: "Swedish", da: "Danish", no: "Norwegian",
  fi: "Finnish", el: "Greek", he: "Hebrew", uk: "Ukrainian", ro: "Romanian", cs: "Czech", hu: "Hungarian", fil: "Filipino",
  ta: "Tamil", te: "Telugu",
};

/** "en", "en-US", "en_US" → "English" (an unknown code is kept as it is). */
export function languageName(code: string | null | undefined): string {
  const c = String(code || "en").trim();
  return NAMES[c.toLowerCase()] ?? NAMES[c.toLowerCase().split(/[-_]/)[0]] ?? c;
}

/** The rule for this call: stay in the agent's language, or (detection on) switch only when it is clearly asked for. */
export function languageRule(code: string | null | undefined, detect: boolean): string {
  const lang = languageName(code);
  return detect
    ? `LANGUAGE (this rule overrides any other language instruction above): Start the call in ${lang}. Switch to another language only when the caller clearly speaks whole sentences in it or asks you to. Unclear, noisy, very short or one-word speech is never a reason to switch; when unsure, stay in ${lang} and ask them to repeat.`
    : `LANGUAGE (this rule overrides any other language instruction above): Speak only ${lang} for the whole call. Never switch to another language, even if the caller's words are unclear, short, noisy or sound like another language; if you didn't understand, ask them in ${lang} to repeat.`;
}
