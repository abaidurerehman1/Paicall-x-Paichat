/**
 * CAL-02: the AI disclosure and recording notice spoken at the start of every call.
 *
 * OpenAI realtime engines (Plivo, Twilio + OpenAI) speak it in the audio bridge, before the
 * agent's own first message. ElevenLabs agents speak their first message on ElevenLabs' side,
 * so the notice is written in front of it on the ElevenLabs agent before calls are placed.
 */
import { pool } from "../db";
import { getWorkspaceCallingContext, type CallingRules } from "./settings";
import { utcQuery } from "../utils/utc-query";

/** The sentence(s) to speak first, or null when both notices are off. */
export function composeGreeting(rules: CallingRules, businessName: string | null): string | null {
  const business = businessName?.trim() || "our company";
  const parts: string[] = [];
  if (rules.disclosure.enabled) parts.push(rules.disclosure.text.replace(/\{business\}/gi, business).trim());
  if (rules.recordingNotice.enabled) parts.push(rules.recordingNotice.text.replace(/\{business\}/gi, business).trim());
  return parts.length ? parts.join(" ") : null;
}

/** The greeting for an account's calls (undefined when off), for the realtime engines' agentConfig. */
export async function callGreeting(userId: string | null | undefined): Promise<string | undefined> {
  if (!userId) return undefined;
  const ws = await getWorkspaceCallingContext(userId);
  return composeGreeting(ws.rules, ws.businessName) ?? undefined;
}

/** What a realtime agent says first: the notices, then its own greeting. */
export function firstWords(greeting: string | undefined, firstMessage: string | undefined): string | undefined {
  const text = [greeting, firstMessage].map((s) => s?.trim()).filter(Boolean).join(" ");
  return text || undefined;
}

type ElevenLabsAgentApi = {
  getAgent(id: string): Promise<any>;
  updateAgent(id: string, params: { first_message?: string }): Promise<unknown>;
};

/**
 * Makes an ElevenLabs agent's first message start with the account's notices (or removes a
 * notice added earlier once they are switched off). Reads the live first message every time,
 * so edits made to the agent since are kept. The prefix last written is kept on the agent
 * (agents.config.complianceGreeting) so it can be replaced cleanly.
 */
export async function ensureElevenLabsGreeting(
  agent: { id: string; userId: string; elevenLabsAgentId: string | null; config?: unknown },
  api: ElevenLabsAgentApi,
): Promise<void> {
  if (!agent.elevenLabsAgentId) return;
  const ws = await getWorkspaceCallingContext(agent.userId);
  const prefix = composeGreeting(ws.rules, ws.businessName) ?? "";
  const previous = String((agent.config as any)?.complianceGreeting ?? "");
  if (!prefix && !previous) return;

  const live = await api.getAgent(agent.elevenLabsAgentId);
  const current: string = live?.conversation_config?.agent?.first_message ?? "";
  if (prefix && current.startsWith(prefix)) {
    if (previous !== prefix) await saveGreeting(agent.id, prefix);
    return;
  }
  const base = previous && current.startsWith(previous) ? current.slice(previous.length).trimStart() : current;
  const desired = prefix ? `${prefix} ${base}`.trim() : base;
  if (desired !== current) await api.updateAgent(agent.elevenLabsAgentId, { first_message: desired });
  await saveGreeting(agent.id, prefix);
  console.log(`[Calling compliance] ElevenLabs agent ${agent.elevenLabsAgentId}: ${prefix ? "opening notice added" : "opening notice removed"}`);
}

async function saveGreeting(agentId: string, prefix: string) {
  await utcQuery(pool,
    `UPDATE agents SET config = jsonb_set(coalesce(config, '{}'::jsonb), '{complianceGreeting}', to_jsonb($2::text)) WHERE id = $1`,
    [agentId, prefix],
  );
}
