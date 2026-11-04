/**
 * HHO-05: the guest concierge — pure rules shared by the server, the settings page and the tests.
 *   messageDueAt()      when each scheduled message is due for a booking (property's time zone)
 *   renderTemplate()    fills {placeholders}; a line whose placeholders are all empty is dropped
 *   policyRequest()     early check-in, late check-out, discounts, refunds, extra guests, pets,
 *                       parties, date changes → escalated to the host, never promised
 *   isWifiQuestion()    answered from the property's own data
 *   looksEnglish()      decides whether a message needs translating into the guest's language
 */
import { zonedInstant } from "./maintenance-quotes";

export const CONCIERGE_MESSAGES = ["confirmation", "pre_arrival", "check_in", "mid_stay", "checkout_reminder", "review_request"] as const;
export type ConciergeMessage = (typeof CONCIERGE_MESSAGES)[number];
export const CONCIERGE_MESSAGE_LABEL: Record<ConciergeMessage, string> = {
  confirmation: "Booking confirmation", pre_arrival: "Before arrival", check_in: "Check-in instructions", mid_stay: "Mid-stay check",
  checkout_reminder: "Check-out reminder", review_request: "Review request",
};

/** time = local HH:MM it is sent; days = days before arrival (pre-arrival) / after check-out (review); minNights for the mid-stay check. */
export type MessageConfig = { enabled: boolean; template: string; time: string; days: number };
export type ConciergeConfig = { enabled: boolean; approvalMode: boolean; escalate: boolean; enabledAt: string | null; messages: Record<ConciergeMessage, MessageConfig> };

export const DEFAULT_TEMPLATES: Record<ConciergeMessage, string> = {
  confirmation: "Hi {guest_name}, thank you for booking {property_name}! Your stay: {check_in_date} → {check_out_date}. We'll send the check-in details before you arrive. Any questions, just reply here.",
  pre_arrival: "Hi {guest_name}, your stay at {property_name} starts on {check_in_date}. Check-in is from {check_in_time} at {address}. We'll send the door details on the day. Is there anything you need before you arrive?",
  check_in: "Welcome, {guest_name}! Check-in today from {check_in_time} at {address}.\n{access}\nWi-Fi: {wifi_name} / {wifi_password}\n{check_in_instructions}",
  mid_stay: "Hi {guest_name}, we hope you're enjoying {property_name}! Is everything working well? Let us know if you need anything.",
  checkout_reminder: "Hi {guest_name}, a reminder that check-out is tomorrow ({check_out_date}) by {check_out_time}.\n{check_out_instructions}\nSafe travels!",
  review_request: "Thank you for staying at {property_name}, {guest_name}! If you enjoyed it, a review would mean a lot to us.",
};

export const DEFAULT_CONCIERGE: ConciergeConfig = {
  enabled: false, approvalMode: true, escalate: true, enabledAt: null,
  messages: {
    confirmation: { enabled: true, template: DEFAULT_TEMPLATES.confirmation, time: "00:00", days: 0 },
    pre_arrival: { enabled: true, template: DEFAULT_TEMPLATES.pre_arrival, time: "10:00", days: 3 },
    check_in: { enabled: true, template: DEFAULT_TEMPLATES.check_in, time: "09:00", days: 0 },
    mid_stay: { enabled: true, template: DEFAULT_TEMPLATES.mid_stay, time: "11:00", days: 3 },
    checkout_reminder: { enabled: true, template: DEFAULT_TEMPLATES.checkout_reminder, time: "18:00", days: 1 },
    review_request: { enabled: true, template: DEFAULT_TEMPLATES.review_request, time: "12:00", days: 1 },
  },
};

const at = (date: string, plusDays: number, hhmm: string, zone: string) => {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = hhmm.split(":").map(Number);
  return zonedInstant(y, m, d + plusDays, h, min, zone);
};
const nightsOf = (checkIn: string, checkOut: string) => Math.round((Date.parse(`${checkOut}T12:00:00Z`) - Date.parse(`${checkIn}T12:00:00Z`)) / 86_400_000);

/**
 * When the message is due for this stay (null = not for this stay). The confirmation is due when
 * the booking was made; mid-stay only for stays of at least `days` nights (in the middle).
 */
export function messageDueAt(kind: ConciergeMessage, cfg: MessageConfig, stay: { checkIn: string; checkOut: string; createdAt: Date }, zone: string): Date | null {
  const nights = nightsOf(stay.checkIn, stay.checkOut);
  switch (kind) {
    case "confirmation": return stay.createdAt;
    case "pre_arrival": return at(stay.checkIn, -cfg.days, cfg.time, zone);
    case "check_in": return at(stay.checkIn, 0, cfg.time, zone);
    case "mid_stay": return nights >= Math.max(2, cfg.days) ? at(stay.checkIn, Math.floor(nights / 2), cfg.time, zone) : null;
    case "checkout_reminder": return nights >= 2 ? at(stay.checkOut, -cfg.days, cfg.time, zone) : null;
    case "review_request": return at(stay.checkOut, cfg.days, cfg.time, zone);
  }
}

/**
 * Should it go now? Due, not more than a day late, and not due before the booking existed — except
 * the confirmation and the check-in instructions, which a last-minute guest still needs.
 */
export function isDueNow(dueAt: Date | null, kind: ConciergeMessage, createdAt: Date, now: Date) {
  if (!dueAt) return false;
  if (dueAt.getTime() > now.getTime() || now.getTime() - dueAt.getTime() > 24 * 3_600_000) return false;
  return kind === "confirmation" || kind === "check_in" || dueAt.getTime() >= createdAt.getTime();
}

/** Fills {name} placeholders. A line made only of empty placeholders (and punctuation) is dropped. */
export function renderTemplate(template: string, vars: Record<string, string | null | undefined>) {
  return template.split("\n").map((line) => {
    const keys = [...line.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    if (keys.length && keys.every((k) => !vars[k])) {
      const rest = line.replace(/\{\w+\}/g, "").replace(/[\s/:,.\-–—]+/g, "");
      if (rest.length <= 12) return null; // "Wi-Fi:  / " with no Wi-Fi → nothing to say
    }
    return line.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "").replace(/[ \t]+$/, "");
  }).filter((l): l is string => l !== null).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export const POLICY_TOPICS = ["early_check_in", "late_check_out", "discount", "refund", "extra_guests", "pets", "party", "change_dates"] as const;
export type PolicyTopic = (typeof POLICY_TOPICS)[number];
export const POLICY_TOPIC_LABEL: Record<PolicyTopic, string> = {
  early_check_in: "early check-in", late_check_out: "late check-out", discount: "a discount", refund: "a refund",
  extra_guests: "extra guests", pets: "bringing a pet", party: "an event or party", change_dates: "changing the dates",
};
const POLICY: Array<[PolicyTopic, RegExp]> = [
  ["early_check_in", /\b(early (check[\s-]?in|arrival)|check[\s-]?in (early|earlier|before)|arrive (early|earlier|before)|come (in )?earlier|drop (off )?(our|my|the) (bags|luggage|suitcases?) (early|before))\b/],
  ["late_check_out", /\b(late (check[\s-]?out|checkout|departure)|check[\s-]?out (late|later)|leave (later|late)|stay (until|till) (later|\d))\b/],
  ["discount", /\b(discount|cheaper|lower (the )?price|better (price|rate|deal)|reduce (the )?price|any (deal|offer)s?)\b/],
  ["refund", /\b(refund|money back|reimburse|compensation|compensate)\b/],
  ["extra_guests", /\b(extra (guest|person|people|adult)s?|(one|two|\d) more (guest|person|people|adult)s?|additional (guest|person|people)s?|bring (a )?friends?)\b/],
  ["pets", /\b(pets?|dogs?|cats?|puppy)\b/],
  ["party", /\b(party|parties|celebration|gathering|wedding)\b|\b(host|have|hold|throw) (an?|our|my) (event|get-together)\b/],
  ["change_dates", /\b(change (my |our |the )?(dates|booking|reservation)|extend (my |our |the )?(stay|booking)|extra night|one more night|another night|move (my |our |the )?(dates|booking))\b/],
];

/** The out-of-policy request in a guest's message, if any (only when they are asking for it). */
export function policyRequest(text: string): PolicyTopic | null {
  const t = ` ${text.toLowerCase().replace(/\s+/g, " ")} `;
  for (const [topic, re] of POLICY) if (re.test(t)) return topic;
  return null;
}

export function isWifiQuestion(text: string) {
  const t = text.toLowerCase();
  return /\b(wi-?fi|wlan|wireless|internet)\b/.test(t) && /\b(password|pass ?word|code|network|name|ssid|connect|login|log in|key)\b|\?/.test(t) && !/\b(not working|doesn'?t work|isn'?t working|slow|down|broken|keeps? (dropping|disconnecting))\b/.test(t);
}

const STOP = /\b(the|and|is|are|you|your|we|our|my|i|to|for|of|please|thanks?|thank you|hi|hello|what|where|when|how|can|could|is there|do|does)\b/g;
/** Rough: mostly ASCII letters and a few common English words. Unsure → false (translation only costs a call). */
export function looksEnglish(text: string) {
  const letters = text.replace(/[^\p{L}]/gu, "");
  if (!letters.length) return true;
  const ascii = letters.replace(/[^A-Za-z]/g, "").length / letters.length;
  const words = (text.toLowerCase().match(STOP) ?? []).length;
  return ascii > 0.9 && (words >= 1 || letters.length < 12);
}
