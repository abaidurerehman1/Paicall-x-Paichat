import { ApiError, queryClient } from "./queryClient";

/**
 * Every list that shows agents or phone numbers, including the pickers that send an agent or number id back to
 * the server (incoming connections, campaigns, flows, AI employees). Queries never go stale on their own
 * (`staleTime: Infinity`), so anything that adds, changes or removes an agent, a number or a connection between
 * them must refresh all of these, or a picker keeps offering an id that no longer exists.
 */
export const AGENT_AND_NUMBER_LIST_KEYS: readonly string[] = [
  "/api/agents",
  "/api/approvals/agents",
  "/api/incoming-connections",
  "/api/plivo/incoming-connections",
  "/api/twilio-openai/incoming-connections",
  "/api/phone-numbers",
  "/api/plivo/phone-numbers",
  "/api/sip/phone-numbers",
  "/api/sms/numbers",
];

/** Marks every agent and phone-number list stale; the ones on screen refetch now, the rest when next shown. */
export function invalidateAgentsAndNumbers(): Promise<void> {
  return queryClient.invalidateQueries({
    predicate: (query) => AGENT_AND_NUMBER_LIST_KEYS.includes(String(query.queryKey[0])),
  });
}

/** A 404 after picking an agent or number means it is gone: reload the lists so the picker shows what exists now. */
export function refreshAgentsAndNumbersIfMissing(error: unknown): void {
  if (error instanceof ApiError && error.status === 404) void invalidateAgentsAndNumbers();
}
