/**
 * FIN-01: the ledger rules in shared/finance.ts — money maths, what a person may change, which
 * record can follow which, and how invoices / expenses settle from their payments.
 * (Database behaviour — chains, approvals, attachments — is covered by the e2e run in
 * docs/FIN-01_FINANCE_LEDGER.md.)
 */
import { describe, expect, it } from "vitest";
import { canFollow, canTransition, computeTotals, defaultDirection, settlementStatus } from "@shared/finance";

describe("computeTotals", () => {
  it("adds tax and rounds to cents", () => {
    expect(computeTotals(100, 5)).toEqual({ amount: 100, taxAmount: 5, total: 105 });
    expect(computeTotals(33.33, 7.5)).toEqual({ amount: 33.33, taxAmount: 2.5, total: 35.83 });
    expect(computeTotals(0.1 + 0.2, 0)).toEqual({ amount: 0.3, taxAmount: 0, total: 0.3 });
  });
});

describe("canTransition (what a person may do)", () => {
  it("approves or rejects an open quote, not one waiting for an approval request", () => {
    expect(canTransition("quote", "open", "approved")).toBe(true);
    expect(canTransition("quote", "open", "rejected")).toBe(true);
    expect(canTransition("quote", "pending_approval", "approved")).toBe(false);
    expect(canTransition("quote", "approved", "rejected")).toBe(false);
  });
  it("never sets settlement statuses by hand", () => {
    expect(canTransition("invoice", "unpaid", "paid")).toBe(false);
    expect(canTransition("expense", "approved", "paid")).toBe(false);
    expect(canTransition("invoice", "paid", "void")).toBe(false);
  });
  it("voids payments and cancels approved expenses", () => {
    expect(canTransition("payment", "confirmed", "void")).toBe(true);
    expect(canTransition("payment", "pending", "confirmed")).toBe(true);
    expect(canTransition("expense", "approved", "cancelled")).toBe(true);
    expect(canTransition("expense", "invoiced", "cancelled")).toBe(false);
  });
});

describe("canFollow (which record can follow which)", () => {
  it("follows the quote → expense → invoice → payment → refund order", () => {
    expect(canFollow({ type: "quote", status: "approved" }, "expense")).toBeNull();
    expect(canFollow({ type: "expense", status: "approved" }, "invoice")).toBeNull();
    expect(canFollow({ type: "expense", status: "approved" }, "payment")).toBeNull();
    expect(canFollow({ type: "invoice", status: "unpaid" }, "payment")).toBeNull();
    expect(canFollow({ type: "payment", status: "confirmed" }, "refund")).toBeNull();
  });
  it("refuses steps out of order or after the end", () => {
    expect(canFollow({ type: "quote", status: "open" }, "expense")).toBe("Approve it first");
    expect(canFollow({ type: "quote", status: "approved" }, "invoice")).toMatch(/cannot follow/);
    expect(canFollow({ type: "invoice", status: "paid" }, "payment")).toMatch(/already paid/);
    expect(canFollow({ type: "invoice", status: "void" }, "payment")).toMatch(/void/);
    expect(canFollow({ type: "payment", status: "pending" }, "refund")).toMatch(/confirmed payment/);
  });
});

describe("settlementStatus", () => {
  const pay = (total: number, netPaid = total, status = "confirmed") => ({ type: "payment" as const, status, total, netPaid });
  it("invoice: unpaid → part paid → paid, counting refunds and ignoring void payments", () => {
    const inv = { type: "invoice" as const, status: "unpaid", total: 300 };
    expect(settlementStatus(inv, [])).toBe("unpaid");
    expect(settlementStatus(inv, [pay(100)])).toBe("part_paid");
    expect(settlementStatus(inv, [pay(100), pay(200)])).toBe("paid");
    expect(settlementStatus(inv, [pay(300, 250)])).toBe("part_paid"); // 50 refunded
    expect(settlementStatus(inv, [pay(300, 300, "void")])).toBe("unpaid");
    expect(settlementStatus({ ...inv, status: "void" }, [pay(300)])).toBe("void");
  });
  it("expense: approved → invoiced → paid when every live invoice is paid", () => {
    const exp = { type: "expense" as const, status: "approved", total: 300 };
    const inv = (status: string) => ({ type: "invoice" as const, status, total: 320 });
    expect(settlementStatus(exp, [])).toBe("approved");
    expect(settlementStatus(exp, [inv("unpaid")])).toBe("invoiced");
    expect(settlementStatus(exp, [inv("part_paid")])).toBe("invoiced");
    expect(settlementStatus(exp, [inv("paid")])).toBe("paid");
    expect(settlementStatus(exp, [inv("paid"), inv("void")])).toBe("paid");
    expect(settlementStatus(exp, [inv("void")])).toBe("approved");
  });
  it("expense paid directly, without an invoice; cancelled stays cancelled", () => {
    const exp = { type: "expense" as const, status: "approved", total: 90 };
    expect(settlementStatus(exp, [pay(90)])).toBe("paid");
    expect(settlementStatus(exp, [pay(40)])).toBe("approved");
    expect(settlementStatus({ ...exp, status: "cancelled" }, [pay(90)])).toBe("cancelled");
  });
});

it("revenue is income, everything else a cost by default", () => {
  expect(defaultDirection("revenue")).toBe("income");
  expect(defaultDirection("invoice")).toBe("cost");
});
