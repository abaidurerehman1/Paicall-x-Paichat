"use strict";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { db } from "../../db";
import { forms } from "@shared/schema";
import { eq, desc } from "drizzle-orm";
import { callInternalApi } from "../internal-api-client";
import { McpAuthContext, hasScope, scopeErrorResult, jsonResult, errorResult } from "../context";

export function registerFormTools(server: McpServer, ctx: McpAuthContext): void {
  server.registerTool(
    "list_forms",
    {
      title: "List Forms",
      description: "List forms belonging to your account (used by 'form' flow nodes to collect structured data mid-call). Summary only - use get_form for field definitions.",
      inputSchema: {},
    },
    async () => {
      if (!hasScope(ctx, "forms:read")) return scopeErrorResult("forms:read");
      const userForms = await db
        .select({ id: forms.id, name: forms.name, description: forms.description, isActive: forms.isActive, createdAt: forms.createdAt })
        .from(forms)
        .where(eq(forms.userId, ctx.userId))
        .orderBy(desc(forms.createdAt));
      return jsonResult(userForms);
    }
  );

  server.registerTool(
    "get_form",
    {
      title: "Get Form",
      description: "Get one form's full field definitions and submission count.",
      inputSchema: { formId: z.string().describe("The form's id, from list_forms.") },
    },
    async ({ formId }) => {
      if (!hasScope(ctx, "forms:read")) return scopeErrorResult("forms:read");
      const result = await callInternalApi(ctx.userId, ctx.role, "GET", `/api/flow-automation/forms/${formId}`);
      if (!result.ok) {
        return errorResult(`Failed to get form (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "create_form",
    {
      title: "Create Form",
      description: "Create a form with a set of fields, for a 'form' flow node to collect during a call.",
      inputSchema: {
        name: z.string().min(1).max(100),
        description: z.string().max(500).optional(),
        fields: z
          .array(
            z.object({
              question: z.string().min(1).describe("The question the agent asks for this field."),
              fieldType: z.enum(["text", "number", "email", "phone", "date", "choice"]).describe("Expected answer type."),
              options: z.array(z.string()).optional().describe("Required when fieldType='choice': the allowed answers."),
              isRequired: z.boolean().optional().describe("Defaults to true."),
            })
          )
          .min(1)
          .describe("Fields to collect, in order."),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (args) => {
      if (!hasScope(ctx, "forms:write")) return scopeErrorResult("forms:write");
      const result = await callInternalApi(ctx.userId, ctx.role, "POST", "/api/flow-automation/forms", args);
      if (!result.ok) {
        return errorResult(`Failed to create form (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult(result.data);
    }
  );

  server.registerTool(
    "delete_form",
    {
      title: "Delete Form",
      description: "Permanently delete a form. This cannot be undone - any 'form' flow node still referencing it will need to be reassigned.",
      inputSchema: { formId: z.string().describe("The form's id, from list_forms.") },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async ({ formId }) => {
      if (!hasScope(ctx, "forms:write")) return scopeErrorResult("forms:write");
      const result = await callInternalApi(ctx.userId, ctx.role, "DELETE", `/api/flow-automation/forms/${formId}`);
      if (!result.ok) {
        return errorResult(`Failed to delete form (${result.status}): ${result.data?.error || JSON.stringify(result.data)}`);
      }
      return jsonResult({ deleted: true, formId });
    }
  );
}
