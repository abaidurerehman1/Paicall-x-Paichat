"use strict";
/**
 * PLT-07: let the AI ask a person before it acts (expenses, decisions) and check the answer.
 * The owner's approval rules decide: some requests are approved automatically (e.g. expenses
 * below a limit), some are refused, the rest wait for a person.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAuthContext, errorResult, jsonResult, notFoundResult } from "../context";
import { ApprovalError, getRequest, guard, listRequests } from "../../approvals/service";

export function registerApprovalTools(server: McpServer, ctx: McpAuthContext): void {
  // DSH-04: what is waiting for a person (read-only; deciding stays with people).
  server.registerTool(
    "list_pending_approvals",
    {
      title: "List Pending Approvals",
      description: "Requests waiting for a person's approval (supplier bookings, expenses, decisions): what, how much, options, who must answer and by when.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const { data } = await listRequests(ctx.userId, { status: "pending", limit: 50 });
      return jsonResult(data.map((r: any) => ({ id: r.id, title: r.title, action: r.actionLabel, amount: r.amount, currency: r.currency, options: r.options, expiresAt: r.expiresAt, createdAt: r.createdAt })));
    },
  );

  server.registerTool(
    "request_approval",
    {
      title: "Request Approval",
      description:
        "Ask a person to approve something before you do it: an expense/purchase (kind 'expense', with amount) or any other decision (kind 'decision', optionally with choices). " +
        "Returns decision 'approved' (you may continue), 'denied' (do not continue) or 'pending' with an approvalId - then check it with get_approval until it is decided.",
      inputSchema: {
        kind: z.enum(["expense", "decision"]).describe("expense = spending money; decision = anything else that needs a person."),
        title: z.string().min(3).max(300).describe("What you want to do, in one line, e.g. 'Pay Ace Plumbing 450 AED for the leak repair'."),
        reason: z.string().max(2000).optional().describe("Why, and anything the approver needs to know."),
        amount: z.number().nonnegative().optional().describe("Required for expenses."),
        currency: z.string().length(3).optional().describe("ISO currency, e.g. AED. Defaults to the account currency."),
        options: z.array(z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/), label: z.string().min(1).max(60) })).max(5).optional()
          .describe("Choices for the approver (e.g. two supplier quotes). The chosen id comes back in get_approval."),
        agentId: z.string().optional().describe("The agent asking, if any (agent-specific rules apply)."),
      },
    },
    async ({ kind, title, reason, amount, currency, options, agentId }) => {
      if (kind === "expense" && amount == null) return errorResult("amount is required for expenses");
      try {
        const r = await guard({
          userId: ctx.userId,
          actionKey: kind === "expense" ? "expense.approve" : "decision.request",
          actor: { type: "api_key", id: ctx.apiKeyId, label: "AI (API key)" },
          agentId: agentId ?? null,
          title,
          reason: reason ?? null,
          amount: amount ?? null,
          currency: currency?.toUpperCase() ?? null,
          options: options ?? [],
        });
        if (r.decision === "pending") return jsonResult({ decision: "pending", approvalId: r.request.id, message: "Waiting for a person. Check with get_approval." });
        return jsonResult({ decision: r.decision, reason: r.reason });
      } catch (e) {
        return errorResult(e instanceof ApprovalError ? e.message : "Could not create the approval request");
      }
    }
  );

  server.registerTool(
    "get_approval",
    {
      title: "Get Approval",
      description: "Check an approval request: status pending / approved / rejected / expired / executed / failed, and the option the approver chose.",
      inputSchema: { approvalId: z.string().describe("The approvalId from request_approval or from a tool that needed approval.") },
      annotations: { readOnlyHint: true },
    },
    async ({ approvalId }) => {
      try {
        const r = await getRequest(ctx.userId, approvalId);
        return jsonResult({ approvalId: r.id, status: r.status, chosenOption: r.chosenOption, decidedAt: r.decidedAt, note: r.decisionNote, error: r.error });
      } catch {
        return notFoundResult("Approval request not found");
      }
    }
  );
}
