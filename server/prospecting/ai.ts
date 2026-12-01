/** PRO-03 / PRO-06: one JSON answer from the AI (OpenAI chat completions, JSON mode). */
import { getOpenAIBaseUrl } from "../modules/chat/chat-text";

import { openAiKey } from "../services/platform-keys";
export class AiUnavailableError extends Error {}

export async function aiJson(system: string, user: unknown, opts: { model: string; maxTokens?: number; temperature?: number; timeoutMs?: number }): Promise<Record<string, any>> {
  const key = openAiKey();
  if (!key) throw new AiUnavailableError("OPENAI_API_KEY is not set");
  const res = await fetch(`${getOpenAIBaseUrl()}/v1/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(opts.timeoutMs ?? 45_000),
    body: JSON.stringify({
      model: opts.model, temperature: opts.temperature ?? 0.4, max_tokens: opts.maxTokens ?? 1200, response_format: { type: "json_object" },
      messages: [{ role: "system", content: system }, { role: "user", content: typeof user === "string" ? user : JSON.stringify(user) }],
    }),
  });
  if (!res.ok) throw new AiUnavailableError(`The AI answered ${res.status}`);
  const content = String((await res.json())?.choices?.[0]?.message?.content ?? "");
  try {
    const j = JSON.parse(content);
    if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("not an object");
    return j;
  } catch {
    throw new AiUnavailableError("The AI's answer was not valid JSON");
  }
}
