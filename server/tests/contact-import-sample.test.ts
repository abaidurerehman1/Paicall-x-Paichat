import { describe, it, expect } from "vitest";
import { normalizeMapping, SAMPLE_IMPORT_CSV, suggestMapping } from "@shared/contact-import";

describe("sample import file", () => {
  const [header, ...rows] = SAMPLE_IMPORT_CSV.split("\r\n").map((line) => line.split(","));

  it("has columns the import matches on its own, plus one custom column", () => {
    expect(suggestMapping(header)).toEqual({
      0: "firstName", 1: "lastName", 2: "phone", 3: "email", 4: "company", 5: "timezone", 6: "custom:notes",
    });
  });

  it("is accepted as it is (it has the required phone column) and every row has as many cells as the header", () => {
    expect(() => normalizeMapping(suggestMapping(header), header.length)).not.toThrow();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row).toHaveLength(header.length);
  });
});
