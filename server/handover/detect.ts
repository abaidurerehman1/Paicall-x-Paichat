/**
 * CHT-04: when a customer message should go to a person instead of the AI.
 * Pure functions (unit tested in server/tests/handover-detect.test.ts); the chat engine calls
 * detectHandover() before answering, and counts "no answer found" replies for low confidence.
 */
export type HandoverReason = "human_request" | "keyword" | "negative_sentiment" | "low_confidence" | "staff";

export interface HandoverSettings {
  enabled: boolean;
  onHumanRequest: boolean;
  onNegativeSentiment: boolean;
  onLowConfidence: boolean;
  /** Hand over after this many "I couldn't find that" answers in a row. */
  lowConfidenceAfter: number;
  /** Words or phrases that always go to a person, e.g. "refund", "complaint". */
  keywords: string[];
  /** Shown to the customer when a person is being connected. */
  message: string;
}

export const DEFAULT_HANDOVER_SETTINGS: HandoverSettings = {
  enabled: true,
  onHumanRequest: true,
  onNegativeSentiment: true,
  onLowConfidence: true,
  lowConfidenceAfter: 2,
  keywords: [],
  message: "Connecting you to a team member. They will reply here.",
};

const WHO = "(?:a |an |the |some |real |actual |live )*(?:human|person|people|someone|somebody|agent|representative|rep|staff|operator|team member|manager|employee|support team)";
const HUMAN_REQUEST: RegExp[] = [
  // "I want to talk to a person", "can I speak with someone", "connect me to an agent"
  new RegExp(`\\b(?:talk|speak|chat|connect|transfer|put|get|reach|contact)\\b[^.?!]{0,30}\\b${WHO}\\b`, "i"),
  // "human please", "agent!", "real person"
  new RegExp(`^\\s*(?:i (?:want|need)\\s+)?${WHO}\\s*(?:please|pls|now)?\\s*[.!?]*\\s*$`, "i"),
  /\b(?:customer (?:service|support|care)|live (?:agent|chat|support))\b/i,
  /(?:\bnot|n't|\bdont|\bstop|\bno more)\b[^.?!]{0,15}\b(?:a |the |this )?(?:bot|robot|machine|ai)\b/i, // "I don't want a bot"
  // Spanish, Arabic, Roman Urdu / Hindi
  /\bhablar con (?:una persona|un humano|un agente|alguien)\b/i,
  /(?:موظف|إنسان|شخص حقيقي|خدمة العملاء)/,
  /\b(?:insaan|insan|banday|bande|kisi aadmi|kisi se)\b[^.?!]{0,20}\b(?:baat|bat)\b/i,
];

export function isHumanRequest(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 500) return false;
  return HUMAN_REQUEST.some((r) => r.test(t));
}

const ANGRY_WORDS = [
  "angry", "furious", "terrible", "horrible", "awful", "worst", "useless", "stupid", "idiot", "ridiculous", "hate",
  "scam", "fraud", "disgusting", "pathetic", "unacceptable", "complaint", "lawyer", "sue", "rubbish", "waste of time",
  "never again", "fed up", "sick of",
];

/** A light lexicon score: angry words, shouting (capitals) and stacked "!!!". 2 or more = upset. */
export function negativeScore(text: string): number {
  const t = text.trim();
  if (!t) return 0;
  const lower = t.toLowerCase();
  let score = 0;
  for (const w of ANGRY_WORDS) if (new RegExp(`\\b${w.replace(/ /g, "\\s+")}\\b`).test(lower)) score++;
  const letters = t.replace(/[^A-Za-z]/g, "");
  if (letters.length >= 12 && letters.replace(/[^A-Z]/g, "").length / letters.length > 0.7) score++;
  if (/!{3,}/.test(t)) score++;
  return score;
}

export function matchKeyword(text: string, keywords: string[]): string | null {
  const lower = text.toLowerCase();
  for (const k of keywords) {
    const kw = k.trim().toLowerCase();
    if (kw && new RegExp(`(^|[^\\p{L}\\p{N}])${kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "u").test(lower)) return k.trim();
  }
  return null;
}

/** What a customer message triggers, in priority order, or null to let the AI answer. */
export function detectHandover(text: string, s: HandoverSettings): { reason: HandoverReason; detail: string } | null {
  if (!s.enabled || !text?.trim()) return null;
  if (s.onHumanRequest && isHumanRequest(text)) return { reason: "human_request", detail: "Asked for a person" };
  const kw = matchKeyword(text, s.keywords);
  if (kw) return { reason: "keyword", detail: `Mentioned "${kw}"` };
  if (s.onNegativeSentiment && negativeScore(text) >= 2) return { reason: "negative_sentiment", detail: "Sounds upset" };
  return null;
}

export const REASON_LABEL: Record<HandoverReason, string> = {
  human_request: "Asked for a person",
  keyword: "Matched a handover keyword",
  negative_sentiment: "Sounds upset",
  low_confidence: "AI could not answer",
  staff: "Taken over by staff",
};
