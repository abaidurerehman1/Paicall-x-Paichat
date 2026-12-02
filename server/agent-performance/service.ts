/**
 * AGT-05: the agent performance dashboard. One row per AI employee (AGT-01: its voice agent, incoming agent and chatbot):
 *   calls   the CAL-11 call facts of its voice or incoming agent (campaign and inbound), so campaign analytics reconcile
 *   chats   conversations it answered in the period on a text channel (web chat, WhatsApp, SMS, email, Messenger…):
 *           by its chatbot, or by its phone agent (WhatsApp / email it sent during or after a call); once per conversation.
 *           qualified = a lead from the conversation qualified (INB-06) or booked; booked = an appointment the
 *           chatbot made in it; escalated = handed to a person (CHT-04)
 * The period is whole days in the account's time zone. Every number opens the conversations behind it.
 */
import { pool } from "../db";
import { utcQuery } from "../utils/utc-query";
import { getWorkspaceSettings } from "../services/workspace";
import { listEmployees } from "../ai-employees/service";
import { callFacts } from "../campaign-analytics/service";
import { addDays, todayIn, zonedToUtc } from "../utils/zoned-time";
import { localParts, type CallFact } from "@shared/campaign-analytics";
import { CALL_RESULT_LABEL } from "@shared/campaign-dialing";
import { agentKpis, behind, CHANNELS, daysBetween, KPI_KEYS, oncePerConversation, trend, type ChannelFilter, type ChatFact, type KpiKey } from "@shared/agent-performance";

export class PerformanceError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface Period { from: string; to: string; zone: string; start: Date; end: Date }

/** Whole days from–to (default: the last 30 days) in the account's zone. */
export async function periodOf(userId: string, q: { from?: unknown; to?: unknown }): Promise<Period> {
  const zone = (await getWorkspaceSettings(userId)).timezone || "UTC";
  const today = todayIn(zone);
  const to = q.to ? String(q.to) : today;
  const from = q.from ? String(q.from) : addDays(to, -29);
  if (!DATE.test(from) || !DATE.test(to) || from > to) throw new PerformanceError(400, "Dates: from and to as YYYY-MM-DD, from before to");
  if (daysBetween(from, to).length > 366) throw new PerformanceError(400, "At most a year at a time");
  return { from, to, zone, start: zonedToUtc(from, "00:00", zone), end: zonedToUtc(addDays(to, 1), "00:00", zone) };
}

export const channelOf = (v: unknown): ChannelFilter => ((CHANNELS as readonly string[]).includes(String(v)) ? String(v) as ChannelFilter : "all");

/** The employee's agents and chatbot: whatever it answers with (calls and messages record one of these). */
const workerIds = (e: any): string[] => [e.links?.agentId, e.links?.incomingAgentId, e.links?.chatbotId].filter(Boolean);

/**
 * Text conversations the employees' chatbots and agents answered in the period: one fact per conversation and
 * chatbot / agent that replied in it (a WhatsApp thread can move from one employee to another). The replier is the
 * message's chatbotId or agentId (set by the chatbot and by the phone agent's WhatsApp tool), else its sender (web
 * chat, agent emails), else the conversation's chatbot. Each employee is credited with its own work only:
 *   booked     an appointment that chatbot / agent made in the conversation (bookings record who made them; an older one
 *              without that counts for each)
 *   escalated  handed to a person in the period, after its first reply
 *   startedAt  its first reply in the period
 */
async function chatFacts(userId: string, ids: string[], p: Period): Promise<Array<ChatFact & { workerId: string }>> {
  if (!ids.length) return [];
  const { rows } = await utcQuery(pool,
    `SELECT c.id, c.channel, x.bot, x.first_ai,
            nullif(btrim(coalesce(gc.display_name, concat_ws(' ', gc.first_name, gc.last_name))), '') AS contact_name,
            EXISTS (SELECT 1 FROM leads l WHERE l.conversation_id = c.id AND (l.qualification_status = 'qualified' OR l.has_appointment)) AS qualified,
            EXISTS (SELECT 1 FROM appointments ap WHERE ap.user_id = $1 AND ap.metadata->>'conversationId' = c.id
                      AND coalesce(ap.metadata->>'agentId', x.bot) = x.bot AND coalesce(ap.status, '') NOT IN ('cancelled', 'canceled')) AS booked,
            EXISTS (SELECT 1 FROM handover_events h WHERE h.conversation_id = c.id AND h.requested_at >= x.first_ai AND h.requested_at < $4) AS escalated
     FROM conversations c
     CROSS JOIN LATERAL (
       SELECT coalesce(m.metadata->>'chatbotId', m.metadata->>'agentId', m.sender_id, CASE WHEN c.agent_type = 'chatbot' THEN c.agent_id END) AS bot,
              min(m.occurred_at) AS first_ai
       FROM conversation_messages m
       WHERE m.conversation_id = c.id AND m.sender_type = 'ai' AND m.kind <> 'call' AND m.occurred_at >= $3 AND m.occurred_at < $4
       GROUP BY 1
     ) x
     LEFT JOIN global_contacts gc ON gc.id = c.global_contact_id
     WHERE c.user_id = $1 AND c.channel <> 'call' AND x.bot = ANY ($2::varchar[])`,
    [userId, ids, p.start, p.end]);
  return rows.map((r) => ({
    conversationId: r.id, workerId: r.bot, channel: r.channel, startedAt: new Date(r.first_ai).toISOString(), localDay: localParts(new Date(r.first_ai), p.zone).day,
    contactName: r.contact_name ?? null, qualified: r.qualified === true, booked: r.booked === true, escalated: r.escalated === true,
  }));
}

async function factsFor(userId: string, p: Period) {
  const employees = await listEmployees(userId);
  const agentIds = employees.flatMap((e: any) => [e.links?.agentId, e.links?.incomingAgentId]).filter(Boolean) as string[];
  const [calls, chats] = await Promise.all([
    agentIds.length ? callFacts(userId, null, { from: p.start, to: p.end }, p.zone, agentIds) : Promise.resolve([] as CallFact[]),
    chatFacts(userId, employees.flatMap(workerIds), p),
  ]);
  return { employees, calls, chats };
}

/** One employee's calls and chats, on every channel it works on (a chat its chatbot and its agent both replied in counts once). */
function mine<T extends ChatFact & { workerId: string }>(e: any, calls: CallFact[], chats: T[]) {
  const ids = new Set(workerIds(e));
  return {
    calls: calls.filter((c) => c.agentId !== null && ids.has(c.agentId)),
    chats: oncePerConversation(chats.filter((c) => ids.has(c.workerId))),
  };
}

export async function performance(userId: string, q: Record<string, unknown>) {
  const p = await periodOf(userId, q);
  const channel = channelOf(q.channel);
  const { employees, calls, chats } = await factsFor(userId, p);
  const rows = employees.map((e: any) => {
    const f = mine(e, calls, chats);
    return {
      id: e.id as string, name: e.name as string, role: (e.role ?? null) as string | null, status: e.status as string,
      agentId: (e.links?.agentId ?? null) as string | null, chatbotId: (e.links?.chatbotId ?? null) as string | null,
      kpis: agentKpis(f.calls, f.chats, channel),
    };
  });
  return { period: { from: p.from, to: p.to, zone: p.zone }, channel, employees: rows, totals: agentKpis(calls, oncePerConversation(chats), channel) };
}

export async function employeeTrend(userId: string, employeeId: string, q: Record<string, unknown>) {
  const p = await periodOf(userId, q);
  const { employees, calls, chats } = await factsFor(userId, p);
  const e = employees.find((x: any) => x.id === employeeId);
  if (!e) throw new PerformanceError(404, "AI employee not found");
  const f = mine(e, calls, chats);
  return { period: { from: p.from, to: p.to, zone: p.zone }, points: trend(f.calls, f.chats, channelOf(q.channel), daysBetween(p.from, p.to)) };
}

/** The conversations behind one number, each with its conversation in the inbox. */
export async function employeeItems(userId: string, employeeId: string, q: Record<string, unknown>) {
  const kpi = String(q.kpi ?? "") as KpiKey;
  if (!(KPI_KEYS as readonly string[]).includes(kpi)) throw new PerformanceError(400, `kpi: one of ${KPI_KEYS.join(", ")}`);
  const p = await periodOf(userId, q);
  const { employees, calls, chats } = await factsFor(userId, p);
  const e = employees.find((x: any) => x.id === employeeId);
  if (!e) throw new PerformanceError(404, "AI employee not found");
  const f = mine(e, calls, chats);
  const b = behind(kpi, f.calls, f.chats, channelOf(q.channel));
  const callRows = b.calls.slice(-500);
  const { rows: links } = callRows.length ? await utcQuery(pool,
    `SELECT m.source_type, m.source_id, m.conversation_id FROM conversation_messages m
     WHERE m.user_id = $1 AND m.kind = 'call' AND (m.source_type, m.source_id) IN (SELECT * FROM unnest($2::text[], $3::varchar[]))`,
    [userId, callRows.map((c) => c.table), callRows.map((c) => c.id)]) : { rows: [] as any[] };
  const conv = new Map(links.map((l) => [`${l.source_type}:${l.source_id}`, l.conversation_id as string]));
  const items = [
    ...callRows.map((c) => ({
      kind: "call" as const, id: c.id, table: c.table, at: c.startedAt, who: c.contactName || c.phone, channel: "call",
      detail: [c.result ? CALL_RESULT_LABEL[c.result] : "Live", c.outcome?.replace(/_/g, " "), c.durationSec ? `${c.durationSec}s` : null, c.sentiment].filter(Boolean).join(" · "),
      conversationId: conv.get(`${c.table}:${c.id}`) ?? null,
    })),
    ...b.chats.slice(-500).map((c) => ({
      kind: "chat" as const, id: c.conversationId, table: null, at: c.startedAt, who: c.contactName, channel: c.channel,
      detail: [c.qualified && "qualified", c.booked && "appointment", c.escalated && "handed to a person"].filter(Boolean).join(" · "),
      conversationId: c.conversationId,
    })),
  ].sort((a, b2) => b2.at.localeCompare(a.at));
  return { kpi, total: b.calls.length + b.chats.length, items };
}
