/**
 * AGT-03 for the OpenAI voice engines (Twilio and Plivo audio bridges): every tool call goes through here first.
 * Tools are matched to an action by name (send_email, send_whatsapp, transfer_*, submit_form) or by the action the
 * tool builder gave it (webhook / API / custom webhook tools → agent.call_webhook). Booking checks its own rule
 * inside its handler (voiceBookingGate); knowledge look-ups and ending the call need no permission.
 *
 * An in-call action that needs approval can't wait for it: the caller is told the team will follow up, and the
 * approval request (with what was asked) is that follow-up.
 */
import { gateAgentAction } from "./service";

const BY_NAME: Record<string, string> = { send_email: "agent.send_email", send_whatsapp: "agent.send_whatsapp", submit_form: "agent.submit_form" };

export function voiceActionKey(toolName: string, tool?: { actionKey?: string } | null): string | null {
  if (tool?.actionKey) return tool.actionKey;
  if (/^transfer(_|$)/.test(toolName)) return "agent.transfer_call";
  return BY_NAME[toolName] ?? null;
}

const describe = (toolName: string, params: Record<string, unknown>) => {
  const shown = Object.entries(params).slice(0, 4).map(([k, v]) => `${k}: ${String(v).slice(0, 60)}`).join(", ");
  return `${toolName.replace(/_/g, " ")}${shown ? ` (${shown})` : ""}`.slice(0, 300);
};

/**
 * null = go ahead. Otherwise the result to return to the model instead of running the tool.
 * `ctx` comes from the agent config (toolContext) or the tool's messaging context.
 */
export async function gateVoiceTool(
  ctx: { userId?: string | null; agentId?: string | null; callId?: string | null } | null,
  toolName: string,
  tool: { actionKey?: string } | null | undefined,
  params: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const actionKey = voiceActionKey(toolName, tool);
  if (!actionKey || !ctx?.userId) return null;
  const gate = await gateAgentAction({
    userId: ctx.userId, agentId: ctx.agentId ?? null, actionKey, title: describe(toolName, params), channel: "voice",
    payload: { kind: "voice_follow_up", toolName, params, callId: ctx.callId ?? null },
    entity: ctx.callId ? { type: "call", id: ctx.callId } : null,
  });
  if (gate.allowed) return null;
  return {
    success: false, blocked: gate.outcome !== "approval", pending: gate.outcome === "approval",
    message: gate.outcome === "approval"
      ? "That needs a team member's approval. Tell the caller the team will follow up shortly; don't try again."
      : "You may not do that on this call. Tell the caller a team member will follow up; don't try again.",
  };
}
