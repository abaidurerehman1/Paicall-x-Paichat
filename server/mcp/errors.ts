"use strict";
/**
 * Structured error taxonomy for MCP tool handlers. Every tool returns these as MCP tool
 * content (isError: true), never throws them raw - the MCP protocol layer already catches
 * uncaught exceptions and turns them into an opaque JSON-RPC error with no useful detail for
 * the calling model, so tools should catch their own known failure modes and return one of
 * these instead. Internal detail (stack traces, DB error text, secrets) is logged server-side
 * via server/utils/logger.ts and never included in the message returned to the client.
 */

export type McpErrorCategory =
  | "AuthenticationError"
  | "AuthorizationError"
  | "ValidationError"
  | "NotFoundError"
  | "ConflictError"
  | "RateLimitError"
  | "ExternalServiceError"
  | "InternalServerError";

export class McpToolError extends Error {
  readonly category: McpErrorCategory;

  constructor(category: McpErrorCategory, message: string) {
    super(message);
    this.name = category;
    this.category = category;
  }
}

export function authenticationError(message = "Authentication is required for this tool."): McpToolError {
  return new McpToolError("AuthenticationError", message);
}

export function authorizationError(message: string): McpToolError {
  return new McpToolError("AuthorizationError", message);
}

export function validationError(message: string): McpToolError {
  return new McpToolError("ValidationError", message);
}

export function notFoundError(message: string): McpToolError {
  return new McpToolError("NotFoundError", message);
}

export function conflictError(message: string): McpToolError {
  return new McpToolError("ConflictError", message);
}

export function externalServiceError(message: string): McpToolError {
  return new McpToolError("ExternalServiceError", message);
}

/** Tool content result for any McpToolError - or a fallback InternalServerError for anything unexpected, with internal detail dropped. */
export function toToolErrorResult(error: unknown) {
  if (error instanceof McpToolError) {
    return { isError: true as const, content: [{ type: "text" as const, text: `[${error.category}] ${error.message}` }] };
  }
  return {
    isError: true as const,
    content: [{ type: "text" as const, text: "[InternalServerError] An unexpected error occurred. This has been logged for investigation." }],
  };
}
