"use strict";
/**
 * HHO-09: the AI picks suppliers for a repair — only those that do the ticket's category and serve
 * the property's area, best first (preferred, rating, completion, response time), with the reasons
 * and any warnings (expired insurance, closed now). Read-only; booking stays with the host / the
 * approval rules (HHO-12).
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAuthContext, errorResult, hasScope, jsonResult, notFoundResult, scopeErrorResult } from "../context";
import { isModuleEnabled } from "../../services/workspace";
import { HolidayHomesError } from "../../holiday-homes/properties";
import { getTicket } from "../../holiday-homes/maintenance/tickets";
import { matchSuppliers } from "../../holiday-homes/maintenance/supplier-match";
import { SUPPLIER_CATEGORIES } from "@shared/suppliers";

export function registerMaintenanceTools(server: McpServer, ctx: McpAuthContext): void {
  const run = async (scope: string, fn: () => Promise<unknown>) => {
    if (!hasScope(ctx, scope)) return scopeErrorResult(scope);
    try {
      if (!(await isModuleEnabled(ctx.userId, "holiday_homes"))) return errorResult("Holiday homes is switched off for this account");
      return jsonResult(await fn());
    } catch (e) {
      if (e instanceof HolidayHomesError) return e.status === 404 ? notFoundResult(e.message) : errorResult(e.message);
      if (e instanceof z.ZodError) return errorResult(e.errors.map((x) => `${x.path.join(".") || "input"}: ${x.message}`).join("; "));
      throw e;
    }
  };

  server.registerTool(
    "suggest_suppliers",
    {
      title: "Suggest Suppliers",
      description: "Suppliers to send a repair to: only those that do the job's category and serve the property's area, best first, each with why it fits "
        + "(preferred, rating, completion rate, typical arrival time) and warnings (expired documents, closed now). Give a ticketId, or a category and propertyId. "
        + "Suppliers that do not fit are listed separately with the reason — never send them the job.",
      inputSchema: {
        ticketId: z.string().optional().describe("A maintenance ticket: its category and property are used."),
        category: z.enum(SUPPLIER_CATEGORIES).optional(),
        propertyId: z.string().optional(),
        limit: z.number().int().min(1).max(10).optional().describe("How many matches (default 3)."),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => run("maintenance:read", async () => {
      const t = a.ticketId ? await getTicket(ctx.userId, a.ticketId) : null;
      const category = t?.category ?? a.category;
      const propertyId = t?.propertyId ?? a.propertyId;
      if (!category || !propertyId) throw new HolidayHomesError(400, "Give a ticketId, or a category and a propertyId");
      const r = await matchSuppliers(ctx.userId, { category, propertyId });
      return {
        category: r.category, property: r.property,
        matches: r.matches.slice(0, a.limit ?? 3).map((m) => ({
          supplierId: m.supplier.id, name: m.supplier.name, preferred: m.supplier.preferred, contact: m.supplier.whatsapp ? "whatsapp" : m.supplier.email ? "email" : "phone",
          calloutFee: m.supplier.calloutFee, typicalRates: m.supplier.typicalRates, rating: m.supplier.stats.rating, jobs: m.supplier.stats.jobs,
          completionRate: m.supplier.stats.completionRate, avgArriveMinutes: m.supplier.stats.avgArriveMinutes, openNow: m.openNow,
          reasons: m.reasons, warnings: m.warnings,
        })),
        notSuitable: r.others.map((o) => ({ name: o.supplier.name, why: o.why })),
      };
    }),
  );
}
