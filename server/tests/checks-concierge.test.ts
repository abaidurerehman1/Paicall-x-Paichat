import { describe, expect, it } from "vitest";
import { DEFAULT_CHECK_SETTINGS, duplicates, mismatches, missingInvoices, overBudget, overdue } from "@shared/finance-checks";
import { DEFAULT_CONCIERGE, isDueNow, isWifiQuestion, looksEnglish, messageDueAt, policyRequest, renderTemplate } from "@shared/concierge";

const S = DEFAULT_CHECK_SETTINGS;

describe("FIN-05 rules", () => {
  it("missing invoice: a job done X days ago with no invoice, linked to its approved cost", () => {
    const rows = [
      { id: "e1", number: 7, total: 350, currency: "AED", description: "Repair: leak", supplierName: "Key Masters", doneOn: "2026-10-20", hasInvoice: false },
      { id: "e2", number: 8, total: 100, currency: "AED", description: "Repair: tap", supplierName: null, doneOn: "2026-11-01", hasInvoice: false },
      { id: "e3", number: 9, total: 90, currency: "AED", description: "Repair: door", supplierName: null, doneOn: "2026-10-01", hasInvoice: true },
    ];
    const f = missingInvoices(rows, "2026-11-04", S);
    expect(f.map((x) => x.key)).toEqual(["missing_invoice:e1"]);
    expect(f[0]).toMatchObject({ link: "/app/finance/e1", recordId: "e1", title: "No invoice for Repair: leak (Key Masters)" });
    expect(f[0].detail).toContain("15 days ago");
  });
  it("duplicate: same supplier and total within the window, or the same invoice number — each pair once", () => {
    const inv = (id: string, n: number, total: number, date: string, reference: string | null = null, supplierId = "s1") =>
      ({ id, number: n, supplierId, supplierName: "Key Masters", total, currency: "AED", date, reference });
    const f = duplicates([inv("a", 1, 380, "2026-11-01"), inv("b", 2, 380, "2026-11-03"), inv("c", 3, 380, "2026-11-10"), inv("d", 4, 99, "2026-09-01", "INV-9"), inv("e", 5, 120, "2026-11-02", "inv-9"), inv("f", 6, 380, "2026-11-01", null, "s2")], S);
    expect(f.map((x) => x.key).sort()).toEqual(["duplicate:a:b", "duplicate:d:e"]);
    expect(f.find((x) => x.key === "duplicate:a:b")).toMatchObject({ recordId: "b", relatedIds: ["a"], link: "/app/finance/b" });
  });
  it("overdue: past due and not fully paid, both directions", () => {
    const f = overdue([
      { id: "i1", number: 11, direction: "cost", description: "Electricity", dueDate: "2026-10-30", left: 200, currency: "AED", counterparty: "DEWA" },
      { id: "i2", number: 12, direction: "income", description: "Event hire", dueDate: "2026-10-01", left: 50.5, currency: "AED", counterparty: "Acme" },
      { id: "i3", number: 13, direction: "cost", description: "Paid", dueDate: "2026-10-01", left: 0, currency: "AED", counterparty: null },
      { id: "i4", number: 14, direction: "cost", description: "Not yet", dueDate: "2026-11-10", left: 10, currency: "AED", counterparty: null },
    ], "2026-11-04");
    expect(f.map((x) => x.key)).toEqual(["overdue:i1", "overdue:i2"]);
    expect(f[1].title).toBe("Payment overdue from Acme: Event hire");
    expect(f[0].detail).toContain("5 days ago");
  });
  it("invoice ≠ approved: the invoices' total against the approved cost", () => {
    const f = mismatches([
      { expenseId: "e1", expenseNumber: 3, expenseTotal: 350, invoicesTotal: 380, invoiceCount: 1, latestInvoiceId: "i1", currency: "AED", supplierName: "Key Masters" },
      { expenseId: "e2", expenseNumber: 4, expenseTotal: 300, invoicesTotal: 300, invoiceCount: 2, latestInvoiceId: "i2", currency: "AED", supplierName: null },
    ]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ key: "invoice_mismatch:e1", recordId: "i1", relatedIds: ["e1"], amount: 30, title: "Invoice above the approved cost (Key Masters)" });
  });
  it("budget overrun: this month's costs above the budget", () => {
    const f = overBudget([
      { id: "b1", label: "Creek House", month: "2026-11", budget: 500, spent: 620, currency: "AED", link: "/app/finance/reports" },
      { id: "b2", label: "All properties", month: "2026-11", budget: 5000, spent: 620, currency: "AED", link: "/app/finance/reports" },
    ]);
    expect(f.map((x) => x.key)).toEqual(["budget_overrun:b1:2026-11"]);
    expect(f[0].detail).toContain("124%");
  });
});

describe("HHO-05 concierge", () => {
  const stay = { checkIn: "2026-11-10", checkOut: "2026-11-14", createdAt: new Date("2026-10-01T08:00:00Z") };
  const due = (k: keyof typeof DEFAULT_CONCIERGE.messages) => messageDueAt(k, DEFAULT_CONCIERGE.messages[k], stay, "Asia/Dubai")?.toISOString() ?? null;
  it("each scheduled message at the right local time", () => {
    expect(due("confirmation")).toBe("2026-10-01T08:00:00.000Z");
    expect(due("pre_arrival")).toBe("2026-11-07T06:00:00.000Z"); // 3 days before, 10:00 Dubai
    expect(due("check_in")).toBe("2026-11-10T05:00:00.000Z"); // the day, 09:00
    expect(due("mid_stay")).toBe("2026-11-12T07:00:00.000Z"); // 4 nights → day 2, 11:00
    expect(due("checkout_reminder")).toBe("2026-11-13T14:00:00.000Z"); // the evening before, 18:00
    expect(due("review_request")).toBe("2026-11-15T08:00:00.000Z"); // the day after, 12:00
    expect(messageDueAt("mid_stay", DEFAULT_CONCIERGE.messages.mid_stay, { ...stay, checkOut: "2026-11-12" }, "Asia/Dubai")).toBeNull(); // 2 nights: no mid-stay check
  });
  it("sent when due, not more than a day late, never for a time before the booking existed", () => {
    const at = new Date("2026-11-07T06:00:00Z");
    expect(isDueNow(at, "pre_arrival", stay.createdAt, new Date("2026-11-07T06:01:00Z"))).toBe(true);
    expect(isDueNow(at, "pre_arrival", stay.createdAt, new Date("2026-11-07T05:59:00Z"))).toBe(false);
    expect(isDueNow(at, "pre_arrival", stay.createdAt, new Date("2026-11-08T06:01:00Z"))).toBe(false);
    expect(isDueNow(at, "pre_arrival", new Date("2026-11-08T00:00:00Z"), new Date("2026-11-08T01:00:00Z"))).toBe(false); // booked after it was due
    const checkIn = new Date("2026-11-10T05:00:00Z");
    expect(isDueNow(checkIn, "check_in", new Date("2026-11-10T08:00:00Z"), new Date("2026-11-10T08:01:00Z"))).toBe(true); // a same-day booking still gets its instructions
  });
  it("templates fill in the property's details; lines with nothing to say are dropped", () => {
    const t = DEFAULT_CONCIERGE.messages.check_in.template;
    const full = renderTemplate(t, { guest_name: "Ann", check_in_time: "15:00", address: "Tower 4, Dubai", access: "Door code: 482913", wifi_name: "Loft", wifi_password: "sea-1", check_in_instructions: "Lift to floor 9." });
    expect(full).toBe("Welcome, Ann! Check-in today from 15:00 at Tower 4, Dubai.\nDoor code: 482913\nWi-Fi: Loft / sea-1\nLift to floor 9.");
    expect(renderTemplate(t, { guest_name: "Ann", check_in_time: "15:00", address: "Tower 4" })).toBe("Welcome, Ann! Check-in today from 15:00 at Tower 4.");
  });
  it("out-of-policy requests are recognised (and ordinary questions are not)", () => {
    expect(policyRequest("Hi! Could we check in early, around 11am?")).toBe("early_check_in");
    expect(policyRequest("Is a late checkout possible on Sunday?")).toBe("late_check_out");
    expect(policyRequest("Any discount if we stay a week?")).toBe("discount");
    expect(policyRequest("Can we bring our dog?")).toBe("pets");
    expect(policyRequest("We'd like to have an event on Saturday")).toBe("party");
    expect(policyRequest("Can we extend our stay by one more night?")).toBe("change_dates");
    expect(policyRequest("Where is the nearest supermarket?")).toBeNull();
    expect(policyRequest("What time is check-in?")).toBeNull();
  });
  it("Wi-Fi questions vs Wi-Fi problems; English or not", () => {
    expect(isWifiQuestion("What's the Wi-Fi password?")).toBe(true);
    expect(isWifiQuestion("wifi?")).toBe(true);
    expect(isWifiQuestion("The wifi is not working")).toBe(false);
    expect(looksEnglish("What's the Wi-Fi password?")).toBe(true);
    expect(looksEnglish("Quel est le mot de passe du wifi ?")).toBe(false);
    expect(looksEnglish("ما هي كلمة مرور الواي فاي؟")).toBe(false);
  });
});
