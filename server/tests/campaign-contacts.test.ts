import { describe, it, expect, vi, beforeEach } from "vitest";

/** A fake pg client: answers SELECTs from `callStatuses` / `contactExists` and records every statement. */
const db = { contactExists: true, callStatuses: [] as string[], queries: [] as string[] };
const client = {
  query: vi.fn(async (sql: string) => {
    db.queries.push(sql.replace(/\s+/g, " ").trim());
    if (sql.startsWith("SELECT id FROM contacts")) return { rows: db.contactExists ? [{ id: "c1" }] : [] };
    if (sql.startsWith("SELECT status FROM calls")) return { rows: db.callStatuses.map((status) => ({ status })) };
    return { rows: [] };
  }),
  release: vi.fn(),
};

vi.mock("../db", () => ({ db: {}, pool: { connect: async () => client } }));
vi.mock("../storage", () => ({
  storage: {
    getUser: async () => ({ id: "u1", planType: "free" }),
    getPlanByName: async () => ({ maxContactsPerCampaign: 100, displayName: "Free" }),
  },
}));
const created: any[] = [];
vi.mock("../services/contact-upload-service", () => ({
  contactUploadService: {
    validateContactsAgainstPlanLimit: vi.fn(),
    createContactsForCampaign: vi.fn(async (_id: string, rows: any[]) => { created.push(...rows); return rows; }),
  },
}));
vi.mock("../calling/settings", () => ({ getCallingRules: async () => ({ platformDnc: false }) }));
vi.mock("../calling/dnc", () => ({ dncKeysAmong: async () => new Set(["923009999999"]) }));
vi.mock("../calling/compliance", () => ({ phoneMatchKey: (p: string) => p.replace(/\D/g, "") }));
vi.mock("../calling/consent", () => ({ applyImportedCompliance: async () => ({ updated: 0, invalid: [] }) }));

const { typedContact, addContactsToCampaign, removeContactFromCampaign, CampaignContactError } = await import("../services/campaign-contacts");

const campaign = (status = "paused") => ({ id: "camp1", userId: "u1", status, totalContacts: 3 }) as any;
const refusal = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (err) => err);
  expect(e).toBeInstanceOf(CampaignContactError);
  return e as InstanceType<typeof CampaignContactError>;
};

beforeEach(() => {
  db.contactExists = true;
  db.callStatuses = [];
  db.queries = [];
  created.length = 0;
});

describe("a contact typed in on the campaign page", () => {
  it("keeps the name, email and the number with its country code", () => {
    const c = typedContact("camp1", { firstName: " Ali ", lastName: "Khan", phone: "+92 316 069-8655", email: "ali@example.com" });
    expect(c).toMatchObject({ campaignId: "camp1", firstName: "Ali", lastName: "Khan", phone: "+923160698655", email: "ali@example.com", status: "pending" });
  });

  it("refuses a missing number, an Excel-broken one, one without a country code and a bad email", () => {
    expect(() => typedContact("camp1", {})).toThrow(/Enter a phone number/);
    expect(() => typedContact("camp1", { phone: "9.23161E+11" })).toThrow(/full phone number/);
    expect(() => typedContact("camp1", { phone: "12" })).toThrow(/country code/);
    expect(() => typedContact("camp1", { phone: "+923160698655", email: "not-an-email" })).toThrow(/valid email/);
  });

  it("goes through the do-not-call check like an uploaded one", async () => {
    const r = await addContactsToCampaign(campaign(), [typedContact("camp1", { phone: "+923009999999" })]);
    expect(r).toMatchObject({ count: 0, removedDnc: 1 });
    const ok = await addContactsToCampaign(campaign(), [typedContact("camp1", { phone: "+923160698655" })]);
    expect(ok).toMatchObject({ count: 1, removedDnc: 0 });
  });
});

describe("removing a contact from a campaign", () => {
  it("removes it with its unfinished call rows and lowers the campaign's count, in one transaction", async () => {
    db.callStatuses = ["failed"];
    await removeContactFromCampaign(campaign(), "c1");
    expect(db.queries[0]).toBe("BEGIN");
    expect(db.queries.some((q) => q.startsWith("UPDATE sip_calls SET contact_id = NULL"))).toBe(true);
    expect(db.queries.some((q) => q.startsWith("DELETE FROM calls"))).toBe(true);
    expect(db.queries.some((q) => q.startsWith("DELETE FROM contacts"))).toBe(true);
    expect(db.queries.some((q) => q.startsWith("UPDATE campaigns SET total_contacts"))).toBe(true);
    expect(db.queries.at(-1)).toBe("COMMIT");
  });

  it("is refused while the campaign is dialling", async () => {
    for (const status of ["running", "in_progress", "queued"]) {
      expect((await refusal(removeContactFromCampaign(campaign(status), "c1"))).status).toBe(409);
    }
    expect(db.queries).toEqual([]);
  });

  it("keeps a contact that was already called, or is on a call now, and rolls back", async () => {
    db.callStatuses = ["completed"];
    expect((await refusal(removeContactFromCampaign(campaign(), "c1"))).message).toMatch(/already called/);
    db.callStatuses = ["ringing"];
    expect((await refusal(removeContactFromCampaign(campaign(), "c1"))).message).toMatch(/on a call right now/);
    expect(db.queries.filter((q) => q.startsWith("DELETE"))).toEqual([]);
    expect(db.queries.filter((q) => q === "ROLLBACK")).toHaveLength(2);
  });

  it("answers 404 for a contact that isn't in this campaign", async () => {
    db.contactExists = false;
    expect((await refusal(removeContactFromCampaign(campaign(), "other"))).status).toBe(404);
  });
});
