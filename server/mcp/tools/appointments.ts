"use strict";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { db } from "../../db";
import { appointments } from "@shared/schema";
import { eq, and, gte, lte } from "drizzle-orm";
import { McpAuthContext, hasAnyScope, anyScopeErrorResult, jsonResult } from "../context";

// appointments:read is the dedicated scope; calls:read is accepted too since this tool
// originally shipped under that scope before appointments:read existed.
const APPOINTMENTS_READ = ["appointments:read", "calls:read"];

export function registerAppointmentTools(server: McpServer, ctx: McpAuthContext): void {
  server.registerTool(
    "list_appointments",
    {
      title: "List Appointments",
      description: "List appointments booked by your agents (via an 'appointment' flow node or the appointment-booking tool), optionally filtered by date range or status.",
      inputSchema: {
        startDate: z.string().optional().describe("ISO date (YYYY-MM-DD) - only appointments on or after this date."),
        endDate: z.string().optional().describe("ISO date (YYYY-MM-DD) - only appointments on or before this date."),
        status: z.string().optional().describe("Filter by status, e.g. 'scheduled', 'completed', 'cancelled'."),
      },
    },
    async ({ startDate, endDate, status }) => {
      if (!hasAnyScope(ctx, APPOINTMENTS_READ)) return anyScopeErrorResult(APPOINTMENTS_READ);

      const conditions = [eq(appointments.userId, ctx.userId)];
      if (startDate) {
        const parsed = new Date(startDate);
        if (!isNaN(parsed.getTime())) conditions.push(gte(appointments.appointmentDate, parsed.toISOString().split("T")[0]));
      }
      if (endDate) {
        const parsed = new Date(endDate);
        if (!isNaN(parsed.getTime())) conditions.push(lte(appointments.appointmentDate, parsed.toISOString().split("T")[0]));
      }
      if (status) conditions.push(eq(appointments.status, status));

      const results = await db
        .select()
        .from(appointments)
        .where(and(...conditions))
        .orderBy(appointments.appointmentDate, appointments.appointmentTime)
        .limit(100);

      return jsonResult(
        results.map((a) => ({
          id: a.id,
          globalContactId: a.globalContactId,
          contactName: a.contactName,
          contactPhone: a.contactPhone,
          appointmentDate: a.appointmentDate,
          appointmentTime: a.appointmentTime,
          serviceName: a.serviceName,
          status: a.status,
        }))
      );
    }
  );
}
