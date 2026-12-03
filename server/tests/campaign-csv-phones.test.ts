import { describe, it, expect, vi } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: {} }));
vi.mock("../storage", () => ({ storage: {} }));

const { contactUploadService } = await import("../services/contact-upload-service");

const phones = (csv: string) => contactUploadService.parseContactsFromCSV(csv, "camp1").map((c) => c.phone);

describe("phone numbers in a calling campaign's CSV", () => {
  it("a spreadsheet's phone format becomes a dialable international number", () => {
    // Excel's "Phone Number" format saved 923160698655 as "(92316) 069-8655"; it was dialled as written and failed.
    expect(phones("name,phone\nAbaid,(92316) 069-8655\nAli,(92302) 173-2153\n")).toEqual(["+923160698655", "+923021732153"]);
  });

  it("numbers with a country code are tidied; local ones take the file's country", () => {
    expect(phones("name,phone\nA,+92 316 0698655\nB,+923021732153\nC,0316 0698655\n")).toEqual(["+923160698655", "+923021732153", "+923160698655"]);
  });

  it("something that isn't a number stays as written (the dialling checks refuse it)", () => {
    expect(phones("name,phone\nA,9.23161E+11\nB,call me\n")).toEqual(["9.23161E+11", "call me"]);
  });
});
