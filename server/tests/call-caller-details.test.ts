import { describe, it, expect, vi, beforeEach } from "vitest";

const queries: Array<{ sql: string; params: unknown[] }> = [];
let respond: (sql: string) => { rowCount?: number; rows?: any[] } = () => ({ rowCount: 0, rows: [] });
vi.mock("../db", () => ({ db: {}, pool: {} }));
vi.mock("../utils/utc-query", () => ({
  utcQuery: vi.fn(async (_pool: unknown, sql: string, params: unknown[]) => {
    queries.push({ sql, params });
    return { rowCount: 0, rows: [], ...respond(sql) };
  }),
}));
const addIdentity = vi.fn(async () => ({}));
class GlobalContactError extends Error {}
vi.mock("../services/global-contacts", () => ({ addIdentity, GlobalContactError }));

const { parseCallerDetails, saveCallerDetails } = await import("../call-wrapup/caller-details");

describe("parseCallerDetails", () => {
  it("reads the caller's name and email from the wrap-up answer", () => {
    const raw = 'Here you go: {"outcome":"interested","caller":{"firstName":" Abdul ","lastName":"Rahman","email":"Abdul@Example.com "}}';
    expect(parseCallerDetails(raw)).toEqual({ firstName: "Abdul", lastName: "Rahman", email: "abdul@example.com" });
  });

  it("drops anything that is not a name or an email, and copes with no details at all", () => {
    expect(parseCallerDetails('{"caller":{"firstName":"I want 2 appointments!","lastName":null,"email":"not-an-email"}}'))
      .toEqual({ firstName: null, lastName: null, email: null });
    expect(parseCallerDetails('{"outcome":"interested"}')).toEqual({ firstName: null, lastName: null, email: null });
    expect(parseCallerDetails("no json here")).toEqual({ firstName: null, lastName: null, email: null });
  });

  it("accepts names in any script", () => {
    expect(parseCallerDetails('{"caller":{"firstName":"عبد","lastName":"O\'Neil-Smith"}}')).toMatchObject({ firstName: "عبد", lastName: "O'Neil-Smith" });
  });
});

describe("saveCallerDetails", () => {
  beforeEach(() => {
    queries.length = 0;
    addIdentity.mockClear();
    respond = () => ({ rowCount: 0, rows: [] });
  });

  it("names the contact and lead and adds the email where they have none", async () => {
    respond = (sql) => (sql.startsWith("SELECT primary_email") ? { rows: [{ primary_email: null }] } : { rowCount: 1 });

    const added = await saveCallerDetails("u1", "c1", "l1", { firstName: "Abdul", lastName: "Rahman", email: "a@example.com" });

    expect(added).toEqual(["name", "email"]);
    expect(addIdentity).toHaveBeenCalledWith("u1", "c1", { type: "email", value: "a@example.com" }, "call");
    // Only empty fields are written: every UPDATE is guarded on the field being empty.
    const updates = queries.filter((q) => q.sql.startsWith("UPDATE"));
    expect(updates).toHaveLength(3);
    expect(updates[0].sql).toMatch(/coalesce\(first_name, ''\) = '' AND coalesce\(display_name, ''\) = ''/);
    expect(updates[2].sql).toMatch(/coalesce\(email, ''\) = ''/);
  });

  it("changes nothing that is already known", async () => {
    respond = (sql) => (sql.startsWith("SELECT primary_email") ? { rows: [{ primary_email: "known@example.com" }] } : { rowCount: 0 });

    expect(await saveCallerDetails("u1", "c1", "l1", { firstName: "Abdul", lastName: null, email: "a@example.com" })).toEqual([]);
    expect(addIdentity).not.toHaveBeenCalled();
  });

  it("leaves an email that belongs to another contact alone", async () => {
    respond = (sql) => (sql.startsWith("SELECT primary_email") ? { rows: [{ primary_email: null }] } : { rowCount: 0 });
    addIdentity.mockRejectedValueOnce(new GlobalContactError("taken"));

    expect(await saveCallerDetails("u1", "c1", null, { firstName: null, lastName: null, email: "a@example.com" })).toEqual([]);
  });

  it("does nothing without details or without a contact / lead", async () => {
    expect(await saveCallerDetails("u1", "c1", "l1", { firstName: null, lastName: null, email: null })).toEqual([]);
    expect(await saveCallerDetails("u1", null, null, { firstName: "Abdul", lastName: null, email: "a@example.com" })).toEqual([]);
    expect(queries).toHaveLength(0);
  });
});
