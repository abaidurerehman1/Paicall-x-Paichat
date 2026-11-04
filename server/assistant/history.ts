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
