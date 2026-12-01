import { describe, it, expect, vi, beforeEach } from "vitest";

const updatePlan = vi.fn(async () => {});
vi.mock("../storage", () => ({
  storage: {
    updatePlan,
    getGlobalSetting: vi.fn(async (key: string) => (key === "stripe_currency" ? { value: "USD" } : null)),
  },
}));
vi.mock("../db", () => ({ db: {}, pool: { query: vi.fn(async () => ({ rows: [] })) } }));

const { getOrCreatePlanPrice } = await import("../engines/payment/gateways/stripe/service");

const missing = () => Object.assign(new Error("No such resource"), { code: "resource_missing" });

/** Fake Stripe account holding the given prices / products. */
function fakeStripe(account: { prices?: Record<string, { active: boolean }>; products?: string[] }) {
  const created: { products: any[]; prices: any[] } = { products: [], prices: [] };
  const stripe = {
    prices: {
      retrieve: vi.fn(async (id: string) => {
        const p = account.prices?.[id];
        if (!p) throw missing();
        return { id, ...p };
      }),
      create: vi.fn(async (params: any) => {
        created.prices.push(params);
        return { id: `price_new_${created.prices.length}` };
      }),
    },
    products: {
      retrieve: vi.fn(async (id: string) => {
        if (!account.products?.includes(id)) throw missing();
        return { id, deleted: false };
      }),
      create: vi.fn(async (params: any) => {
        created.products.push(params);
        return { id: "prod_new" };
      }),
    },
  };
  return { stripe: stripe as any, created };
}

const plan = {
  id: "plan-pro",
  name: "pro",
  displayName: "Pro",
  description: "Pro plan",
  monthlyPrice: "49.00",
  yearlyPrice: "490.00",
  stripeProductId: "prod_live",
  stripeMonthlyPriceId: "price_live_month",
  stripeYearlyPriceId: "price_live_year",
};

describe("getOrCreatePlanPrice", () => {
  beforeEach(() => updatePlan.mockClear());

  it("uses the saved price when this Stripe account has it", async () => {
    const { stripe, created } = fakeStripe({ prices: { price_live_month: { active: true } }, products: ["prod_live"] });

    expect(await getOrCreatePlanPrice(stripe, plan, "monthly")).toBe("price_live_month");
    expect(created.prices).toHaveLength(0);
    expect(updatePlan).not.toHaveBeenCalled();
  });

  it("creates the product and price again when the account has neither (e.g. live ids with test keys) and saves them", async () => {
    const { stripe, created } = fakeStripe({});

    const priceId = await getOrCreatePlanPrice(stripe, plan, "yearly");

    expect(priceId).toBe("price_new_1");
    expect(created.products[0]).toMatchObject({ name: "Pro", metadata: { planId: "plan-pro" } });
    expect(created.prices[0]).toMatchObject({ product: "prod_new", unit_amount: 49000, currency: "usd", recurring: { interval: "year" } });
    expect(updatePlan).toHaveBeenCalledWith("plan-pro", { stripeProductId: "prod_new", stripeYearlyPriceId: "price_new_1" });
  });

  it("keeps an existing product and only replaces an archived price", async () => {
    const { stripe, created } = fakeStripe({ prices: { price_live_month: { active: false } }, products: ["prod_live"] });

    await getOrCreatePlanPrice(stripe, plan, "monthly");

    expect(created.products).toHaveLength(0);
    expect(created.prices[0]).toMatchObject({ product: "prod_live", unit_amount: 4900, recurring: { interval: "month" } });
    expect(updatePlan).toHaveBeenCalledWith("plan-pro", { stripeProductId: "prod_live", stripeMonthlyPriceId: "price_new_1" });
  });

  it("returns null for a free period and passes other Stripe errors on", async () => {
    const { stripe } = fakeStripe({});
    expect(await getOrCreatePlanPrice(stripe, { ...plan, yearlyPrice: null }, "yearly")).toBeNull();

    stripe.prices.retrieve.mockRejectedValueOnce(Object.assign(new Error("Invalid API key"), { code: "api_key_invalid" }));
    await expect(getOrCreatePlanPrice(stripe, plan, "monthly")).rejects.toThrow("Invalid API key");
  });
});
