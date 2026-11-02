import { describe, it, expect, vi, beforeEach } from "vitest";

// The queue gate records the outcome on the contact; capture those writes instead of a database.
const updates: Record<string, unknown>[] = [];
vi.mock("../db", () => ({
  pool: { query: vi.fn() },
  db: {
    update: () => ({ set: (values: Record<string, unknown>) => ({ where: async () => { updates.push(values); } }) }),
  },
}));

const checkDial = vi.fn();
vi.mock("../calling/compliance", () => ({
  checkDial: (...args: unknown[]) => checkDial(...args),
  scheduleOf: (c: any) => ({ scheduleEnabled: !!c.scheduleEnabled, scheduleDays: null, scheduleTimeStart: null, scheduleTimeEnd: null, scheduleTimezone: null }),
}));

import { gateQueuedContact, queueContext } from "../calling/campaign-queue";

const ctx = queueContext("user-1", { id: "camp-1", scheduleEnabled: false });
const contact = { id: "contact-1", phone: "+12125550101", globalContactId: "gc-1" };

describe("campaign queue gate (CAL-01 / CAL-02)", () => {
  beforeEach(() => {
    updates.length = 0;
    checkDial.mockReset();
  });

  it("a DNC'd number in the queue is skipped, not dialed (checkDial logs the reason)", async () => {
    checkDial.mockResolvedValue({ allowed: false, decision: "blocked", reason: "dnc", detail: "On the do-not-call list (manual)" });
    const d = await gateQueuedContact(ctx, contact);
    expect(d.allowed).toBe(false);
    expect(checkDial).toHaveBeenCalledWith(expect.objectContaining({
      userId: "user-1", purpose: "campaign", phone: "+12125550101", campaignId: "camp-1", contactId: "contact-1", globalContactId: "gc-1",
    }));
    expect(updates).toEqual([{ status: "skipped", nextCallAt: null }]);
  });

  it("a contact outside its calling hours stays pending until the next allowed time", async () => {
    const retryAt = new Date("2026-11-02T17:00:00Z");
    checkDial.mockResolvedValue({ allowed: false, decision: "deferred", reason: "outside_hours", detail: "Outside calling hours", retryAt });
    expect((await gateQueuedContact(ctx, contact)).allowed).toBe(false);
    expect(updates).toEqual([{ status: "pending", nextCallAt: retryAt }]);
  });

  it("an allowed contact is dialed and its postponement cleared", async () => {
    checkDial.mockResolvedValue({ allowed: true });
    expect((await gateQueuedContact(ctx, contact)).allowed).toBe(true);
    expect(updates).toEqual([{ nextCallAt: null }]);
  });
});
