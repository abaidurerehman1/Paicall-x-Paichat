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
    key: "campaign.launch",
    label: "Launch a messaging campaign",
    description: "CMP-03: sending an email / SMS / WhatsApp campaign to a list. Its checks (consent, sender, content) must pass first; then someone approves the launch.",
    category: "Marketing",
    risk: "high",
    defaultMode: "needs_approval",
    hasAmount: false,
    source: "platform",
  },
  {
    key: "prospect.reply",
    label: "Answer a prospect's reply",
    description: "PRO-07: the AI answers a prospect's question from the knowledge base (with meeting times). Used when Prospecting → Reply handling is set to \"after approval\".",
    category: "Marketing",
    risk: "medium",
    defaultMode: "needs_approval",
    hasAmount: false,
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
  // CHT-06 / AGT: what voice and chat agents may do on their own (server/chat-tools). Rules per agent (or chatbot)
  // apply to both: forbidden → the agent doesn't offer it; needs approval → a person confirms, then it runs.
  ...([
    ["agent.book_appointment", "Book an appointment", "A voice or chat agent books a free time for the person.", "Appointments", "medium"],
    ["agent.create_lead", "Create or update a lead", "A chat agent records the person as a CRM lead (name, contact details, what they want).", "CRM", "low"],
    ["agent.lookup_booking", "Look up a booking", "A chat agent tells the person about their own appointment or stay (after checking it is theirs).", "Appointments", "low"],
    ["agent.report_issue", "Report an issue", "A chat agent opens a maintenance ticket for a guest's problem (or alerts the team).", "Maintenance", "medium"],
    ["agent.handover", "Hand over to a person", "A chat agent passes the conversation to the team.", "Conversations", "low"],
    // AGT-03: what voice agents do during a call (and ElevenLabs tools).
    ["agent.send_email", "Send an email", "An agent emails the person (e.g. a brochure or confirmation) during a call.", "Messages", "medium"],
    ["agent.send_whatsapp", "Send a WhatsApp message", "An agent sends the person a WhatsApp template during a call.", "Messages", "medium"],
    ["agent.transfer_call", "Transfer the call", "An agent transfers the caller to a person or another number.", "Calls", "low"],
    ["agent.submit_form", "Save form answers", "An agent records the caller's answers to a form (and its webhook runs).", "CRM", "low"],
    ["agent.call_webhook", "Call an external system", "An agent calls a webhook or API configured in its flow (e.g. your booking or CRM system).", "Integrations", "medium"],
  ] as const).map(([key, label, description, category, risk]): CatalogAction => ({
    key, label, description, category, risk, defaultMode: "autonomous", hasAmount: false, source: "platform",
  })),
];

let cache: Map<string, CatalogAction> | null = null;

function build(): Map<string, CatalogAction> {
  const map = new Map<string, CatalogAction>();
  for (const t of collectMcpTools()) {
    // DSH-06: draft_* tools only create a draft (nothing is sent), so they run like reads.
    const readOnly = t.annotations?.readOnlyHint === true || /^(list|get|find|search|draft)_/.test(t.name);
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
