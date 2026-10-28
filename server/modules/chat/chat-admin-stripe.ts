/**
 * Admin Stripe overview shown on the chat admin page (ported from PaiChat).
 * Reads the platform's Stripe account (STRIPE_SECRET_KEY); read-only.
 */

const EMPTY = {
  totalCustomers: 0,
  activeSubscriptions: 0,
  canceledSubscriptions: 0,
  pastDueSubscriptions: 0,
  mrr: 0,
  totalRevenue: 0,
  availableBalance: 0,
  pendingBalance: 0,
  chargesByStatus: {} as Record<string, number>,
  subsByPlan: {} as Record<string, number>,
  revenueByMonth: [] as unknown[],
  recentTransactions: [] as unknown[],
  currency: "usd",
  stripe_configured: false,
};

export async function fetchAdminStripeAnalytics() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return { ...EMPTY };

  const headers = { Authorization: `Bearer ${key}` };
  const get = (path: string) => fetch(`https://api.stripe.com/v1/${path}`, { headers }).then((r) => r.json() as Promise<any>);
  const [customers, active, canceled, pastDue, balance, charges] = await Promise.all([
    get("customers?limit=100"),
    get("subscriptions?status=active&limit=100&expand[]=data.items.data.price.product"),
    get("subscriptions?status=canceled&limit=100"),
    get("subscriptions?status=past_due&limit=100"),
    get("balance"),
    get("charges?limit=20"),
  ]);

  let mrr = 0;
  const subsByPlan: Record<string, number> = {};
  for (const sub of active.data || []) {
    const item = sub.items?.data?.[0];
    const amount = (item?.price?.unit_amount || 0) / 100;
    if (item?.price?.recurring?.interval === "year") mrr += amount / 12;
    else mrr += amount;
    const product = item?.price?.product;
    const label = (typeof product === "object" && product?.name) || (typeof product === "string" ? product : "unknown");
    subsByPlan[label] = (subsByPlan[label] || 0) + 1;
  }

  const chargesByStatus: Record<string, number> = {};
  let totalRevenue = 0;
  for (const c of charges.data || []) {
    chargesByStatus[c.status] = (chargesByStatus[c.status] || 0) + 1;
    if (c.paid) totalRevenue += (c.amount || 0) / 100;
  }

  return {
    totalCustomers: customers.data?.length || 0,
    activeSubscriptions: active.data?.length || 0,
    canceledSubscriptions: canceled.data?.length || 0,
    pastDueSubscriptions: pastDue.data?.length || 0,
    mrr,
    totalRevenue,
    availableBalance: (balance.available?.[0]?.amount || 0) / 100,
    pendingBalance: (balance.pending?.[0]?.amount || 0) / 100,
    chargesByStatus,
    subsByPlan,
    revenueByMonth: [],
    recentTransactions: (charges.data || []).map((c: any) => ({
      id: c.id,
      amount: (c.amount || 0) / 100,
      currency: c.currency,
      status: c.status,
      created: c.created,
      description: c.description,
    })),
    currency: balance.available?.[0]?.currency || "usd",
    stripe_configured: true,
  };
}
