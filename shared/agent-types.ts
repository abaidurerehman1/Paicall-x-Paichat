/**
 * The two kinds of agent made on the Agents page.
 *
 * - "incoming": a conversational agent driven by its system prompt and first message.
 * - "flow": the same kind of agent whose conversation comes from a Flow Builder flow (agents.flow_id),
 *   compiled into a workflow on the agent.
 *
 * Both answer calls on a connected phone number: a flow agent is an incoming-call agent too, it just
 * follows its flow. An agent switches between the two on its edit page, keeping its id, numbers,
 * voice and knowledge.
 */
export const AGENT_TYPES = ["incoming", "flow"] as const;
export type AgentType = (typeof AGENT_TYPES)[number];

export function isAgentType(value: unknown): value is AgentType {
  return AGENT_TYPES.includes(value as AgentType);
}

/** Agent types that can be connected to a phone number to answer incoming calls. */
export const CALL_ANSWERING_AGENT_TYPES: readonly AgentType[] = AGENT_TYPES;

export function answersIncomingCalls(agent: { type?: string | null }): boolean {
  return CALL_ANSWERING_AGENT_TYPES.includes(agent.type as AgentType);
}

/** Telephony engines where OpenAI Realtime is the voice: such an agent has no ElevenLabs side. */
export const OPENAI_ENGINES = ["plivo", "twilio_openai", "openai-sip"] as const;

export function runsOnOpenAI(telephonyProvider: string | null | undefined): boolean {
  return (OPENAI_ENGINES as readonly string[]).includes(telephonyProvider ?? "");
}

/** The agent runs a flow's workflow, which opens the call itself. */
export function runsWorkflow(agent: { type?: string | null }): boolean {
  return agent.type === "flow";
}
