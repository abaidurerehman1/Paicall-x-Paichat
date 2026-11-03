import { describe, expect, it } from "vitest";
import { EMPTY_STATS, compareSuppliers, documentState, openNow, parseSupplierRow, statsReasons, supplierFits, type SupplierStats } from "@shared/suppliers";

const sup = (o: Partial<{ name: string; categories: string[]; serviceAreas: string[]; archivedAt: string | null; preferred: boolean }> = {}) =>
  ({ name: "Cool Fix", categories: ["ac"], serviceAreas: ["Dubai Marina", "JBR"], archivedAt: null, preferred: false, ...o });
const marina = { city: "Dubai Marina", address: "Tower 4, Dubai Marina" };

describe("which suppliers fit a job", () => {
  it("needs the category and the property's area", () => {
    expect(supplierFits(sup(), "ac", marina)).toEqual({ fits: true, reasons: ["Does AC / heating", "Serves Dubai Marina"] });
    expect(supplierFits(sup(), "plumbing", marina)).toEqual({ fits: false, why: "Doesn't do Plumbing" });
    expect(supplierFits(sup(), "ac", { city: "Abu Dhabi", address: "Corniche" })).toEqual({ fits: false, why: "Doesn't serve Abu Dhabi (serves Dubai Marina, JBR)" });
  });
  it("matches an area named in the address; no areas means everywhere; archived never fits", () => {
    expect(supplierFits(sup({ serviceAreas: ["JBR"] }), "ac", { city: "Dubai", address: "Bahar 2, JBR, Dubai" }).fits).toBe(true);
    expect(supplierFits(sup({ serviceAreas: [] }), "ac", { city: "Sharjah" })).toEqual({ fits: true, reasons: ["Does AC / heating", "Serves all areas"] });
    expect(supplierFits(sup({ archivedAt: "2026-01-01" }), "ac", marina)).toEqual({ fits: false, why: "Archived" });
  });
});

describe("ranking", () => {
  const s = (name: string, preferred: boolean, stats: Partial<SupplierStats>) => ({ name, preferred, stats: { ...EMPTY_STATS, ...stats } });
  it("preferred first, then rating, completion, quicker arrival, name", () => {
    const list = [
      s("Zed", false, { rating: 4.9 }), s("Amy", true, { rating: 3 }), s("Bob", false, { rating: 4.9, completionRate: 100 }),
      s("Cat", false, { rating: 4.9, completionRate: 100, avgArriveMinutes: 30 }), s("Dan", false, {}),
    ].sort(compareSuppliers);
    expect(list.map((x) => x.name)).toEqual(["Amy", "Cat", "Bob", "Zed", "Dan"]);
  });
  it("explains the stats in words", () => {
    expect(statsReasons({ ...EMPTY_STATS, jobs: 4, completed: 3, completionRate: 75, rating: 4.5, ratings: 2, avgArriveMinutes: 90 }))
      .toEqual(["★ 4.5 from 2 rated jobs", "arrives in ~2 h on average", "completes 75% of jobs"]);
    expect(statsReasons(EMPTY_STATS)).toEqual(["no jobs with you yet"]);
  });
});

describe("hours and documents", () => {
  const hours = { days: [1, 2, 3, 4, 5], start: "08:00", end: "18:00" };
  it("open now, closed tonight / today; no hours = any time", () => {
    expect(openNow(hours, { date: "2026-11-02", day: 1, time: "10:00" })).toEqual({ open: true, why: "Open until 18:00" });
    expect(openNow(hours, { date: "2026-11-02", day: 1, time: "21:00" })).toEqual({ open: false, why: "Open 08:00–18:00" });
    expect(openNow(hours, { date: "2026-11-01", day: 0, time: "10:00" })).toEqual({ open: false, why: "Closed today" });
    expect(openNow(null, { date: "2026-11-01", day: 0, time: "03:00" }).open).toBe(true);
  });
  it("documents: expired, expiring within 30 days, valid", () => {
    expect(documentState("2026-10-31", "2026-11-03")).toBe("expired");
    expect(documentState("2026-11-20", "2026-11-03")).toBe("expiring");
    expect(documentState("2027-03-01", "2026-11-03")).toBe("valid");
    expect(documentState(null, "2026-11-03")).toBe("no_expiry");
  });
});

describe("CSV rows", () => {
  it("reads common headers, category names and lists", () => {
    const r = parseSupplierRow({ Company: "Key Masters", "Contact person": "Ali", WhatsApp: "+971 50 111 2222", Categories: "Locksmith; Door / access", Areas: "Dubai Marina; JBR, Palm", "Call-out fee": "AED 120", Preferred: "Yes", "Payment terms": "On completion" });
    expect(r).toEqual({ input: {
      name: "Key Masters", contactName: "Ali", phone: null, whatsapp: "+971 50 111 2222", email: null, categories: ["lock_access"],
      serviceAreas: ["Dubai Marina", "JBR", "Palm"], calloutFee: 120, currency: null, preferred: true, typicalRates: null, paymentTerms: "On completion", notes: null,
    } });
    expect(parseSupplierRow({ name: "Cool", categories: "AC, plumbing, HVAC" })).toMatchObject({ input: { categories: ["ac", "plumbing"] } });
  });
  it("explains what can't be imported", () => {
    expect(parseSupplierRow({ Company: "" })).toEqual({ error: "No company name" });
    expect(parseSupplierRow({ Company: "X", Categories: "Plumbing; Roofing" })).toMatchObject({ error: expect.stringContaining("Unknown category: Roofing") });
    expect(parseSupplierRow({ Company: "X", "Callout fee": "free" })).toMatchObject({ error: 'Call-out fee "free" is not a number' });
  });
});
