/**
 * INB-13: inbound funnel analytics — the dimensions a report can be split by, the account's won / lost stages,
 * and the standard lost reasons. Pure; unit-tested in server/tests/inbound-funnel.test.ts.
 */

export const FUNNEL_DIMENSIONS = ["source", "channel", "rep", "agent"] as const;
export type FunnelDimension = (typeof FUNNEL_DIMENSIONS)[number];
export const FUNNEL_DIMENSION_LABEL: Record<FunnelDimension, string> = {
  source: "Lead source", channel: "First response channel", rep: "Salesperson", agent: "AI agent",
};

/** Why a lead was lost. `no_response` is set by the INB-09 follow-ups; the others by staff. */
export const LOST_REASONS = ["no_response", "not_interested", "price", "timing", "competitor", "not_qualified", "unreachable", "other"] as const;
export const LOST_REASON_LABEL: Record<string, string> = {
  no_response: "No response", not_interested: "Not interested", price: "Price", timing: "Timing", competitor: "Chose a competitor",
  not_qualified: "Not qualified", unreachable: "Wrong / unreachable contact", other: "Other", not_recorded: "Not recorded",
};
export const lostReasonLabel = (r: string | null | undefined) => (r ? LOST_REASON_LABEL[r] ?? r.replace(/_/g, " ") : LOST_REASON_LABEL.not_recorded);

export interface FunnelSettings {
  /** Lead stages (keys, e.g. "won") that count as converted. */
  wonStages: string[];
  /** Lead stages that count as lost. */
  lostStages: string[];
}

export const DEFAULT_FUNNEL_SETTINGS: FunnelSettings = {
  wonStages: ["won", "converted", "closed_won", "customer"],
  lostStages: ["lost", "not_interested", "no_answer", "spam", "closed_lost"],
};

export class FunnelInputError extends Error {}

/** A stage name as the stage key leads store ("Closed Won" → "closed_won"). */
export const stageKey = (name: string) => name.trim().toLowerCase().replace(/\s+/g, "_");

export function normalizeFunnelSettings(raw: unknown, base: FunnelSettings = DEFAULT_FUNNEL_SETTINGS): FunnelSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const list = (v: unknown, cur: string[], what: string) => {
    if (v === undefined) return cur;
    if (!Array.isArray(v) || v.length > 50 || !v.every((x) => typeof x === "string" && x.trim() && x.length <= 80)) {
      throw new FunnelInputError(`${what}: a list of stages`);
    }
    return [...new Set(v.map((x) => stageKey(x as string)))];
  };
  const out = { wonStages: list(r.wonStages, base.wonStages, "Won stages"), lostStages: list(r.lostStages, base.lostStages, "Lost stages") };
  const both = out.wonStages.filter((s) => out.lostStages.includes(s));
  if (both.length) throw new FunnelInputError(`"${both[0]}" can't be both won and lost`);
  return out;
}

/** A staff-entered lost reason: a standard one, or a short custom one stored as a key. */
export function normalizeLostReason(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string") throw new FunnelInputError("Lost reason: text");
  const key = raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
  if (!key) throw new FunnelInputError("Lost reason: text");
  return key;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dayMs = 86_400_000;

/** A report's date range (local dates, inclusive), at most 366 days; the trend is daily up to 62 days, then weekly. */
export function parseRange(from: unknown, to: unknown): { from: string; to: string; days: number; bucket: "day" | "week" } {
  if (typeof from !== "string" || typeof to !== "string" || !DATE.test(from) || !DATE.test(to)) throw new FunnelInputError("Dates as YYYY-MM-DD");
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / dayMs) + 1;
  if (!Number.isFinite(days) || days < 1) throw new FunnelInputError("The end date is before the start date");
  if (days > 366) throw new FunnelInputError("A report covers at most 366 days");
  return { from, to, days, bucket: days <= 62 ? "day" : "week" };
}

export interface FunnelRow {
  key: string;
  label: string;
  leads: number;
  responded: number;
  medianResponseSeconds: number | null;
  p90ResponseSeconds: number | null;
  qualified: number;
  booked: number;
  won: number;
  lost: number;
}

/** Share as a whole percentage (null when there is nothing to divide by). */
export const rate = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);
