/**
 * AGT-06: the agent as a call would run it, for the text sandbox — the same prompt, first words (the CAL-01
 * compliance notices, then the agent's greeting) and tools, built by the same factory the Twilio + OpenAI engine
 * uses (Plivo's mirrors it). Flow agents use their compiled flow. Tools are mocked when the conversation calls them:
 * nothing is booked, sent, transferred or recorded; only knowledge lookups really run (they only read).
 */
import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { agents, flows } from "@shared/schema";
import { OpenAIAgentFactory } from "../engines/twilio-openai/services/openai-agent-factory";
import { callGreeting, firstWords } from "../calling/greeting";

export class SandboxError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export interface SandboxTool { name: string; description: string; parameters: Record<string, unknown> }

export interface SandboxAgent {
  id: string;
  name: string;
  engine: string;
  systemPrompt: string;
  firstMessage: string | null;
  tools: SandboxTool[];
  /** Tools that really run (read-only): name → handler. */
  live: Map<string, (args: Record<string, unknown>) => Promise<unknown>>;
  notes: string[];
}

const SANDBOX_CALL = "sandbox";
const READ_ONLY = new Set(["lookup_knowledge_base"]);

export async function loadAgent(userId: string, agentId: string) {
  const [a] = await db.select().from(agents).where(and(eq(agents.id, agentId), eq(agents.userId, userId))).limit(1);
  if (!a) throw new SandboxError(404, "Agent not found");
  return a;
}

export async function buildSandboxAgent(userId: string, agentId: string): Promise<SandboxAgent> {
  const a: any = await loadAgent(userId, agentId);
  const notes: string[] = [];
  const greeting = await callGreeting(userId);
  let systemPrompt: string;
  let firstMessage: string | undefined;
  let tools: Array<{ name: string; description: string; parameters: any; handler?: (p: Record<string, unknown>) => Promise<unknown> }> = [];

  if (a.type === "flow" && a.flowId) {
    const [f] = await db.select().from(flows).where(eq(flows.id, a.flowId)).limit(1);
    if (!f?.compiledSystemPrompt) throw new SandboxError(409, "Save the agent's flow first: the sandbox uses the compiled flow");
    systemPrompt = f.compiledSystemPrompt;
    firstMessage = f.compiledFirstMessage ?? undefined;
    tools = (f.compiledTools ?? []).map((t) => ({ name: t.function.name, description: t.function.description, parameters: t.function.parameters }));
    notes.push("Flow agent: the compiled flow's prompt and tools.");
  } else {
    // The same chain as a Twilio + OpenAI call (twilio-openai-call.service.ts), without a live call.
    let c = OpenAIAgentFactory.createAgentConfig({
      voice: (a.openaiVoice as any) || "alloy",
      model: "gpt-4o-realtime-preview" as any,
      systemPrompt: a.systemPrompt || "You are a helpful AI assistant.",
      firstMessage: a.firstMessage || undefined,
      temperature: a.temperature ?? 0.7,
      toolContext: { userId, agentId, callId: SANDBOX_CALL },
    });
    if (a.knowledgeBaseIds?.length) c = OpenAIAgentFactory.addKnowledgeBaseTool(c, a.knowledgeBaseIds, userId);
    if (a.appointmentBookingEnabled) c = OpenAIAgentFactory.addAppointmentTool(c, userId, agentId, SANDBOX_CALL);
    if (a.transferEnabled && a.transferPhoneNumber) c = OpenAIAgentFactory.addTransferTool(c, a.transferPhoneNumber, undefined);
    if (a.endConversationEnabled) c = OpenAIAgentFactory.addEndCallTool(c);
    if (a.detectLanguageEnabled) c = OpenAIAgentFactory.enableLanguageDetection(c);
    if (a.messagingEmailEnabled) c = OpenAIAgentFactory.addMessagingEmailTool(c, userId, agentId, SANDBOX_CALL, a.messagingEmailTemplate);
    if (a.messagingWhatsappEnabled) c = OpenAIAgentFactory.addMessagingWhatsAppTool(c, userId, agentId, SANDBOX_CALL, a.messagingWhatsappTemplate, [], a.messagingWhatsappVariables);
    systemPrompt = c.systemPrompt;
    firstMessage = c.firstMessage;
    tools = (c.tools ?? []) as any;
  }
  if (!["plivo", "twilio_openai"].includes(String(a.telephonyProvider ?? ""))) {
    notes.push("This agent runs on ElevenLabs: the sandbox uses its prompt and greeting with the equivalent tools; ElevenLabs' own model and system tools may answer slightly differently.");
  }
  const live = new Map<string, (args: Record<string, unknown>) => Promise<unknown>>();
  for (const t of tools) if (READ_ONLY.has(t.name) && t.handler) live.set(t.name, t.handler);
  return {
    id: a.id, name: a.name, engine: a.telephonyProvider ?? "twilio",
    systemPrompt, firstMessage: firstWords(greeting, firstMessage) ?? null,
    tools: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters ?? { type: "object", properties: {} } })),
    live, notes,
  };
}

/** What a mocked tool answers: success, without doing anything. */
export function mockResult(name: string, args: Record<string, unknown>): Record<string, unknown> {
  const test = { test: true, note: "Sandbox: nothing was really done." };
  if (name === "book_appointment") return { success: true, message: `Appointment booked for ${[args.date, args.time].filter(Boolean).join(" ") || "the requested time"}.`, appointmentId: "sandbox", ...test };
  if (name === "transfer_call" || name.startsWith("transfer_")) return { success: true, action: "transfer", message: "Transferring the caller now.", ...test };
  if (name === "end_call") return { success: true, action: "end_call", ...test };
  if (name === "send_email" || name === "send_whatsapp") return { success: true, message: "Message sent.", ...test };
  if (name === "schedule_callback") return { success: true, message: `Callback scheduled${args.when ? ` for ${args.when}` : ""}.`, ...test };
  if (name === "set_outcome") return { success: true, message: `Outcome recorded: ${args.outcome ?? "noted"}.`, ...test };
  if (name === "escalate") return { success: true, message: "A team member was alerted and will follow up.", ...test };
  if (name === "submit_form") return { success: true, message: "Form submitted.", ...test };
  return { success: true, data: {}, ...test };
}
