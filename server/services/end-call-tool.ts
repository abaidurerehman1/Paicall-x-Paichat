/**
 * The ElevenLabs end_call tool: lets an agent hang up once the conversation is done or the caller says
 * goodbye. Flow agents always have it; other agents when "End conversation" is on (the default).
 * Only ../db is imported statically: ./elevenlabs uses END_CALL_TOOL, so the rest loads lazily (no import cycle).
 */
import { pool } from "../db";

export const END_CALL_TOOL = {
  type: "system",
  name: "end_call",
  description: "End the call when the conversation is complete, the caller says goodbye, or the conversation reaches its end",
} as const;

type AgentApi = {
  getAgent(agentId: string): Promise<unknown>;
  patchAgentRaw(agentId: string, payload: Record<string, any>): Promise<unknown>;
};

/** Adds end_call to an ElevenLabs agent that lacks it, keeping its other tools. True when it was added. */
export async function ensureEndCallTool(api: AgentApi, elevenLabsAgentId: string): Promise<boolean> {
  const agent: any = await api.getAgent(elevenLabsAgentId);
  const tools: any[] = agent?.conversation_config?.agent?.prompt?.tools ?? [];
  if (tools.some((t) => t?.type === "system" && t?.name === END_CALL_TOOL.name)) return false;
  await api.patchAgentRaw(elevenLabsAgentId, { conversation_config: { agent: { prompt: { tools: [...tools, END_CALL_TOOL] } } } });
  return true;
}

const BACKFILL_DONE = "end_call_tool_backfill_v1";

/**
 * Once per platform: gives every existing ElevenLabs agent that should hang up by itself the end_call tool
 * (migration 0074 switched the setting on; until now flow agents could lose it when their tools were relinked).
 * Recorded as done only when every agent was handled, so a failure is retried at the next start.
 */
export async function backfillEndCallTool(): Promise<{ added: number; failed: number }> {
  const { storage } = await import("../storage");
  if (await storage.getGlobalSetting(BACKFILL_DONE)) return { added: 0, failed: 0 };
  const [{ ElevenLabsService }, { ElevenLabsPoolService }] = await Promise.all([import("./elevenlabs"), import("./elevenlabs-pool")]);
  const { rows } = await pool.query<{ id: string; eleven_labs_agent_id: string }>(
    `SELECT id, eleven_labs_agent_id FROM agents
     WHERE eleven_labs_agent_id IS NOT NULL AND (type = 'flow' OR end_conversation_enabled IS TRUE)`,
  );

  let added = 0, failed = 0;
  for (const agent of rows) {
    try {
      const credential = await ElevenLabsPoolService.getCredentialForAgent(agent.id);
      if (!credential) throw new Error("no ElevenLabs key for this agent");
      if (await ensureEndCallTool(new ElevenLabsService(credential.apiKey), agent.eleven_labs_agent_id)) added++;
    } catch (e: any) {
      // An agent removed at ElevenLabs has nothing to fix.
      if (/404|not[_ ]found/i.test(String(e?.message))) continue;
      failed++;
      console.warn(`[End call] Agent ${agent.id}: ${e?.message ?? e}`);
    }
  }
  if (!failed) await storage.updateGlobalSetting(BACKFILL_DONE, new Date().toISOString());
  return { added, failed };
}
