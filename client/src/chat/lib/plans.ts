/**
 * Client-side plan catalog for the chat pages.
 *
 * The platform has PaiCall's plans: Free and Pro ($49/month). Chat allowances live on
 * those plans (Admin → Plans); the server sends the live values through
 * /api/chat-platform/subscription and /plans, and these are the defaults shown before
 * that loads and on the public pricing page.
 *
 * `embed` is the Free/paid boundary: a Free chatbot works in the dashboard, but
 * publishing it to a website (public link + widget) needs Pro. `api` gates /api/v1/chat.
 */
export const PAID_PLAN_ORDER = ["pro"] as const;

/** Order used by pricing tables, Free first. */
export const PLAN_ORDER = ["free", ...PAID_PLAN_ORDER] as const;

export type PlanKey = (typeof PLAN_ORDER)[number] | "none";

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
  // "none" is the legacy key for "no subscription", which is the Free tier.
  none: { name: "Free", chatbots: 1, messagesPerMonth: 500, priceUsd: 0, embed: false, api: false },
  free: { name: "Free", chatbots: 1, messagesPerMonth: 500, priceUsd: 0, embed: false, api: false },
  pro: { name: "Pro", chatbots: 5, messagesPerMonth: 15000, priceUsd: 49, embed: true, api: true },
};

export const PLAN_DESCRIPTIONS: Record<Exclude<PlanKey, "none">, string> = {
  free: "Build and test your first chatbot",
  pro: "Chatbots on your website, plus AI voice calling",
};

export const PLAN_FEATURES: Record<Exclude<PlanKey, "none">, string[]> = {
  free: [
    "1 chatbot",
    "500 messages/mo",
    "Document training & RAG",
    "Test it in your dashboard",
  ],
  pro: [
    "5 chatbots",
    "15,000 messages/mo",
    "Document training & RAG",
    "Publish to your website (embed widget & public link)",
    "Chat API access",
    "Everything in the voice Pro plan",
  ],
};

/** Price shown in upgrade prompts. */
export const PRO_PRICE_LABEL = `$${PLAN_LIMITS.pro.priceUsd}/month`;
