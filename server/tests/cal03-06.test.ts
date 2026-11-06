/**
 * CAL-03 import rules and the .xlsx / .csv reader; CAL-04 segment filters and audiences; CAL-05 retries; CAL-06 pacing.
 */
import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { detectHeaderRow, readSpreadsheet, SpreadsheetError } from "../contact-imports/spreadsheet";
import {
  fileCountry, greetingFor, headerKey, ImportInputError, isImportable, mapRow, markDuplicates, normalizeMapping, normalizePhone, reportCsv, suggestMapping,
} from "@shared/contact-import";
import { describeFilter, normalizeAudience, normalizeFilter, SegmentInputError } from "@shared/segments";
import {
  afterCall, batchAllowance, callResultOf, DialRulesInputError, nextDayStart, normalizeDialRules, pacingDecision, retryGate, type PacingCounts,
} from "@shared/campaign-dialing";

async function xlsx(rows: Array<Array<string | number>>, sheetName = "Leads") {
  const zip = new JSZip();
  const shared: string[] = [];
  const cell = (v: string | number, ref: string) => typeof v === "number"
    ? `<c r="${ref}"><v>${v}</v></c>`
    : `<c r="${ref}" t="s"><v>${shared.push(v) - 1}</v></c>`;
  const col = (i: number) => String.fromCharCode(65 + i);
  const body = rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => cell(v, `${col(j)}${i + 1}`)).join("")}</row>`).join("");
  zip.file("xl/workbook.xml", `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  zip.file("xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`);
  zip.file("xl/worksheets/sheet1.xml", `<worksheet><sheetData>${body}</sheetData></worksheet>`);
  zip.file("xl/sharedStrings.xml", `<sst>${shared.map((s) => `<si><t>${s}</t></si>`).join("")}</sst>`);
  return Buffer.from(await zip.generateAsync({ type: "uint8array" }));
}

describe("CAL-03 spreadsheets", () => {
  it("reads an .xlsx with non-standard headers, numbers kept as text", async () => {
    const sheets = await readSpreadsheet(await xlsx([["Customer Name", "Mobile No.", "E-mail", "Budget (AED)"], ["Omar Saeed", "050 123 4567", "omar@x.com", 2500000], ["Lina", 971501112233, "", ""]]), "leads.xlsx");
    expect(sheets[0].name).toBe("Leads");
    expect(sheets[0].rows[1]).toEqual(["Omar Saeed", "050 123 4567", "omar@x.com", "2500000"]);
    expect(sheets[0].rows[2][1]).toBe("971501112233");
  });
  it("reads CSV with any delimiter, refuses old .xls", async () => {
    expect((await readSpreadsheet(Buffer.from("﻿name;phone\nA;0501234567\n"), "x.csv"))[0].rows).toEqual([["name", "phone"], ["A", "0501234567"]]);
    await expect(readSpreadsheet(Buffer.from("x"), "old.xls")).rejects.toThrow(SpreadsheetError);
  });
  it("finds the header row under a title", () => {
    expect(detectHeaderRow([["Leads export Nov 2026"], [], ["Name", "Phone", "Email"], ["Omar", "0501234567", "o@x.com"]])).toBe(2);
    expect(detectHeaderRow([["First", "Last", "Phone"], ["A", "B", "0501234567"]])).toBe(0);
  });
});

describe("CAL-03 mapping and checks", () => {
  it("suggests a mapping from header names", () => {
    expect(suggestMapping(["Customer Name", "Mobile No.", "E-mail", "Budget (AED)", "Company"])).toEqual({ 0: "fullName", 1: "phone", 2: "email", 3: "custom:budget_aed", 4: "company" });
    expect(suggestMapping(["First Name", "Last Name", "Name", "Phone"])).toMatchObject({ 0: "firstName", 1: "lastName", 2: "skip", 3: "phone" });
    expect(headerKey(["Name ", "PHONE"])).toBe(headerKey(["name", "phone"]));
  });
  it("validates the mapping", () => {
    expect(() => normalizeMapping({ 0: "fullName" }, 2)).toThrow(/phone/);
    expect(() => normalizeMapping({ 0: "phone", 1: "phone" }, 2)).toThrow(ImportInputError);
    expect(normalizeMapping({ 0: "phone", 1: "skip", 5: "email" }, 2)).toEqual({ 0: "phone" });
  });
  it("normalises UAE numbers to E.164", () => {
    expect(normalizePhone("050 123 4567", "AE")).toBe("+971501234567");
    expect(normalizePhone("+971 50 123 4567", null)).toBe("+971501234567");
    expect(normalizePhone("00971501234567", null)).toBe("+971501234567");
    expect(normalizePhone("(415) 555-0100", "US")).toBe("+14155550100");
    expect(normalizePhone("050 123", "AE")).toBeNull();
    expect(normalizePhone("call me", "AE")).toBeNull();
    expect(normalizePhone("0501234567", null)).toBeNull(); // national number, no country to read it
  });
  it("maps rows, flags problems and duplicates", () => {
    const m = { 0: "fullName", 1: "phone", 2: "email" } as const;
    const rows = [
      mapRow(["Omar Saeed", "050 123 4567", "omar@x.com"], 2, m, "AE"),
      mapRow(["Omar again", "+971501234567", "bad-email"], 3, m, "AE"),
      mapRow(["No Phone", "", ""], 4, m, "AE"),
      mapRow(["Bad", "12", ""], 5, m, "AE"),
    ];
    markDuplicates(rows);
    expect(rows[0]).toMatchObject({ firstName: "Omar", lastName: "Saeed", phone: "+971501234567", email: "omar@x.com", issues: [] });
    expect(rows[1].issues).toEqual(["invalid_email", "duplicate_in_file"]);
    expect(rows.map(isImportable)).toEqual([true, false, false, false]);
    expect(rows[2].issues).toEqual(["missing_phone"]);
    expect(rows[3].issues).toEqual(["invalid_phone"]);
  });
  it("a local number without a country asks for the country instead of calling it invalid", () => {
    const m = { 0: "fullName", 1: "phone" } as const;
    expect(mapRow(["A", "050 123 4567"], 2, m, null).issues).toEqual(["no_country_code"]);
    expect(mapRow(["B", "+971501234567"], 3, m, null).phone).toBe("+971501234567");
    expect(mapRow(["C", "+12"], 4, m, null).issues).toEqual(["invalid_phone"]);
    expect(mapRow(["D", "050 123 4567"], 5, m, "AE").phone).toBe("+971501234567");
  });
  it("a UAE file imported from a PK account: local numbers follow the file's +971 numbers", () => {
    const m = { 0: "fullName", 1: "phone" } as const;
    expect(fileCountry(["+971552345678", "050 123 4567", "+971501112233", "+923001234567", ""])).toBe("AE");
    expect(fileCountry(["+971552345678", "+923001234567"])).toBeNull();
    expect(fileCountry(["050 123 4567"])).toBeNull();
    expect(mapRow(["A", "050 123 4567"], 2, m, "PK", "AE").phone).toBe("+971501234567");
    expect(mapRow(["B", "055-345-6789"], 3, m, "PK", "AE").phone).toBe("+971553456789");
    expect(mapRow(["C", "0300 1234567"], 4, m, "PK", "AE").phone).toBe("+923001234567");
    expect(mapRow(["D", "12345"], 5, m, "PK", "AE").issues).toEqual(["invalid_phone"]);
  });
  it("greeting preview and report", () => {
    expect(greetingFor("Hi {{first_name}}, about your {{budget}} budget", { firstName: "Omar", lastName: "", company: null, custom: { budget: "2M" } })).toBe("Hi Omar, about your 2M budget");
    const csv = reportCsv([{ ...mapRow(["=X", "050 123 4567"], 2, { 0: "fullName", 1: "phone" }, "AE"), result: "imported" }]);
    expect(csv.split("\r\n")[1]).toBe("2,imported,'=X,,050 123 4567,+971501234567,,");
  });
});

describe("CAL-04 segments", () => {
  it("a segment 'interested, not booked, last 30 days'", () => {
    const f = normalizeFilter({ lastOutcomes: ["Interested"], booked: false, activeWithinDays: 30, countries: ["ae"] });
    expect(f).toMatchObject({ lastOutcomes: ["interested"], booked: false, activeWithinDays: 30, countries: ["AE"], hasPhone: true });
    expect(describeFilter(f)).toBe("last call: interested · not booked · active in the last 30 days · in AE · with a phone");
    expect(() => normalizeFilter({ activeWithinDays: 0 })).toThrow(SegmentInputError);
    expect(() => normalizeFilter({ customFields: [{ key: "budget", op: "equals" }] })).toThrow(/value/);
  });
  it("audience: excluded lists can't also be included", () => {
    const a = "11111111-1111-1111-1111-111111111111", b = "22222222-2222-2222-2222-222222222222";
    expect(normalizeAudience({ include: [a, b], exclude: [b] })).toEqual({ include: [a, b], exclude: [] });
    expect(normalizeAudience({ include: [a], exclude: [b] })).toEqual({ include: [a], exclude: [b] });
    expect(() => normalizeAudience({ include: ["x"] })).toThrow(SegmentInputError);
  });
});

describe("CAL-05 retries", () => {
  const rules = normalizeDialRules({ retry: { maxAttempts: 3, minGapMinutes: 240, retryOn: ["no_answer", "busy"], rotateTimeOfDay: false } });
  const t = new Date("2026-11-06T09:00:00Z");
  it("call results from every engine's status", () => {
    expect(callResultOf("no-answer")).toBe("no_answer");
    expect(callResultOf("no_response")).toBe("no_answer");
    expect(callResultOf("busy")).toBe("busy");
    expect(callResultOf("completed", null, 45)).toBe("answered");
    expect(callResultOf("completed", { answeredBy: "machine_end_beep" })).toBe("voicemail");
    expect(callResultOf("canceled")).toBe("failed");
    expect(callResultOf("ringing")).toBeNull();
  });
  it("an unanswered contact is called exactly 3 times at least 4 h apart", () => {
    const a1 = afterCall(rules.retry, 1, "no_answer", t);
    expect(a1).toMatchObject({ kind: "retry", retryAt: new Date("2026-11-06T13:00:00Z") });
    const a2 = afterCall(rules.retry, 2, "no_answer", new Date("2026-11-06T13:00:00Z"));
    expect(a2).toMatchObject({ kind: "retry", retryAt: new Date("2026-11-06T17:00:00Z") });
    expect(afterCall(rules.retry, 3, "no_answer", new Date("2026-11-06T17:00:00Z"))).toMatchObject({ kind: "final", contactStatus: "failed" });
  });
  it("busy retries; answered (incl. 'not interested') and unchosen results never retry", () => {
    expect(afterCall(rules.retry, 1, "busy", t).kind).toBe("retry");
    expect(afterCall(rules.retry, 1, "answered", t)).toMatchObject({ kind: "final", contactStatus: "completed" });
    expect(afterCall(rules.retry, 1, "voicemail", t)).toMatchObject({ kind: "final" });
  });
  it("rotation moves each retry later in the day; the gate enforces gap and attempts", () => {
    const rot = normalizeDialRules({ retry: { maxAttempts: 3, minGapMinutes: 240, rotateTimeOfDay: true } });
    expect((afterCall(rot.retry, 1, "no_answer", t) as any).retryAt.toISOString()).toBe("2026-11-06T14:30:00.000Z");
    expect(retryGate(rules.retry, 3, t, t)).toMatchObject({ ok: false, final: true });
    expect(retryGate(rules.retry, 1, t, new Date(t.getTime() + 3600_000))).toMatchObject({ ok: false, final: false });
    expect(retryGate(rules.retry, 1, t, new Date(t.getTime() + 5 * 3600_000))).toEqual({ ok: true });
  });
});

describe("CAL-06 pacing", () => {
  const counts = (c: Partial<PacingCounts> = {}): PacingCounts => ({ live: 0, lastHour: 0, oldestInLastHour: null, today: 0, callerIdToday: 0, workspaceLive: 0, workspaceMax: 20, ...c });
  const now = new Date("2026-11-06T10:00:00Z");
  it("plan limits cap the settings", () => {
    expect(() => normalizeDialRules({ pacing: { maxConcurrent: 30 } }, { maxConcurrent: 10, maxPerDay: null })).toThrow(/up to 10/);
    expect(() => normalizeDialRules({ pacing: { perDay: 5000 } }, { maxConcurrent: 10, maxPerDay: 1000 })).toThrow(DialRulesInputError);
    expect(normalizeDialRules({ pacing: { maxConcurrent: 3, perDay: "" } }).pacing).toMatchObject({ maxConcurrent: 3, perDay: null });
  });
  it("3 at once never becomes a 4th", () => {
    const p = normalizeDialRules({ pacing: { maxConcurrent: 3 } }).pacing;
    expect(pacingDecision(p, counts({ live: 2 }), now, "Asia/Dubai").ok).toBe(true);
    expect(pacingDecision(p, counts({ live: 3 }), now, "Asia/Dubai")).toMatchObject({ ok: false, reason: "concurrency", pauses: false });
  });
  it("the daily cap pauses until tomorrow and says why", () => {
    const p = normalizeDialRules({ pacing: { perDay: 100 } }).pacing;
    const d = pacingDecision(p, counts({ today: 100 }), now, "Asia/Dubai");
    expect(d).toMatchObject({ ok: false, reason: "daily_cap", pauses: true, detail: "Daily cap reached (100 calls); continues tomorrow" });
    expect((d as any).retryAt.toISOString()).toBe("2026-11-06T20:00:00.000Z"); // midnight in Dubai
    expect(nextDayStart(now, "UTC").toISOString()).toBe("2026-11-07T00:00:00.000Z");
  });
  it("hourly and caller-ID caps; the workspace's fair share", () => {
    const p = normalizeDialRules({ pacing: { perHour: 10, perCallerIdPerDay: 50 } }).pacing;
    expect(pacingDecision(p, counts({ lastHour: 10, oldestInLastHour: new Date("2026-11-06T09:20:00Z") }), now, "UTC")).toMatchObject({ reason: "hourly_cap", retryAt: new Date("2026-11-06T10:20:00Z") });
    expect(pacingDecision(p, counts({ callerIdToday: 50 }), now, "UTC")).toMatchObject({ reason: "caller_id_cap" });
    expect(pacingDecision(p, counts({ workspaceLive: 20 }), now, "UTC")).toMatchObject({ reason: "workspace_share", pauses: false });
  });
  it("ElevenLabs batches are cut to the room left", () => {
    const p = normalizeDialRules({ pacing: { maxConcurrent: 3, perDay: 10 } }).pacing;
    expect(batchAllowance(p, counts())).toBe(3);
    expect(batchAllowance(p, counts({ today: 9 }))).toBe(1);
    expect(batchAllowance(p, counts({ live: 3 }))).toBe(0);
  });
});
