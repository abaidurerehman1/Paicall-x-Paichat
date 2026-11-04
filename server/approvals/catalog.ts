/**
 * PLT-07: the action catalogue. Every AI action the platform can take, with a risk level and
 * a default mode. Defaults keep today's behaviour (MCP tools run on their own); owners change
 * that per action and per agent with approval rules.
 *
 *   mcp.<tool>   every MCP tool, collected from server/mcp/tools at startup
 *   platform     actions agents and workflows ask for through the approvals API / MCP tools
 */
import type { Mode } from "./policy";
import { collectMcpTools } from "./mcp";

export type Risk = "low" | "medium" | "high";

export interface CatalogAction {
  key: string;
  label: string;
  description: string;
  category: string;
  risk: Risk;
  defaultMode: Mode;
  /** The action carries an amount, so a rule can auto-approve below a threshold. */
  hasAmount: boolean;
  source: "mcp" | "platform";
}

const PLATFORM_ACTIONS: CatalogAction[] = [
  {
    key: "expense.approve",
    label: "Expense or purchase",
    description: "Spending money (supplier quotes, purchases, refunds) requested by an agent or workflow.",
    category: "Finance",
    risk: "high",
    defaultMode: "needs_approval",
    hasAmount: true,
    source: "platform",
  },
  {
    key: "maintenance.book_supplier",
    label: "Book a supplier for a repair",
    description: "Holiday homes: book a supplier for a maintenance ticket. Spend rules (Maintenance → Spend rules) set the amounts that go ahead on their own and who approves the rest.",
    category: "Holiday homes",
    risk: "high",
    defaultMode: "needs_approval",
    hasAmount: true,
    source: "platform",
  },
  {
    key: "decision.request",
    label: "Other decisions",
    description: "An agent asks a person to approve or choose between options before it continues.",
    category: "General",
    risk: "medium",
    defaultMode: "needs_approval",
    hasAmount: false,
    source: "platform",
  },
];

let cache: Map<string, CatalogAction> | null = null;

function build(): Map<string, CatalogAction> {
  const map = new Map<string, CatalogAction>();
  for (const t of collectMcpTools()) {
    const readOnly = t.annotations?.readOnlyHint === true || /^(list|get|find|search)_/.test(t.name);
    const risk: Risk = t.annotations?.destructiveHint === true ? "high" : readOnly ? "low" : "medium";
    map.set(`mcp.${t.name}`, {
      key: `mcp.${t.name}`,
      label: t.title || t.name,
      description: t.description || "",
      category: t.category,
      risk,
      // DSH-04: high-risk tools (money, messages to customers, deleting) wait for a person unless a rule says otherwise.
      defaultMode: risk === "high" ? "needs_approval" : "autonomous",
      hasAmount: false,
      source: "mcp",
    });
  }
  for (const a of PLATFORM_ACTIONS) map.set(a.key, a);
  return map;
}

export function listActions(): CatalogAction[] {
  cache ??= build();
  return [...cache.values()];
}

export function getAction(key: string): CatalogAction | undefined {
  cache ??= build();
  return cache.get(key);
}
