import { EventEmitter } from "events";
import type { Page } from "playwright-core";
import { describe, expect, it, vi } from "vitest";
import { parseAirbnbData } from "../integrations/providers/airbnb-data";
import { readEmbeddedData, readPage } from "../integrations/providers/airbnb-site";

const gid = (s: string) => Buffer.from(s).toString("base64");

/** An inbox answer as Airbnb's API gives it: one thread with one guest message. */
const inboxAnswer = (threadId: string, body: string, ms: number) => ({
  data: { node: { __typename: "Viewer", id: gid("Viewer:9001"), messagingInbox: { inboxItems: { edges: [
    { node: { __typename: "MessageThread", id: gid(`MessageThread:${threadId}`),
      participants: { edges: [{ node: { __typename: "MessageThreadParticipant", accountId: "777", displayName: "Guest Gabe" } }] },
      messages: { edges: [{ node: {
        __typename: "Message", id: gid(`Message:${threadId}-1`), uuid: `${threadId}-1`, createdAtMs: String(ms),
        account: { __typename: "MessageThreadParticipant", accountId: "777", accountType: "user" },
        hydratedContent: { content: { body } },
      } }] } } },
  ] } } } },
});

/** The same answer built into the page, the way Airbnb embeds it: niobeClientData, a list of [query key, answer]. */
const embedded = (answer: unknown) => JSON.stringify({ niobeClientData: [["ViaductInboxData:{\"limit\":10}", answer]] });

/** A page whose embedded-data blocks are `blocks`; the selector it was asked for is recorded. */
function pageWithBlocks(blocks: string[], url = "https://www.airbnb.ae/hosting/messages") {
  const events = new EventEmitter();
  const asked: string[] = [];
  const page = {
    url: () => url,
    on: (name: string, fn: (...a: unknown[]) => void) => events.on(name, fn),
    off: (name: string, fn: (...a: unknown[]) => void) => events.off(name, fn),
    isClosed: () => false,
    waitForTimeout: vi.fn(async () => {}),
    goto: vi.fn(async () => ({ status: () => 200 })),
    locator: vi.fn((selector: string) => { asked.push(selector); return { allTextContents: vi.fn(async () => blocks) }; }),
  };
  return { page: page as unknown as Page, asked };
}

describe("Airbnb's data built into the page", () => {
  it("reads Airbnb's own data blocks and skips one that isn't JSON", async () => {
    const { page, asked } = pageWithBlocks([embedded(inboxAnswer("555", "Is there parking?", 1_700_000_100_000)), "not json {"]);
    const bodies = await readEmbeddedData(page);
    expect(bodies).toHaveLength(1);
    expect(asked[0]).toBe('script[id^="data-deferred-state"][type="application/json"]');
  });

  it("gives the same conversations and messages as the API's answer", async () => {
    const answer = inboxAnswer("555", "Is there parking?", 1_700_000_100_000);
    const { page } = pageWithBlocks([embedded(answer)]);
    const fromPage = parseAirbnbData(await readEmbeddedData(page));
    const fromApi = parseAirbnbData([answer]);
    expect(fromPage.threads.map((t) => t.id)).toEqual(["555"]);
    expect(fromPage.threads).toEqual(fromApi.threads);
    expect(fromPage.messages.map((m) => m.body)).toEqual(["Is there parking?"]);
    expect(fromPage.me).toBe("9001");
  });

  it("is part of what a page read returns: an inbox built into the page is no longer seen as empty", async () => {
    const { page } = pageWithBlocks([embedded(inboxAnswer("555", "hi", 1_700_000_100_000))]);
    const read = await readPage(page, "/hosting/messages");
    expect(read.reached).toBe(true);
    expect(parseAirbnbData(read.bodies).threads.map((t) => t.id)).toEqual(["555"]);
  });

  it("is left out when Airbnb sent the page elsewhere", async () => {
    const { page } = pageWithBlocks([embedded(inboxAnswer("555", "hi", 1_700_000_100_000))], "https://www.airbnb.ae/login");
    const read = await readPage(page, "/hosting/messages");
    expect(read).toEqual({ reached: false, bodies: [] });
  });

  it("returns nothing when the page has no blocks or can't be read", async () => {
    expect(await readEmbeddedData(pageWithBlocks([]).page)).toEqual([]);
    const broken = { locator: () => ({ allTextContents: async () => { throw new Error("Target closed"); } }) } as unknown as Page;
    expect(await readEmbeddedData(broken)).toEqual([]);
  });
});
