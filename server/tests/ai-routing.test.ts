import { describe, expect, it, vi } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));

import { choiceOf, routingPrompt } from "../conversations-ai/routing";

describe("several AI employees on a channel: routing", () => {
  it("lists each employee with its role, what it handles and its documents, numbered from 1", () => {
    const p = routingPrompt([
      { name: "Nadia", role: "receptionist", about: "Greets   customers\nand books visits.", docs: null },
      { name: "Sales", role: null, about: "", docs: "prices.pdf, offers.pdf" },
    ]);
    expect(p).toContain("1. Nadia (receptionist)\n   Handles: Greets customers and books visits.");
    expect(p).toContain("2. Sales\n   Documents: prices.pdf, offers.pdf");
    expect(p).toMatch(/\{"employee": <number>\}/);
    expect(p).toMatch(/Use 0 when the message is only a greeting/);
  });

  it("reads the AI's choice; anything else is 0 (the main employee answers)", () => {
    expect(choiceOf('{"employee": 2}', 3)).toBe(2);
    expect(choiceOf('{"employee": "1"}', 3)).toBe(1);
    for (const bad of ['{"employee": 0}', '{"employee": 4}', '{"employee": 1.5}', '{"employee": -1}', "{}", "Sales", ""]) {
      expect(choiceOf(bad, 3)).toBe(0);
    }
  });
});
