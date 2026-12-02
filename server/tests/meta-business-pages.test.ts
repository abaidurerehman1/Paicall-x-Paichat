import { describe, it, expect, vi } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: {} }));

const { missingGrantedPageIds } = await import("../meta-leads/service");

describe("Facebook pages granted but not listed by me/accounts", () => {
  const scopes = [
    { scope: "pages_show_list", target_ids: ["111", "222"] },
    { scope: "pages_messaging", target_ids: ["111", "222"] },
    { scope: "leads_retrieval", target_ids: ["333"] },
  ];

  it("finds a business-managed page that me/accounts left out (it listed 0 pages)", () => {
    expect(missingGrantedPageIds(scopes, [])).toEqual(["111", "222"]);
  });

  it("adds nothing for pages already listed", () => {
    expect(missingGrantedPageIds(scopes, ["111", "222"])).toEqual([]);
    expect(missingGrantedPageIds(scopes, ["111"])).toEqual(["222"]);
  });

  it("only counts pages granted for listing, and copes with no granular scopes", () => {
    expect(missingGrantedPageIds([{ scope: "leads_retrieval", target_ids: ["333"] }], [])).toEqual([]);
    expect(missingGrantedPageIds(undefined, [])).toEqual([]);
    expect(missingGrantedPageIds([{ scope: "pages_show_list" }], [])).toEqual([]);
  });
});
