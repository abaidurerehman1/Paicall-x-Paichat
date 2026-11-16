/**
 * Edits of appointments and webhooks take only the record's own fields. Before, PATCH copied the whole request body
 * into the row, so `{ userId: "<another account>" }` moved an appointment into another account, and a webhook moved
 * that way would have received the other account's events.
 */
import { describe, expect, it } from "vitest";
import { updateAppointmentSchema, updateWebhookSchema } from "@shared/schema";

describe("appointment edits", () => {
  it("drop the account, id, guest link and calendar fields", () => {
    const out = updateAppointmentSchema.parse({
      userId: "other", id: "x", manageToken: "t", globalContactId: "g", calendarEventId: "e", calendarConnectionId: "c", createdAt: "2026-01-01",
      status: "confirmed", notes: "Bring X-rays",
    });
    expect(out).toEqual({ status: "confirmed", notes: "Bring X-rays" });
  });

  it("keep the booking's own fields", () => {
    const out = updateAppointmentSchema.parse({ appointmentDate: "2026-11-24", appointmentTime: "10:30", duration: 45, contactName: "Lina", serviceName: "Check-up" });
    expect(out).toMatchObject({ appointmentDate: "2026-11-24", appointmentTime: "10:30", duration: 45, contactName: "Lina", serviceName: "Check-up" });
  });

  it("refuse impossible dates, times and durations", () => {
    expect(updateAppointmentSchema.safeParse({ appointmentDate: "next tuesday" }).success).toBe(false);
    expect(updateAppointmentSchema.safeParse({ appointmentTime: "25:99" }).success).toBe(false);
    expect(updateAppointmentSchema.safeParse({ duration: 0 }).success).toBe(false);
    expect(updateAppointmentSchema.safeParse({ appointmentTime: "09:00:00" }).success).toBe(true);
  });
});

describe("webhook edits", () => {
  it("drop the account and id", () => {
    const out = updateWebhookSchema.parse({ userId: "other", id: "x", name: "CRM sync", isActive: false });
    expect(out).toEqual({ name: "CRM sync", isActive: false });
  });
});
