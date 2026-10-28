/**
 * Chat platform limits per plan.
 *
 * Merged platform plans (agreed 2026-10-28): Free $0, Starter $5, Pro $49, Business $99.
 * Chat allowances are the PaiChat ones: Free 1 bot / 500 msgs, Starter 1 / 2,000,
 * Pro 5 / 15,000, Business 25 / 100,000. Free can build and test in the dashboard;
 * the public link, website widget and API need a paid plan.
 *
 * The plan comes from PaiCall's billing: the user's active subscription, otherwise
 * users.plan_type.
 */
import { pool } from "../../db";

export type ChatLimits = {
  chatbots: number;
  messagesPerMonth: number;
  embed: boolean;
  api: boolean;
};

export type ChatPlanKey = "free" | "starter" | "pro" | "business";

const envInt = (name: string, fallback: number) => Number(process.env[name] || fallback);

export const CHAT_PLAN_LIMITS: Record<ChatPlanKey, ChatLimits> = {
  free: { chatbots: envInt("FREE_CHATBOT_LIMIT", 1), messagesPerMonth: envInt("FREE_MESSAGE_LIMIT", 500), embed: false, api: false },
  starter: { chatbots: envInt("STARTER_CHATBOT_LIMIT", 1), messagesPerMonth: envInt("STARTER_MESSAGE_LIMIT", 2000), embed: true, api: true },
  pro: { chatbots: envInt("PRO_CHATBOT_LIMIT", 5), messagesPerMonth: envInt("PRO_MESSAGE_LIMIT", 15000), embed: true, api: true },
  business: { chatbots: envInt("BUSINESS_CHATBOT_LIMIT", 25), messagesPerMonth: envInt("BUSINESS_MESSAGE_LIMIT", 100000), embed: true, api: true },
};

export const CHAT_PLAN_NAMES: Record<ChatPlanKey, string> = {
  free: "Free",
  starter: "Starter",
  pro: "Pro",
  business: "Business",
};

const PAID_PLANS_TEXT = "Starter $5 / Pro $49 / Business $99";

function toChatPlan(name: string | null | undefined): ChatPlanKey {
  const key = String(name || "").trim().toLowerCase();
  return key in CHAT_PLAN_LIMITS ? (key as ChatPlanKey) : "free";
}

export type ChatEntitlements = {
  plan: ChatPlanKey;
  subscribed: boolean;
  subscriptionEnd: string | null;
  limits: ChatLimits;
};

export async function resolveChatEntitlements(userId: string): Promise<ChatEntitlements> {
  // Local testing only: DEV_FALLBACK_PLAN=starter|pro|business grants that plan without paying.
  const devPlan = process.env.NODE_ENV !== "production" ? toChatPlan(process.env.DEV_FALLBACK_PLAN) : "free";

  const { rows } = await pool.query(
    `SELECT u.plan_type, p.name AS sub_plan, s.current_period_end
     FROM users u
     LEFT JOIN LATERAL (
       SELECT plan_id, current_period_end FROM user_subscriptions
       WHERE user_id = u.id AND status IN ('active', 'trialing', 'past_due')
       ORDER BY created_at DESC LIMIT 1
     ) s ON true
     LEFT JOIN plans p ON p.id = s.plan_id
     WHERE u.id = $1`,
    [userId],
  );
  const row = rows[0];
  let plan = toChatPlan(row?.sub_plan || row?.plan_type);
  if (plan === "free" && devPlan !== "free") plan = devPlan;
  return {
    plan,
    subscribed: plan !== "free",
    subscriptionEnd: row?.current_period_end ? new Date(row.current_period_end).toISOString() : null,
    limits: { ...CHAT_PLAN_LIMITS[plan] },
  };
}

function httpError(message: string, status: number, code: string) {
  return Object.assign(new Error(message), { status, code });
}

export async function assertCanCreateChatbot(userId: string): Promise<ChatEntitlements> {
  const ent = await resolveChatEntitlements(userId);
  const limit = ent.limits.chatbots;
  const { rows } = await pool.query(`SELECT COUNT(*)::int AS c FROM chat_chatbots WHERE user_id = $1`, [userId]);
  if (rows[0].c >= limit) {
    // On the Free tier the first chatbot is the allowance, so the message has
    // to read as an upgrade prompt rather than a plan-limit warning.
    throw httpError(
      ent.subscribed
        ? `Your ${CHAT_PLAN_NAMES[ent.plan]} plan allows ${limit} chatbot${limit === 1 ? "" : "s"}. Upgrade on Billing to create more.`
        : `The free plan includes ${limit} chatbot${limit === 1 ? "" : "s"}. Upgrade on Billing to create more.`,
      403,
      "chatbot_limit",
    );
  }
  return ent;
}

/**
 * requiresEmbed: the message comes from the public link or website widget.
 * requiresApi:   the message comes from the external API (POST /api/v1/chat).
 */
export async function assertMessageQuota(ownerId: string, opts: { requiresEmbed?: boolean; requiresApi?: boolean } = {}) {
  const { rows: owners } = await pool.query(`SELECT id FROM users WHERE id = $1`, [ownerId]);
  if (!owners[0]) throw httpError("Owner not found", 404, "owner_not_found");
  const ent = await resolveChatEntitlements(ownerId);
  const limit = ent.limits.messagesPerMonth;

  if (opts.requiresApi && !ent.limits.api) {
    throw httpError(
      `API access requires a paid plan (${PAID_PLANS_TEXT}). Upgrade on the Billing page to use /api/v1/chat.`,
      402,
      "api_requires_plan",
    );
  }
  if (opts.requiresEmbed && !ent.limits.embed) {
    throw httpError(
      `This chatbot is not published yet. The website widget and public link require a paid plan (${PAID_PLANS_TEXT}).`,
      402,
      "embed_requires_plan",
    );
  }
  if (limit <= 0) {
    throw httpError(
      `This chatbot is paused until the owner activates a subscription (${PAID_PLANS_TEXT}).`,
      402,
      "subscription_required",
    );
  }
  if (limit >= 999999999) return ent;

  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(messages_used), 0)::int AS used
     FROM chat_usage WHERE user_id = $1 AND date >= $2::date`,
    [ownerId, monthStart.toISOString().slice(0, 10)],
  );
  const used = rows[0].used;
  if (used >= limit) {
    throw httpError(
      ent.subscribed
        ? `Monthly message limit reached (${limit.toLocaleString()}). Upgrade your plan on Billing to continue.`
        : `Free plan monthly message limit reached (${limit.toLocaleString()}). Upgrade on Billing to continue.`,
      429,
      "message_limit",
    );
  }
  return { ...ent, messagesUsed: used };
}
