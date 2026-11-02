/**
 * Chat platform limits per plan.
 *
 * Chat allowances are columns on PaiCall's plans (chat_max_chatbots, chat_max_messages,
 * chat_embed_enabled, chat_api_enabled), editable in Admin → Plans. Pricing is PaiCall's:
 * Free (1 chatbot / 500 messages, dashboard only) and Pro $49 (5 / 15,000, website
 * widget, public link and chat API).
 *
 * Which plan applies is decided exactly like voice features: getUserPlanCapabilities
 * (active subscription, then users.plan_type with a valid expiry, then the Free plan).
 */
import { pool } from "../../db";
import { getUserPlanCapabilities } from "../../services/membership-service";

export type ChatLimits = {
  chatbots: number;
  messagesPerMonth: number;
  embed: boolean;
  api: boolean;
};

/** Used only if the plans table has no row for the plan (should not happen). */
const FALLBACK_LIMITS: ChatLimits = { chatbots: 1, messagesPerMonth: 500, embed: false, api: false };

export type ChatEntitlements = {
  plan: string;
  planName: string;
  subscribed: boolean;
  subscriptionEnd: string | null;
  limits: ChatLimits;
};

export function chatLimitsFromPlanRow(row: any): ChatLimits {
  if (!row) return { ...FALLBACK_LIMITS };
  return {
    chatbots: Number(row.chat_max_chatbots ?? FALLBACK_LIMITS.chatbots),
    messagesPerMonth: Number(row.chat_max_messages ?? FALLBACK_LIMITS.messagesPerMonth),
    embed: Boolean(row.chat_embed_enabled),
    api: Boolean(row.chat_api_enabled),
  };
}

/** The paid plan(s) named in upgrade messages, e.g. "Pro $49/month". */
async function upgradeHint(): Promise<string> {
  const { rows } = await pool.query(
    `SELECT display_name, monthly_price FROM plans
     WHERE is_active = true AND chat_embed_enabled = true AND monthly_price > 0
     ORDER BY monthly_price ASC LIMIT 1`,
  );
  const p = rows[0];
  return p ? `${p.display_name} $${Number(p.monthly_price).toLocaleString("en-US")}/month` : "a paid plan";
}

export async function resolveChatEntitlements(userId: string): Promise<ChatEntitlements> {
  const caps = await getUserPlanCapabilities(userId);
  let planName = caps.planName || "free";

  // Local testing only: DEV_FALLBACK_PLAN=pro grants that plan's chat limits without paying.
  const devPlan = process.env.NODE_ENV !== "production" ? (process.env.DEV_FALLBACK_PLAN || "").trim().toLowerCase() : "";
  if (planName === "free" && devPlan) planName = devPlan;

  const { rows: planRows } = await pool.query(`SELECT * FROM plans WHERE name = $1 LIMIT 1`, [planName]);
  const planRow = planRows[0];

  const { rows: subRows } = await pool.query(
    `SELECT current_period_end FROM user_subscriptions
     WHERE user_id = $1 AND status IN ('active', 'trialing', 'past_due')
     ORDER BY created_at DESC LIMIT 1`,
    [userId],
  );

  return {
    plan: planName,
    planName: planRow?.display_name || caps.planDisplayName || "Free",
    subscribed: planName !== "free" && Number(planRow?.monthly_price ?? 0) > 0,
    subscriptionEnd: subRows[0]?.current_period_end ? new Date(subRows[0].current_period_end).toISOString() : null,
    limits: chatLimitsFromPlanRow(planRow),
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
        ? `Your ${ent.planName} plan allows ${limit} chatbot${limit === 1 ? "" : "s"}. Contact us if you need more.`
        : `The free plan includes ${limit} chatbot${limit === 1 ? "" : "s"}. Upgrade to ${await upgradeHint()} on Billing to create more.`,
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
      `API access requires ${await upgradeHint()}. Upgrade on the Billing page to use /api/v1/chat.`,
      402,
      "api_requires_plan",
    );
  }
  if (opts.requiresEmbed && !ent.limits.embed) {
    throw httpError(
      `This chatbot is not published yet. The website widget and public link require ${await upgradeHint()}.`,
      402,
      "embed_requires_plan",
    );
  }
  if (limit <= 0) {
    throw httpError(
      `This chatbot is paused until the owner activates ${await upgradeHint()}.`,
      402,
      "subscription_required",
    );
  }
  if (limit >= 999999999) return ent;

  const used = await monthlyMessagesUsed(ownerId);
  if (used >= limit) {
    throw httpError(
      ent.subscribed
        ? `Monthly message limit reached (${limit.toLocaleString()}). Contact us if you need more.`
        : `Free plan monthly message limit reached (${limit.toLocaleString()}). Upgrade to ${await upgradeHint()} on Billing to continue.`,
      429,
      "message_limit",
    );
  }
  return { ...ent, messagesUsed: used };
}

/** Chat messages counted against the plan this calendar month (UTC), as the quota checks them. */
export async function monthlyMessagesUsed(userId: string): Promise<number> {
  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(messages_used), 0)::int AS used
     FROM chat_usage WHERE user_id = $1 AND date >= $2::date`,
    [userId, monthStart.toISOString().slice(0, 10)],
  );
  return rows[0].used;
}

/** The chat side of the account's one plan, for the Billing page. */
export async function chatUsageSummary(userId: string) {
  const [ent, messagesUsed, bots] = await Promise.all([
    resolveChatEntitlements(userId),
    monthlyMessagesUsed(userId),
    pool.query(`SELECT COUNT(*)::int AS c FROM chat_chatbots WHERE user_id = $1`, [userId]),
  ]);
  return {
    plan: ent.plan,
    planName: ent.planName,
    limits: ent.limits,
    messagesUsed,
    chatbots: bots.rows[0].c as number,
  };
}
