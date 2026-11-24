/**
 * AGT-05: performance of each AI employee, from its calls (the CAL-11 call facts, so numbers reconcile with campaign
 * analytics) and its chat conversations (web chat, WhatsApp, SMS, email, Messenger…). Pure; unit-tested in
 * server/tests/cal13-agt05-06-fin07.test.ts.
 */
import { isAppointment, isConnected, isInterested, type CallFact } from "./campaign-analytics";

export interface ChatFact {
  conversationId: string;
  channel: string;
  startedAt: string; // first AI reply in the period (ISO)
  localDay: string;
  contactName: string | null;
  qualified: boolean;
  booked: boolean;
  escalated: boolean;
}

export const CHANNELS = ["all", "voice", "chat"] as const;
export type ChannelFilter = (typeof CHANNELS)[number];

export interface AgentKpis {
  conversations: number;
  calls: number;
  chats: number;
  connected: number;
  connectionRate: number | null; // % of calls answered by a person
  avgDurationSec: number | null; // connected calls
  qualified: number;
  appointments: number;
  conversion: number | null; // appointments per handled conversation (connected call or chat), %
  positive: number;
  withSentiment: number;
  sentimentScore: number | null; // % positive among calls with a sentiment
  escalations: number;
  credits: number;
}

export const KPI_KEYS = ["conversations", "connected", "qualified", "appointments", "escalations", "negative"] as const;
export type KpiKey = (typeof KPI_KEYS)[number];

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/**
 * The account's chats with each conversation once, however many employees replied in it (a thread can move from one
 * employee to another): its earliest start, and a result any of them reached.
 */
export function oncePerConversation<T extends ChatFact>(chats: T[]): T[] {
  const by = new Map<string, T>();
  for (const c of chats) {
    const seen = by.get(c.conversationId);
    if (!seen) { by.set(c.conversationId, c); continue; }
    const first = seen.startedAt <= c.startedAt ? seen : c;
    by.set(c.conversationId, {
      ...first, qualified: seen.qualified || c.qualified, booked: seen.booked || c.booked, escalated: seen.escalated || c.escalated,
    });
  }
  return [...by.values()];
}

/** Which facts count for a filter. */
export function scoped(calls: CallFact[], chats: ChatFact[], channel: ChannelFilter) {
  return { calls: channel === "chat" ? [] : calls, chats: channel === "voice" ? [] : chats };
}

export function agentKpis(callsIn: CallFact[], chatsIn: ChatFact[], channel: ChannelFilter = "all"): AgentKpis {
  const { calls, chats } = scoped(callsIn, chatsIn, channel);
  const connected = calls.filter(isConnected);
  const withSentiment = calls.filter((c) => c.sentiment);
  const positive = withSentiment.filter((c) => /positive/i.test(String(c.sentiment))).length;
  const appointments = calls.filter(isAppointment).length + chats.filter((c) => c.booked).length;
  const durations = connected.map((c) => c.durationSec ?? 0);
  return {
    conversations: calls.length + chats.length,
    calls: calls.length,
    chats: chats.length,
    connected: connected.length,
    connectionRate: pct(connected.length, calls.length),
    avgDurationSec: durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : null,
    qualified: calls.filter(isInterested).length + chats.filter((c) => c.qualified).length,
    appointments,
    conversion: pct(appointments, connected.length + chats.length),
    positive,
    withSentiment: withSentiment.length,
    sentimentScore: pct(positive, withSentiment.length),
    escalations: calls.filter((c) => c.escalated).length + chats.filter((c) => c.escalated).length,
    credits: calls.reduce((s, c) => s + (c.credits || 0), 0),
  };
}

/** The calls and chats behind one number (drill-down). */
export function behind(kpi: KpiKey, callsIn: CallFact[], chatsIn: ChatFact[], channel: ChannelFilter = "all") {
  const { calls, chats } = scoped(callsIn, chatsIn, channel);
  switch (kpi) {
    case "conversations": return { calls, chats };
    case "connected": return { calls: calls.filter(isConnected), chats: [] };
    case "qualified": return { calls: calls.filter(isInterested), chats: chats.filter((c) => c.qualified) };
    case "appointments": return { calls: calls.filter(isAppointment), chats: chats.filter((c) => c.booked) };
    case "escalations": return { calls: calls.filter((c) => c.escalated), chats: chats.filter((c) => c.escalated) };
    case "negative": return { calls: calls.filter((c) => /negative/i.test(String(c.sentiment ?? ""))), chats: [] };
  }
}

export interface TrendPoint { day: string; conversations: number; connected: number; appointments: number }

/** One point per day of the period (days without activity included), in the account's time zone. */
export function trend(callsIn: CallFact[], chatsIn: ChatFact[], channel: ChannelFilter, days: string[]): TrendPoint[] {
  const { calls, chats } = scoped(callsIn, chatsIn, channel);
  const by = new Map(days.map((d) => [d, { day: d, conversations: 0, connected: 0, appointments: 0 }]));
  for (const c of calls) {
    const p = by.get(c.localDay);
    if (!p) continue;
    p.conversations++;
    if (isConnected(c)) p.connected++;
    if (isAppointment(c)) p.appointments++;
  }
  for (const c of chats) {
    const p = by.get(c.localDay);
    if (!p) continue;
    p.conversations++;
    if (c.booked) p.appointments++;
  }
  return [...by.values()];
}

/** Every day from `from` to `to` inclusive (YYYY-MM-DD), at most 366. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`) && out.length < 366; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
