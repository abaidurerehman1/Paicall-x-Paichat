/** CHT-06: the actions a chatbot can be allowed to take (switched on per chatbot; server/chat-tools/registry.ts). */
export const CHAT_TOOL_NAMES = ["book_appointment", "create_or_update_lead", "lookup_booking", "report_issue", "handover_to_human"] as const;
export type ChatToolName = (typeof CHAT_TOOL_NAMES)[number] | "check_availability";

export const CHAT_TOOL_INFO: Record<(typeof CHAT_TOOL_NAMES)[number], { label: string; description: string; action: string }> = {
  book_appointment: { label: "Book appointments", description: "Offers free times from your calendar and books one.", action: "agent.book_appointment" },
  create_or_update_lead: { label: "Capture leads", description: "Saves the visitor as a CRM lead with what they want.", action: "agent.create_lead" },
  lookup_booking: { label: "Check bookings", description: "Tells people about their own appointment or stay (after checking it is theirs).", action: "agent.lookup_booking" },
  report_issue: { label: "Report issues", description: "Opens a maintenance ticket for a guest's problem, or alerts your team.", action: "agent.report_issue" },
  handover_to_human: { label: "Hand over to a person", description: "Passes the conversation to your team when asked.", action: "agent.handover" },
};

export function normalizeChatTools(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new Error("tools must be a list");
  return [...new Set(raw.filter((x): x is string => typeof x === "string" && (CHAT_TOOL_NAMES as readonly string[]).includes(x)))];
}
