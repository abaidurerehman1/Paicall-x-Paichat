/**
 * CAL-07 / CAL-08 / AGT-02: the in-call tools every OpenAI voice agent gets — set_outcome, schedule_callback, escalate.
 * Kept free of heavy imports (the engines load this at start); the work is in ./service.ts, loaded on first use.
 */
type ToolTable = "twilio_openai_calls" | "plivo_calls";

export function callWrapTools(table: ToolTable, ctx: { userId?: string; agentId?: string; callId?: string } | undefined) {
  if (!ctx?.callId || !ctx.userId) return [];
  const run = (name: "set_outcome" | "schedule_callback" | "escalate") => async (params: Record<string, unknown>) => {
    try {
      const { callTools } = await import("./service");
      const tool = callTools(table, { userId: ctx.userId!, agentId: ctx.agentId ?? "", callId: ctx.callId }).find((t) => t.name === name)!;
      return await tool.handler(params);
    } catch (e: any) {
      console.error(`[Call tools] ${name} failed:`, e?.message ?? e);
      return { ok: false, message: "That didn't work. Tell the person a team member will follow up." };
    }
  };
  return [
    {
      name: "set_outcome",
      description: "Record the business outcome of this call before it ends. Call it once you know it; you can call it again if it changes.",
      parameters: {
        type: "object",
        properties: {
          outcome: { type: "string", description: "interested, appointment_booked, callback_requested, needs_follow_up, not_interested, wrong_number, do_not_call (or one of the account's own outcomes)" },
          note: { type: "string", description: "One short sentence on why" },
        },
        required: ["outcome"],
      },
      handler: run("set_outcome"),
    },
    {
      name: "schedule_callback",
      description: "When the person asks to be called back later, schedule it. Pass the time as they said it (e.g. 'tomorrow at 3pm', 'Monday 10:30', 'in 2 hours') — it is read in their time zone — then confirm the returned time to them.",
      parameters: {
        type: "object",
        properties: { when: { type: "string", description: "The time as the person said it" }, reason: { type: "string", description: "What the callback is about" } },
        required: ["when"],
      },
      handler: run("schedule_callback"),
    },
    {
      name: "escalate",
      description: "Alert the team now when your playbook says to escalate, or the person needs a human and can't be transferred. Then tell them a team member will follow up.",
      parameters: { type: "object", properties: { reason: { type: "string", description: "Why, in one sentence" } }, required: ["reason"] },
      handler: run("escalate"),
    },
  ];
}
