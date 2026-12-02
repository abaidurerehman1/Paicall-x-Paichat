import { describe, it, expect } from "vitest";
import { isUsableNumberStatus } from "../calling/number-status";

describe("which phone numbers a campaign may call from", () => {
  it("accepts a bought number and one an admin assigned from the pool", () => {
    expect(isUsableNumberStatus("active")).toBe(true);
    expect(isUsableNumberStatus("assigned")).toBe(true);
  });

  it("refuses a number that is available, released or unknown", () => {
    for (const s of ["available", "released", "inactive", "", null, undefined]) expect(isUsableNumberStatus(s)).toBe(false);
  });
});
