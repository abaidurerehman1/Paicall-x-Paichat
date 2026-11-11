/**
 * CMP-07: limits that protect deliverability and the platform's reputation. Pure; unit-tested in
 * server/tests/cmp03-04-06-07.test.ts. Applied by server/messaging-limits/service.ts.
 */

/** Marketing messages per workspace (all channels) when the plan doesn't set its own. */
export const PLATFORM_MESSAGE_CAPS = { perHour: 2_000, perDay: 10_000 };

// ── Content ──────────────────────────────────────────────────────────────────────────

/** Phrases that spam filters weigh heavily (case-insensitive, whole phrase). */
const SPAM_PHRASES = [
  "100% free", "act now", "apply now", "buy now", "call now", "cash bonus", "click here", "click below", "dear friend", "double your",
  "earn money", "extra cash", "free money", "get paid", "guaranteed", "increase sales", "limited time", "lowest price", "make money",
  "miracle", "no cost", "no fees", "once in a lifetime", "order now", "risk-free", "risk free", "this isn't spam", "urgent", "winner",
  "you have been selected", "you've won", "congratulations you",
];
const SHORTENERS = /\b(bit\.ly|tinyurl\.com|goo\.gl|t\.co|ow\.ly|is\.gd|buff\.ly|rebrand\.ly|cutt\.ly)\//i;

export interface SpamScore { score: number; reasons: string[] }

/** 0 (clean) to 10. Blocks at SPAM_BLOCK, warns from SPAM_WARN. */
export const SPAM_WARN = 3;
export const SPAM_BLOCK = 6;

export function spamScore(text: string, subject = ""): SpamScore {
  const reasons: string[] = [];
  let score = 0;
  const all = `${subject}\n${text}`;
  const plain = all.replace(/<[^>]+>/g, " ");
  const words = plain.match(/[A-Za-z]{3,}/g) ?? [];
  const caps = words.filter((w) => w === w.toUpperCase());
  if (words.length >= 5 && caps.length / words.length > 0.3) { score += 2; reasons.push("Many words in CAPITALS"); }
  if (subject && subject.replace(/[^A-Za-z]/g, "").length >= 4 && subject === subject.toUpperCase()) { score += 2; reasons.push("Subject line in capitals"); }
  const bangs = (plain.match(/!/g) ?? []).length;
  if (/!!/.test(plain) || bangs > 3) { score += 1; reasons.push("Too many exclamation marks"); }
  const lower = plain.toLowerCase();
  const hits = SPAM_PHRASES.filter((p) => lower.includes(p));
  if (hits.length) { score += Math.min(4, hits.length); reasons.push(`Spam-like phrases: ${hits.slice(0, 5).map((h) => `"${h}"`).join(", ")}`); }
  if (SHORTENERS.test(all)) { score += 2; reasons.push("Link shorteners (use your own links)"); }
  const links = (all.match(/https?:\/\//gi) ?? []).length;
  if (links > 5) { score += 1; reasons.push(`${links} links`); }
  if (/\$\$|€€|£££/.test(plain)) { score += 1; reasons.push("Repeated currency symbols"); }
  return { score: Math.min(10, score), reasons };
}

/** Banned words (the platform's list) found in the text, whole words, case-insensitive. */
export function bannedIn(text: string, banned: string[]): string[] {
  const lower = text.toLowerCase();
  return [...new Set(banned.filter((w) => {
    const word = w.trim().toLowerCase();
    if (!word) return false;
    const esc = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}($|[^\\p{L}\\p{N}])`, "u").test(lower);
  }))];
}

export interface ContentVerdict { banned: string[]; spam: SpamScore; blocked: boolean; warning: boolean }

export function checkContent(text: string, subject: string, banned: string[]): ContentVerdict {
  const b = bannedIn(`${subject}\n${text}`, banned);
  const spam = spamScore(text, subject);
  return { banned: b, spam, blocked: b.length > 0 || spam.score >= SPAM_BLOCK, warning: spam.score >= SPAM_WARN };
}

// ── Reputation ───────────────────────────────────────────────────────────────────────

/** Emails sent before the rates are judged, and the rates that pause a campaign. */
export const MIN_SENT_TO_JUDGE = 40;
export const BOUNCE_PAUSE = 0.05;
export const COMPLAINT_PAUSE = 0.003;

export function shouldPause(s: { sent: number; bounced: number; complained: number }): { pause: boolean; reason: string | null } {
  if (s.sent < MIN_SENT_TO_JUDGE) return { pause: false, reason: null };
  const pct = (n: number) => `${(Math.round((n / s.sent) * 1000) / 10).toString()}%`;
  if (s.bounced / s.sent > BOUNCE_PAUSE) return { pause: true, reason: `Bounce rate ${pct(s.bounced)} (${s.bounced} of ${s.sent} emails) is above 5%` };
  if (s.complained / s.sent > COMPLAINT_PAUSE) return { pause: true, reason: `Spam complaints ${pct(s.complained)} (${s.complained} of ${s.sent} emails) are above 0.3%` };
  return { pause: false, reason: null };
}

/** When a capped message can go: the start of the next hour or day (UTC). */
export function nextWindow(window: "hour" | "day", now = new Date()): Date {
  const d = new Date(now);
  if (window === "hour") { d.setUTCMinutes(0, 0, 0); d.setUTCHours(d.getUTCHours() + 1); } else { d.setUTCHours(0, 0, 0, 0); d.setUTCDate(d.getUTCDate() + 1); }
  return d;
}
