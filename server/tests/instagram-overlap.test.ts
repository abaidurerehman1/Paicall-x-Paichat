import { describe, it, expect, vi } from "vitest";

const query = vi.fn();
vi.mock("../db", () => ({ db: {}, pool: {} }));
vi.mock("../utils/utc-query", () => ({ utcQuery: (...a: unknown[]) => query(...a) }));

const { connectedTwiceWarnings, instagramConnectedTwice, FACEBOOK_PROVIDER, INSTAGRAM_PROVIDER } = await import("../instagram/overlap");

describe("Instagram connected through both Meta connections", () => {
  it("warns on both cards, naming the account and the other connection", () => {
    const w = connectedTwiceWarnings(["atlas.homes"]);

    expect(w[FACEBOOK_PROVIDER]).toBe('@atlas.homes is also connected through "Instagram only", so its messages could arrive twice. Keep one: disconnect it in one of the two.');
    expect(w[INSTAGRAM_PROVIDER]).toContain('through "Facebook & Instagram"');
  });

  it("shows an account without a username by its id, and nothing when no account is doubled", () => {
    expect(connectedTwiceWarnings(["17841400000000001"])[FACEBOOK_PROVIDER]).toMatch(/^17841400000000001 is also/);
    expect(connectedTwiceWarnings([])).toEqual({});
  });

  it("only counts live connections on both sides and matches by account id or username", async () => {
    query.mockResolvedValueOnce({ rows: [{ account: "atlas.homes" }] });

    expect(await instagramConnectedTwice("u1")).toEqual(["atlas.homes"]);
    const [, sql, params] = query.mock.calls[0];
    expect(params).toEqual(["u1"]);
    expect(sql).toMatch(/ic\.status <> 'disconnected'/);
    expect(sql).toMatch(/pc\.status <> 'disconnected'/);
    expect(sql).toMatch(/p\.ig_account_id = i\.ig_user_id OR \(p\.ig_username IS NOT NULL AND lower\(p\.ig_username\) = lower\(i\.username\)\)/);
  });
});
