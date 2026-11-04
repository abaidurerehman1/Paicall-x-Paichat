"use strict";
/**
 * DSH-04: holiday homes for the AI — properties, bookings and supplies (HHO-02 / HHO-16).
 * Reads need properties:read, changes properties:write. Door codes and Wi-Fi passwords are never
 * returned. Cancelling a booking and recording a restock (money) are high-risk: by default they
 * wait for a person's approval (PLT-07).
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAuthContext, errorResult, hasScope, jsonResult, notFoundResult, scopeErrorResult } from "../context";
import { isModuleEnabled } from "../../services/workspace";
import { HolidayHomesError, getProperty, listProperties } from "../../holiday-homes/properties";
import { createReservation, getReservation, listReservations, updateReservation } from "../../holiday-homes/reservations";
import { listSupplies, recordRestock, recordUsage } from "../../holiday-homes/supplies";

export function registerHolidayHomeTools(server: McpServer, ctx: McpAuthContext): void {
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
  const ai = { type: "ai" as const, label: "AI (API key)" };

  server.registerTool("list_properties", {
    title: "List Properties",
    description: "The account's holiday homes: name, city, status (occupied, cleaning, ready …), owner and size.",
    inputSchema: { includeArchived: z.boolean().optional() },
    annotations: { readOnlyHint: true },
  }, async (a) => run("properties:read", async () => (await listProperties(ctx.userId, { includeArchived: a.includeArchived })).map((p: any) => ({
    id: p.id, name: p.name, city: p.city, status: p.status, owner: p.ownerName, bedrooms: p.bedrooms, maxGuests: p.maxGuests, archived: Boolean(p.archivedAt),
  }))));

  server.registerTool("get_property", {
    title: "Get Property",
    description: "One property's details for answering questions: address, check-in / check-out times and instructions, house rules, parking, appliances. Never returns door codes or the Wi-Fi password.",
    inputSchema: { propertyId: z.string() },
    annotations: { readOnlyHint: true },
  }, async (a) => run("properties:read", async () => {
    const p: any = await getProperty(ctx.userId, a.propertyId);
    return {
      id: p.id, name: p.name, address: [p.addressLine, p.city, p.country].filter(Boolean).join(", "), timezone: p.timezone, status: p.status, owner: p.ownerName,
      bedrooms: p.bedrooms, bathrooms: p.bathrooms, maxGuests: p.maxGuests, accessMethod: p.accessMethod, wifiName: p.wifiName,
      checkInTime: p.checkInTime, checkOutTime: p.checkOutTime, checkInInstructions: p.checkInInstructions, checkOutInstructions: p.checkOutInstructions,
      houseRules: p.houseRules, parking: p.parking, appliances: p.appliances,
    };
  }));

  server.registerTool("list_reservations", {
    title: "List Reservations",
    description: "Bookings and owner blocks, optionally for one property and a date range (YYYY-MM-DD).",
    inputSchema: { propertyId: z.string().optional(), from: z.string().optional(), to: z.string().optional(), includeCancelled: z.boolean().optional(), limit: z.number().int().min(1).max(200).optional() },
    annotations: { readOnlyHint: true },
  }, async (a) => run("properties:read", async () => (await listReservations(ctx.userId, { ...a, limit: a.limit ?? 50 })).map((r: any) => ({
    id: r.id, propertyId: r.propertyId, property: r.propertyName, guest: r.guestName, channel: r.channel, kind: r.kind, status: r.status,
    checkIn: r.checkIn, checkOut: r.checkOut, guests: r.guestsCount, total: r.totalAmount, currency: r.currency,
  }))));

  server.registerTool("get_reservation", {
    title: "Get Reservation",
    description: "One booking: guest, dates, times, channel, amounts.",
    inputSchema: { reservationId: z.string() },
    annotations: { readOnlyHint: true },
  }, async (a) => run("properties:read", () => getReservation(ctx.userId, a.reservationId)));

  server.registerTool("create_reservation", {
    title: "Create Reservation",
    description: "Adds a direct booking (or an owner block, kind 'block'). Bookings from Airbnb / Booking.com come from the PMS and are not created here.",
    inputSchema: {
      propertyId: z.string(), checkIn: z.string().describe("YYYY-MM-DD"), checkOut: z.string().describe("YYYY-MM-DD"), kind: z.enum(["booking", "block"]).optional(),
      guestName: z.string().optional(), guestEmail: z.string().optional(), guestPhone: z.string().optional(), guestsCount: z.number().int().optional(),
      totalAmount: z.number().optional(), currency: z.string().optional(),
    },
  }, async (a) => run("properties:write", () => createReservation(ctx.userId, { ...a, channel: "direct" })));

  server.registerTool("cancel_reservation", {
    title: "Cancel Reservation",
    description: "Cancels a direct booking (its door code is revoked, its revenue voided). Bookings from a PMS are cancelled there.",
    inputSchema: { reservationId: z.string() },
    annotations: { destructiveHint: true },
  }, async (a) => run("properties:write", () => updateReservation(ctx.userId, a.reservationId, { status: "cancelled" })));

  server.registerTool("list_supplies", {
    title: "List Supplies",
    description: "A property's consumables (toilet paper, coffee, towels …): stock on hand, par level, reorder level, and which are low.",
    inputSchema: { propertyId: z.string() },
    annotations: { readOnlyHint: true },
  }, async (a) => run("properties:read", () => listSupplies(ctx.userId, a.propertyId)));

  server.registerTool("report_supply_usage", {
    title: "Report Supply Usage",
    description: "Records supplies used at a property (stock goes down; low stock opens a restock task).",
    inputSchema: { propertyId: z.string(), items: z.array(z.object({ supplyId: z.string(), quantity: z.number().int().min(1) })).min(1) },
  }, async (a) => run("properties:write", () => recordUsage(ctx.userId, a.propertyId, { items: a.items }, ai)));

  server.registerTool("record_restock", {
    title: "Record Restock",
    description: "Records supplies brought to a property and what they cost (recorded as an expense on the property).",
    inputSchema: { propertyId: z.string(), items: z.array(z.object({ supplyId: z.string(), quantity: z.number().int().min(1) })).min(1), totalCost: z.number().min(0).optional() },
    annotations: { destructiveHint: true },
  }, async (a) => run("properties:write", () => recordRestock(ctx.userId, a.propertyId, { items: a.items, totalCost: a.totalCost ?? null }, ai)));
}
