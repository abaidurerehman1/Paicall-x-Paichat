"use strict";
import { authorizationError, notFoundError, validationError, toToolErrorResult } from "./errors";

/** Auth context bound to one MCP session, captured from the API key that started it. */
export interface McpAuthContext {
  userId: string;
  role: string;
  apiKeyId: string;
  scopes: string[];
}

export function hasScope(ctx: McpAuthContext, scope: string): boolean {
  return ctx.scopes.includes("admin") || ctx.scopes.includes(scope);
}

/**
 * True if the key has ANY of the given scopes. Used where a tool's dedicated scope (e.g.
 * flows:write) was introduced after the tool originally shipped under a broader scope (e.g.
 * agents:write) - accepting either keeps existing keys working without forcing a re-grant,
 * while new keys can be minted with just the narrower scope.
 */
export function hasAnyScope(ctx: McpAuthContext, scopes: string[]): boolean {
  return scopes.some((scope) => hasScope(ctx, scope));
}

/** Standard "missing scope" tool result - returned as tool content, not thrown, so the MCP client/model can see and react to it. */
export function scopeErrorResult(scope: string) {
  return toToolErrorResult(authorizationError(`This API key is missing the required scope: ${scope}`));
}

/** Same as scopeErrorResult, but for a tool that accepts any of several scopes. */
export function anyScopeErrorResult(scopes: string[]) {
  return toToolErrorResult(authorizationError(`This API key is missing a required scope (needs one of: ${scopes.join(", ")})`));
}

/** "Resource doesn't exist, or exists but isn't owned by this key's user" - same message either way, so a tool never confirms whether a given id exists for someone else's account. */
export function notFoundResult(message: string) {
  return toToolErrorResult(notFoundError(message));
}

/** Bad tool input that a Zod schema alone couldn't express (cross-field rules, business constraints). */
export function validationResult(message: string) {
  return toToolErrorResult(validationError(message));
}

export function jsonResult(data: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

/**
 * Generic error result for failures of unknown/mixed category - e.g. relaying an internal
 * API call's own error message, which could be a validation failure, a conflict, or an
 * external service error depending on what that route returned. Prefer notFoundResult /
 * validationResult / scopeErrorResult when a tool knows the category with confidence.
 */
export function errorResult(message: string) {
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: message }],
  };
}
