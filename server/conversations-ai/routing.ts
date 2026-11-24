/**
 * Several AI employees on one messaging channel (WhatsApp, SMS, email, Messenger / Instagram).
 *
 *   Team       the channel's own setting keeps its main employee; the others ticked in Settings → Messaging are kept in
 *              ai_channel_teams. With none ticked, nothing changes: the main employee answers.
 *   Routing    a new conversation goes to the employee whose name, role, instructions and documents fit what the
 *              customer wrote (one short AI call). That employee keeps the conversation (conversations.agent_id, which
 *              the inbox shows). A greeting or an unclear message is answered by the main employee and routed again
 *              on the next message. Any failure falls back to the main employee: a customer always gets an answer.
 */
import { pool } from "../db";
import { getOpenAIBaseUrl, getOpenAIKey } from "../modules/chat/chat-text";

export const TEAM_CHANNELS = ["whatsapp", "sms", "email", "messenger"] as const;
export type TeamChannel = (typeof TEAM_CHANNELS)[number];

export class RoutingError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** The employees ticked on a channel besides its main one, that are switched on. */
async function teamOf(userId: string, channel: TeamChannel, mainChatbotId: string): Promise<string[]> {
  const { rows } = await pool.query(
    `SELECT t.chatbot_id FROM ai_channel_teams t JOIN chat_chatbots b ON b.id = t.chatbot_id AND b.status
     WHERE t.user_id = $1 AND t.channel = $2 AND t.chatbot_id <> $3 ORDER BY t.created_at, t.chatbot_id`,
    [userId, channel, mainChatbotId]);
  return rows.map((r) => r.chatbot_id as string);
}

/** The chatbot that answers this conversation: its main employee, or the ticked employee it was routed to. */
export async function chatbotFor(i: { userId: string; channel: TeamChannel; conversationId: string; mainChatbotId: string }): Promise<string> {
  const team = await teamOf(i.userId, i.channel, i.mainChatbotId);
  if (!team.length) return i.mainChatbotId;
  const candidates = [i.mainChatbotId, ...team];

  const { rows } = await pool.query(`SELECT agent_type, agent_id FROM conversations WHERE id = $1 AND user_id = $2`, [i.conversationId, i.userId]);
  const held = rows[0]?.agent_type === "chatbot" ? rows[0].agent_id as string : null;
  if (held && candidates.includes(held)) return held;

  const chosen = await pick(i.conversationId, candidates).catch((e) => {
    console.warn("[AI routing] the main employee answers:", e?.message ?? e);
    return null;
  });
  if (!chosen) return i.mainChatbotId;
  await pool.query(
    `UPDATE conversations SET agent_type = 'chatbot', agent_id = $2, updated_at = now()
     WHERE id = $1 AND (agent_id IS NULL OR agent_type = 'chatbot')`, [i.conversationId, chosen]);
  return chosen;
}

interface Profile { id: string; name: string; role: string | null; about: string; docs: string | null }

/** Asks the AI which employee fits the customer's latest messages; null = none clearly (a greeting, unclear). */
async function pick(conversationId: string, candidates: string[]): Promise<string | null> {
  const key = getOpenAIKey();
  if (!key) return null;
  const [{ rows: said }, { rows: profiles }] = await Promise.all([
    pool.query(
      `SELECT body FROM conversation_messages WHERE conversation_id = $1 AND direction = 'inbound' AND body IS NOT NULL
       ORDER BY occurred_at DESC, id DESC LIMIT 3`, [conversationId]),
    pool.query(
      `SELECT b.id, coalesce(e.name, b.name) AS name, nullif(concat_ws(', ', e.role, e.department), '') AS role,
              left(btrim(concat_ws(' ', e.objectives, coalesce(nullif(e.instructions, ''), b.system_prompt))), 400) AS about,
              (SELECT string_agg(kb.file_name, ', ' ORDER BY kb.file_name) FROM chat_chatbot_knowledge k
                 JOIN chat_knowledge_base kb ON kb.id = k.knowledge_id WHERE k.chatbot_id = b.id) AS docs
       FROM chat_chatbots b LEFT JOIN ai_employees e ON e.chatbot_id = b.id WHERE b.id = ANY($1::varchar[])`, [candidates]),
  ]);
  const text = said.map((r) => String(r.body)).reverse().join("\n").trim();
  const ordered = candidates.map((id) => profiles.find((p) => p.id === id)).filter(Boolean) as Profile[];
  if (!text || ordered.length < 2) return null;

  const res = await fetch(`${getOpenAIBaseUrl()}/v1/chat/completions`, {
    method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      model: process.env.AI_ROUTING_MODEL || "gpt-4o-mini", temperature: 0, max_tokens: 20, response_format: { type: "json_object" },
      messages: [{ role: "system", content: routingPrompt(ordered) }, { role: "user", content: `The customer wrote:\n"""${text.slice(0, 2000)}"""` }],
    }),
  });
  if (!res.ok) throw new Error(`routing failed (${res.status})`);
  const n = choiceOf(String((await res.json())?.choices?.[0]?.message?.content ?? ""), ordered.length);
  return n ? ordered[n - 1].id : null;
}

export function routingPrompt(employees: Array<Pick<Profile, "name" | "role" | "about" | "docs">>): string {
  const list = employees.map((e, k) => [
    `${k + 1}. ${e.name}${e.role ? ` (${e.role})` : ""}`,
    e.about ? `   Handles: ${e.about.replace(/\s+/g, " ")}` : "",
    e.docs ? `   Documents: ${e.docs}` : "",
  ].filter(Boolean).join("\n")).join("\n");
  return `You route a customer's message to the AI employee of the business best suited to answer it.

Employees:
${list}

Reply with JSON only: {"employee": <number>}. Use 0 when the message is only a greeting or small talk, or when no employee clearly fits.`;
}

/** The employee number from the AI's answer (1-based); 0 for none or anything unreadable. */
export function choiceOf(content: string, count: number): number {
  try {
    const n = Number(JSON.parse(content)?.employee);
    return Number.isInteger(n) && n >= 1 && n <= count ? n : 0;
  } catch {
    return 0;
  }
}

// ── Settings → Messaging ─────────────────────────────────────────────────────────────

const ID = /^[0-9a-f-]{36}$/i;
const channelOf = (v: unknown): TeamChannel => {
  if ((TEAM_CHANNELS as readonly string[]).includes(String(v))) return v as TeamChannel;
  throw new RoutingError(400, `channel: one of ${TEAM_CHANNELS.join(", ")}`);
};

/** Each channel's main employees (email: one per mailbox) and the employees ticked besides them; the employees to tick. */
export async function getRouting(userId: string) {
  const { textChannelsByChatbot } = await import("../ai-employees/service");
  const [mains, { rows: team }, { rows: employees }] = await Promise.all([
    textChannelsByChatbot(userId),
    pool.query(`SELECT channel, chatbot_id FROM ai_channel_teams WHERE user_id = $1 ORDER BY created_at, chatbot_id`, [userId]),
    pool.query(
      `SELECT b.id AS chatbot_id, coalesce(e.name, b.name) AS name, e.role, b.status AS active FROM chat_chatbots b
       LEFT JOIN ai_employees e ON e.chatbot_id = b.id WHERE b.user_id = $1 ORDER BY lower(coalesce(e.name, b.name)), b.id`, [userId]),
  ]);
  const channels = Object.fromEntries(TEAM_CHANNELS.map((c) => {
    const main = [...mains].filter(([, set]) => set.has(c)).map(([bot]) => bot);
    return [c, { main, team: team.filter((t) => t.channel === c && !main.includes(t.chatbot_id)).map((t) => t.chatbot_id as string) }];
  })) as Record<TeamChannel, { main: string[]; team: string[] }>;
  return {
    channels,
    employees: employees.map((e) => ({ chatbotId: e.chatbot_id as string, name: e.name as string, role: (e.role ?? null) as string | null, active: e.active === true })),
  };
}

/** Replaces the employees ticked on a channel (the main employee answers anyway, so it isn't stored). */
export async function setTeam(userId: string, body: { channel?: unknown; chatbotIds?: unknown }) {
  const channel = channelOf(body.channel);
  if (!Array.isArray(body.chatbotIds) || body.chatbotIds.some((id) => typeof id !== "string" || !ID.test(id))) {
    throw new RoutingError(400, "chatbotIds: a list of AI employee chatbot ids");
  }
  const ids = [...new Set(body.chatbotIds as string[])];
  if (ids.length > 10) throw new RoutingError(400, "At most 10 employees on a channel");
  const { rows: own } = await pool.query(`SELECT id FROM chat_chatbots WHERE user_id = $1 AND id = ANY($2::varchar[])`, [userId, ids]);
  if (own.length !== ids.length) throw new RoutingError(404, "AI employee not found");

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`DELETE FROM ai_channel_teams WHERE user_id = $1 AND channel = $2 AND NOT (chatbot_id = ANY($3::varchar[]))`, [userId, channel, ids]);
    await client.query(
      `INSERT INTO ai_channel_teams (user_id, channel, chatbot_id) SELECT $1, $2, unnest($3::varchar[]) ON CONFLICT DO NOTHING`, [userId, channel, ids]);
    await client.query("COMMIT");
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  return getRouting(userId);
}
