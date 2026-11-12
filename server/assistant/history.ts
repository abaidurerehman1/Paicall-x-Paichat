/** DSH-02: the stored chat, made valid for the model (pure; unit-tested in server/tests/dashboard-assistant.test.ts). */

export type ChatMessage = { role: "system" | "user" | "assistant" | "tool"; content: string | null; tool_calls?: any[]; tool_call_id?: string };

/**
 * Makes a stored chat valid for the model: it starts at a user message, every tool call has its result
 * right after it, and no result is left without its call (e.g. after a crash mid-answer, or where the
 * history window cut a turn).
 */
export function sanitizeHistory(messages: ChatMessage[]): ChatMessage[] {
  const start = messages.findIndex((m) => m.role === "user");
  const rows = start < 0 ? [] : messages.slice(start);
  const out: ChatMessage[] = [];
  for (let i = 0; i < rows.length; i++) {
    const m = rows[i];
    if (m.role === "tool") continue; // results are taken with their call below
    if (m.role === "assistant" && m.tool_calls?.length) {
      const results: ChatMessage[] = [];
      let j = i + 1;
      while (j < rows.length && rows[j].role === "tool") results.push(rows[j++]);
      const ids = m.tool_calls.map((c: { id: string }) => c.id);
      const complete = ids.every((id: string) => results.some((r) => r.tool_call_id === id));
      if (complete) {
        out.push(m, ...ids.map((id: string) => results.find((r) => r.tool_call_id === id)!));
      } else if (m.content) {
        out.push({ role: "assistant", content: m.content });
      }
      i = j - 1;
      continue;
    }
    out.push(m);
  }
  return out;
}

export type StepStatus = "done" | "failed" | "confirm";
export interface AnswerStep { title: string; status: StepStatus }
export type StoredMessage = { id: string; role: string; content: string | null; tool_calls: Array<{ id: string; function?: { name?: string } }> | null; tool_call_id: string | null; created_at: unknown };

const stepTitle = (name: string | undefined) => (name || "step").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

/** How a stored tool result ended: data (done), an error, or a change waiting for Confirm. */
export function stepStatus(content: string | null): StepStatus {
  const text = String(content ?? "");
  if (text.startsWith("[Data")) return "done";
  try {
    const j = JSON.parse(text);
    if (j?.actionStatus === "pending") return "confirm";
    if (j?.error) return "failed";
  } catch { /* plain text */ }
  return "done";
}

/**
 * DSH-06: the chat's messages, each answer with the steps taken for it (the tools used since the person's message),
 * so multi-step work shows its progress: "Find contacts who haven't replied ✓ · Draft messaging campaign ✓ · …".
 */
export function withSteps(rows: StoredMessage[]) {
  const out: Array<{ id: string; role: string; content: string; createdAt: unknown; steps?: AnswerStep[] }> = [];
  let steps: Array<AnswerStep & { callId: string }> = [];
  for (const m of rows) {
    const calls = m.role === "assistant" && Array.isArray(m.tool_calls) ? m.tool_calls : [];
    if (m.role === "user") steps = [];
    for (const c of calls) steps.push({ callId: c.id, title: stepTitle(c.function?.name), status: "done" });
    if (m.role === "tool") {
      const s = steps.find((x) => x.callId === m.tool_call_id);
      if (s) s.status = stepStatus(m.content);
    }
    if ((m.role !== "user" && m.role !== "assistant") || !(m.content ?? "").trim()) continue;
    // The final answer (no tool calls) carries the steps; text said alongside tool calls is shown as before.
    const final = m.role === "assistant" && !calls.length;
    out.push({
      id: m.id, role: m.role, content: m.content!, createdAt: m.created_at,
      ...(final && steps.length ? { steps: steps.map(({ title, status }) => ({ title, status })) } : {}),
    });
    if (final) steps = [];
  }
  return out;
}
