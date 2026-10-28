"use strict";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { db } from "../../db";
import { flows } from "@shared/schema";
import { eq } from "drizzle-orm";
import { FlowGeneratorService } from "../../services/flow-generator";
import { callInternalApi } from "../internal-api-client";
import { McpAuthContext, hasAnyScope, anyScopeErrorResult, jsonResult, errorResult, validationResult } from "../context";

// flows:read/flows:write are the dedicated scopes; agents:read/agents:write are accepted too
// since flow tools originally shipped under those before flows:* existed - see hasAnyScope.
const FLOWS_READ = ["flows:read", "agents:read"];
const FLOWS_WRITE = ["flows:write", "agents:write"];

export function registerFlowTools(server: McpServer, ctx: McpAuthContext): void {
  server.registerTool(
    "list_flows",
    {
      title: "List Flows",
      description: "List all Flow Builder conversation flows belonging to your account.",
      inputSchema: {},
    },
    async () => {
      if (!hasAnyScope(ctx, FLOWS_READ)) return anyScopeErrorResult(FLOWS_READ);
      const userFlows = await db
        .select({ id: flows.id, name: flows.name, description: flows.description, agentId: flows.agentId, isActive: flows.isActive, createdAt: flows.createdAt })
        .from(flows)
        .where(eq(flows.userId, ctx.userId));
      return jsonResult(userFlows);
    }
  );

  server.registerTool(
    "get_flow",
    {
      title: "Get Flow",
      description: "Get one flow's full nodes/edges graph by id.",
      inputSchema: {
        flowId: z.string().describe("The flow's id, from list_flows."),
      },
    },
    async ({ flowId }) => {
      if (!hasAnyScope(ctx, FLOWS_READ)) return anyScopeErrorResult(FLOWS_READ);
      const result = await callInternalApi(ctx.userId, ctx.role, "GET", `/api/flow-automation/flows/${flowId}`);
      if (!result.ok) {
        return errorResult(`Failed to get flow (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "generate_flow",
    {
      title: "Generate Flow with AI",
      description:
        "Describe a call flow in plain English and an AI call generates and creates a starter Flow Builder flow (nodes/edges) from it - the same 'Generate with AI' feature available in the dashboard's Flow Builder. Returns the created flow's id, which you can pass to create_agent as flowId.",
      inputSchema: {
        description: z.string().min(1).max(2000).describe("Plain-English description of what the call flow should do, e.g. 'Book appointments for a dental clinic, transfer to the front desk if the caller says it's an emergency.'"),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async ({ description }) => {
      if (!hasAnyScope(ctx, FLOWS_WRITE)) return anyScopeErrorResult(FLOWS_WRITE);

      let generated;
      try {
        generated = await FlowGeneratorService.generateFromDescription(description, ctx.userId);
      } catch (error: any) {
        return errorResult(`Flow generation failed: ${error.message}`);
      }

      const result = await callInternalApi(ctx.userId, ctx.role, "POST", "/api/flow-automation/flows", {
        name: generated.name,
        description: generated.description,
        nodes: generated.nodes,
        edges: generated.edges,
        isActive: false,
      });
      if (!result.ok) {
        return errorResult(`Flow was generated but could not be saved (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "create_flow",
    {
      title: "Create Flow",
      description: "Create a flow from an explicit nodes/edges graph you already have (e.g. a modified copy of a flow returned by list_flows). For generating a new flow from a description, use generate_flow instead.",
      inputSchema: {
        name: z.string().min(1).max(100),
        description: z.string().max(500).optional(),
        nodes: z.array(z.record(z.any())).describe("Array of Flow Builder node objects (id, type, position, data)."),
        edges: z.array(z.record(z.any())).describe("Array of Flow Builder edge objects (id, source, target)."),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (args) => {
      if (!hasAnyScope(ctx, FLOWS_WRITE)) return anyScopeErrorResult(FLOWS_WRITE);
      const result = await callInternalApi(ctx.userId, ctx.role, "POST", "/api/flow-automation/flows", { ...args, isActive: false });
      if (!result.ok) {
        return errorResult(`Failed to create flow (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "update_flow",
    {
      title: "Update Flow",
      description: "Update an existing flow's name, description, nodes/edges, active status, or bound agent. Only the fields you provide are changed. If you pass agentId, it must be an agent you own.",
      inputSchema: {
        flowId: z.string().describe("The flow's id."),
        name: z.string().min(1).max(100).optional(),
        description: z.string().max(500).optional(),
        nodes: z.array(z.record(z.any())).optional().describe("Full replacement node array, if changing the graph."),
        edges: z.array(z.record(z.any())).optional().describe("Full replacement edge array, if changing the graph."),
        isActive: z.boolean().optional().describe("Whether this flow is live/published."),
        agentId: z.string().optional().describe("Bind this flow to a different agent you own."),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async ({ flowId, ...updates }) => {
      if (!hasAnyScope(ctx, FLOWS_WRITE)) return anyScopeErrorResult(FLOWS_WRITE);
      if (Object.keys(updates).length === 0) {
        return validationResult("Provide at least one field to update");
      }
      const result = await callInternalApi(ctx.userId, ctx.role, "PATCH", `/api/flow-automation/flows/${flowId}`, updates);
      if (!result.ok) {
        return errorResult(`Failed to update flow (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "delete_flow",
    {
      title: "Delete Flow",
      description: "Permanently delete a flow. This cannot be undone - any agent still bound to this flow will stop working until reassigned.",
      inputSchema: {
        flowId: z.string().describe("The flow's id."),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ flowId }) => {
      if (!hasAnyScope(ctx, FLOWS_WRITE)) return anyScopeErrorResult(FLOWS_WRITE);
      const result = await callInternalApi(ctx.userId, ctx.role, "DELETE", `/api/flow-automation/flows/${flowId}`);
      if (!result.ok) {
        return errorResult(`Failed to delete flow (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult({ deleted: true, flowId });
    }
  );
}
