import { describe, it, expect } from "vitest";
import { hasScope, scopeErrorResult, notFoundResult, validationResult, jsonResult, errorResult, McpAuthContext } from "../context";

function ctx(scopes: string[]): McpAuthContext {
  return { userId: "user-1", role: "user", apiKeyId: "key-1", scopes };
}

describe("hasScope", () => {
  it("grants when the exact scope is present", () => {
    expect(hasScope(ctx(["agents:read"]), "agents:read")).toBe(true);
  });

  it("denies when the scope is absent", () => {
    expect(hasScope(ctx(["agents:read"]), "agents:write")).toBe(false);
  });

  it("denies an empty scope list", () => {
    expect(hasScope(ctx([]), "agents:read")).toBe(false);
  });

  it("'admin' implies every scope", () => {
    expect(hasScope(ctx(["admin"]), "agents:write")).toBe(true);
    expect(hasScope(ctx(["admin"]), "campaigns:write")).toBe(true);
    expect(hasScope(ctx(["admin"]), "some-scope-that-does-not-exist")).toBe(true);
  });

  it("one scope does not imply an unrelated scope (no accidental privilege escalation via string prefix matching)", () => {
    // 'campaigns:read' must not satisfy a check for 'campaigns:write', or 'campaigns:read2', etc.
    expect(hasScope(ctx(["campaigns:read"]), "campaigns:write")).toBe(false);
    expect(hasScope(ctx(["campaigns"]), "campaigns:read")).toBe(false);
  });
});

describe("result helpers", () => {
  it("jsonResult serializes data as pretty JSON tool content, not an error", () => {
    const result = jsonResult({ id: "abc", name: "Test Agent" });
    expect((result as any).isError).toBeUndefined();
    expect(result.content[0].text).toContain('"id": "abc"');
    expect(result.content[0].text).toContain('"name": "Test Agent"');
  });

  it("scopeErrorResult names the missing scope and is categorized as AuthorizationError", () => {
    const result = scopeErrorResult("campaigns:write");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("[AuthorizationError]");
    expect(result.content[0].text).toContain("campaigns:write");
  });

  it("notFoundResult is categorized as NotFoundError", () => {
    const result = notFoundResult('No agent found with id "nope"');
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('[NotFoundError] No agent found with id "nope"');
  });

  it("validationResult is categorized as ValidationError", () => {
    const result = validationResult("content must not be empty");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("[ValidationError] content must not be empty");
  });

  it("errorResult is a generic error result with no forced category tag", () => {
    const result = errorResult("Failed to create agent (500): upstream unavailable");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("Failed to create agent (500): upstream unavailable");
  });
});
