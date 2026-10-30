/**
 * PLT-07: the policy rules, kept pure so they can be unit tested
 * (server/tests/approvals-policy.test.ts).
 *
 *   1. An agent's own rule beats the account rule; no rule → the action's default mode.
 *   2. forbidden → never runs.  autonomous → runs (and is logged).
 *   3. needs_approval → runs without asking only when it has an amount and the amount is
 *      below the rule's auto-approve threshold; otherwise an approval request is created.
 */
export type Mode = "autonomous" | "needs_approval" | "forbidden";
export const MODES: readonly Mode[] = ["autonomous", "needs_approval", "forbidden"];

export interface PolicyRule {
  id?: string;
  agentId: string | null;
  mode: Mode;
  autoApproveBelow: number | null;
}

export interface Evaluation {
  decision: "allow" | "require_approval" | "deny";
  mode: Mode;
  /** Short, user-facing reason, also written to the audit log. */
  reason: string;
  policyId: string | null;
  scope: "agent" | "account" | "default";
}

export function pickRule(rules: PolicyRule[], agentId: string | null | undefined): { rule: PolicyRule | null; scope: Evaluation["scope"] } {
  if (agentId) {
    const own = rules.find((r) => r.agentId === agentId);
    if (own) return { rule: own, scope: "agent" };
  }
  const account = rules.find((r) => r.agentId == null);
  return account ? { rule: account, scope: "account" } : { rule: null, scope: "default" };
}

export function evaluatePolicy(input: {
  defaultMode: Mode;
  rules: PolicyRule[];
  agentId?: string | null;
  amount?: number | null;
}): Evaluation {
  const { rule, scope } = pickRule(input.rules, input.agentId);
  const mode = rule?.mode ?? input.defaultMode;
  const base = { mode, policyId: rule?.id ?? null, scope };

  if (mode === "forbidden") return { ...base, decision: "deny", reason: "This action is not allowed" };
  if (mode === "autonomous") return { ...base, decision: "allow", reason: "Allowed to run on its own" };

  const amount = input.amount;
  const limit = rule?.autoApproveBelow;
  if (limit != null && amount != null && Number.isFinite(amount) && amount >= 0 && amount < limit) {
    return { ...base, decision: "allow", reason: `Below the auto-approve limit of ${limit}` };
  }
  return { ...base, decision: "require_approval", reason: limit != null && amount == null ? "Needs approval (no amount given)" : "Needs approval" };
}
