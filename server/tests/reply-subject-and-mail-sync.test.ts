import { describe, expect, it, vi } from "vitest";

// An answer to a prospect's email reply stays in the same thread ("Re: <their subject>", not "Re: your reply"),
// and mailboxes are checked every 20 seconds.
const h = vi.hoisted(() => ({ subject: null as string | null, params: [] as unknown[] }));
vi.mock("../db", () => ({
  db: {},
  pool: { query: vi.fn(async (cfg: any) => { h.params = cfg.values; return { rows: [{ subject: h.subject }] }; }) },
}));

import { answerSubject } from "../prospecting/replies";
import { gmailMailbox, imapMailbox, microsoftMailbox } from "../integrations/providers/mail-providers";

describe("the subject of an email answer to a prospect", () => {
  it("their own reply's subject, without stacking Re:", async () => {
    h.subject = "Re: Transform Your Hotel Operations";
    expect(await answerSubject("u1", "gc-1", "msg-1")).toBe("Re: Transform Your Hotel Operations");
    expect(h.params).toEqual(["u1", "gc-1", "msg-1"]);
  });

  it("our own email's subject gets Re: added", async () => {
    h.subject = "Transform Your Hotel Operations";
    expect(await answerSubject("u1", "gc-1", "msg-1")).toBe("Re: Transform Your Hotel Operations");
  });

  it("no subject anywhere: a neutral one", async () => {
    h.subject = null;
    expect(await answerSubject("u1", "gc-1", "msg-1")).toBe("Re: your message");
  });
});

describe("mailboxes", () => {
  it("are checked every 20 seconds", () => {
    for (const p of [gmailMailbox, microsoftMailbox, imapMailbox]) expect(p.syncIntervalSeconds).toBe(20);
  });
});
