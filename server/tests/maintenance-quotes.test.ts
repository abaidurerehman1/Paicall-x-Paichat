import { describe, expect, it } from "vitest";
import { formatWhen, parseAmount, parseJobReply, parseQuoteReply, parseWhen, rankQuotes, zonedInstant, type RankableQuote } from "@shared/maintenance-quotes";

const DXB = "Asia/Dubai";
// Tue 3 Nov 2026, 14:00 in Dubai (10:00 UTC).
const NOW = new Date("2026-11-03T10:00:00Z");
const local = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat("sv-SE", { timeZone: DXB, dateStyle: "short", timeStyle: "short" }).format(new Date(iso)) : null);

describe("times in the property's zone", () => {
  it("builds and formats local times", () => {
    expect(zonedInstant(2026, 11, 3, 18, 0, DXB).toISOString()).toBe("2026-11-03T14:00:00.000Z");
    expect(zonedInstant(2026, 3, 29, 2, 30, "Europe/London").toISOString()).toBe("2026-03-29T01:30:00.000Z"); // DST gap → just after
    expect(formatWhen(new Date("2026-11-03T14:00:00Z"), NOW, DXB)).toBe("today 18:00");
    expect(formatWhen(new Date("2026-11-04T05:30:00Z"), NOW, DXB)).toBe("tomorrow 09:30");
    expect(formatWhen(new Date("2026-11-06T06:00:00Z"), NOW, DXB)).toBe("Fri 6 Nov, 10:00");
  });
  it("reads when they can come", () => {
    expect(local(parseWhen("can come at 6pm", NOW, DXB)?.at?.toISOString())).toBe("2026-11-03 18:00");
    expect(parseWhen("can come at 6pm", NOW, DXB)?.text).toBe("today 18:00");
    expect(local(parseWhen("at 6", NOW, DXB)?.at?.toISOString())).toBe("2026-11-03 18:00");
    expect(local(parseWhen("tomorrow 10am", NOW, DXB)?.at?.toISOString())).toBe("2026-11-04 10:00");
    expect(local(parseWhen("tomorrow at 9:30", NOW, DXB)?.at?.toISOString())).toBe("2026-11-04 09:30");
    expect(local(parseWhen("11:00 ok?", NOW, DXB)?.at?.toISOString())).toBe("2026-11-04 11:00"); // already past today
    expect(parseWhen("in 2 hours", NOW, DXB)?.text).toBe("today 16:00");
    expect(parseWhen("within an hour", NOW, DXB)?.text).toBe("today 15:00");
    expect(parseWhen("I can come now", NOW, DXB)).toEqual({ at: NOW, text: "right away" });
    expect(parseWhen("tomorrow", NOW, DXB)?.text).toBe("tomorrow");
    expect(local(parseWhen("Thursday morning", NOW, DXB)?.at?.toISOString())).toBe("2026-11-05 09:00");
    expect(parseWhen("350 AED", NOW, DXB)).toBeNull();
  });
});

describe("prices", () => {
  it("finds the price, never a time, duration, phone or ticket number", () => {
    expect(parseAmount("can come at 6pm, 350 AED")).toEqual({ amount: 350, currency: "AED" });
    expect(parseAmount("AED 1,200 including parts")).toEqual({ amount: 1200, currency: "AED" });
    expect(parseAmount("$90")).toEqual({ amount: 90, currency: "USD" });
    expect(parseAmount("price is 400, 3 months warranty")).toEqual({ amount: 400, currency: null });
    expect(parseAmount("it will be 250")).toEqual({ amount: 250, currency: null });
    expect(parseAmount("280 dhs tomorrow 10:30")).toEqual({ amount: 280, currency: "AED" });
    expect(parseAmount("ok for #12, call me on +971 50 123 4567")).toBeNull();
    expect(parseAmount("can come at 18:00 in 2 hours")).toBeNull();
    expect(parseAmount("between 300 and 400")).toBeNull(); // two numbers: ask, don't guess
  });
});

describe("quote replies", () => {
  const ctx = { now: NOW, timeZone: DXB };
  it("turns a reply into a structured quote", () => {
    const q = parseQuoteReply("Can come at 6pm, 350 AED including parts and labour. 3 months warranty, valid 7 days", ctx);
    expect(q).toMatchObject({ decline: false, amount: 350, currency: "AED", inclusions: "including parts and labour", warranty: "3 months", validDays: 7 });
    expect(q.when?.text).toBe("today 18:00");
    expect(parseQuoteReply("300, parts extra, tomorrow morning", ctx)).toMatchObject({ amount: 300, inclusions: "parts extra", when: { text: "tomorrow 09:00" } });
  });
  it("a decline is a decline; a price with 'sorry' is still a quote", () => {
    expect(parseQuoteReply("Sorry, fully booked this week", ctx)).toMatchObject({ decline: true, amount: null });
    expect(parseQuoteReply("No", ctx).decline).toBe(true);
    expect(parseQuoteReply("sorry can't today, tomorrow 9am for 300 AED", ctx)).toMatchObject({ decline: false, amount: 300 });
    expect(parseQuoteReply("what is the address?", ctx)).toMatchObject({ decline: false, amount: null });
  });
});

describe("booked supplier's replies", () => {
  it("understands confirm, on the way, arrived, done and can't make it", () => {
    expect(parseJobReply("OK confirmed")).toBe("confirm");
    expect(parseJobReply("👍")).toBe("confirm");
    expect(parseJobReply("on my way, 20 min")).toBe("on_way");
    expect(parseJobReply("I'm here at the door")).toBe("started");
    expect(parseJobReply("Done, lock replaced. Final 380")).toBe("done");
    expect(parseJobReply("not finished yet, need a part")).toBeNull();
    expect(parseJobReply("sorry can't make it today")).toBe("cant_make_it");
    expect(parseJobReply("which floor?")).toBeNull();
  });
});

describe("choosing between quotes", () => {
  const q = (o: Partial<RankableQuote> & { id: string }): RankableQuote => ({
    supplierName: o.id, amount: 300, currency: "AED", earliestAt: null, earliestText: null, rating: null, completionRate: null, jobs: 0,
    warranty: null, preferred: false, expiredDocuments: false, ...o,
  });
  const at = (h: number) => new Date(NOW.getTime() + h * 3_600_000).toISOString();

  it("same-day: cheaper and sooner wins, and says so", () => {
    const { ranked, reason } = rankQuotes([
      q({ id: "Key Masters", amount: 350, earliestAt: at(4), earliestText: "today 18:00", rating: 4.5 }),
      q({ id: "Lock Pro", amount: 300, earliestAt: at(2), earliestText: "today 16:00", rating: 4.6 }),
      q({ id: "Fast Keys", amount: 500, earliestAt: at(1), earliestText: "today 15:00" }),
    ], "same_day", NOW);
    expect(ranked.map((x) => x.id)).toEqual(["Lock Pro", "Key Masters", "Fast Keys"]);
    expect(reason).toBe("Lock Pro is the cheapest (AED 300) and is the best rated (★ 4.6).");
  });
  it("emergency: speed matters more than price, with the trade-off in the reason", () => {
    const { ranked, reason } = rankQuotes([
      q({ id: "Cheap Co", amount: 250, earliestAt: at(20), earliestText: "tomorrow 10:00" }),
      q({ id: "Rapid Fix", amount: 400, earliestAt: at(0.5), earliestText: "today 14:30" }),
    ], "emergency", NOW);
    expect(ranked[0].id).toBe("Rapid Fix");
    expect(reason).toBe("Rapid Fix costs AED 150 more than Cheap Co but can come soonest (today 14:30).");
  });
  it("can wait: price leads; expired documents count against; one quote is explained", () => {
    expect(rankQuotes([q({ id: "A", amount: 300, earliestAt: at(1) }), q({ id: "B", amount: 200, earliestAt: at(30) })], "can_wait", NOW).ranked[0].id).toBe("B");
    expect(rankQuotes([q({ id: "A", amount: 300, expiredDocuments: true }), q({ id: "B", amount: 310 })], "same_day", NOW).ranked[0].id).toBe("B");
    expect(rankQuotes([q({ id: "Solo", amount: 350, earliestText: "today 18:00" })], "same_day", NOW).reason).toBe("Solo is the only supplier who quoted: AED 350 and can come today 18:00.");
    expect(rankQuotes([], "same_day", NOW)).toEqual({ ranked: [], reason: null });
  });
});
