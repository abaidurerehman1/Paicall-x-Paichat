/**
 * CAL-11: campaign analytics from one row per call (a "call fact"). Pure; unit-tested in server/tests/cal09-12.test.ts.
 * The server builds the facts from the raw call records (server/campaign-analytics/service.ts) and the same facts
 * are exported as CSV, with a 0/1 column per funnel stage, so every number reconciles with the records.
 *
 * Funnel (each stage is a subset of the one before, except that "interested" needs only a connected call):
 *   dialed        every call the campaign placed (live calls included)
 *   connected     answered by a person (not voicemail, busy, no answer or failed)
 *   over 30 s     connected and the conversation lasted more than 30 seconds
 *   interested    connected and the outcome (CAL-07) is "interested" or "appointment booked", or an appointment was booked
 *   appointment   an appointment was booked on the call
 */
import type { CallResult } from "./campaign-dialing";

export interface CallFact {
  table: string;
  id: string;
  startedAt: string; // ISO
  durationSec: number | null;
  result: CallResult | null; // null while the call is live
  outcome: string | null;
  booked: boolean;
  credits: number;
  agentId: string | null;
  agentName: string | null;
  variantId: string | null;
  variantName: string | null;
  callerId: string | null;
  contactName: string | null;
  phone: string | null;
  /** In the campaign's time zone. */
  localDay: string; // YYYY-MM-DD
  localHour: number; // 0–23
  localDow: number; // 0 = Sunday
  /** AGT-05: the call's sentiment (positive / neutral / negative), escalated or transferred, inbound or outbound. */
  sentiment?: string | null;
  escalated?: boolean;
  direction?: string | null;
}

export const CONVERSATION_SECONDS = 30;
export const POSITIVE_OUTCOMES = ["interested", "appointment_booked"];

export const isConnected = (f: CallFact) => f.result === "answered";
export const isConversation = (f: CallFact) => isConnected(f) && (f.durationSec ?? 0) > CONVERSATION_SECONDS;
export const isAppointment = (f: CallFact) => isConnected(f) && (f.booked || f.outcome === "appointment_booked");
export const isInterested = (f: CallFact) => isConnected(f) && (POSITIVE_OUTCOMES.includes(f.outcome ?? "") || isAppointment(f));

export interface Funnel { dialed: number; connected: number; conversations: number; interested: number; appointments: number }

export function funnel(facts: CallFact[]): Funnel {
  const f: Funnel = { dialed: 0, connected: 0, conversations: 0, interested: 0, appointments: 0 };
  for (const x of facts) {
    f.dialed++;
    if (isConnected(x)) f.connected++;
    if (isConversation(x)) f.conversations++;
    if (isInterested(x)) f.interested++;
    if (isAppointment(x)) f.appointments++;
  }
  return f;
}

export interface Costs { credits: number; perConnected: number | null; perInterested: number | null; perAppointment: number | null }

const per = (credits: number, n: number) => (n > 0 ? Math.round((credits / n) * 100) / 100 : null);

export function costs(facts: CallFact[], fn = funnel(facts)): Costs {
  const credits = facts.reduce((s, f) => s + (f.credits || 0), 0);
  return { credits, perConnected: per(credits, fn.connected), perInterested: per(credits, fn.interested), perAppointment: per(credits, fn.appointments) };
}

export interface BreakdownRow extends Funnel { key: string; label: string; credits: number; connectRate: number | null; interestRate: number | null }

export const BREAKDOWNS = ["outcome", "hour", "day", "agent", "variant", "callerId"] as const;
export type BreakdownKind = (typeof BREAKDOWNS)[number];

const rate = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

function keyOf(f: CallFact, kind: BreakdownKind): [string, string] | null {
  switch (kind) {
    case "outcome": return [f.outcome ?? (f.result ?? "live"), f.outcome ?? f.result ?? "live"];
    case "hour": return [String(f.localHour).padStart(2, "0"), `${String(f.localHour).padStart(2, "0")}:00`];
    case "day": return [f.localDay, f.localDay];
    case "agent": return [f.agentId ?? "none", f.agentName ?? "No agent"];
    case "variant": return f.variantId ? [f.variantId, f.variantName ?? "Variant"] : null;
    case "callerId": return [f.callerId ?? "none", f.callerId ?? "Unknown"];
  }
}

export function breakdown(facts: CallFact[], kind: BreakdownKind): BreakdownRow[] {
  const groups = new Map<string, { label: string; facts: CallFact[] }>();
  for (const f of facts) {
    const k = keyOf(f, kind);
    if (!k) continue;
    if (!groups.has(k[0])) groups.set(k[0], { label: k[1], facts: [] });
    groups.get(k[0])!.facts.push(f);
  }
  const rows = [...groups.entries()].map(([key, g]) => {
    const fn = funnel(g.facts);
    return { key, label: g.label, ...fn, credits: g.facts.reduce((s, f) => s + (f.credits || 0), 0), connectRate: rate(fn.connected, fn.dialed), interestRate: rate(fn.interested, fn.connected) };
  });
  return kind === "hour" || kind === "day" ? rows.sort((a, b) => a.key.localeCompare(b.key)) : rows.sort((a, b) => b.dialed - a.dialed);
}

export interface HeatCell { dow: number; hour: number; dialed: number; connected: number; rate: number | null }

/** Calls and connection rate per weekday × hour (campaign time zone). */
export function heatmap(facts: CallFact[]): HeatCell[] {
  const cells: HeatCell[] = [];
  for (let dow = 0; dow < 7; dow++) for (let hour = 0; hour < 24; hour++) cells.push({ dow, hour, dialed: 0, connected: 0, rate: null });
  for (const f of facts) {
    if (f.result === null) continue; // live: not decided yet
    const c = cells[f.localDow * 24 + f.localHour];
    c.dialed++;
    if (isConnected(f)) c.connected++;
  }
  for (const c of cells) c.rate = rate(c.connected, c.dialed);
  return cells;
}

/**
 * The best hours to call: hours of the day (all weekdays together) by connection rate, among hours with enough
 * calls (at least 5, or a tenth of the busiest hour). Ties go to the hour with more calls.
 */
export function bestHours(facts: CallFact[], top = 3): Array<{ hour: number; dialed: number; connected: number; rate: number }> {
  const byHour = Array.from({ length: 24 }, (_, hour) => ({ hour, dialed: 0, connected: 0, rate: 0 }));
  for (const f of facts) {
    if (f.result === null) continue;
    byHour[f.localHour].dialed++;
    if (isConnected(f)) byHour[f.localHour].connected++;
  }
  const busiest = Math.max(...byHour.map((h) => h.dialed));
  const min = Math.max(5, Math.ceil(busiest / 10));
  return byHour
    .filter((h) => h.dialed >= min)
    .map((h) => ({ ...h, rate: rate(h.connected, h.dialed) ?? 0 }))
    .sort((a, b) => b.rate - a.rate || b.dialed - a.dialed)
    .slice(0, top);
}

/** One CSV row per call with a 0/1 column per funnel stage: the sums are the funnel. */
export function factsCsv(facts: CallFact[]): string {
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d[\d ().-]*$/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ["call_table", "call_id", "started_at", "contact", "phone", "duration_s", "result", "outcome", "dialed", "connected", "over_30s", "interested", "appointment", "credits", "agent", "variant", "caller_id"];
  const lines = facts.map((f) => [
    f.table, f.id, f.startedAt, f.contactName, f.phone, f.durationSec, f.result ?? "live", f.outcome, 1,
    +isConnected(f), +isConversation(f), +isInterested(f), +isAppointment(f), f.credits, f.agentName, f.variantName, f.callerId,
  ].map(esc).join(","));
  return [head.join(","), ...lines].join("\r\n");
}

/** The parts of a weekday×hour in a zone, for a UTC instant. */
export function localParts(iso: string | Date, zone: string): { day: string; hour: number; dow: number } {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short",
  }).formatToParts(d).map((x) => [x.type, x.value]));
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24, dow };
}
