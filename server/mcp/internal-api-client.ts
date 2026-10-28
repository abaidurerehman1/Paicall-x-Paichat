"use strict";
/**
 * Calls this same server's own REST API in-process (loopback over HTTP) on behalf of an
 * MCP tool call, authenticated as the API key's owning user via a short-lived internal JWT.
 *
 * Why loopback instead of calling storage/service functions directly: several creation
 * endpoints (agent creation, campaign creation) have real business logic - plan-limit
 * checks, ElevenLabs provisioning, phone-number ownership/conflict validation - embedded
 * directly in their Express route handlers rather than factored into standalone service
 * functions. Reusing the REST route via an authenticated internal request gets all of that
 * validation and provisioning logic for free and keeps it in exactly one place, at the cost
 * of one extra local HTTP hop per write.
 */
import { generateShortAccessToken } from "../middleware/auth";

export interface InternalApiResult<T = any> {
  ok: boolean;
  status: number;
  data: T;
}

function getInternalBaseUrl(): string {
  const port = process.env.PORT || "5000";
  return `http://127.0.0.1:${port}`;
}

export async function callInternalApi<T = any>(
  userId: string,
  role: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown
): Promise<InternalApiResult<T>> {
  const token = generateShortAccessToken(userId, role);
  const response = await fetch(`${getInternalBaseUrl()}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      // Marks this as an internal, already-authenticated loopback call rather than a
      // real external request - available for any route/middleware that wants to
      // distinguish the two (e.g. skip user-facing rate limits keyed by IP).
      "X-Internal-MCP-Call": "1",
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let data: any = null;
  try {
    data = await response.json();
  } catch {
    // Some routes (e.g. a bare 204) have no JSON body - leave data as null.
  }

  return { ok: response.ok, status: response.status, data };
}
