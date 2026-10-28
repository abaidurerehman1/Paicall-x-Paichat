/** Client-side plan catalog (mirrors server/src/plans.js defaults). */
export const PAID_PLAN_ORDER = ["starter", "pro", "business"] as const;

/** Order used by pricing tables, Free first. */
export const PLAN_ORDER = ["free", ...PAID_PLAN_ORDER] as const;

export type PlanKey = (typeof PLAN_ORDER)[number] | "none";

/**
 * `embed` is the Free/paid boundary: a Free chatbot works in the dashboard,
 * but publishing it to a website (public link + widget) needs a paid plan.
 * `api` gates /api/v1/chat. Every paid plan grants both capabilities; the plans
 * differ only in chatbot and message allowances. Keep this in step with
 * PLAN_FEATURES, which is the copy customers actually read.
 */
export const PLAN_LIMITS: Record<
  PlanKey,
  {
    name: string;
    chatbots: number;
    messagesPerMonth: number;
    priceUsd: number;
    embed: boolean;
    api: boolean;
  }
> = {
  // "none" is the legacy key for "no subscription", which is now the Free tier.
  none: { name: "Free", chatbots: 1, messagesPerMonth: 500, priceUsd: 0, embed: false, api: false },
  free: { name: "Free", chatbots: 1, messagesPerMonth: 500, priceUsd: 0, embed: false, api: false },
  starter: { name: "Starter", chatbots: 1, messagesPerMonth: 2000, priceUsd: 5, embed: true, api: true },
  pro: { name: "Pro", chatbots: 5, messagesPerMonth: 15000, priceUsd: 49, embed: true, api: true },
  business: { name: "Business", chatbots: 25, messagesPerMonth: 100000, priceUsd: 99, embed: true, api: true },
};

/**
 * One-line positioning per plan. Kept here rather than as a ternary in the
 * pricing UI: a chain keyed on "starter"/"pro" silently gave Free the Business
 * copy the moment "free" joined PLAN_ORDER.
 */
export const PLAN_DESCRIPTIONS: Record<Exclude<PlanKey, "none">, string> = {
  free: "Build and test your first chatbot",
  starter: "One chatbot, live on your site",
  pro: "For growing businesses",
  business: "For teams that need more capacity",
};

export const PLAN_FEATURES: Record<Exclude<PlanKey, "none">, string[]> = {
  free: [
    "1 chatbot",
    "500 messages/mo",
    "Document training & RAG",
    "Test it in your dashboard",
  ],
  starter: [
    "1 chatbot",
    "2,000 messages/mo",
    "Document training & RAG",
    "Publish to your website (embed widget)",
    "API access",
    "Email support",
  ],
  pro: [
    "5 chatbots",
    "15,000 messages/mo",
    "Document training & RAG",
    "Public embed & voice",
    "API access",
    "Priority support",
  ],
  business: [
    "25 chatbots",
    "100,000 messages/mo",
    "Document training & RAG",
    "Public embed & voice",
    "API access",
    "Priority support",
    "Lead capture & analytics",
  ],
};
