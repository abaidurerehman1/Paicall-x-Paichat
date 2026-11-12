/**
 * IND-06: usage metering and plan allowances. Every billable action records usage of one kind; each plan gives a
 * monthly allowance per kind and a rule for going over it:
 *   block    stop the action (the customer sees "limit reached" and an upgrade link)
 *   overage  allow it and charge credits per unit over the allowance (blocked when the credits run out)
 *   prompt   allow it, and ask the owner to upgrade (a notification, and a banner in Billing)
 * Pure; unit-tested in server/tests/ind01-02-06-agt08.test.ts.
 */

export const USAGE_KINDS = ["sms_segment", "whatsapp_message", "email", "prospect_lookup", "ai_tokens", "call_minutes", "property_managed"] as const;
export type UsageKind = (typeof USAGE_KINDS)[number];

export interface UsageKindInfo { label: string; unit: string; per: number; aggregate: "sum" | "max"; note: string }

/** `per`: how many units one overage price covers (AI tokens are priced per 1,000). `max`: the month's peak counts (properties). */
export const USAGE_KIND_INFO: Record<UsageKind, UsageKindInfo> = {
  sms_segment: { label: "SMS", unit: "segments", per: 1, aggregate: "sum", note: "Each 160-character part (70 with emoji / Arabic) of an SMS sent" },
  whatsapp_message: { label: "WhatsApp", unit: "billable messages", per: 1, aggregate: "sum", note: "Messages Meta charges for (templates outside the free window)" },
  email: { label: "Email", unit: "emails", per: 1, aggregate: "sum", note: "Campaign, automation and outreach emails sent" },
  prospect_lookup: { label: "Prospect data", unit: "lookups", per: 1, aggregate: "sum", note: "Calls to prospecting data sources (searches, enrichment, web research)" },
  ai_tokens: { label: "AI", unit: "tokens", per: 1000, aggregate: "sum", note: "AI model tokens used by assistants, chatbots, copy and analysis" },
  call_minutes: { label: "Calls", unit: "minutes", per: 1, aggregate: "sum", note: "AI call minutes (also paid from credits per minute)" },
  property_managed: { label: "Properties managed", unit: "properties", per: 1, aggregate: "max", note: "Holiday-home properties under management this month (Holiday-home Ops add-on)" },
};

export const LIMIT_RULES = ["block", "overage", "prompt"] as const;
export type LimitRule = (typeof LIMIT_RULES)[number];
export const LIMIT_RULE_LABEL: Record<LimitRule, string> = { block: "Stop at the limit", overage: "Allow and charge credits", prompt: "Allow and ask to upgrade" };

export interface UsageLimit { included: number | null; rule: LimitRule; overageCredits: number }
export type UsageLimits = Partial<Record<UsageKind, UsageLimit>>;

/** Unlimited, no charge: what a plan without settings for a kind gets (nothing changes for existing plans). */
export const UNLIMITED: UsageLimit = { included: null, rule: "prompt", overageCredits: 0 };

export class UsageInputError extends Error {}

export function normalizeUsageLimits(raw: unknown): UsageLimits {
  const r = raw && typeof raw === "object" ? (raw as Record<string, any>) : {};
  const out: UsageLimits = {};
  for (const k of USAGE_KINDS) {
    const v = r[k];
    if (!v || typeof v !== "object") continue;
    const included = v.included === null || v.included === "" || v.included === undefined ? null : Number(v.included);
    if (included !== null && (!Number.isFinite(included) || included < 0)) throw new UsageInputError(`${USAGE_KIND_INFO[k].label}: the allowance is a number of ${USAGE_KIND_INFO[k].unit} (empty = unlimited)`);
    const rule = (LIMIT_RULES as readonly string[]).includes(v.rule) ? v.rule as LimitRule : "block";
    const overageCredits = Math.max(0, Number(v.overageCredits) || 0);
    if (rule === "overage" && overageCredits <= 0) throw new UsageInputError(`${USAGE_KIND_INFO[k].label}: set the credits charged per ${USAGE_KIND_INFO[k].per === 1 ? USAGE_KIND_INFO[k].unit.replace(/s$/, "") : `${USAGE_KIND_INFO[k].per.toLocaleString("en-US")} ${USAGE_KIND_INFO[k].unit}`} over the allowance`);
    out[k] = { included: included === null ? null : Math.floor(included), rule, overageCredits };
  }
  return out;
}

export const limitFor = (limits: UsageLimits, kind: UsageKind): UsageLimit => limits[kind] ?? UNLIMITED;

export type UsageDecision =
  | { allowed: true; overageUnits: number; credits: number; prompt: boolean }
  | { allowed: false; reason: "limit" | "credits"; message: string };

/**
 * What happens to an action of `quantity` units when `used` were already used this month. Overage is charged only
 * for the units past the allowance, in whole credits (rounded up), priced per `per` units.
 */
export function decide(kind: UsageKind, limit: UsageLimit, used: number, quantity: number, balance: number): UsageDecision {
  if (limit.included === null) return { allowed: true, overageUnits: 0, credits: 0, prompt: false };
  const info = USAGE_KIND_INFO[kind];
  // Sum kinds add the quantity; peak kinds (properties) count the new total, and only an increase over the month's peak.
  const after = info.aggregate === "max" ? Math.max(used, quantity) : used + quantity;
  const overBefore = Math.max(0, used - limit.included);
  const overAfter = Math.max(0, after - limit.included);
  const units = overAfter - overBefore;
  if (units <= 0) return { allowed: true, overageUnits: 0, credits: 0, prompt: false };
  const name = `${info.label} (${limit.included.toLocaleString("en-US")} ${info.unit} a month)`;
  if (limit.rule === "block") return { allowed: false, reason: "limit", message: `Your plan's ${name} is used up. Upgrade your plan to continue.` };
  if (limit.rule === "prompt") return { allowed: true, overageUnits: units, credits: 0, prompt: true };
  const credits = Math.ceil((units / info.per) * limit.overageCredits - 1e-9);
  if (credits > balance) return { allowed: false, reason: "credits", message: `Your plan's ${name} is used up and your credits don't cover the extra ${units.toLocaleString("en-US")} ${info.unit}. Buy credits or upgrade.` };
  return { allowed: true, overageUnits: units, credits, prompt: false };
}

/** The first day of the month (UTC) for usage periods. */
export const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
