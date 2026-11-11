/**
 * FIN-07: what a campaign cost, in the account's currency, and its cost per lead, appointment and deal. Pure;
 * unit-tested in server/tests/cal13-agt05-06-fin07.test.ts. Server: server/campaign-costs/service.ts.
 */

export interface CostSettings {
  /** Value of one credit in the account's currency (null = from the credit packs' prices). */
  creditPrice: number | null;
  /** Account currency per 1 USD, for SMS / WhatsApp rates (null = 1 when the account is in USD, else not set). */
  usdRate: number | null;
  /** Cost of one email in the account's currency. */
  emailCost: number;
}

export const DEFAULT_COST_SETTINGS: CostSettings = { creditPrice: null, usdRate: null, emailCost: 0 };

export class CostInputError extends Error {}

const num = (v: unknown, what: string, max: number): number => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) throw new CostInputError(`${what}: a number from 0 to ${max}`);
  return n;
};

export function normalizeCostSettings(raw: unknown, base: CostSettings = DEFAULT_COST_SETTINGS): CostSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const opt = (v: unknown, what: string, max: number) => (v === null || v === "" ? null : num(v, what, max));
  return {
    creditPrice: r.creditPrice === undefined ? base.creditPrice : opt(r.creditPrice, "Value of one credit", 1_000_000),
    usdRate: r.usdRate === undefined ? base.usdRate : opt(r.usdRate, "Exchange rate (per 1 USD)", 1_000_000),
    emailCost: r.emailCost === undefined ? base.emailCost : num(r.emailCost, "Cost of one email", 1_000),
  };
}

/** The median price of a credit across the active credit packs (USD per credit), or null. */
export function packCreditPrice(packs: Array<{ credits: number; price: number }>): number | null {
  const per = packs.filter((p) => p.credits > 0 && p.price > 0).map((p) => p.price / p.credits).sort((a, b) => a - b);
  if (!per.length) return null;
  const mid = Math.floor(per.length / 2);
  return per.length % 2 ? per[mid] : (per[mid - 1] + per[mid]) / 2;
}

/** The rates actually used: USD rate (1 for USD accounts) and the credit value in the account's currency. */
export function effectiveRates(s: CostSettings, currency: string, packUsdPerCredit: number | null) {
  const usdRate = s.usdRate ?? (currency.toUpperCase() === "USD" ? 1 : null);
  const creditPrice = s.creditPrice ?? (packUsdPerCredit !== null && usdRate !== null ? packUsdPerCredit * usdRate : null);
  return { usdRate, creditPrice };
}

export interface CostLine { key: "calls" | "sms" | "whatsapp" | "email" | "other"; label: string; units: number; unit: string; amount: number | null }

export interface CampaignCost {
  currency: string;
  lines: CostLine[];
  /** Null when a line can't be valued (missing exchange rate or credit value). */
  total: number | null;
  missing: string[];
  leads: number;
  appointments: number;
  deals: number;
  dealValue: number;
  perLead: number | null;
  perAppointment: number | null;
  perDeal: number | null;
  /** Won deal value ÷ cost (e.g. 3.2 = each unit spent brought 3.2 back). */
  returnOnCost: number | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const per = (total: number | null, n: number) => (total !== null && n > 0 ? round2(total / n) : null);

export function campaignCost(p: {
  currency: string; creditPrice: number | null; usdRate: number | null; emailCost: number;
  credits: number; sms: { count: number; usd: number }; whatsapp: { count: number; usd: number }; emails: number;
  other: { count: number; amount: number };
  leads: number; appointments: number; deals: number; dealValue: number;
}): CampaignCost {
  const missing: string[] = [];
  const usd = (v: number) => (p.usdRate === null ? null : round2(v * p.usdRate));
  if (p.credits > 0 && p.creditPrice === null) missing.push("the value of a credit");
  if ((p.sms.usd > 0 || p.whatsapp.usd > 0) && p.usdRate === null) missing.push(`the exchange rate (${p.currency} per 1 USD)`);
  const lines: CostLine[] = [
    { key: "calls", label: "Calls", units: p.credits, unit: "credits", amount: p.creditPrice === null ? (p.credits ? null : 0) : round2(p.credits * p.creditPrice) },
    { key: "sms", label: "SMS", units: p.sms.count, unit: "messages", amount: p.sms.usd ? usd(p.sms.usd) : 0 },
    { key: "whatsapp", label: "WhatsApp", units: p.whatsapp.count, unit: "messages", amount: p.whatsapp.usd ? usd(p.whatsapp.usd) : 0 },
    { key: "email", label: "Email", units: p.emails, unit: "emails", amount: round2(p.emails * p.emailCost) },
    { key: "other", label: "Other costs (Finance)", units: p.other.count, unit: "expenses", amount: round2(p.other.amount) },
  ];
  const total = lines.some((l) => l.amount === null) ? null : round2(lines.reduce((s, l) => s + (l.amount ?? 0), 0));
  return {
    currency: p.currency, lines, total, missing,
    leads: p.leads, appointments: p.appointments, deals: p.deals, dealValue: round2(p.dealValue),
    perLead: per(total, p.leads), perAppointment: per(total, p.appointments), perDeal: per(total, p.deals),
    returnOnCost: total !== null && total > 0 && p.dealValue > 0 ? Math.round((p.dealValue / total) * 10) / 10 : null,
  };
}
