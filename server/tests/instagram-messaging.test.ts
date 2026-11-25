import { beforeEach, describe, expect, it, vi } from "vitest";

// Instagram DMs: Meta's one-time setup worded for the app, and a reply Instagram refused for lack of message access.
const h = vi.hoisted(() => ({ queries: [] as Array<{ text: string; params: unknown[] }>, graphError: null as Error | null }));

vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn() } }));
vi.mock("../utils/utc-query", () => ({
  utcQuery: vi.fn(async (_pool: unknown, text: string, params: unknown[] = []) => {
    h.queries.push({ text, params });
    if (text.includes("FROM meta_lead_pages WHERE id")) return { rows: [{ id: "row-1", page_id: "pg-1", connection_id: "conn-1", access_token_enc: "x" }] };
    return { rows: [], rowCount: 1 };
  }),
}));
vi.mock("../meta-leads/service", () => ({
  graph: vi.fn(async () => { if (h.graphError) throw h.graphError; return { message_id: "m1" }; }),
  MetaTokenError: class extends Error {},
  pageToken: () => "page-token",
  syncPageSubscription: vi.fn(),
  tokenFailed: vi.fn(),
}));
vi.mock("../services/conversations", () => ({ recordMessage: vi.fn(async () => ({})) }));
vi.mock("../services/workspace", () => ({ getOrCreateWorkspace: vi.fn() }));
vi.mock("../conversations-ai/answer", () => ({ scheduleAnswer: vi.fn() }));

import { INSTAGRAM_MESSAGES_OFF, INSTAGRAM_SETUP_STEPS, isInstagramAccessError } from "@shared/instagram-messaging";
import { sendSocial } from "../social/service";

describe("Instagram setup steps", () => {
  it("professional account, linked to the page, messages allowed, then Check again", () => {
    expect(INSTAGRAM_SETUP_STEPS.map((s) => s.title)).toEqual([
      "Make it a professional account (Business or Creator)", "Link it to your Facebook Page",
      "Allow apps to read and answer its messages", "Come back here and press Check again",
    ]);
    expect(INSTAGRAM_SETUP_STEPS.every((s) => s.where.length > 10)).toBe(true);
  });

  it("knows a refused-access error from the 24-hour window", () => {
    for (const m of [
      "Facebook: (#200) The user has not enabled access to messages in Instagram's Connected Tools",
      "Facebook: (#230) Requires instagram_manage_messages permission", "Facebook: (#3) Application does not have the capability",
    ]) expect(isInstagramAccessError(m)).toBe(true);
    for (const m of ["Facebook: (#10) This message is sent outside of allowed window", "Facebook: 24 hour window", "Facebook: (#100) Invalid parameter"]) {
      expect(isInstagramAccessError(m)).toBe(false);
    }
  });
});

describe("a reply Instagram refused", () => {
  beforeEach(() => { h.queries = []; h.graphError = null; });
  const send = (platform: "instagram" | "messenger") => sendSocial("u1", { pageRowId: "row-1" }, platform, "igsid-1", "Hello", { senderType: "ai" });

  it("on Instagram: says how to allow messages, and shows it on the page (Settings → Messaging)", async () => {
    h.graphError = new Error("Facebook: (#200) The user has not enabled access to messages");
    await expect(send("instagram")).rejects.toMatchObject({ status: 409, message: INSTAGRAM_MESSAGES_OFF });
    expect(h.queries.find((q) => q.text.includes("SET last_error"))?.params).toEqual(["row-1", INSTAGRAM_MESSAGES_OFF]);
  });

  it("the 24-hour window stays its own message; Messenger errors don't mention Instagram", async () => {
    h.graphError = new Error("Facebook: (#10) This message is sent outside of allowed window");
    await expect(send("instagram")).rejects.toThrow(/only allows replies within 24 hours/);
    h.graphError = new Error("Facebook: (#200) Permissions error");
    await expect(send("messenger")).rejects.toMatchObject({ status: 502 });
    expect(h.queries.some((q) => q.text.includes("SET last_error"))).toBe(false);
  });
});
