import { useAuth } from "@/chat/contexts/AuthContext";
import { api } from "@/chat/lib/api";
import { useQuery } from "@tanstack/react-query";
import { Bot, MessageSquare, Plus, Sparkles } from "lucide-react";
import { Button } from "@/chat/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/chat/components/ui/card";
import { Badge } from "@/chat/components/ui/badge";
import { useNavigate } from "@/chat/lib/router";
import { useSubscription } from "@/chat/hooks/use-subscription";
import { PLAN_LIMITS } from "@/chat/lib/plans";

const DashboardOverview = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { plan, limits, loading: subLoading, canEmbed } = useSubscription();

  const { data: chatbots = [], isLoading } = useQuery({
    queryKey: ["chatbots", user?.id],
    queryFn: async () => {
      const res = await api<{ data: any[] }>("/api/chatbots");
      return res.data;
    },
    enabled: !!user,
  });

  const planName = PLAN_LIMITS[plan]?.name || "Free";
  const atChatbotLimit = !subLoading && chatbots.length >= limits.chatbots;
  // Free users can build a chatbot; what they cannot do is publish it.
  const showUpgrade = !subLoading && !canEmbed;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-display font-bold">
            Welcome{user?.full_name ? `, ${user.full_name}` : ""}
          </h1>
          <p className="text-muted-foreground mt-1">
            {showUpgrade
              ? "Build your free chatbot, then upgrade to put it on your website."
              : "Here's an overview of your workspace."}
            {!subLoading && (
              <Badge variant="outline" className="ml-2">
                {planName}
                {limits.chatbots > 0
                  ? ` · ${chatbots.length}/${limits.chatbots} bot${limits.chatbots === 1 ? "" : "s"}`
                  : ""}
              </Badge>
            )}
          </p>
        </div>
        <Button
          onClick={() =>
            navigate(atChatbotLimit ? "/dashboard/billing" : "/dashboard/chatbots/simple")
          }
        >
          <Plus className="h-4 w-4 mr-1" />{" "}
          {atChatbotLimit ? "Upgrade for more" : "Create chatbot"}
        </Button>
      </div>

      {showUpgrade && (
        <Card className="border-primary/40 bg-primary/5">
          <CardHeader className="pb-2">
            <CardTitle className="text-base flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-primary" /> Ready to go live?
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Your free plan includes {limits.chatbots} chatbot and{" "}
              {limits.messagesPerMonth.toLocaleString()} messages a month to build and test with.
              Adding it to your own website — public link, iframe or floating widget — needs the Pro
              plan (${PLAN_LIMITS.pro.priceUsd}/month).
            </p>
            <Button onClick={() => navigate("/dashboard/billing")}>View plans</Button>
          </CardContent>
        </Card>
      )}

      <div className="grid sm:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
              <Bot className="h-4 w-4" /> Chatbots
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-3xl font-bold">{isLoading ? "…" : chatbots.length}</p>
            <Button variant="link" className="px-0" onClick={() => navigate("/dashboard/chatbots")}>
              Manage
            </Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
              <MessageSquare className="h-4 w-4" /> How it works
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground space-y-1">
            <p>1. Create a bot with your details/docs</p>
            <p>2. Wait until training finishes</p>
            <p>3. Chat — answers only from your content</p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default DashboardOverview;
