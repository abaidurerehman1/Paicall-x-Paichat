/**
 * PLT-03: one plan for voice and chat. Shows what the account's plan includes and what has
 * been used: call credits (voice) next to chat messages and chatbots (chat).
 *
 * The chat side comes from /api/chat-platform/usage. When chat is unavailable for this login
 * (module switched off, team member session) only the voice side is shown.
 */
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { Coins, MessagesSquare, Bot, Check, X } from "lucide-react";

interface ChatUsage {
  plan: string;
  planName: string;
  limits: { chatbots: number; messagesPerMonth: number; embed: boolean; api: boolean };
  messagesUsed: number;
  chatbots: number;
}

const UNLIMITED = 999_999_999;

function UsageRow({ icon: Icon, label, used, limit, testId }: { icon: typeof Coins; label: string; used: number; limit: number; testId: string }) {
  const { t } = useTranslation();
  const unlimited = limit >= UNLIMITED;
  const percent = unlimited || limit <= 0 ? 0 : Math.min((used / limit) * 100, 100);
  return (
    <div className="space-y-2" data-testid={testId}>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="flex items-center gap-2 font-medium">
          <Icon className="h-4 w-4 text-muted-foreground" />
          {label}
        </span>
        <span className="tabular-nums text-muted-foreground" data-testid={`${testId}-value`}>
          {used.toLocaleString()} / {unlimited ? t("billing.planUsage.unlimited", "Unlimited") : limit.toLocaleString()}
        </span>
      </div>
      {!unlimited && <Progress value={percent} className={percent >= 90 ? "[&>div]:bg-destructive" : undefined} />}
    </div>
  );
}

export function PlanUsageCard({ planName, credits }: { planName: string; credits: number }) {
  const { t } = useTranslation();
  const { data: chat, isError } = useQuery<{ data: ChatUsage }>({
    queryKey: ["/api/chat-platform/usage"],
    staleTime: 30_000,
    retry: false,
  });
  const usage = isError ? null : chat?.data ?? null;

  return (
    <Card data-testid="card-plan-usage">
      <CardHeader className="pb-4">
        <CardTitle className="flex flex-wrap items-center gap-2 text-base">
          {t("billing.planUsage.title", "Your plan")}
          {/* The server resolves the plan once for voice and chat (getUserPlanCapabilities). */}
          <Badge variant="secondary" data-testid="text-plan-usage-name">{usage?.planName || planName}</Badge>
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          {t("billing.planUsage.subtitle", "One plan covers voice and chat. Calls use credits; chat messages count against the monthly allowance and reset on the 1st.")}
        </p>
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-2">
        <div className="space-y-3">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("billing.planUsage.voice", "Voice")}</h3>
          <div className="flex items-center justify-between gap-3 text-sm" data-testid="usage-call-credits">
            <span className="flex items-center gap-2 font-medium">
              <Coins className="h-4 w-4 text-muted-foreground" />
              {t("billing.planUsage.callCredits", "Call credits")}
            </span>
            <span className="tabular-nums font-semibold" data-testid="usage-call-credits-value">{credits.toLocaleString()}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("billing.planUsage.creditsHint", "Top up any time with a credit pack.")}
          </p>
        </div>

        <div className="space-y-3">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("billing.planUsage.chat", "Chat")}</h3>
          {usage ? (
            <>
              <UsageRow
                icon={MessagesSquare}
                label={t("billing.planUsage.chatMessages", "Chat messages this month")}
                used={usage.messagesUsed}
                limit={usage.limits.messagesPerMonth}
                testId="usage-chat-messages"
              />
              <UsageRow
                icon={Bot}
                label={t("billing.planUsage.chatbots", "Chatbots")}
                used={usage.chatbots}
                limit={usage.limits.chatbots}
                testId="usage-chatbots"
              />
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {[
                  { on: usage.limits.embed, label: t("billing.planUsage.embed", "Website widget & public link") },
                  { on: usage.limits.api, label: t("billing.planUsage.api", "Chat API") },
                ].map((f) => (
                  <span key={f.label} className="flex items-center gap-1">
                    {f.on ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <X className="h-3.5 w-3.5" />}
                    {f.label}
                  </span>
                ))}
              </div>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {isError
                ? t("billing.planUsage.chatUnavailable", "Chat usage is not available for this login.")
                : t("common.loading", "Loading...")}
            </p>
          )}
          {usage && (
            <Link href="/app/chat/chatbots" className="text-xs text-primary hover:underline">
              {t("billing.planUsage.manageChatbots", "Manage chatbots")}
            </Link>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
