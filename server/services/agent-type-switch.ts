/**
 * Switching an agent between "incoming" and "flow" on its edit page.
 *
 * The agent keeps its row and its ElevenLabs agent (id, phone numbers, voice, knowledge): incoming -> flow
 * attaches the flow's compiled workflow to that same ElevenLabs agent, flow -> incoming removes it and puts
 * the agent's own prompt and first message back. ElevenLabs is changed first and the database only after it
 * succeeded; when ElevenLabs fails it is put back the way it was, so the two never disagree.
 * Agents on OpenAI engines have no ElevenLabs agent: their flow is compiled when the flow is saved.
 */
import type { Agent, InsertAgent } from "@shared/schema";
import { isAgentType, runsOnOpenAI, type AgentType } from "@shared/agent-types";

export class AgentTypeSwitchError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type Body = Record<string, any>;

export interface TypeSwitchDeps {
  flowBelongsTo(flowId: string, userId: string): Promise<boolean>;
  /** Puts the flow's workflow on the agent's ElevenLabs agent. */
  attachFlow(agent: Agent, flowId: string | null, body: Body): Promise<void>;
  /** Removes the workflow from the agent's ElevenLabs agent and restores its conversational settings. */
  detachFlow(agent: Agent, body: Body): Promise<void>;
  save(agentId: string, fields: Partial<InsertAgent>): Promise<void>;
  /** Points the flow at its agent (flows.agent_id), or clears the agent's flow links when flowId is null. */
  linkFlow(agent: Agent, flowId: string | null): Promise<void>;
}

/** Checks the switch and works out the database fields that change with the type. */
export function planTypeSwitch(agent: Agent, to: unknown, body: Body): { to: AgentType; flowId: string | null; fields: Partial<InsertAgent> } {
  if (!isAgentType(to)) throw new AgentTypeSwitchError(400, "Agent type must be 'incoming' or 'flow'");
  if (to === "flow") {
    const flowId: string | null = body.flowId || agent.flowId || null;
    if (!flowId) throw new AgentTypeSwitchError(400, "Choose a conversation flow for this agent");
    return { to, flowId, fields: { type: to, flowId, maxDurationSeconds: body.maxDurationSeconds ?? agent.maxDurationSeconds ?? 600 } };
  }
  const prompt = body.systemPrompt ?? agent.systemPrompt;
  if (!prompt?.trim()) throw new AgentTypeSwitchError(400, "System prompt is required for incoming agents");
  return { to, flowId: null, fields: { type: to, flowId: null } };
}

export async function switchAgentType(agent: Agent, to: unknown, body: Body, deps: TypeSwitchDeps = defaultDeps): Promise<void> {
  const plan = planTypeSwitch(agent, to, body);
  if (plan.flowId && !(await deps.flowBelongsTo(plan.flowId, agent.userId))) {
    throw new AgentTypeSwitchError(404, "Selected flow not found");
  }

  const forward = () => (plan.to === "flow" ? deps.attachFlow(agent, plan.flowId, body) : deps.detachFlow(agent, body));
  const back = () => (plan.to === "flow" ? deps.detachFlow(agent, {}) : deps.attachFlow(agent, agent.flowId, {}));
  // An agent on (or moving to) an OpenAI engine has nothing to change at ElevenLabs: ElevenLabs would reject the
  // OpenAI model. Its old ElevenLabs agent is left as it is, and only the database changes.
  const onElevenLabs = Boolean(agent.elevenLabsAgentId) && !runsOnOpenAI(body.telephonyProvider ?? agent.telephonyProvider);

  if (onElevenLabs) {
    try {
      await forward();
    } catch (error: any) {
      await restore(agent, back);
      throw new AgentTypeSwitchError(502, `The agent could not be switched on ElevenLabs, nothing was changed: ${providerReason(error)}`);
    }
  }

  try {
    await deps.save(agent.id, { ...body, ...plan.fields });
  } catch (error) {
    if (onElevenLabs) await restore(agent, back);
    throw error;
  }
  await deps.linkFlow(agent, plan.flowId);
  console.log(`🔀 [Agent type] ${agent.id}: ${agent.type} -> ${plan.to}${plan.flowId ? ` (flow ${plan.flowId})` : ""}`);
}

/**
 * A short reason from a provider error. ElevenLabs validation errors carry JSON like
 * {"detail":[{"loc":[…,"llm"],"msg":"Input should be …<every model>…"}]}: only the field and the start of the message.
 */
export function providerReason(error: any): string {
  const message = String(error?.message ?? error ?? "");
  const json = message.indexOf("{");
  if (json >= 0) {
    try {
      const first = JSON.parse(message.slice(json))?.detail?.[0];
      if (first?.msg) {
        const field = Array.isArray(first.loc) ? first.loc[first.loc.length - 1] : null;
        const msg = String(first.msg);
        return `${field ? `${field}: ` : ""}${msg.length > 120 ? `${msg.slice(0, 120)}…` : msg}`;
      }
    } catch {
      /* not JSON: fall through */
    }
  }
  return message.length > 200 ? `${message.slice(0, 200)}…` : message;
}

async function restore(agent: Agent, back: () => Promise<void>) {
  try {
    await back();
  } catch (error: any) {
    // Logged loudly: the ElevenLabs agent is now out of step with the saved agent until it is saved again.
    console.error(`❌ [Agent type] ElevenLabs agent ${agent.elevenLabsAgentId} of ${agent.id} could not be restored as a ${agent.type} agent:`, error?.message ?? error);
  }
}

const orUndefined = <T>(value: T | null | undefined): T | undefined => value ?? undefined;

const defaultDeps: TypeSwitchDeps = {
  async flowBelongsTo(flowId, userId) {
    const [{ db }, { flows }, { and, eq }] = await Promise.all([import("../db"), import("@shared/schema"), import("drizzle-orm")]);
    const [flow] = await db.select({ id: flows.id }).from(flows).where(and(eq(flows.id, flowId), eq(flows.userId, userId))).limit(1);
    return Boolean(flow);
  },

  async attachFlow(agent, flowId, body) {
    const { FlowAgentService } = await import("./flow-agent");
    const systemPrompt = body.systemPrompt ?? agent.systemPrompt;
    await FlowAgentService.updateInElevenLabs(agent.id, agent.elevenLabsAgentId!, { ...agent, systemPrompt, flowId }, {
      name: body.name,
      flowId: orUndefined(flowId),
      elevenLabsVoiceId: body.elevenLabsVoiceId,
      systemPrompt: orUndefined(systemPrompt),
      firstMessage: body.firstMessage,
      language: body.language,
      llmModel: body.llmModel,
      temperature: body.temperature,
      maxDurationSeconds: body.maxDurationSeconds,
      detectLanguageEnabled: body.detectLanguageEnabled,
      expressiveMode: body.expressiveMode,
      knowledgeBaseIds: body.knowledgeBaseIds ?? agent.knowledgeBaseIds ?? [],
      voiceStability: body.voiceStability,
      voiceSimilarityBoost: body.voiceSimilarityBoost,
      voiceSpeed: body.voiceSpeed,
      turnTimeout: body.turnTimeout,
    });
  },

  async detachFlow(agent, body) {
    const { IncomingAgentService } = await import("./incoming-agent");
    const next = { ...agent, ...body } as Agent;
    await IncomingAgentService.updateInElevenLabs(agent.id, agent.elevenLabsAgentId!, agent, {
      name: next.name,
      systemPrompt: orUndefined(next.systemPrompt),
      elevenLabsVoiceId: orUndefined(next.elevenLabsVoiceId),
      // The flow wrote its own opening line on the agent: put the agent's back.
      firstMessage: next.firstMessage || "Hello! How can I help you today?",
      language: orUndefined(next.language),
      llmModel: body.llmModel,
      temperature: orUndefined(next.temperature),
      knowledgeBaseIds: next.knowledgeBaseIds ?? [],
      transferEnabled: orUndefined(next.transferEnabled),
      transferPhoneNumber: orUndefined(next.transferPhoneNumber),
      detectLanguageEnabled: orUndefined(next.detectLanguageEnabled),
      endConversationEnabled: orUndefined(next.endConversationEnabled),
      appointmentBookingEnabled: orUndefined(next.appointmentBookingEnabled),
      messagingEmailEnabled: orUndefined(next.messagingEmailEnabled),
      messagingWhatsappEnabled: orUndefined(next.messagingWhatsappEnabled),
      messagingEmailSelectedTemplate: orUndefined(next.messagingEmailTemplate),
      messagingWhatsappSelectedTemplate: orUndefined(next.messagingWhatsappTemplate),
      messagingWhatsappVariables: next.messagingWhatsappVariables,
      expressiveMode: orUndefined(next.expressiveMode),
      voiceStability: orUndefined(next.voiceStability),
      voiceSimilarityBoost: orUndefined(next.voiceSimilarityBoost),
      voiceSpeed: orUndefined(next.voiceSpeed),
      turnTimeout: orUndefined(next.turnTimeout),
      databaseAgentId: agent.id,
      clearWorkflow: true,
    });
  },

  async save(agentId, fields) {
    const { storage } = await import("../storage");
    await storage.updateAgent(agentId, fields);
  },

  async linkFlow(agent, flowId) {
    const [{ db }, { flows }, { and, eq }] = await Promise.all([import("../db"), import("@shared/schema"), import("drizzle-orm")]);
    if (flowId) {
      await db.update(flows).set({ agentId: agent.id }).where(and(eq(flows.id, flowId), eq(flows.userId, agent.userId)));
    } else {
      await db.update(flows).set({ agentId: null }).where(eq(flows.agentId, agent.id));
    }
  },
};
