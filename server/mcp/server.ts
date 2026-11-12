"use strict";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAuthContext } from "./context";
import { registerAgentTools } from "./tools/agents";
import { registerAiEmployeeTools } from "./tools/ai-employees";
import { registerCampaignTools } from "./tools/campaigns";
import { registerFlowTools } from "./tools/flows";
import { registerPhoneAndKnowledgeBaseTools } from "./tools/phone-and-knowledge-base";
import { registerCallTools } from "./tools/calls";
import { registerCrmTools } from "./tools/crm";
import { registerAccountTools } from "./tools/account";
import { registerAppointmentTools } from "./tools/appointments";
import { registerWebhookTools } from "./tools/webhooks";
import { registerFormTools } from "./tools/forms";
import { registerContactTools } from "./tools/contacts";
import { registerApprovalTools } from "./tools/approvals";
import { registerTaskTools } from "./tools/tasks";
import { registerMaintenanceTools } from "./tools/maintenance";
import { registerHolidayHomeTools } from "./tools/holiday-homes";
import { registerFinanceTools } from "./tools/finance";
import { registerConversationTools } from "./tools/conversations";
import { registerDashboardTools } from "./tools/dashboard";
import { registerMessagingTools } from "./tools/messaging";
import { guardMcpTools } from "../approvals/mcp";
import { registerResources } from "./resources/index";
import { registerPrompts } from "./prompts/index";

/** Builds a fresh McpServer instance bound to one authenticated session's user context. */
export function createSessionMcpServer(ctx: McpAuthContext): McpServer {
  const server = new McpServer(
    { name: "agentlabs", version: "1.1.0" },
    {
      instructions:
        "Tools, resources, and prompts for creating and managing AI voice agents, outbound calling campaigns, conversation flows, phone numbers, knowledge base items, CRM leads, calls, appointments, webhooks, forms and staff tasks (turnovers, visits, sales follow-ups) on this platform. " +
        "Typical order for a new use case: generate_flow (if the agent needs a scripted multi-step conversation) -> create_agent -> create_campaign -> test_call_campaign (verify it sounds right) -> execute_campaign. " +
        "search_available_phone_numbers -> buy_phone_number and test_call_campaign place real calls / spend real money - always confirm with the user before calling these. " +
        "Read-only account data (agents, campaigns, flows, calls, credits) is also available as resources (see resources/list) for direct inspection without an explicit tool call.",
    }
  );

  // PLT-07: the approval tools stay outside the guard; every tool registered after it is
  // checked against the account's approval rules (server/approvals/mcp.ts).
  registerApprovalTools(server, ctx);
  guardMcpTools(server, ctx);

  registerAgentTools(server, ctx);
  registerAiEmployeeTools(server, ctx);
  registerCampaignTools(server, ctx);
  registerFlowTools(server, ctx);
  registerPhoneAndKnowledgeBaseTools(server, ctx);
  registerCallTools(server, ctx);
  registerCrmTools(server, ctx);
  registerContactTools(server, ctx);
  registerAccountTools(server, ctx);
  registerAppointmentTools(server, ctx);
  registerWebhookTools(server, ctx);
  registerFormTools(server, ctx);
  registerTaskTools(server, ctx);
  registerMaintenanceTools(server, ctx);
  registerHolidayHomeTools(server, ctx);
  registerFinanceTools(server, ctx);
  registerConversationTools(server, ctx);
  registerDashboardTools(server, ctx);
  registerMessagingTools(server, ctx);
  registerResources(server, ctx);
  registerPrompts(server, ctx);

  return server;
}
