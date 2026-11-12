/**
 * PLT-07: approvals for MCP tools (the AI's actions on the platform).
 *
 * guardMcpTools() wraps server.registerTool for one MCP session, so every tool call is checked
 * against the owner's approval rules before its handler runs:
 *   allowed        → runs as before (logged unless it only reads)
 *   forbidden      → returns an error to the AI, nothing runs
 *   needs approval → nothing runs; an approval request stores the tool and its arguments and
 *                    the AI is told it will run after approval. runMcpTool() replays it then.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { McpAuthContext } from "../mcp/context";
import { errorResult, jsonResult } from "../mcp/context";
import { registerAccountTools } from "../mcp/tools/account";
import { registerAgentTools } from "../mcp/tools/agents";
import { registerAiEmployeeTools } from "../mcp/tools/ai-employees";
import { registerAppointmentTools } from "../mcp/tools/appointments";
import { registerCallTools } from "../mcp/tools/calls";
import { registerCampaignTools } from "../mcp/tools/campaigns";
import { registerContactTools } from "../mcp/tools/contacts";
import { registerCrmTools } from "../mcp/tools/crm";
import { registerFlowTools } from "../mcp/tools/flows";
import { registerFormTools } from "../mcp/tools/forms";
import { registerPhoneAndKnowledgeBaseTools } from "../mcp/tools/phone-and-knowledge-base";
import { registerWebhookTools } from "../mcp/tools/webhooks";
import { registerTaskTools } from "../mcp/tools/tasks";
import { registerMaintenanceTools } from "../mcp/tools/maintenance";
import { registerHolidayHomeTools } from "../mcp/tools/holiday-homes";
import { registerFinanceTools } from "../mcp/tools/finance";
import { registerConversationTools } from "../mcp/tools/conversations";
import { registerDashboardTools } from "../mcp/tools/dashboard";
import { registerMessagingTools } from "../mcp/tools/messaging";

type ToolConfig = { title?: string; description?: string; inputSchema?: unknown; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } };
type ToolHandler = (...params: any[]) => Promise<any> | any;

const GROUPS: Array<[string, (server: McpServer, ctx: McpAuthContext) => void]> = [
  ["Agents", registerAgentTools],
  ["AI employees", registerAiEmployeeTools],
  ["Campaigns", registerCampaignTools],
  ["Flows", registerFlowTools],
  ["Phone numbers & knowledge base", registerPhoneAndKnowledgeBaseTools],
  ["Calls", registerCallTools],
  ["CRM", registerCrmTools],
  ["Contacts", registerContactTools],
  ["Account", registerAccountTools],
  ["Appointments", registerAppointmentTools],
  ["Webhooks", registerWebhookTools],
  ["Forms", registerFormTools],
  ["Tasks", registerTaskTools],
  ["Maintenance", registerMaintenanceTools],
  ["Holiday homes", registerHolidayHomeTools],
  ["Finance", registerFinanceTools],
  ["Conversations", registerConversationTools],
  ["Dashboard", registerDashboardTools],
  ["Messaging", registerMessagingTools],
];

/** Runs the tool registrations against a recorder instead of a real MCP server. */
function record(ctx: McpAuthContext) {
  const tools: Array<{ name: string; category: string; config: ToolConfig; handler: ToolHandler }> = [];
  for (const [category, register] of GROUPS) {
    const recorder = { registerTool: (name: string, config: ToolConfig, handler: ToolHandler) => tools.push({ name, category, config, handler }) };
    register(recorder as unknown as McpServer, ctx);
  }
  return tools;
}

/** The MCP context of the in-app assistant (DSH-02): it acts for the signed-in person, never with an API key. */
export const ASSISTANT_KEY_ID = "assistant";

export type RecordedTool = ReturnType<typeof record>[number];

/**
 * DSH-02: every tool with its handler, for the in-app assistant — the guarded groups plus reading
 * approvals (list_pending_approvals, get_approval). The assistant checks people's permissions and the
 * approval rules itself (server/assistant/).
 */
export async function recordAssistantTools(ctx: McpAuthContext): Promise<RecordedTool[]> {
  // Loaded lazily: the approval tools import the approvals service, which imports this file.
  const { registerApprovalTools } = await import("../mcp/tools/approvals");
  const approvals: RecordedTool[] = [];
  const recorder = {
    registerTool: (name: string, config: ToolConfig, handler: ToolHandler) => {
      if (name === "list_pending_approvals" || name === "get_approval") approvals.push({ name, category: "Approvals", config, handler });
    },
  };
  registerApprovalTools(recorder as unknown as McpServer, ctx);
  return [...record(ctx), ...approvals];
}

/** Tool names, titles and annotations for the action catalogue. */
export function collectMcpTools() {
  return record({ userId: "", role: "user", apiKeyId: "", scopes: [] }).map((t) => ({
    name: t.name,
    category: t.category,
    title: t.config.title,
    description: t.config.description,
    annotations: t.config.annotations,
  }));
}

/** Runs one tool's original handler (no approval check): used for approved requests. */
export async function runMcpTool(ctx: McpAuthContext, name: string, args: Record<string, unknown>) {
  const tool = record(ctx).find((t) => t.name === name);
  if (!tool) throw new Error(`Unknown tool ${name}`);
  return tool.handler(args ?? {}, {});
}

const MAX_AUDIT_JSON = 10_000;
export function trimForAudit(value: unknown): unknown {
  const text = JSON.stringify(value ?? null);
  return text.length <= MAX_AUDIT_JSON ? value : { truncated: true, preview: text.slice(0, MAX_AUDIT_JSON) };
}

export function guardMcpTools(server: McpServer, ctx: McpAuthContext): void {
  const register = server.registerTool.bind(server) as unknown as (name: string, config: ToolConfig, handler: ToolHandler) => unknown;
  (server as unknown as { registerTool: typeof register }).registerTool = (name, config, handler) =>
    register(name, config, async (...params: any[]) => {
      // Loaded lazily: service → catalog → this file.
      const { audit, checkAction, createRequest } = await import("./service");
      const { getAction } = await import("./catalog");
      const actionKey = `mcp.${name}`;
      const args = (params[0] ?? {}) as Record<string, unknown>;
      const actor = { type: "api_key" as const, id: ctx.apiKeyId, label: "AI (API key)" };

      let evaluation;
      try {
        evaluation = await checkAction({ userId: ctx.userId, actionKey });
      } catch (e) {
        // Fail closed: if the rules cannot be read, nothing runs.
        console.error("[Approvals] policy check failed for", actionKey, e);
        return errorResult("Could not check approval rules for this action. Please try again.");
      }

      if (evaluation.decision === "deny") {
        await audit({ userId: ctx.userId, actor, action: actionKey, outcome: "denied", data: { args: trimForAudit(args), reason: evaluation.reason } });
        return errorResult(`"${config.title || name}" is not allowed by this account's approval rules.`);
      }

      if (evaluation.decision === "require_approval") {
        const request = await createRequest({
          userId: ctx.userId,
          actionKey,
          actor,
          title: config.title || name,
          reason: typeof args.reason === "string" ? args.reason : null,
          payload: { tool: name, args, ctx: { userId: ctx.userId, role: ctx.role, apiKeyId: ctx.apiKeyId, scopes: ctx.scopes } },
          policyId: evaluation.policyId,
        });
        return jsonResult({
          status: "pending_approval",
          approvalId: request.id,
          message: `This action needs approval. It will run automatically once approved (request ${request.id}). Use get_approval to check.`,
        });
      }

      const result = await handler(...params);
      if (getAction(actionKey)?.risk !== "low") {
        await audit({
          userId: ctx.userId, actor, action: actionKey, outcome: result?.isError ? "failed" : "executed",
          data: { args: trimForAudit(args), reason: evaluation.reason },
        }).catch((e) => console.error("[Approvals] audit failed:", e));
      }
      return result;
    });
}

/** Approved MCP requests replay the stored tool call, as long as the API key is still active. */
export async function registerMcpExecutor() {
  const { registerExecutor } = await import("./service");
  const { pool } = await import("../db");
  registerExecutor((key) => key.startsWith("mcp."), async (request) => {
    const p = request.payload as { tool?: string; args?: Record<string, unknown>; ctx?: McpAuthContext };
    if (!p.tool || !p.ctx || p.ctx.userId !== request.userId) return { ok: false, error: "Nothing to run" };
    if (p.ctx.apiKeyId === ASSISTANT_KEY_ID) {
      // DSH-02: a team member's assistant action that needed approval.
      const { runApprovedAssistantAction } = await import("../assistant/service");
      return runApprovedAssistantAction(request);
    }
    const { rows } = await pool.query(
      `SELECT 1 FROM api_keys WHERE id = $1 AND user_id = $2 AND is_active = true AND (expires_at IS NULL OR expires_at > now())`,
      [p.ctx.apiKeyId, request.userId],
    );
    if (!rows[0]) return { ok: false, error: "The API key that asked for this action was revoked or expired" };
    const result = await runMcpTool(p.ctx, p.tool, p.args ?? {});
    const text = Array.isArray(result?.content) ? result.content.map((c: { text?: string }) => c.text ?? "").join("\n") : "";
    return result?.isError ? { ok: false, error: text.slice(0, 1000) || "The tool reported an error" } : { ok: true, result: trimForAudit(text) };
  });
}
