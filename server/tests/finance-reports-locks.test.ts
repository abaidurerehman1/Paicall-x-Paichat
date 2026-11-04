import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { aggregate, managementFee, monthRange, monthsBetween, type ReportEntry } from "@shared/finance-reports";
import { invoiceIssues, ledgerAmounts, normalizeReading, blocksRecording } from "@shared/finance-documents";
import { codeOpens, codeState, newCode, stayWindow, visitWindow, weakCode } from "@shared/locks";
import { toCsv, toXlsx } from "../finance/export";

const e = (o: Partial<ReportEntry>): ReportEntry => ({
  recordId: "r", number: 1, type: "revenue", kind: "revenue", amount: 100, currency: "AED", date: "2026-10-05", description: "x",
  propertyId: "p1", propertyName: "Marina Loft", ownerId: "o1", ownerName: "Omar", supplierId: null, supplierName: null, category: "booking_income",
  department: null, campaignId: null, campaignName: null, contactId: null, contactName: null, reservationId: null, ticketId: null, ...o,
});

describe("FIN-04 reports", () => {
  it("profit per property per month, totals reconcile with the entries", () => {
    const entries = [
      e({ amount: 1000 }), e({ amount: 500, date: "2026-10-20" }), e({ kind: "cost", type: "expense", amount: 380, category: "repairs" }),
      e({ amount: 900, date: "2026-11-02" }), e({ propertyId: "p2", propertyName: "Creek House", amount: 700 }),
      e({ kind: "revenue", type: "refund", amount: -100, date: "2026-10-25" }), e({ currency: "USD", amount: 50 }),
    ];
    const { rows, totals } = aggregate(entries, ["property", "month"]);
    const loftOct = rows.find((r) => r.keys.property?.label === "Marina Loft" && r.keys.month?.id === "2026-10" && r.currency === "AED")!;
    expect(loftOct).toMatchObject({ revenue: 1400, cost: 380, profit: 1020, count: 4 });
    expect(rows.map((r) => `${r.keys.property!.label}|${r.keys.month!.id}|${r.currency}`)).toEqual([
      "Creek House|2026-10|AED", "Marina Loft|2026-10|AED", "Marina Loft|2026-10|USD", "Marina Loft|2026-11|AED"]);
    const aed = totals.find((t) => t.currency === "AED")!;
    expect(aed).toEqual({ currency: "AED", revenue: 3000, cost: 380, profit: 2620, count: 6 });
    expect(rows.filter((r) => r.currency === "AED").reduce((s, r) => s + r.profit, 0)).toBe(aed.profit);
  });
  it("months and month ranges", () => {
    expect(monthsBetween("2026-11-15", "2027-02-01")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });
});

describe("HHO-17 management fee", () => {
  const bookings = [{ recordId: "a", reservationId: "r1", label: "", date: "", gross: 1200, net: 1000 }, { recordId: "b", reservationId: "r2", label: "", date: "", gross: null, net: 500 }];
  it("percentage of net or gross, per booking, per month", () => {
    expect(managementFee({ feeType: "percentage", feeValue: 15, feeBasis: "net" }, bookings, true)).toBe(225);
    expect(managementFee({ feeType: "percentage", feeValue: 15, feeBasis: "gross" }, bookings, true)).toBe(255); // gross when known
    expect(managementFee({ feeType: "fixed_per_booking", feeValue: 50, feeBasis: "net" }, bookings, true)).toBe(100);
    expect(managementFee({ feeType: "fixed_monthly", feeValue: 300, feeBasis: "net" }, [], false)).toBe(0);
    expect(managementFee({ feeType: "fixed_monthly", feeValue: 300, feeBasis: "net" }, [], true)).toBe(300);
  });
});

describe("FIN-02 invoice readings", () => {
  it("normalises what the AI answered", () => {
    const r = normalizeReading({ supplierName: " Key Masters ", total: "AED 1,050.00", tax: 50, invoiceDate: "2026-11-03", currency: "aed", ticketRef: "#12", confidence: 0.92, lines: [{ description: "Lock", amount: 1000 }] });
    expect(r).toMatchObject({ isInvoice: true, supplierName: "Key Masters", total: 1050, tax: 50, subtotal: 1000, currency: "AED", ticketRef: 12, confidence: 0.92, invoiceDate: "2026-11-03" });
    expect(normalizeReading({ invoiceDate: "3/11/2026", total: -5, confidence: "x" })).toMatchObject({ invoiceDate: null, total: null, confidence: 0.5 });
    expect(normalizeReading({ isInvoice: false }).isInvoice).toBe(false);
  });
  it("ledger amount + tax rate reproduce the printed total", () => {
    expect(ledgerAmounts({ subtotal: 1000, tax: 50, total: 1050 })).toEqual({ amount: 1000, taxRate: 5 });
    expect(ledgerAmounts({ subtotal: 333, tax: 16.65, total: 349.65 })).toEqual({ amount: 333, taxRate: 5 });
    expect(ledgerAmounts({ subtotal: null, tax: null, total: 380 })).toEqual({ amount: 380, taxRate: 0 });
    expect(ledgerAmounts({ subtotal: 100, tax: 7.77, total: 120 })).toEqual({ amount: 120, taxRate: 0 }); // doesn't add up → total as is
  });
  it("flags amount differences vs the approved quote, and what needs a person", () => {
    const r = normalizeReading({ total: 380, currency: "AED", confidence: 0.95 });
    const issues = invoiceIssues(r, { total: 350, currency: "AED" });
    expect(issues).toEqual(["AED 30.00 more than the approved AED 350.00"]);
    expect(issues.some(blocksRecording)).toBe(false); // recorded and flagged
    expect(invoiceIssues(normalizeReading({ total: 350, confidence: 0.4 }), { total: 350, currency: "AED" })).toEqual(["The AI is not sure it read it right (40%)"]);
    expect(invoiceIssues(normalizeReading({ subtotal: 100, tax: 5, total: 110, confidence: 1 }), null)).toEqual(["Subtotal + tax (105) is not the total (110)"]);
    expect(invoiceIssues(normalizeReading({ confidence: 1 }), null)).toEqual(["No total found"]);
  });
});

describe("HHO-14 door codes", () => {
  const prop = { checkInTime: "15:00", checkOutTime: "11:00", timezone: "Asia/Dubai" };
  it("a stay's code works check-in → check-out, the guest's own times first", () => {
    const w = stayWindow({ checkIn: "2026-11-10", checkOut: "2026-11-13" }, prop);
    expect([w.startsAt.toISOString(), w.endsAt.toISOString()]).toEqual(["2026-11-10T11:00:00.000Z", "2026-11-13T07:00:00.000Z"]);
    const early = stayWindow({ checkIn: "2026-11-10", checkOut: "2026-11-13", arrivalTime: "12:00", departureTime: "14:00" }, prop);
    expect([early.startsAt.toISOString(), early.endsAt.toISOString()]).toEqual(["2026-11-10T08:00:00.000Z", "2026-11-13T10:00:00.000Z"]);
    const c = { status: "active", ...w };
    expect(codeOpens(c, new Date("2026-11-10T10:59:00Z"))).toBe(false);
    expect(codeOpens(c, new Date("2026-11-11T20:00:00Z"))).toBe(true);
    expect(codeOpens(c, new Date("2026-11-13T07:00:00Z"))).toBe(false);
    expect(codeOpens({ ...c, status: "revoked" }, new Date("2026-11-11T20:00:00Z"))).toBe(false);
    expect(codeState(c, new Date("2026-11-01T00:00:00Z"))).toBe("scheduled");
  });
  it("a visit's code: 30 min before to 4 h after", () => {
    const w = visitWindow(new Date("2026-11-10T14:00:00Z"));
    expect([w.startsAt.toISOString(), w.endsAt.toISOString()]).toEqual(["2026-11-10T13:30:00.000Z", "2026-11-10T18:00:00.000Z"]);
  });
  it("codes are 6 digits, hard to guess, never one already in use", () => {
    expect(weakCode("123456")).toBe(true);
    expect(weakCode("111112")).toBe(true);
    expect(weakCode("987654")).toBe(true);
    expect(weakCode("482913")).toBe(false);
    const seq = [0.123456, 0.482913, 0.771204];
    let i = 0;
    expect(newCode(["482913"], () => seq[i++])).toBe("771204");
    const many = new Set(Array.from({ length: 200 }, () => newCode([])));
    expect([...many].every((c) => /^\d{6}$/.test(c) && !weakCode(c))).toBe(true);
  });
});

describe("FIN-04 exports", () => {
  it("CSV opens cleanly in Excel / Sheets: BOM, CRLF, quoted text, plain numbers, no formulas", () => {
    const csv = toCsv([["Property", "Profit"], ['Villa "Sea", Dubai', 1020.5], ["=HYPERLINK(1)", -5]]);
    expect(csv).toBe('﻿"Property","Profit"\r\n"Villa ""Sea"", Dubai",1020.5\r\n"\'=HYPERLINK(1)",-5\r\n');
  });
  it("XLSX is a valid workbook with numbers as numbers", async () => {
    const buf = await toXlsx([{ name: "Report", rows: [["Property", "Profit"], ["Marina <Loft> & Co", 1020.5]] }, { name: "Records", rows: [["x"]] }]);
    const zip = await JSZip.loadAsync(buf);
    expect(Object.keys(zip.files).sort()).toEqual(["[Content_Types].xml", "_rels/", "_rels/.rels", "xl/", "xl/_rels/", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"].sort());
    const sheet = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    expect(sheet).toContain('<c r="B2" s="2"><v>1020.5</v></c>');
    expect(sheet).toContain("Marina &lt;Loft&gt; &amp; Co");
    expect(await zip.file("xl/workbook.xml")!.async("string")).toContain('<sheet name="Records" sheetId="2" r:id="rId2"/>');
  });
});
