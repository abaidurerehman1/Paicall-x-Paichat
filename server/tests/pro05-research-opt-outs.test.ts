import { beforeEach, describe, expect, it, vi } from "vitest";

// PRO-05 / PRO-01: web research never reads an opted-out site, and opted-out facts are never kept, not even for review.
const { db, run } = vi.hoisted(() => {
  const db = { handle: (_sql: string, _values: any[]): any => ({ rows: [], rowCount: 0 }), queries: [] as Array<{ sql: string; values: any[] }> };
  const run = async (cfg: any) => {
    db.queries.push({ sql: cfg.text, values: cfg.values ?? [] });
    return db.handle(cfg.text, cfg.values ?? []);
  };
  return { db, run };
});
vi.mock("../db", () => ({
  db: {},
  pool: { query: vi.fn(run), connect: vi.fn(async () => ({ query: vi.fn(run), release: vi.fn() })) },
}));
vi.mock("../prospecting/policy", async (orig) => ({
  ...(await orig<typeof import("../prospecting/policy")>()),
  assertSourceUse: vi.fn(async () => ({ key: "company_websites", name: "Company websites", fieldRetention: {} })),
  blockedDomains: vi.fn(async () => new Map()),
}));
vi.mock("../prospecting/metering", () => ({
  Meter: class { beforeCall = vi.fn(async () => {}); flush = vi.fn(async () => {}); added = vi.fn(); },
}));
vi.mock("../usage/context", () => ({ withUsageUser: (_u: string, fn: () => Promise<unknown>) => fn() }));

import { createResearchJob, executeResearchJob } from "../prospecting/research";
import { suppress } from "../prospecting/suppression";
import { identifiersOfField, matchHashesOf } from "../prospecting/identity";

const OPTED_OUT = "paisol-optout.test";
const P1 = "11111111-1111-1111-1111-111111111111";
const P2 = "22222222-2222-2222-2222-222222222222";
const JOB = "33333333-3333-3333-3333-333333333333";
const optOutHashes = new Set(matchHashesOf(identifiersOfField("website", OPTED_OUT)));

/** A fake database: opt-outs for OPTED_OUT, two prospects (one on the opted-out site), and the job's own rows. */
function fakeDb(extra: (sql: string, values: any[]) => any = () => undefined) {
  db.queries = [];
  db.handle = (sql, values) => {
    const hit = extra(sql, values);
    if (hit) return hit;
    if (sql.includes("FROM prospect_suppressions WHERE value_hash")) {
      return { rows: (values[1] as string[]).some((h) => optOutHashes.has(h)) ? [{ kind: "domain", hint: OPTED_OUT, user_id: "u" }] : [] };
    }
    if (sql.includes("SELECT id, fields FROM prospects")) {
      return { rows: [{ id: P1, fields: { website: OPTED_OUT } }, { id: P2, fields: { website: "hotel-ok.test" } }] };
    }
    if (sql.includes("INSERT INTO prospect_research_jobs")) return { rows: [{ id: JOB }] };
    if (sql.includes("SELECT j.*")) return { rows: [{ id: JOB, search_id: null, targets: JSON.parse(db.queries.find((q) => q.sql.includes("INSERT INTO prospect_research_jobs"))!.values[2]), min_confidence: 80, status: "queued", progress: {}, created_at: new Date() }] };
    return { rows: [], rowCount: 0 };
  };
}

describe("starting web research", () => {
  beforeEach(() => fakeDb());

  it("an opted-out website typed in is refused before anything is read", async () => {
    await expect(createResearchJob("u", { domains: [`https://${OPTED_OUT}/`] }))
      .rejects.toMatchObject({ status: 409, code: "suppressed", message: `${OPTED_OUT} opted out of prospecting: it can't be researched` });
    expect(db.queries.some((q) => q.sql.includes("INSERT INTO prospect_research_jobs"))).toBe(false);
  });

  it("a prospect on an opted-out website is left out; the others are researched", async () => {
    const job = await createResearchJob("u", { prospectIds: [P1, P2] });
    expect(job.targets).toEqual([{ domain: "hotel-ok.test", prospectId: P2 }]);
  });

  it("when every website opted out there is nothing to research", async () => {
    fakeDb((sql) => (sql.includes("SELECT id, fields FROM prospects") ? { rows: [{ id: P1, fields: { website: OPTED_OUT } }] } : undefined));
    await expect(createResearchJob("u", { prospectIds: [P1] })).rejects.toMatchObject({ code: "no_sites" });
  });
});

describe("running web research", () => {
  it("a site that opted out after the job started is skipped without reading a page, and nothing waits for review", async () => {
    fakeDb((sql) => (sql.includes("SELECT status FROM prospect_research_jobs") ? { rows: [{ status: "running" }] } : undefined));
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    await executeResearchJob({ id: JOB, user_id: "u", search_id: null, min_confidence: 80, progress: {}, targets: [{ domain: OPTED_OUT, prospectId: null }] });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(db.queries.some((q) => q.sql.includes("INSERT INTO prospect_research_findings"))).toBe(false);
    const done = db.queries.find((q) => q.sql.includes("SET status = $2, progress = $3"))!;
    expect(done.values[1]).toBe("completed");
    expect(JSON.parse(done.values[2])).toMatchObject({ done: 1, pages: 0, found: 0, skipped: [{ url: OPTED_OUT, reason: `${OPTED_OUT} opted out of prospecting` }] });
    fetchSpy.mockRestore();
  });
});

describe("opting out", () => {
  it("removes the facts waiting for review from that site, or with that email or phone; others stay", async () => {
    let deleted: string[] = [];
    fakeDb((sql, values) => {
      if (sql.includes("INSERT INTO prospect_suppressions")) return { rowCount: 2 };
      if (sql.includes("SELECT id, domain, field, value FROM prospect_research_findings")) {
        return { rows: [
          { id: "f-site", domain: OPTED_OUT, field: "phone", value: "+923225600005" },
          { id: "f-phone", domain: "other.test", field: "phone", value: "+44 20 7946 0000" },
          { id: "f-keep", domain: "other.test", field: "email", value: "info@other.test" },
        ] };
      }
      if (sql.includes("DELETE FROM prospect_research_findings")) { deleted = values[0]; return { rowCount: deleted.length }; }
      return undefined;
    });
    await suppress("u", [{ kind: "domain", value: OPTED_OUT }, { kind: "phone", value: "+442079460000" }], { source: "manual" });
    expect(deleted.sort()).toEqual(["f-phone", "f-site"]);
  });
});
