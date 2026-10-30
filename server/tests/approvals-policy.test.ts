import { describe, expect, it } from "vitest";
import { evaluatePolicy, pickRule, type PolicyRule } from "../approvals/policy";

const account = (mode: PolicyRule["mode"], autoApproveBelow: number | null = null): PolicyRule => ({ id: "acc", agentId: null, mode, autoApproveBelow });
const agent = (id: string, mode: PolicyRule["mode"], autoApproveBelow: number | null = null): PolicyRule => ({ id: `ag-${id}`, agentId: id, mode, autoApproveBelow });

describe("PLT-07 policy evaluation", () => {
  it("no rule → the action's default mode", () => {
    expect(evaluatePolicy({ defaultMode: "autonomous", rules: [] })).toMatchObject({ decision: "allow", scope: "default" });
    expect(evaluatePolicy({ defaultMode: "needs_approval", rules: [] })).toMatchObject({ decision: "require_approval", scope: "default" });
  });

  it("account rule applies to every agent", () => {
    const r = evaluatePolicy({ defaultMode: "autonomous", rules: [account("needs_approval")], agentId: "a1" });
    expect(r).toMatchObject({ decision: "require_approval", scope: "account", policyId: "acc" });
  });

  it("an agent's own rule beats the account rule", () => {
    const rules = [account("forbidden"), agent("a1", "autonomous")];
    expect(evaluatePolicy({ defaultMode: "autonomous", rules, agentId: "a1" })).toMatchObject({ decision: "allow", scope: "agent" });
    expect(evaluatePolicy({ defaultMode: "autonomous", rules, agentId: "a2" })).toMatchObject({ decision: "deny", scope: "account" });
    expect(evaluatePolicy({ defaultMode: "autonomous", rules })).toMatchObject({ decision: "deny" });
  });

  it("forbidden never runs, even with an amount below a threshold", () => {
    expect(evaluatePolicy({ defaultMode: "autonomous", rules: [{ ...account("forbidden"), autoApproveBelow: 1000 }], amount: 1 }).decision).toBe("deny");
  });

  it("needs approval: amounts below the threshold run on their own", () => {
    const rules = [account("needs_approval", 200)];
    expect(evaluatePolicy({ defaultMode: "autonomous", rules, amount: 199.99 })).toMatchObject({ decision: "allow" });
    expect(evaluatePolicy({ defaultMode: "autonomous", rules, amount: 0 }).decision).toBe("allow");
  });

  it("needs approval: the threshold itself and above need approval", () => {
    const rules = [account("needs_approval", 200)];
    expect(evaluatePolicy({ defaultMode: "autonomous", rules, amount: 200 }).decision).toBe("require_approval");
    expect(evaluatePolicy({ defaultMode: "autonomous", rules, amount: 5000 }).decision).toBe("require_approval");
  });

  it("needs approval: a missing, negative or invalid amount never slips under the threshold", () => {
    const rules = [account("needs_approval", 200)];
    expect(evaluatePolicy({ defaultMode: "autonomous", rules }).decision).toBe("require_approval");
    expect(evaluatePolicy({ defaultMode: "autonomous", rules, amount: null }).decision).toBe("require_approval");
    expect(evaluatePolicy({ defaultMode: "autonomous", rules, amount: -5 }).decision).toBe("require_approval");
    expect(evaluatePolicy({ defaultMode: "autonomous", rules, amount: Number.NaN }).decision).toBe("require_approval");
  });

  it("needs approval without a threshold always asks", () => {
    expect(evaluatePolicy({ defaultMode: "autonomous", rules: [account("needs_approval")], amount: 1 }).decision).toBe("require_approval");
  });

  it("an agent rule without a threshold does not inherit the account threshold", () => {
    const rules = [account("needs_approval", 500), agent("a1", "needs_approval")];
    expect(evaluatePolicy({ defaultMode: "autonomous", rules, agentId: "a1", amount: 10 }).decision).toBe("require_approval");
    expect(evaluatePolicy({ defaultMode: "autonomous", rules, agentId: "a2", amount: 10 }).decision).toBe("allow");
  });

  it("pickRule ignores agent rules when no agent is given", () => {
    expect(pickRule([agent("a1", "forbidden")], null)).toEqual({ rule: null, scope: "default" });
  });
});
