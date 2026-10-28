import { Crown, Check, Loader2, ExternalLink, AlertTriangle } from "lucide-react";
import { Button } from "@/chat/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/chat/components/ui/card";
import { Badge } from "@/chat/components/ui/badge";
import { Progress } from "@/chat/components/ui/progress";
import { Link } from "@/chat/lib/router";
import { useSubscription } from "@/chat/hooks/use-subscription";
import { useMonthlyUsage } from "@/chat/hooks/use-monthly-usage";
import { formatPlanPeriod } from "@/chat/lib/planPricing";
import { PAID_PLAN_ORDER, PLAN_FEATURES, PLAN_LIMITS, PlanKey } from "@/chat/lib/plans";

/**
 * Payments for every plan (voice and chat) go through the platform's Billing page
 * (/app/billing). This page shows the chat side of the plan and links there.
 */
const PLATFORM_BILLING = "/app/billing?tab=plans";

const BillingPage = () => {
  const {
    loading,
    subscribed,
    plan: currentPlan,
    subscriptionEnd,
    plans: apiPlans,
    limits,
    cancelAtPeriodEnd,
    canceled,
  } = useSubscription();
  const { messagesUsed, loading: usageLoading } = useMonthlyUsage();

  const messagesLimit = limits.messagesPerMonth;
  const isUnlimited = messagesLimit >= 999999999;
  const usagePercent = isUnlimited || messagesLimit <= 0 ? 0 : Math.min((messagesUsed / messagesLimit) * 100, 100);
  const messagesRemaining =
    isUnlimited || messagesLimit <= 0 ? 0 : Math.max(messagesLimit - messagesUsed, 0);
  const isExhausted = messagesLimit > 0 && !isUnlimited && messagesRemaining === 0;

  const planCards = PAID_PLAN_ORDER.map((key) => {
    const fromApi = apiPlans?.find((p: any) => p.key === key);
    const meta = PLAN_LIMITS[key];
    return {
      key: key as PlanKey,
      name: fromApi?.name || meta.name,
      price: fromApi?.price_display || `$${meta.priceUsd}`,
      period: fromApi?.period || "/month",
      description: fromApi?.description || "",
      features: fromApi?.features || PLAN_FEATURES[key],
      price_id: fromApi?.price_id || null,
      highlighted: Boolean(fromApi?.highlighted ?? key === "pro"),
      limits: fromApi?.limits || {
        chatbots: meta.chatbots,
        messagesPerMonth: meta.messagesPerMonth,
      },
    };
  });

  const goToPlatformBilling = () => {
    window.location.href = PLATFORM_BILLING;
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-display font-bold text-foreground">Billing</h1>
        <p className="text-muted-foreground mt-1">
          Free includes {PLAN_LIMITS.free.chatbots} chatbot and{" "}
          {PLAN_LIMITS.free.messagesPerMonth.toLocaleString()} messages a month for building and
          testing. Upgrade to publish it to your website.
        </p>
      </div>

      <Card>
        <CardContent className="pt-6">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-lg bg-primary/10 flex items-center justify-center">
                <Crown className="h-5 w-5 text-primary" />
              </div>
              <div>
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                ) : (
                  <>
                    <p className="font-medium text-foreground">
                      Current plan:{" "}
                      {subscribed
                        ? PLAN_LIMITS[currentPlan]?.name || "Free"
                        : PLAN_LIMITS.free.name}
                    </p>
                    {subscribed && cancelAtPeriodEnd && subscriptionEnd ? (
                      <p className="text-sm text-muted-foreground">
                        Subscription canceled. Access until{" "}
                        {new Date(subscriptionEnd).toLocaleDateString()} — then Free.
                      </p>
                    ) : subscribed && subscriptionEnd ? (
                      <p className="text-sm text-muted-foreground">
                        Renews {new Date(subscriptionEnd).toLocaleDateString()}
                      </p>
                    ) : canceled ? (
                      <p className="text-sm text-muted-foreground">
                        Subscription canceled. You&apos;re now on the Free plan.
                      </p>
                    ) : !subscribed ? (
                      <p className="text-sm text-muted-foreground">
                        Build and test in the dashboard. Upgrade to publish.
                      </p>
                    ) : null}
                  </>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge
                variant={
                  cancelAtPeriodEnd ? "secondary" : subscribed ? "default" : "secondary"
                }
              >
                {cancelAtPeriodEnd ? "Canceled" : subscribed ? "Active" : "Free plan"}
              </Badge>
              {(subscribed || canceled) && (
                <Button variant="outline" size="sm" onClick={goToPlatformBilling}>
                  <ExternalLink className="h-4 w-4 mr-1" /> Manage
                </Button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className={isExhausted ? "border-destructive" : ""}>
        <CardHeader className="pb-3">
          <CardTitle className="text-base font-medium flex items-center gap-2">
            {isExhausted && <AlertTriangle className="h-4 w-4 text-destructive" />}
            Monthly message usage
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {usageLoading ? (
            <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          ) : messagesLimit <= 0 ? (
            <p className="text-sm text-muted-foreground">Subscribe to unlock messaging.</p>
          ) : (
            <>
              <div className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">
                  {messagesUsed.toLocaleString()} of {messagesLimit.toLocaleString()} messages used
                </span>
                <span className="font-medium">{messagesRemaining.toLocaleString()} remaining</span>
              </div>
              <Progress value={usagePercent} className="h-2" />
            </>
          )}
        </CardContent>
      </Card>

      <div className="grid md:grid-cols-2 gap-4 max-w-3xl">
        {planCards.map((plan) => {
          const isCurrent = currentPlan === plan.key && subscribed;
          return (
            <Card
              key={plan.key}
              className={
                plan.highlighted && !isCurrent ? "border-primary shadow-lg" : isCurrent ? "border-primary" : ""
              }
            >
              <CardHeader>
                <CardTitle className="flex items-center justify-between text-lg">
                  {plan.name}
                  {isCurrent && <Badge>Current</Badge>}
                </CardTitle>
                <p className="text-3xl font-bold">
                  {plan.price}
                  <span className="text-sm font-normal text-muted-foreground ml-1">
                    {formatPlanPeriod(plan.period)}
                  </span>
                </p>
                <p className="text-sm text-muted-foreground">{plan.description}</p>
              </CardHeader>
              <CardContent className="space-y-4">
                <ul className="space-y-2">
                  {plan.features.map((f: string) => (
                    <li key={f} className="flex items-start gap-2 text-sm">
                      <Check className="h-4 w-4 text-primary mt-0.5 shrink-0" />
                      {f}
                    </li>
                  ))}
                </ul>
                {!isCurrent && (
                  <Button
                    className="w-full"
                    disabled={loading}
                    onClick={goToPlatformBilling}
                  >
                    {loading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : subscribed ? (
                      "Switch plan"
                    ) : (
                      "Subscribe"
                    )}
                  </Button>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      <p className="text-xs text-muted-foreground">
        Need help? <Link className="underline" to="/dashboard/settings">Settings</Link> or contact support.
      </p>
    </div>
  );
};

export default BillingPage;
