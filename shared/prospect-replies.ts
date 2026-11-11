/**
 * PRO-07: what happens when a prospect answers outreach. The reply is classified by CMP-05 (interested, question,
 * not now, not interested, unsubscribe, wrong person); this decides the prospect's status and the AI's answer under
 * the workspace's policy: offer meeting times to an interested person, answer a question from the knowledge base,
 * book the time they pick. Pure; unit-tested in server/tests/pro05-07-cmp08-inb04.test.ts.
 */

export interface ProspectReplyPolicy {
  /** Act on prospects' replies at all (off: only the status changes and the owner is told). */
  enabled: boolean;
  /** Answer questions from the knowledge base: at once, after a person approves it, or never. */
  answerQuestions: "auto" | "approval" | "off";
  /** Reply to "interested" (and to answered questions) with free meeting times. */
  offerMeetings: boolean;
  /** Book the time the prospect picks from the offered ones. */
  autoBook: boolean;
  meetingMinutes: number;
  meetingTitle: string;
}

export const DEFAULT_PROSPECT_REPLY_POLICY: ProspectReplyPolicy = {
  enabled: true, answerQuestions: "auto", offerMeetings: true, autoBook: true, meetingMinutes: 30, meetingTitle: "Introduction call",
};

export function normalizeProspectReplyPolicy(raw: any, base: ProspectReplyPolicy = DEFAULT_PROSPECT_REPLY_POLICY): ProspectReplyPolicy {
  const r = raw && typeof raw === "object" ? raw : {};
  const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
  return {
    enabled: bool(r.enabled, base.enabled),
    answerQuestions: ["auto", "approval", "off"].includes(r.answerQuestions) ? r.answerQuestions : base.answerQuestions,
    offerMeetings: bool(r.offerMeetings, base.offerMeetings),
    autoBook: bool(r.autoBook, base.autoBook),
    meetingMinutes: r.meetingMinutes === undefined ? base.meetingMinutes : Math.max(15, Math.min(120, Math.round(Number(r.meetingMinutes) || base.meetingMinutes))),
    meetingTitle: r.meetingTitle === undefined ? base.meetingTitle : String(r.meetingTitle ?? "").trim().slice(0, 80) || base.meetingTitle,
  };
}

/** The prospect's status after a reply of this kind (null: leave it). */
export function statusForIntent(intent: string): "interested" | "lost" | null {
  if (intent === "interested") return "interested";
  if (intent === "not_interested" || intent === "wrong_person") return "lost";
  return null;
}

/** Hot replies notify the owner at once (high priority). */
export const HOT_INTENTS = ["interested", "question"];

export interface Slot { date: string; time: string; label: string }

const DAY = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function slotLabel(date: string, time: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const [h, min] = time.split(":").map(Number);
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${DAY[wd]} ${d} ${MONTH[m - 1]} at ${hh}${min ? `:${String(min).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}

/** Up to `n` times to offer: different days first, a morning and an afternoon when possible, not too soon. */
export function chooseSlots(days: Array<{ date: string; slots: string[] }>, n = 3, notBefore?: { date: string; time: string }): Slot[] {
  const ok = (date: string, time: string) => !notBefore || date > notBefore.date || (date === notBefore.date && time >= notBefore.time);
  const out: Slot[] = [];
  const preferred = ["10:00", "14:00", "11:00", "15:00", "09:30", "16:00"];
  for (let pass = 0; pass < 2 && out.length < n; pass++) {
    for (const d of days) {
      if (out.length >= n) break;
      const free = d.slots.filter((t) => ok(d.date, t) && !out.some((s) => s.date === d.date && s.time === t));
      if (!free.length || (pass === 0 && out.some((s) => s.date === d.date))) continue;
      const wantAfternoon = out.length % 2 === 1;
      const pick = preferred.find((t) => free.includes(t) && (Number(t.slice(0, 2)) >= 12) === wantAfternoon)
        ?? free.find((t) => (Number(t.slice(0, 2)) >= 12) === wantAfternoon) ?? free[0];
      out.push({ date: d.date, time: pick, label: slotLabel(d.date, pick) });
    }
  }
  return out.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

const ORDINAL: Record<string, number> = { first: 0, "1st": 0, one: 0, second: 1, "2nd": 1, two: 1, third: 2, "3rd": 2, three: 2 };
const DAY_RE = /\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/i;

/**
 * Which offered time a reply picks: "2", "option 1", "the second one", "Tuesday works", "10am", "Thu 3pm" …
 * null when it is unclear (or several fit), so a person is asked instead of guessing.
 */
export function pickSlot(text: string, slots: Slot[]): number | null {
  const t = text.toLowerCase().replace(/\s+/g, " ").trim();
  if (!slots.length || !t) return null;
  if (/\b(none|neither|no|not|can't|cannot|other time|another time)\b/.test(t) && !/\b(no problem|works)\b/.test(t)) return null;
  const num = /^(?:option\s*|#|number\s*)?([1-9])\b|\b(?:option|number|#)\s*([1-9])\b/.exec(t);
  if (num) { const i = Number(num[1] ?? num[2]) - 1; return i < slots.length ? i : null; }
  for (const [w, i] of Object.entries(ORDINAL)) if (new RegExp(`\\b${w}\\b`).test(t) && i < slots.length) return i;
  const day = DAY_RE.exec(t)?.[1];
  const time = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/.exec(t.replace(DAY_RE, ""));
  const fits = slots.map((s, i) => ({ s, i })).filter(({ s }) => {
    if (day && !s.label.toLowerCase().startsWith(day)) return false;
    if (time) {
      let h = Number(time[1]);
      if (time[3] === "pm" && h < 12) h += 12;
      if (time[3] === "am" && h === 12) h = 0;
      if (!time[3] && h < 8) h += 12; // "3" means 3 pm for a meeting
      const m = Number(time[2] ?? 0);
      const [sh, sm] = s.time.split(":").map(Number);
      if (sh !== h || sm !== m) return false;
    }
    return !!(day || time);
  });
  return fits.length === 1 ? fits[0].i : null;
}

/** The message offering the times (the same text for email, SMS and WhatsApp). */
export function offerText(opts: { firstName: string | null; slots: Slot[]; minutes: number; title: string; business: string | null; intro?: string }): string {
  const hi = `Hi ${opts.firstName || "there"},`;
  const lines = opts.slots.map((s, i) => `${i + 1}. ${s.label}`).join("\n");
  return `${hi}\n\n${opts.intro ? `${opts.intro}\n\n` : ""}Thanks for your reply. Would one of these times suit you for a ${opts.minutes}-minute ${opts.title.toLowerCase()}?\n\n${lines}\n\nJust reply with 1, 2 or 3${opts.slots.length < 3 ? " (or the time)" : ""}, or suggest another time.${opts.business ? `\n\n${opts.business}` : ""}`;
}

export function confirmText(opts: { firstName: string | null; slot: Slot; minutes: number; title: string; business: string | null; manageUrl?: string | null }): string {
  return `Hi ${opts.firstName || "there"},\n\nBooked: ${opts.title} on ${opts.slot.label} (${opts.minutes} minutes). You'll get a reminder before it.${opts.manageUrl ? `\n\nNeed to change it? ${opts.manageUrl}` : ""}${opts.business ? `\n\n${opts.business}` : ""}`;
}
