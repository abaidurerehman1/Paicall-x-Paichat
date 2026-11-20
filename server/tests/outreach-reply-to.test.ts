import { beforeEach, describe, expect, it, vi } from "vitest";

// Replies to outreach email go to the workspace's connected mailbox (Reply-To), which the Inbox reads, so they reach
// the conversation and the campaign's reply handling (CMP-05 / PRO-07) instead of the unread sender address.
const h = vi.hoisted(() => ({
  mailboxes: [] as Array<{ address: string }>,
  domain: true as boolean,
  sendBulkEmail: null as any,
  sendEmail: null as any,
}));
vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: h.mailboxes })) } }));
vi.mock("../messaging-compliance/precheck", () => ({ precheckRecipient: vi.fn(async (_u: string, _c: string, to: string) => ({ allowed: true, address: to })) }));
vi.mock("../messaging-limits/service", () => ({ takeMessagingQuota: vi.fn(async () => ({ ok: true })) }));
vi.mock("../bulk-email/domains", () => ({ sendingDomainFor: vi.fn(async () => (h.domain ? { id: "d1" } : null)) }));
vi.mock("../bulk-email/send", () => ({
  sendBulkEmail: (...a: any[]) => h.sendBulkEmail(...a),
  unsubscribeUrl: () => "https://x.test/u",
  withUnsubscribe: (b: any) => b,
}));
vi.mock("../services/email-service", () => ({ emailService: { sendEmail: (...a: any[]) => h.sendEmail(...a) } }));
vi.mock("../services/conversations", () => ({ recordMessage: vi.fn(async () => ({})) }));
vi.mock("../mcp/internal-api-client", () => ({ callInternalApi: vi.fn() }));
vi.mock("../calling/compliance", () => ({ checkDial: vi.fn() }));

import { pool } from "../db";
import { replyToAddress, sendEmailTo } from "../outreach/channels";

const email = { to: "owner@hotel.test", subject: "Hello", html: "<p>Hi</p>", text: "Hi", category: "marketing" as const, reference: "automation:r1", providerRef: "p1", metadata: {} as any };

describe("Reply-To on outreach email", () => {
  beforeEach(() => {
    h.sendBulkEmail = vi.fn(async () => ({ status: "sent", providerMessageId: "m1" }));
    h.sendEmail = vi.fn(async () => ({ success: true, messageId: "m2" }));
    vi.mocked(pool.query).mockClear();
  });

  it("from the sending domain: replies go to the connected mailbox", async () => {
    h.mailboxes = [{ address: "team@gmail.test" }]; h.domain = true;
    expect((await sendEmailTo("u1", email)).status).toBe("sent");
    expect(h.sendBulkEmail).toHaveBeenCalledWith("u1", expect.objectContaining({ to: "owner@hotel.test", replyTo: "team@gmail.test" }));
  });

  it("from the platform sender (no domain yet): the same Reply-To", async () => {
    h.mailboxes = [{ address: "team@gmail.test" }]; h.domain = false;
    expect((await sendEmailTo("u1", email)).status).toBe("sent");
    expect(h.sendEmail).toHaveBeenCalledWith("owner@hotel.test", "Hello", "<p>Hi</p>", undefined, expect.objectContaining({ replyTo: "team@gmail.test" }));
  });

  it("no mailbox connected: no Reply-To (replies go to the sender address, as before)", async () => {
    h.mailboxes = []; h.domain = true;
    await sendEmailTo("u1", email);
    expect(h.sendBulkEmail.mock.calls[0][1].replyTo).toBeNull();
    h.domain = false;
    await sendEmailTo("u1", email);
    expect(h.sendEmail.mock.calls[0][4]).not.toHaveProperty("replyTo");
  });

  it("picks the workspace's own mailbox, a working one first, then the oldest", async () => {
    h.mailboxes = [{ address: "team@gmail.test" }];
    expect(await replyToAddress("u1")).toBe("team@gmail.test");
    const [sql, params] = vi.mocked(pool.query).mock.calls[0] as any[];
    expect(sql).toMatch(/FROM mailboxes WHERE user_id = \$1 ORDER BY \(last_error IS NULL\) DESC, created_at LIMIT 1/);
    expect(params).toEqual(["u1"]);
  });
});
