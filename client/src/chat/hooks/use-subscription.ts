import { useCallback, useEffect, useState } from "react";
import { api } from "@/chat/lib/api";
import { useAuth } from "@/chat/contexts/AuthContext";
import { PLAN_LIMITS, PlanKey } from "@/chat/lib/plans";

export { PLAN_LIMITS };
export type { PlanKey };

type SubState = {
  loading: boolean;
  subscribed: boolean;
  plan: PlanKey;
  productId: string | null;
  subscriptionEnd: string | null;
  stripeConfigured: boolean;
  billingRequired: boolean;
  /** False on Free: the chatbot works in the dashboard but cannot be published. */
  canEmbed: boolean;
  /** External /api/v1/chat access — Pro and Business only. */
  canUseApi: boolean;
  /** Paid plan set to end at subscriptionEnd; still entitled until then. */
  cancelAtPeriodEnd: boolean;
  /** No active paid sub after a Stripe cancel — user is on Free. */
  canceled: boolean;
  plans: any[];
  limits: {
    name: string;
    chatbots: number;
    messagesPerMonth: number;
    priceUsd: number;
    embed: boolean;
    api: boolean;
  };
};

const noneLimits = () => ({ ...PLAN_LIMITS.free });

function plansLookConfigured(plans: any[] | undefined): boolean {
  return Boolean(plans?.some((p) => p?.key !== "free" && p?.price_id));
}

export const useSubscription = () => {
  const { user } = useAuth();
  const [state, setState] = useState<SubState>({
    loading: true,
    subscribed: false,
    plan: "free",
    productId: null,
    subscriptionEnd: null,
    stripeConfigured: false,
    billingRequired: false,
    canEmbed: false,
    canUseApi: false,
    cancelAtPeriodEnd: false,
    canceled: false,
    plans: [],
    limits: noneLimits(),
  });

  const checkSubscription = useCallback(async () => {
    if (!user) {
      setState({
        loading: false,
        subscribed: false,
        plan: "free",
        productId: null,
        subscriptionEnd: null,
        stripeConfigured: false,
        billingRequired: false,
        canEmbed: false,
        canUseApi: false,
        cancelAtPeriodEnd: false,
        canceled: false,
        plans: [],
        limits: noneLimits(),
      });
      return null;
    }

    // Public /api/plans is fast and already includes price ids + stripe_configured.
    // Use it so Billing never sticks on "Available soon" when /subscription is slow
    // or errors (Stripe customer lookup), even though checkout is actually ready.
    let stripeOn = false;
    let publicPlans: any[] = [];
    try {
      const plansRes = await api<{ data?: any[]; stripe_configured?: boolean }>("/api/plans");
      publicPlans = plansRes.data || [];
      stripeOn =
        Boolean(plansRes.stripe_configured) ||
        publicPlans.some((p) => p?.key !== "free" && p?.price_id);
    } catch {
      /* ignore — subscription call may still succeed */
    }

    try {
      const data = await api<{
        subscribed: boolean;
        // Older responses may still send "none" for "no subscription"; it is
        // normalised to "free" below.
        plan: PlanKey | "free";
        product_id: string | null;
        subscription_end: string | null;
        limits?: { chatbots: number; messagesPerMonth: number; embed?: boolean; api?: boolean };
        stripe_configured?: boolean;
        billing_required?: boolean;
        can_embed?: boolean;
        can_use_api?: boolean;
        cancel_at_period_end?: boolean;
        canceled?: boolean;
        plans?: any[];
      }>("/api/subscription");
      // Legacy "none" means "no subscription", which is the Free tier.
      const plan = (data.plan === "none" ? "free" : data.plan) || "free";
      const base = PLAN_LIMITS[plan] || PLAN_LIMITS.free;
      const canEmbed = data.can_embed ?? data.limits?.embed ?? base.embed;
      const canUseApi = data.can_use_api ?? data.limits?.api ?? base.api;
      const limits = {
        ...base,
        chatbots: data.limits?.chatbots ?? base.chatbots,
        messagesPerMonth: data.limits?.messagesPerMonth ?? base.messagesPerMonth,
        embed: Boolean(canEmbed),
        api: Boolean(canUseApi),
      };
      const plans = data.plans?.length ? data.plans : publicPlans;
      const next = {
        loading: false,
        subscribed: Boolean(data.subscribed && plan !== "free"),
        plan,
        productId: data.product_id,
        subscriptionEnd: data.subscription_end,
        stripeConfigured:
          Boolean(data.stripe_configured) || stripeOn || plansLookConfigured(plans),
        billingRequired: Boolean(data.billing_required),
        canEmbed: Boolean(canEmbed),
        canUseApi: Boolean(canUseApi),
        cancelAtPeriodEnd: Boolean(data.cancel_at_period_end && data.subscribed),
        canceled: Boolean(data.canceled) && !data.subscribed,
        plans,
        limits,
      };
      setState(next);
      return next;
    } catch {
      setState((prev) => ({
        ...prev,
        loading: false,
        stripeConfigured: stripeOn || plansLookConfigured(publicPlans) || prev.stripeConfigured,
        plans: publicPlans.length ? publicPlans : prev.plans,
      }));
      return null;
    }
  }, [user]);

  useEffect(() => {
    checkSubscription();
  }, [checkSubscription]);

  return {
    ...state,
    refresh: checkSubscription,
  };
};
