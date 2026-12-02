import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../db", () => ({ db: {}, pool: {} }));
vi.mock("../inbound/funnel", () => ({ getFunnelSettings: vi.fn() }));
vi.mock("../storage/crm-storage", () => ({ DEFAULT_STAGES: [{ name: "Appointment Booked", stage: "appointment" }, { name: "New Lead", stage: "new" }] }));

const { applyBookingToLead, splitName } = await import("../appointments/lead-sync");

const DEFAULT_PIPELINE = "pipe-default";
const SALES_STAGES = [{ id: "st-new", name: "New Lead" }, { id: "st-appt", name: "Appointment Booked" }];

/** A fake database: the person's lead (or none), pipelines and their stages; records every write. */
function fakeDb(opts: { lead?: { id: string; stage: string; pipeline_id: string | null } | null; stages?: Record<string, Array<{ id: string; name: string }>> }) {
  const writes: Array<{ sql: string; params: unknown[] }> = [];
  const stages = opts.stages ?? { [DEFAULT_PIPELINE]: SALES_STAGES };
  const db = {
    // Plain (text, params), or the { text, values } form the app's utcQuery helper passes.
    query: vi.fn(async (q: string | { text: string; values?: unknown[] }, p: unknown[] = []) => {
      const sql = typeof q === "string" ? q : q.text;
      const params = typeof q === "string" ? p : q.values ?? [];
      if (sql.startsWith("SELECT id, stage, pipeline_id FROM leads")) return { rows: opts.lead ? [opts.lead] : [], rowCount: opts.lead ? 1 : 0 };
      if (sql.startsWith("SELECT id FROM pipelines")) return { rows: [{ id: DEFAULT_PIPELINE }], rowCount: 1 };
      if (sql.startsWith("SELECT id, name FROM lead_stages")) return { rows: stages[params[0] as string] ?? [], rowCount: 0 };
      if (sql.startsWith("INSERT INTO leads")) {
        writes.push({ sql, params });
        return { rows: [{ id: "lead-new", stage: "new", pipeline_id: null }], rowCount: 1 };
      }
      if (/^(UPDATE leads|INSERT INTO lead_activities)/.test(sql.trim())) writes.push({ sql, params });
      return { rows: [], rowCount: 1 };
    }),
  };
  return { db, writes };
}

const booking = (over: Record<string, unknown> = {}) => ({
  id: "appt-1", user_id: "u1", global_contact_id: "gc-1", contact_name: "Abdul Rahman", contact_phone: "+923021732153", contact_email: null,
  status: "scheduled", appointment_date: "2026-12-02", appointment_time: "14:00:00", service_name: "Consultation", ...over,
});
const WON = ["won", "customer"];

describe("booking → lead", () => {
  beforeEach(() => vi.clearAllMocks());

  it("moves the person's lead to the appointment stage of its pipeline and notes it on the timeline", async () => {
    const { db, writes } = fakeDb({ lead: { id: "lead-1", stage: "new", pipeline_id: DEFAULT_PIPELINE } });

    expect(await applyBookingToLead(db, booking(), WON)).toBe("moved");

    const update = writes.find((w) => w.sql.trim().startsWith("UPDATE leads"))!;
    expect(update.sql).toMatch(/has_appointment = true, stage = \$3, stage_id = \$4/);
    expect(update.params).toEqual(["lead-1", "u1", "appointment", "st-appt", DEFAULT_PIPELINE]);
    const activity = writes.find((w) => w.sql.startsWith("INSERT INTO lead_activities"))!;
    expect(activity.params.slice(1, 4)).toEqual(["lead-1", "Appointment booked", "Consultation · 2026-12-02 14:00"]);
  });

  it("creates a lead for a person who has none, so the booking shows on the board", async () => {
    const { db, writes } = fakeDb({ lead: null });

    expect(await applyBookingToLead(db, booking(), WON)).toBe("created");

    const insert = writes.find((w) => w.sql.startsWith("INSERT INTO leads"))!;
    expect(insert.sql).toMatch(/'booking', 'Appointment booking'/);
    expect(insert.params).toEqual(["u1", "Abdul", "Rahman", "+923021732153", null, "gc-1"]);
    expect(writes.find((w) => w.sql.trim().startsWith("UPDATE leads"))!.params).toEqual(["lead-new", "u1", "appointment", "st-appt", DEFAULT_PIPELINE]);
  });

  it("keeps a won lead where it is and only marks the appointment", async () => {
    const { db, writes } = fakeDb({ lead: { id: "lead-1", stage: "won", pipeline_id: DEFAULT_PIPELINE } });

    expect(await applyBookingToLead(db, booking(), WON)).toBe("flagged");
    expect(writes.find((w) => w.sql.trim().startsWith("UPDATE leads"))!.sql).not.toMatch(/stage =/);
  });

  it("keeps a lead put in a custom pipeline without an appointment stage", async () => {
    const { db, writes } = fakeDb({ lead: { id: "lead-1", stage: "viewing", pipeline_id: "pipe-owners" }, stages: { "pipe-owners": [{ id: "st-v", name: "Viewing" }] } });

    expect(await applyBookingToLead(db, booking(), WON)).toBe("flagged");
    expect(writes.find((w) => w.sql.trim().startsWith("UPDATE leads"))!.sql).not.toMatch(/stage =/);
  });

  it("places a default-pipeline lead by its stage key when the board's stages are not set up yet", async () => {
    const { db, writes } = fakeDb({ lead: { id: "lead-1", stage: "new", pipeline_id: null }, stages: {} });

    expect(await applyBookingToLead(db, booking(), WON)).toBe("moved");
    expect(writes.find((w) => w.sql.trim().startsWith("UPDATE leads"))!.params).toEqual(["lead-1", "u1", "appointment", null, DEFAULT_PIPELINE]);
  });

  it("leaves cancelled bookings and bookings without a person alone", async () => {
    const { db, writes } = fakeDb({ lead: { id: "lead-1", stage: "new", pipeline_id: DEFAULT_PIPELINE } });

    expect(await applyBookingToLead(db, booking({ status: "cancelled" }), WON)).toBe("skipped");
    expect(await applyBookingToLead(db, booking({ global_contact_id: null }), WON)).toBe("skipped");
    expect(writes).toHaveLength(0);
  });

  it("splits a name into first and last", () => {
    expect(splitName("Abdul Rahman Khan")).toEqual({ first: "Abdul", last: "Rahman Khan" });
    expect(splitName("Sara")).toEqual({ first: "Sara", last: null });
    expect(splitName(null)).toEqual({ first: null, last: null });
  });
});
