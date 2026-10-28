import { describe, it, expect } from "vitest";
import {
  McpToolError,
  authenticationError,
  authorizationError,
  validationError,
  notFoundError,
  conflictError,
  externalServiceError,
  toToolErrorResult,
} from "../errors";

describe("MCP error taxonomy", () => {
  it("tags each constructor with its own category", () => {
    expect(authenticationError("x").category).toBe("AuthenticationError");
    expect(authorizationError("x").category).toBe("AuthorizationError");
    expect(validationError("x").category).toBe("ValidationError");
    expect(notFoundError("x").category).toBe("NotFoundError");
    expect(conflictError("x").category).toBe("ConflictError");
    expect(externalServiceError("x").category).toBe("ExternalServiceError");
  });

  it("preserves the message and is a real Error instance", () => {
    const err = notFoundError("no agent with that id");
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(McpToolError);
    expect(err.message).toBe("no agent with that id");
  });

  it("toToolErrorResult renders a known McpToolError as isError tool content, category-tagged", () => {
    const result = toToolErrorResult(authorizationError("missing scope agents:write"));
    expect(result.isError).toBe(true);
    expect(result.content).toHaveLength(1);
    expect(result.content[0].type).toBe("text");
    expect(result.content[0].text).toBe("[AuthorizationError] missing scope agents:write");
  });

  it("toToolErrorResult never leaks internal detail for an unknown/unexpected error", () => {
    const internal = new Error("ECONNREFUSED 127.0.0.1:5432 at Connection.connect (/app/node_modules/pg/lib/connection.js:123)");
    const result = toToolErrorResult(internal);
    expect(result.isError).toBe(true);
    const text = result.content[0].text;
    expect(text).not.toContain("ECONNREFUSED");
    expect(text).not.toContain("node_modules");
    expect(text).toContain("[InternalServerError]");
  });

  it("toToolErrorResult handles non-Error throws (e.g. a rejected string/object) without leaking their content", () => {
    const result = toToolErrorResult({ secret: "sk_live_should_not_leak" });
    expect(result.content[0].text).not.toContain("sk_live_should_not_leak");
    expect(result.content[0].text).toContain("[InternalServerError]");
  });
});
