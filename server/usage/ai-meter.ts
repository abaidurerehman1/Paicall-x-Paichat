/**
 * IND-06: AI tokens are metered for every model call the app makes to the OpenAI-compatible API (assistants,
 * chatbots, copy, classification, analysis …), in one place: outgoing requests to the AI's base URL are watched.
 *   - the workspace comes from the request or job context (server/usage/context.ts); calls without one (platform
 *     tasks) are not charged to anyone;
 *   - when the plan's AI allowance is used up and its rule is "block", the call is answered with 429 "AI usage limit
 *     reached" without reaching the AI (callers already handle the AI being unavailable);
 *   - after a call, its `usage.total_tokens` is recorded as usage (streamed answers report no usage and aren't counted).
 */
import { currentUsageUser } from "./context";
import { getOpenAIBaseUrl } from "../modules/chat/chat-text";
import { checkUsage, recordUsage } from "./service";

const AI_PATHS = /\/v1\/(chat\/completions|embeddings|responses|completions)(\?|$)/;
let installed = false;

/** Recent "blocked" answers per workspace, so a blocked account doesn't query the database on every call. */
const blockedUntil = new Map<string, { until: number; message: string }>();

function isAiCall(url: string): boolean {
  if (!AI_PATHS.test(url)) return false;
  return url.startsWith(getOpenAIBaseUrl()) || url.startsWith("https://api.openai.com");
}

export function installAiMeter() {
  if (installed || typeof globalThis.fetch !== "function") return;
  installed = true;
  const original = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (async (input: any, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? "");
    const userId = isAiCall(url) ? currentUsageUser() : null;
    if (!userId) return original(input, init);

    const b = blockedUntil.get(userId);
    if (b && b.until > Date.now()) return limitResponse(b.message);
    const check = await checkUsage(userId, "ai_tokens", 1).catch(() => ({ allowed: true as const }));
    if (!check.allowed) {
      blockedUntil.set(userId, { until: Date.now() + 60_000, message: (check as any).message });
      return limitResponse((check as any).message);
    }
    blockedUntil.delete(userId);

    const res = await original(input, init);
    let streamed = false;
    try { streamed = typeof init?.body === "string" && /"stream"\s*:\s*true/.test(init.body); } catch { /* not JSON */ }
    if (res.ok && !streamed && /json/i.test(res.headers.get("content-type") ?? "")) {
      res.clone().json().then((j: any) => {
        const tokens = Number(j?.usage?.total_tokens ?? 0);
        if (tokens > 0) void recordUsage(userId, "ai_tokens", tokens, { meta: { model: j?.model ?? null, endpoint: (AI_PATHS.exec(url)?.[1]) ?? null } });
      }).catch(() => { /* not JSON after all */ });
    }
    return res;
  }) as typeof fetch;
}

function limitResponse(message: string) {
  return new Response(JSON.stringify({ error: { message: message || "AI usage limit reached for this plan", type: "usage_limit" } }), {
    status: 429, headers: { "Content-Type": "application/json" },
  });
}
