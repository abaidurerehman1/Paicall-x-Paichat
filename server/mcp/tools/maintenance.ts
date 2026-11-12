"use strict";
/**
 * HHO-09: the AI picks suppliers for a repair — only those that do the ticket's category and serve
 * the property's area, best first (preferred, rating, completion, response time), with the reasons
 * and any warnings (expired insurance, closed now).
 * HHO-10 / HHO-11: the AI asks suppliers for quotes (maintenance:write) and reads the comparison
 * with the recommendation. Booking stays with the host / the spend and approval rules (HHO-12).
 * DSH-04: tickets (list, read, open, change status), suppliers, booking a supplier and choosing a
 * quote — booking and choosing commit money, so they are high-risk (approval by default, PLT-07).
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAuthContext, errorResult, hasScope, jsonResult, notFoundResult, scopeErrorResult } from "../context";
import { isModuleEnabled } from "../../services/workspace";
import { HolidayHomesError } from "../../holiday-homes/properties";
import { getTicket } from "../../holiday-homes/maintenance/tickets";
import { matchSuppliers } from "../../holiday-homes/maintenance/supplier-match";
import { chooseQuote, startQuoteRound, ticketQuotes } from "../../holiday-homes/maintenance/quotes";
import { createStaffTicket, listTickets, setTicketStatus, ticketTimeline, TICKET_STATUSES } from "../../holiday-homes/maintenance/tickets";
import { listSuppliers } from "../../holiday-homes/maintenance/suppliers";
import { requestBooking } from "../../holiday-homes/maintenance/booking";
import { ISSUE_CATEGORIES, URGENCIES } from "../../holiday-homes/issues/classify";
import { compareSuppliers, SUPPLIER_CATEGORIES, SUPPLIER_CATEGORY_LABEL, supplierCategoryFor, type SupplierCategory } from "@shared/suppliers";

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
        + "(preferred, rating, completion rate, typical arrival time) and warnings (expired documents, closed now). Give a ticketId, or a category (or a trade "
        + "in plain words, e.g. \"locksmith\") and a propertyId. Without a property, the trade's suppliers are listed best first (ask which property before "
        + "requesting quotes). Suppliers that do not fit are listed separately with the reason — never send them the job.",
      inputSchema: {
        ticketId: z.string().optional().describe("A maintenance ticket: its category and property are used."),
        category: z.enum(SUPPLIER_CATEGORIES).optional(),
        trade: z.string().max(100).optional().describe('The trade in plain words, e.g. "locksmith", "plumber", "AC repair".'),
        propertyId: z.string().optional(),
        limit: z.number().int().min(1).max(10).optional().describe("How many matches (default 3)."),
      },
      annotations: { readOnlyHint: true },
    },
    async (a) => run("maintenance:read", async () => {
      const t = a.ticketId ? await getTicket(ctx.userId, a.ticketId) : null;
      const category = t?.category ?? a.category ?? (a.trade ? tradeCategory(a.trade) : undefined);
      const propertyId = t?.propertyId ?? a.propertyId;
      if (!category) throw new HolidayHomesError(400, "Give a ticketId, a category or a trade");
      if (!propertyId) {
        // No property yet: the trade's suppliers, best first (who serves the property is checked once it is known).
        const all = await listSuppliers(ctx.userId, { category });
        all.sort(compareSuppliers);
        return {
          category, categoryLabel: SUPPLIER_CATEGORY_LABEL[category as SupplierCategory], property: null,
          suppliers: all.slice(0, a.limit ?? 3).map((x) => ({ supplierId: x.id, name: x.name, preferred: x.preferred, areas: x.serviceAreas, rating: x.stats.rating, jobs: x.stats.jobs })),
          total: all.length, note: "Ask which property the job is for: that decides who serves the area, and quotes need it.",
        };
      }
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

  const quotesView = async (ticketId: string) => {
    const q = await ticketQuotes(ctx.userId, ticketId);
    return {
      round: q.round && { status: q.round.status, deadline: q.round.deadlineText, closeReason: q.round.closeReason, approval: q.round.approval },
      recommendation: q.recommendation?.reason ?? null,
      suppliers: q.requests.map((r) => ({
        requestId: r.id, name: r.supplierName, status: r.statusLabel, recommended: r.recommended,
        quote: r.quote && { amount: r.quote.amount, currency: r.quote.currency, earliest: r.quote.earliestText, inclusions: r.quote.inclusions, warranty: r.quote.warranty, validUntil: r.quote.validUntil },
        rating: r.supplier.rating, jobs: r.supplier.jobs, completionRate: r.supplier.completionRate,
      })),
    };
  };

  const ai = { type: "ai" as const, label: "AI (API key)" };
  const tradeCategory = (trade: string) => {
    const c = supplierCategoryFor(trade);
    if (!c) throw new HolidayHomesError(400, `Unknown trade "${trade.slice(0, 60)}": use one of ${SUPPLIER_CATEGORIES.map((k) => SUPPLIER_CATEGORY_LABEL[k]).join(", ")}`);
    return c;
  };

  server.registerTool("list_tickets", {
    title: "List Maintenance Tickets",
    description: "Maintenance tickets, open ones first by urgency: number, property, problem, status, supplier.",
    inputSchema: { status: z.string().optional().describe(`"open" or one of ${TICKET_STATUSES.join(", ")}`), propertyId: z.string().optional(), urgency: z.enum(URGENCIES).optional(), limit: z.number().int().min(1).max(200).optional() },
    annotations: { readOnlyHint: true },
  }, async (a) => run("maintenance:read", async () => (await listTickets(ctx.userId, { ...a, limit: a.limit ?? 50 })).map((t) => ({
    id: t.id, number: t.number, property: t.propertyName, title: t.title, category: t.category, urgency: t.urgency, status: t.status, supplier: t.supplierName,
    scheduledFor: t.scheduledFor, createdAt: t.createdAt,
  }))));

  server.registerTool("get_ticket", {
    title: "Get Maintenance Ticket",
    description: "One ticket with its timeline (what happened, who did it) and the booked supplier.",
    inputSchema: { ticketId: z.string() },
    annotations: { readOnlyHint: true },
  }, async (a) => run("maintenance:read", async () => {
    const t = await getTicket(ctx.userId, a.ticketId);
    const timeline = await ticketTimeline(ctx.userId, t.id);
    return { ...t, timeline: timeline.slice(-30).map((e) => ({ at: e.createdAt, type: e.type, message: e.message, by: e.actorLabel })) };
  }));

  server.registerTool("create_ticket", {
    title: "Create Maintenance Ticket",
    description: "Opens a maintenance ticket for a property (what is wrong, how urgent).",
    inputSchema: { propertyId: z.string(), category: z.enum(ISSUE_CATEGORIES), urgency: z.enum(URGENCIES), title: z.string().min(3).max(200), description: z.string().max(5000).optional() },
  }, async (a) => run("maintenance:write", () => createStaffTicket(ctx.userId, a, ai)));

  server.registerTool("update_ticket_status", {
    title: "Update Ticket Status",
    description: "Moves a ticket on (e.g. in_progress, resolved, cancelled); the guest is told when the ticket came from them.",
    inputSchema: { ticketId: z.string(), status: z.enum(TICKET_STATUSES), note: z.string().max(2000).optional(), notifyGuest: z.boolean().optional() },
  }, async (a) => run("maintenance:write", () => setTicketStatus(ctx.userId, a.ticketId, { status: a.status, note: a.note ?? null, notifyGuest: a.notifyGuest ?? true }, ai)));

  server.registerTool("list_suppliers", {
    title: "List Suppliers",
    description: "The supplier directory: what each does, where, contact channel, preferred, and track record.",
    inputSchema: { category: z.string().optional() },
    annotations: { readOnlyHint: true },
  }, async (a) => run("maintenance:read", async () => (await listSuppliers(ctx.userId, { category: a.category })).map((s) => ({
    id: s.id, name: s.name, categories: s.categories, serviceAreas: s.serviceAreas, preferred: s.preferred, contact: s.whatsapp ? "whatsapp" : s.email ? "email" : "phone",
    rating: s.stats.rating, jobs: s.stats.jobs, completionRate: s.stats.completionRate, documentAlerts: s.documentAlerts,
  }))));

  server.registerTool("book_supplier", {
    title: "Book Supplier",
    description: "Books a supplier for a ticket at a price (1–3 options, the first recommended). The spend rules decide: under the limit it is booked, otherwise the host approves.",
    inputSchema: { ticketId: z.string(), options: z.array(z.object({ supplierId: z.string(), amount: z.number().min(0), note: z.string().max(300).optional() })).min(1).max(3), etaNote: z.string().max(200).optional() },
    annotations: { destructiveHint: true },
  }, async (a) => run("maintenance:write", () => requestBooking(ctx.userId, a.ticketId, a, ai)));

  server.registerTool("choose_quote", {
    title: "Choose Quote",
    description: "Chooses one supplier's quote from a ticket's quote round (see get_ticket_quotes); it then goes to the host's approval or is booked under the spend limit.",
    inputSchema: { ticketId: z.string(), quoteRequestId: z.string().describe("The supplier's id in get_ticket_quotes' suppliers list (requestId).") },
    annotations: { destructiveHint: true },
  }, async (a) => run("maintenance:write", () => chooseQuote(ctx.userId, a.ticketId, a.quoteRequestId, ai)));

  server.registerTool(
    "get_ticket_quotes",
    {
      title: "Get Ticket Quotes",
      description: "The suppliers asked to quote for a maintenance ticket and their answers, best first: price, when they can come, inclusions, warranty, "
        + "rating and past jobs, with the recommended quote and the one-sentence reason.",
      inputSchema: { ticketId: z.string().describe("The maintenance ticket.") },
      annotations: { readOnlyHint: true },
    },
    async (a) => run("maintenance:read", () => quotesView(a.ticketId)),
  );

  server.registerTool(
    "request_supplier_quotes",
    {
      title: "Request Supplier Quotes",
      description: "Asks suitable suppliers (WhatsApp, else email) for a price and a time for a maintenance ticket. By default the best 1–3 matches "
        + "(category and area, preferred and best rated first). Replies are read automatically; at the deadline the quotes are compared and the best is sent "
        + "to the host for approval. Suppliers never get the guest's personal details or the exact address before booking.",
      inputSchema: {
        ticketId: z.string().describe("The maintenance ticket."),
        supplierIds: z.array(z.string()).min(1).max(3).optional().describe("Who to ask; default: the best matches."),
        count: z.number().int().min(1).max(3).optional(),
        replyMinutes: z.number().int().min(10).max(10080).optional().describe("Default: by urgency (30 min emergency, 2 h same day, 24 h can wait)."),
        timeWindow: z.string().max(200).optional().describe('When the work should happen, e.g. "tomorrow after 2 pm".'),
      },
    },
    async (a) => run("maintenance:write", async () => {
      await startQuoteRound(ctx.userId, a.ticketId, { supplierIds: a.supplierIds, count: a.count, replyMinutes: a.replyMinutes, timeWindow: a.timeWindow }, { type: "ai", label: "AI (API key)" });
      return quotesView(a.ticketId);
    }),
  );

  // DSH-06: "find a locksmith and get me quotes" in one confirmed step: the job's ticket, then the quote requests.
  server.registerTool(
    "request_quotes_for_job",
    {
      title: "Request Quotes For A Job",
      description: "Opens a maintenance ticket for a property and asks suitable suppliers for quotes in one step (messages go to the suppliers). "
        + "Use after suggest_suppliers, with the property and the suppliers the person agreed to (or let the best 1–3 matches be asked). "
        + "Quotes come back over the next minutes or hours; then get_ticket_quotes ranks them (show the best three with the recommendation).",
      inputSchema: {
        propertyId: z.string().describe("The property the job is for."),
        trade: z.string().max(100).optional().describe('The trade in plain words, e.g. "locksmith".'),
        category: z.enum(SUPPLIER_CATEGORIES).optional(),
        problem: z.string().min(3).max(200).describe('What is wrong, e.g. "Front door lock is jammed".'),
        urgency: z.enum(URGENCIES),
        details: z.string().max(2000).optional(),
        supplierIds: z.array(z.string()).min(1).max(3).optional().describe("Who to ask; default: the best matches."),
        replyMinutes: z.number().int().min(10).max(10080).optional(),
        timeWindow: z.string().max(200).optional(),
      },
    },
    async (a) => run("maintenance:write", async () => {
      const category = a.category ?? (a.trade ? tradeCategory(a.trade) : null);
      if (!category) throw new HolidayHomesError(400, "Give the trade (e.g. locksmith) or a category");
      const ticket: any = await createStaffTicket(ctx.userId, { propertyId: a.propertyId, category, urgency: a.urgency, title: a.problem, description: a.details }, ai);
      await startQuoteRound(ctx.userId, ticket.id, { supplierIds: a.supplierIds, replyMinutes: a.replyMinutes, timeWindow: a.timeWindow }, ai);
      return { ticketId: ticket.id, number: ticket.number, link: `/app/maintenance/${ticket.id}`, ...(await quotesView(ticket.id)) };
    }),
  );
}
