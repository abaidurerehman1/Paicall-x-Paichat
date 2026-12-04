/**
 * One way to build an OpenAI SDK client, so OPENAI_API_URL (a proxy / gateway, or the fake model the
 * end-to-end tests run) applies to every feature. Without it the SDK always called api.openai.com,
 * which made tests spend real tokens and bypassed a configured gateway. Unset = OpenAI itself.
 */
import OpenAI from "openai";
import { noteProviderError } from "../services/provider-health";

/** The API root the SDK expects (…/v1), or undefined for the SDK default. */
export function openAiBaseUrl(): string | undefined {
  const custom = process.env.OPENAI_API_URL?.trim();
  if (!custom) return undefined;
  const root = custom.replace(/\/+$/, "");
  return root.endsWith("/v1") ? root : `${root}/v1`;
}

/**
 * fetch for the SDK: unchanged, except that a refused request (401 / 429) is also checked for an account-level
 * problem (out of credits, key rejected) so the admins are told. The response is returned untouched.
 */
const watchedFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input, init);
  if (res.status === 401 || res.status === 429) {
    res.clone().text()
      .then((body) => { noteProviderError("openai", { status: res.status, body }); })
      .catch(() => {});
  }
  return res;
};

export function createOpenAIClient(apiKey: string): OpenAI {
  return new OpenAI({ apiKey, baseURL: openAiBaseUrl(), fetch: watchedFetch });
}
