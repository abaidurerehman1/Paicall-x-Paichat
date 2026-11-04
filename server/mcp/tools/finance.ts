"use strict";
/**
 * DSH-04: finance for the AI — the ledger (FIN-01), reports (FIN-04) and the anomaly checks
 * (FIN-05). Reads need finance:read, changes finance:write. Recording money (a new ledger record)
 * is high-risk: by default it waits for a person's approval (PLT-07).
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAuthContext, errorResult, hasScope, jsonResult, notFoundResult, scopeErrorResult } from "../context";
import { isModuleEnabled } from "../../services/workspace";
import { FinanceError, createRecord, getRecord, linkedRecords, listRecords } from "../../finance/records";
import { report } from "../../finance/reports";
import { decideFlag, listFlags } from "../../finance/checks";
import { RECORD_TYPES } from "@shared/finance";
import { REPORT_DIMENSIONS } from "@shared/finance-reports";

export function registerFinanceTools(server: McpServer, ctx: McpAuthContext): void {
  const run = async (scope: string, fn: () => Promise<unknown>) => {
    if (!hasScope(ctx, scope)) return scopeErrorResult(scope);
    try {
      if (!(await isModuleEnabled(ctx.userId, "finance"))) return errorResult("Finance is switched off for this account");
      return jsonResult(await fn());
    } catch (e) {
      if (e instanceof FinanceError) return e.status === 404 ? notFoundResult(e.message) : errorResult(e.message);
      if (e instanceof z.ZodError) return errorResult(e.errors.map((x) => `${x.path.join(".") || "input"}: ${x.message}`).join("; "));
      throw e;
    }
  };

  server.registerTool("list_finance_records", {
    title: "List Finance Records",
    description: "Ledger records (estimates, quotes, approved expenses, invoices, payments, refunds, revenue), filtered, with totals per type and currency.",
    inputSchema: {
      type: z.string().optional().describe(`Comma-separated: ${RECORD_TYPES.join(", ")}`), status: z.string().optional(), propertyId: z.string().optional(),
      supplierId: z.string().optional(), ticketId: z.string().optional(), category: z.string().optional(), from: z.string().optional(), to: z.string().optional(),
      q: z.string().optional(), limit: z.number().int().min(1).max(200).optional(),
    },
    annotations: { readOnlyHint: true },
  }, async (a) => run("finance:read", async () => {
    const r = await listRecords(ctx.userId, { ...a, limit: a.limit ?? 50 });
    return { totals: r.totals, hasMore: r.hasMore, records: r.records.map((x) => ({
      id: x.id, number: x.number, type: x.type, status: x.status, direction: x.direction, description: x.description, total: x.total, currency: x.currency,
      date: x.recordDate, dueDate: x.dueDate, property: x.propertyName, supplier: x.supplierName, ticketNumber: x.ticketNumber, category: x.category,
    })) };
  }));

  server.registerTool("get_finance_record", {
    title: "Get Finance Record",
    description: "One ledger record with the chain it belongs to (quote → approved expense → invoice → payment).",
    inputSchema: { recordId: z.string() },
    annotations: { readOnlyHint: true },
  }, async (a) => run("finance:read", async () => ({ record: await getRecord(ctx.userId, a.recordId), chain: await linkedRecords(ctx.userId, a.recordId) })));

  server.registerTool("finance_report", {
    title: "Finance Report",
    description: "Revenue, costs and profit for a date range, grouped by up to 3 of: " + REPORT_DIMENSIONS.join(", ") + ". E.g. profit per property per month: groupBy 'property,month'.",
    inputSchema: { from: z.string().describe("YYYY-MM-DD"), to: z.string().describe("YYYY-MM-DD"), groupBy: z.string().optional(), propertyId: z.string().optional(), ownerId: z.string().optional() },
    annotations: { readOnlyHint: true },
  }, async (a) => run("finance:read", () => report(ctx.userId, a)));

  server.registerTool("list_finance_flags", {
    title: "List Finance Flags",
    description: "Problems the finance checks found: jobs done without an invoice, possible duplicate invoices, overdue invoices, invoices that differ from the approved cost, budgets exceeded.",
    inputSchema: { status: z.enum(["open", "resolved", "dismissed", "all"]).optional() },
    annotations: { readOnlyHint: true },
  }, async (a) => run("finance:read", () => listFlags(ctx.userId, a.status ?? "open")));

  server.registerTool("resolve_finance_flag", {
    title: "Resolve Finance Flag",
    description: "Marks a finance flag resolved (fixed) or dismissed (not a problem — a note saying why is required).",
    inputSchema: { flagId: z.string(), outcome: z.enum(["resolved", "dismissed"]), note: z.string().max(1000).optional() },
  }, async (a) => run("finance:write", () => decideFlag(ctx.userId, a.flagId, a.outcome, { note: a.note ?? "" }, { type: "ai" })));

  server.registerTool("create_finance_record", {
    title: "Create Finance Record",
    description: "Records money in the ledger: an estimate, quote, bill (invoice, direction cost), payment against a record (parentId), or revenue.",
    inputSchema: {
      type: z.enum(RECORD_TYPES), description: z.string().optional(), amount: z.number().min(0).optional(), currency: z.string().optional(),
      direction: z.enum(["cost", "income"]).optional(), category: z.string().optional(), parentId: z.string().optional(), propertyId: z.string().optional(),
      supplierId: z.string().optional(), recordDate: z.string().optional(), dueDate: z.string().optional(), reference: z.string().optional(),
    },
    annotations: { destructiveHint: true },
  }, async (a) => run("finance:write", () => createRecord(ctx.userId, a, { type: "ai" })));
}
