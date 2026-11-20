import { describe, expect, it, vi } from "vitest";

// Launching a campaign creates its automation "Campaign: <name>"; a long campaign name (e.g. a prospect search's)
// made that name too long and the launch failed with "Name is required (up to 120 characters)".
vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));

import { AUTOMATION_NAME_MAX } from "../automations/service";
import { automationNameFor } from "../messaging-campaigns/service";

describe("the automation behind a campaign", () => {
  it("is named after the campaign", () => {
    expect(automationNameFor("Reply test")).toBe("Campaign: Reply test");
  });

  it("fits the automation name limit when the campaign name is long", () => {
    const name = `Property owners · Gulberg 3, Lahore (PK) · hotel · "AI receptionist, answers calls, books guests, 24/7, free demo call"`;
    expect(name.length).toBe(119);
    const n = automationNameFor(name);
    expect(n.length).toBeLessThanOrEqual(AUTOMATION_NAME_MAX);
    expect(n.startsWith("Campaign: Property owners · Gulberg 3, Lahore")).toBe(true);
    expect(automationNameFor(`${"x".repeat(AUTOMATION_NAME_MAX - 11)} y`)).not.toMatch(/\s$/); // no trailing space after the cut
  });
});
