import { describe, it, expect, vi, beforeEach } from "vitest";

// ── Fakes: the database (suppressions, consent) and the email provider ───────────────
const db = {
  suppressions: [] as { match_key: string; channel: string; scope: string; reason: string }[],
  consent: new Map<string, string>(), // match_key → status
  settings: { requireOptIn: { email: false, sms: false, whatsapp: false }, doubleOptInEmail: false } as any,
};
const sent: { to: string; headers?: Record<string, string>; html: string }[] = [];

vi.mock("../db", () => ({
  pool: {
    query: vi.fn(async (config: any) => {
      const text: string = typeof config === "string" ? config : config.text;
      const values: any[] = typeof config === "string" ? [] : config.values ?? [];
      if (text.includes("FROM messaging_suppressions")) {
        const keys: string[] = values[1];
        return { rows: db.suppressions.filter((s) => keys.includes(s.match_key) && (s.channel === values[2] || s.channel === "all")) };
      }
      if (text.includes("FROM global_contact_identities i JOIN global_contacts")) {
        const keys: string[] = values[1];
        return { rows: keys.filter((k) => db.consent.has(k)).map((k) => ({ match_key: k, status: db.consent.get(k) })) };
      }
      if (text.includes("SELECT messaging_consent FROM workspaces")) return { rows: [{ messaging_consent: db.settings }] };
      if (text.includes("AS name FROM users")) return { rows: [{ name: "Sunset Hotel" }] };
      if (text.includes("INSERT INTO bulk_email_messages")) return { rows: [{ id: `msg-${values[4]}` }] };
      return { rows: [] };
    }),
  },
}));
vi.mock("../bulk-email/domains", async (orig) => ({
  ...(await orig<typeof import("../bulk-email/domains")>()),
  sendingDomainFor: vi.fn(async () => ({ id: "d1", domain: "mail.sunset.test", fromLocalPart: "hello", fromName: "Sunset", maxPerMinute: 60, verifiedAt: new Date() })),
  takeDomainQuota: vi.fn(async () => ({ ok: true })),
}));
vi.mock("../bulk-email/provider", async (orig) => ({
  ...(await orig<typeof import("../bulk-email/provider")>()),
  bulkProvider: () => ({ name: "fake", send: async (e: any) => { sent.push(e); return { id: `p-${sent.length}` }; } }),
}));

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-links";
// Vitest sets BASE_URL="/" (Vite); links need the app's real address.
process.env.APP_DOMAIN = "app.example.test";
delete process.env.BASE_URL;

import { normalizeAddress, matchKeyOf, signLinkToken, verifyLinkToken, STOP_WORDS, START_WORDS } from "../messaging-compliance/addresses";
import { precheckRecipients } from "../messaging-compliance/precheck";
import { sendBroadcast, withUnsubscribe } from "../bulk-email/send";
import { verifySvixSignature } from "../bulk-email/provider";
import { buildRecords, checkRecord, warmupState, normalizeSendingDomain } from "../bulk-email/domains";
import crypto from "crypto";

beforeEach(() => {
  db.suppressions = [];
  db.consent = new Map();
  db.settings = { requireOptIn: { email: false, sms: false, whatsapp: false }, doubleOptInEmail: false };
  sent.length = 0;
});

describe("addresses and link tokens (CMP-02)", () => {
  it("normalises per channel and matches across formats", () => {
    expect(normalizeAddress("email", " Jane@Acme.COM ")).toBe("jane@acme.com");
    expect(normalizeAddress("email", "nope")).toBeNull();
    expect(normalizeAddress("sms", "whatsapp:+1 (212) 555-0101")).toBe("+12125550101");
    expect(matchKeyOf("+12125550101")).toBe(matchKeyOf("+1 212 555 0101".replace(/\D/g, "")));
    expect(matchKeyOf("+12125550101")).toBe("2125550101");
  });

  it("signs links that can't be forged or reused after expiry", () => {
    const t = signLinkToken({ k: "unsub", u: "u1", c: "email", a: "jane@acme.com" });
    expect(verifyLinkToken(t)).toMatchObject({ k: "unsub", u: "u1", c: "email", a: "jane@acme.com" });
    const [body] = t.split(".");
    const forged = `${Buffer.from(JSON.stringify({ k: "unsub", u: "u2", c: "email", a: "x@y.z" })).toString("base64url")}.${t.split(".")[1]}`;
    expect(verifyLinkToken(forged)).toBeNull();
    expect(verifyLinkToken(`${body}.AAAA`)).toBeNull();
    const expired = signLinkToken({ k: "confirm", u: "u1", c: "email", a: "a@b.co", x: Math.floor(Date.now() / 1000) - 1 });
    expect(verifyLinkToken(expired)).toBeNull();
  });

  it("STOP / START keywords; a plain yes doesn't resubscribe", () => {
    for (const w of ["STOP", "stop.", "Unsubscribe", "STOPALL", "cancel", "quit"]) expect(STOP_WORDS.test(w)).toBe(true);
    expect(STOP_WORDS.test("please stop by tomorrow")).toBe(false);
    expect(START_WORDS.test("START")).toBe(true);
    expect(START_WORDS.test("yes")).toBe(false);
  });
});

describe("pre-send check (CMP-02)", () => {
  it("unsubscribe stops marketing on that channel only; STOP / bounce stop everything", async () => {
    db.suppressions = [
      { match_key: "unsub@acme.com", channel: "email", scope: "marketing", reason: "unsubscribe" },
      { match_key: "bounce@acme.com", channel: "email", scope: "all", reason: "hard_bounce" },
    ];
    const m = await precheckRecipients("u1", "email", ["unsub@acme.com", "bounce@acme.com", "ok@acme.com"], "marketing");
    expect(m.map((r) => r.allowed)).toEqual([false, false, true]);
    const t = await precheckRecipients("u1", "email", ["unsub@acme.com", "bounce@acme.com"], "transactional");
    expect(t.map((r) => r.allowed)).toEqual([true, false]);
  });

  it("a global suppression covers every channel", async () => {
    db.suppressions = [{ match_key: "2125550101", channel: "all", scope: "all", reason: "manual" }];
    expect((await precheckRecipients("u1", "sms", ["+1 212 555 0101"], "marketing"))[0].allowed).toBe(false);
    expect((await precheckRecipients("u1", "whatsapp", ["12125550101"], "transactional"))[0].allowed).toBe(false);
  });

  it("opt-outs block marketing; required opt-in blocks contacts without consent", async () => {
    db.consent.set("denied@acme.com", "denied");
    db.consent.set("granted@acme.com", "granted");
    expect((await precheckRecipients("u1", "email", ["denied@acme.com"], "marketing"))[0]).toMatchObject({ allowed: false, reason: "opted_out" });
    db.settings.requireOptIn.email = true;
    const r = await precheckRecipients("u1", "email", ["granted@acme.com", "unknown@acme.com"], "marketing");
    expect(r.map((x) => x.allowed)).toEqual([true, false]);
    expect(r[1]).toMatchObject({ reason: "no_consent" });
  });

  it("invalid addresses are refused", async () => {
    expect((await precheckRecipients("u1", "email", ["not-an-email"], "marketing"))[0]).toMatchObject({ allowed: false, reason: "invalid_address" });
  });
});

describe("campaign sending (CMP-01 / CMP-02)", () => {
  it("a campaign never sends to suppressed or opted-out contacts", async () => {
    db.suppressions = [
      { match_key: "unsub@acme.com", channel: "email", scope: "marketing", reason: "unsubscribe" },
      { match_key: "complaint@acme.com", channel: "email", scope: "all", reason: "complaint" },
      { match_key: "global@acme.com", channel: "all", scope: "all", reason: "manual" },
    ];
    db.consent.set("optout@acme.com", "denied");
    const r = await sendBroadcast("u1", {
      subject: "Spring offer", html: "<p>Hi</p>", text: "Hi",
      recipients: ["a@acme.com", "UNSUB@acme.com", "complaint@acme.com", "global@acme.com", "optout@acme.com", "b@acme.com", "a@acme.com"],
    });
    expect(sent.map((s) => s.to)).toEqual(["a@acme.com", "b@acme.com"]);
    expect(r.sent).toBe(2);
    expect(r.blocked.map((b) => b.to).sort()).toEqual(["UNSUB@acme.com", "complaint@acme.com", "global@acme.com", "optout@acme.com"].sort());
  });

  it("every marketing email carries one-click unsubscribe (RFC 8058) and a footer link", async () => {
    await sendBroadcast("u1", { subject: "x", html: "<html><body><p>Hi</p></body></html>", recipients: ["a@acme.com"] });
    const e = sent[0];
    expect(e.headers?.["List-Unsubscribe"]).toMatch(/^<https?:\/\/.+\/u\/[\w-]+\.[\w-]+>$/);
    expect(e.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(e.html).toMatch(/Unsubscribe or manage your email preferences<\/a><\/div><\/body>/);
    const token = /\/u\/([\w.-]+)>/.exec(e.headers!["List-Unsubscribe"])![1];
    expect(verifyLinkToken(token)).toMatchObject({ k: "unsub", u: "u1", c: "email", a: "a@acme.com" });
  });

  it("footer without a body tag is appended; the text part gets the link too", () => {
    const out = withUnsubscribe({ html: "<p>Hi</p>", text: "Hi" }, "https://app.test/u/t", "Sunset");
    expect(out.html.endsWith("</div>")).toBe(true);
    expect(out.text).toContain("Unsubscribe: https://app.test/u/t");
  });
});

describe("domain setup (CMP-01)", () => {
  it("accepts real domains only", () => {
    expect(normalizeSendingDomain("https://www.Mail.Sunset.co.uk/")).toBe("mail.sunset.co.uk");
    expect(normalizeSendingDomain("localhost")).toBeNull();
    expect(normalizeSendingDomain("bad_domain.com")).toBeNull();
  });

  it("adds DMARC and the tracking CNAME to the provider's records, fully qualified", () => {
    const recs = buildRecords("mail.sunset.test", [
      { purpose: "mx", type: "MX", name: "send", value: "feedback-smtp.us-east-1.amazonses.com", priority: 10 },
      { purpose: "spf", type: "TXT", name: "send", value: "\"v=spf1 include:amazonses.com ~all\"" },
      { purpose: "dkim", type: "TXT", name: "resend._domainkey", value: "p=MIGfMA0" },
    ], "links");
    expect(recs.map((r) => `${r.purpose}:${r.type}:${r.name}`)).toEqual([
      "mx:MX:send.mail.sunset.test", "spf:TXT:send.mail.sunset.test", "dkim:TXT:resend._domainkey.mail.sunset.test",
      "dmarc:TXT:_dmarc.mail.sunset.test", "tracking:CNAME:links.mail.sunset.test",
    ]);
    expect(recs.find((r) => r.purpose === "tracking")?.required).toBe(false);
  });

  it("checks each record in DNS", async () => {
    const dnsr = {
      txt: async (n: string) => ({ "send.d.test": ["v=spf1 include:amazonses.com ~all"], "resend._domainkey.d.test": ["p=MIGf", "MA0"].length ? ["p=MIGfMA0"] : [], "_dmarc.d.test": ["v=DMARC1; p=quarantine"] } as Record<string, string[]>)[n] ?? (() => { throw new Error("ENODATA"); })(),
      mx: async () => [{ exchange: "feedback-smtp.us-east-1.amazonses.com.", priority: 10 }],
      cname: async () => ["other.host"],
    };
    const base = { required: true, status: "pending" as const };
    expect((await checkRecord({ ...base, purpose: "spf", type: "TXT", name: "send.d.test", value: "\"v=spf1 include:amazonses.com ~all\"" }, dnsr)).status).toBe("ok");
    expect((await checkRecord({ ...base, purpose: "dkim", type: "TXT", name: "resend._domainkey.d.test", value: "p=MIGfMA0" }, dnsr)).status).toBe("ok");
    expect((await checkRecord({ ...base, purpose: "dmarc", type: "TXT", name: "_dmarc.d.test", value: "v=DMARC1; p=none" }, dnsr)).status).toBe("ok");
    expect((await checkRecord({ ...base, purpose: "mx", type: "MX", name: "send.d.test", value: "feedback-smtp.us-east-1.amazonses.com" }, dnsr)).status).toBe("ok");
    expect((await checkRecord({ ...base, purpose: "tracking", type: "CNAME", name: "links.d.test", value: "app.test" }, dnsr)).status).toBe("mismatch");
    expect((await checkRecord({ ...base, purpose: "dkim", type: "TXT", name: "missing.d.test", value: "p=x" }, dnsr)).status).toBe("missing");
  });

  it("warm-up raises the daily cap over two weeks, then lifts it", () => {
    const now = new Date("2026-11-10T12:00:00Z");
    expect(warmupState(null, now)).toEqual({ day: 0, dailyCap: 0, finished: false });
    expect(warmupState(new Date("2026-11-10T08:00:00Z"), now)).toMatchObject({ day: 1, dailyCap: 50 });
    expect(warmupState(new Date("2026-11-07T08:00:00Z"), now)).toMatchObject({ day: 4, dailyCap: 400 });
    expect(warmupState(new Date("2026-10-01T08:00:00Z"), now)).toMatchObject({ dailyCap: null, finished: true });
  });

  it("verifies Svix-signed webhooks and rejects tampering or old timestamps", () => {
    const secret = `whsec_${Buffer.from("super-secret-key-123").toString("base64")}`;
    const body = Buffer.from(JSON.stringify({ type: "email.bounced", data: { email_id: "e1" } }));
    const ts = Math.floor(Date.now() / 1000).toString();
    const sig = crypto.createHmac("sha256", Buffer.from("super-secret-key-123")).update(`msg_1.${ts}.${body.toString()}`).digest("base64");
    const headers = { "svix-id": "msg_1", "svix-timestamp": ts, "svix-signature": `v1,${sig}` };
    expect(verifySvixSignature(secret, body, headers)).toBe(true);
    expect(verifySvixSignature(secret, Buffer.from(body.toString().replace("e1", "e2")), headers)).toBe(false);
    expect(verifySvixSignature(secret, body, { ...headers, "svix-timestamp": String(Number(ts) - 3600) })).toBe(false);
  });
});
