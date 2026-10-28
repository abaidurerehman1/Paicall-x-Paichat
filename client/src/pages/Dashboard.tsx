import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Plus,
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  UserPlus,
  Megaphone,
  Bot,
  Workflow,
  Flame,
  ThermometerSun,
  Snowflake,
  XCircle,
  Target,
  Contact2,
  Calendar,
  FileText,
  BookOpen,
  Webhook,
  CalendarDays,
} from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { DataCard } from "@/components/layout/DataCard";
import { ChartCard } from "@/components/layout/ChartCard";
import { LoadingState } from "@/components/layout/LoadingState";
import { CreateCampaignDialog } from "@/components/CreateCampaignDialog";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { formatDistanceToNow } from "date-fns";
import { useTranslation } from "react-i18next";
import { apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Legend,
  PieChart,
  Pie,
  Cell
} from "recharts";

interface CallTypeStat {
  count: number;
  trend: number;
  successRate: number;
  avgDuration: number;
}

interface CampaignStat {
  count: number;
  active: number;
  completed: number;
  successRate: number;
  avgDuration: number;
  totalCalls: number;
}

interface DashboardData {
  callTypeStats: {
    incoming: CallTypeStat;
    outgoing: CallTypeStat;
    campaign: CampaignStat;
  };
  weeklyCallsChart: Array<{ date: string; incoming: number; outgoing: number }>;
  leadDistribution: {
    hot: number;
    warm: number;
    cold: number;
    lost: number;
  };
  sentimentDistribution: {
    positive: number;
    neutral: number;
    negative: number;
  };
  recentCalls: Array<{
    id: string;
    phoneNumber: string | null;
    status: string;
    duration: number | null;
    classification: string | null;
    callDirection: string | null;
    createdAt: string;
    callType: string;
  }>;
  recentUsers: Array<{
    id: string;
    email: string;
    createdAt: string | null;
  }>;
  userName: string;
  totalCalls: number;
  totalThisWeek: number;
  totalPrevWeek: number;
  weeklyTrend: number;
  appointmentsBooked: number;
  formsSubmitted: number;
  formsCount: number;
  knowledgeBaseCount: number;
  webhooksCount: number;
  templatesCount: number;
}

function getGreeting(t: (key: string) => string): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return t("dashboard.greeting.morning");
  if (hour >= 12 && hour < 17) return t("dashboard.greeting.afternoon");
  if (hour >= 17 && hour < 21) return t("dashboard.greeting.evening");
  return t("dashboard.greeting.default");
}

function classificationBadge(classification: string | null) {
  const value = (classification || "").toLowerCase();
  if (value.includes("hot") || value.includes("qualified") && !value.includes("unqualified")) {
    return { label: "Hot", className: "border-destructive/20 bg-destructive/10 text-destructive" };
  }
  if (value.includes("warm") || value.includes("interested") && !value.includes("not_interested") && !value.includes("not interested")) {
    return { label: "Warm", className: "border-warning/20 bg-warning/10 text-warning" };
  }
  if (value.includes("cold")) {
    return { label: "Cold", className: "border-primary/20 bg-soft-blue text-primary" };
  }
  if (value.includes("lost") || value.includes("do_not_call") || value.includes("not_interested") || value.includes("not interested") || value.includes("unqualified")) {
    return { label: "Unqualified", className: "border-border bg-muted text-muted-foreground" };
  }
  return { label: "—", className: "border-border bg-muted text-muted-foreground" };
}

function statusBadge(status: string) {
  const value = (status || "").toLowerCase();
  const label = (status || "Unknown").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  if (value.includes("complet") || value.includes("success") || value.includes("answer")) {
    return { label, className: "border-success/20 bg-success/10 text-success" };
  }
  if (value.includes("fail") || value.includes("error") || value.includes("busy") || value.includes("no-answer") || value.includes("no_answer")) {
    return { label, className: "border-destructive/20 bg-destructive/10 text-destructive" };
  }
  return { label, className: "border-border bg-muted text-muted-foreground" };
}

function directionLabel(callDirection: string | null, callType: string) {
  const raw = (callDirection || callType || "").toLowerCase();
  if (raw.includes("in")) return "Incoming";
  if (raw.includes("out")) return "Outgoing";
  if (raw.includes("batch") || raw.includes("campaign")) return "Campaign";
  return callType ? callType.charAt(0).toUpperCase() + callType.slice(1) : "Unknown";
}

export default function Dashboard() {
  const { t } = useTranslation();
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [chartView, setChartView] = useState<"all" | "incoming" | "outgoing">("all");
  const [, setLocation] = useLocation();

  const { data: dashboard, isLoading } = useQuery<DashboardData>({
    queryKey: ["/api/dashboard"],
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/dashboard");
      return response.json();
    }
  });

  const { data: contacts = [] } = useQuery<Array<{ source: "campaign" | "call"; callCount: number }>>({
    queryKey: ["/api/contacts/deduplicated"],
    queryFn: async () => {
      const response = await apiRequest("GET", "/api/contacts/deduplicated");
      return response.json();
    }
  });

  const contactsCount = contacts.length;
  const campaignContactsCount = contacts.filter(c => c.source === "campaign").length;
  const callContactsCount = contacts.filter(c => c.source === "call").length;

  const formatDuration = (seconds: number | null) => {
    if (!seconds) return "0:00";
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const weeklyChartData = (dashboard?.weeklyCallsChart || []).map(day => ({
    name: new Date(day.date).toLocaleDateString("en-US", { weekday: "short" }),
    Incoming: day.incoming,
    Outgoing: day.outgoing,
    Total: day.incoming + day.outgoing
  }));

  const totalSparkline = weeklyChartData.map(d => d.Total);
  const incomingSparkline = weeklyChartData.map(d => d.Incoming);
  const outgoingSparkline = weeklyChartData.map(d => d.Outgoing);

  const leadData = dashboard?.leadDistribution ? [
    { name: t("dashboard.hot"), value: dashboard.leadDistribution.hot, color: "hsl(var(--destructive))" },
    { name: t("dashboard.warm"), value: dashboard.leadDistribution.warm, color: "hsl(var(--warning))" },
    { name: t("dashboard.cold"), value: dashboard.leadDistribution.cold, color: "hsl(var(--primary))" },
    { name: t("dashboard.lost"), value: dashboard.leadDistribution.lost, color: "hsl(var(--muted-foreground))" }
  ] : [];

  const totalLeads = leadData.reduce((sum, d) => sum + d.value, 0);

  const sentimentData = dashboard?.sentimentDistribution ? [
    { name: t("dashboard.positive"), value: dashboard.sentimentDistribution.positive, color: "hsl(var(--success))" },
    { name: t("dashboard.neutral"), value: dashboard.sentimentDistribution.neutral, color: "hsl(var(--muted-foreground))" },
    { name: t("dashboard.negative"), value: dashboard.sentimentDistribution.negative, color: "hsl(var(--destructive))" }
  ].filter(d => d.value > 0) : [];

  const totalSentiment = sentimentData.reduce((sum, d) => sum + d.value, 0);

  if (isLoading) {
    return <LoadingState />;
  }

  const greeting = getGreeting(t);
  const userName = dashboard?.userName || "User";

  return (
    <div className="space-y-5 md:space-y-6">
      <PageHeader
        title={t("nav.dashboard", { defaultValue: "Dashboard" })}
        description={
          <span className="flex flex-col gap-0.5">
            <span className="font-medium text-foreground">{greeting}, {userName}</span>
            <span>{t("dashboard.subtitle")}</span>
          </span>
        }
        testId="text-dashboard-title"
        actions={
          <>
            <Badge variant="outline" className="hidden h-9 items-center gap-1.5 px-3 text-xs font-medium text-muted-foreground sm:flex">
              <CalendarDays className="h-3.5 w-3.5" />
              Last 7 days
            </Badge>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button data-testid="button-quick-actions">
                  <Plus className="h-4 w-4 mr-2" />
                  Create
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onClick={() => setCreateDialogOpen(true)} data-testid="menu-create-campaign">
                  <Megaphone className="h-4 w-4 mr-2" />
                  {t("dashboard.createCampaign")}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setLocation("/app/agents")} data-testid="menu-create-agent">
                  <Bot className="h-4 w-4 mr-2" />
                  {t("dashboard.createAgent")}
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setLocation("/app/flows/new")} data-testid="menu-flow-builder">
                  <Workflow className="h-4 w-4 mr-2" />
                  {t("dashboard.flowBuilder")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />

      {/* Primary KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard
          label={t("dashboard.totalCalls")}
          value={dashboard?.totalCalls || 0}
          icon={Phone}
          accent="indigo"
          trend={dashboard?.weeklyTrend || 0}
          sparklineData={totalSparkline}
          hint={t("dashboard.allTime")}
          testId="card-total-calls"
        />
        <StatCard
          label={t("dashboard.incomingCalls")}
          value={dashboard?.callTypeStats?.incoming?.count || 0}
          icon={PhoneIncoming}
          accent="blue"
          trend={dashboard?.callTypeStats?.incoming?.trend || 0}
          sparklineData={incomingSparkline}
          hint={`${dashboard?.callTypeStats?.incoming?.successRate || 0}% ${t("dashboard.success")} · ${t("dashboard.avg")} ${formatDuration(dashboard?.callTypeStats?.incoming?.avgDuration || 0)}`}
          testId="card-incoming-calls"
        />
        <StatCard
          label={t("dashboard.outgoingCalls")}
          value={dashboard?.callTypeStats?.outgoing?.count || 0}
          icon={PhoneOutgoing}
          accent="blue"
          trend={dashboard?.callTypeStats?.outgoing?.trend || 0}
          sparklineData={outgoingSparkline}
          hint={`${dashboard?.callTypeStats?.outgoing?.successRate || 0}% ${t("dashboard.success")} · ${t("dashboard.avg")} ${formatDuration(dashboard?.callTypeStats?.outgoing?.avgDuration || 0)}`}
          testId="card-outgoing-calls"
        />
        <StatCard
          label={t("dashboard.contacts")}
          value={contactsCount}
          icon={Contact2}
          accent="slate"
          hint={`${campaignContactsCount} ${t("dashboard.campaigns")} · ${callContactsCount} ${t("calls.title").toLowerCase()}`}
          onClick={() => setLocation("/app/contacts")}
          testId="card-contacts"
        />
        <StatCard
          label={t("dashboard.campaignsCard")}
          value={dashboard?.callTypeStats?.campaign?.count || 0}
          icon={Target}
          accent="indigo"
          hint={`${dashboard?.callTypeStats?.campaign?.active || 0} ${t("common.active").toLowerCase()} · ${dashboard?.callTypeStats?.campaign?.successRate || 0}%`}
          testId="card-campaigns"
        />
      </div>

      {/* Secondary nav metrics */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard
          label={t("dashboard.appointmentsBooked")}
          value={dashboard?.appointmentsBooked || 0}
          icon={Calendar}
          accent="slate"
          onClick={() => setLocation("/app/flows/appointments")}
          testId="card-appointments"
        />
        <StatCard
          label={t("dashboard.formsSubmitted")}
          value={dashboard?.formsSubmitted || 0}
          icon={FileText}
          accent="slate"
          hint={`${dashboard?.formsCount || 0} ${t("forms.totalForms").toLowerCase()}`}
          onClick={() => setLocation("/app/flows/forms")}
          testId="card-forms-submitted"
        />
        <StatCard
          label={t("dashboard.knowledgeBase")}
          value={dashboard?.knowledgeBaseCount || 0}
          icon={BookOpen}
          accent="slate"
          onClick={() => setLocation("/app/knowledge-base")}
          testId="card-knowledge-base"
        />
        <StatCard
          label={t("dashboard.webhooks")}
          value={dashboard?.webhooksCount || 0}
          icon={Webhook}
          accent="slate"
          onClick={() => setLocation("/app/flows/webhooks")}
          testId="card-webhooks"
        />
        <StatCard
          label={t("dashboard.templates")}
          value={dashboard?.templatesCount || 0}
          icon={FileText}
          accent="slate"
          onClick={() => setLocation("/app/prompt-templates")}
          testId="card-templates"
        />
      </div>

      {/* Main analytics */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <ChartCard
          className="lg:col-span-2"
          title={t("dashboard.callActivity")}
          isEmpty={weeklyChartData.length === 0}
          emptyLabel={t("dashboard.noCallData")}
          height={300}
          actions={
            <div className="flex items-center gap-1 rounded-lg bg-muted p-1">
              <button
                onClick={() => setChartView("all")}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  chartView === "all" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                )}
                data-testid="tab-all-calls"
              >
                {t("dashboard.allCalls")}
              </button>
              <button
                onClick={() => setChartView("incoming")}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  chartView === "incoming" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                )}
                data-testid="tab-incoming-calls"
              >
                {t("dashboard.incoming")}
              </button>
              <button
                onClick={() => setChartView("outgoing")}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                  chartView === "outgoing" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                )}
                data-testid="tab-outgoing-calls"
              >
                {t("dashboard.outgoing")}
              </button>
            </div>
          }
        >
          <div className="h-full" data-testid="chart-weekly-calls">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={weeklyChartData} margin={{ top: 10, right: 10, left: -10, bottom: 0 }}>
                <defs>
                  <linearGradient id="colorIncoming" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(var(--primary))" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="colorOutgoing" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(217 91% 75%)" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="hsl(217 91% 75%)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis
                  dataKey="name"
                  tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                  tickLine={false}
                  axisLine={false}
                  width={35}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "hsl(var(--card))",
                    border: "1px solid hsl(var(--border))",
                    borderRadius: "8px",
                    fontSize: "12px",
                    boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)"
                  }}
                />
                {(chartView === "all" || chartView === "incoming") && (
                  <Area
                    type="monotone"
                    dataKey="Incoming"
                    stroke="hsl(var(--primary))"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#colorIncoming)"
                  />
                )}
                {(chartView === "all" || chartView === "outgoing") && (
                  <Area
                    type="monotone"
                    dataKey="Outgoing"
                    stroke="hsl(217 91% 75%)"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#colorOutgoing)"
                  />
                )}
                {chartView === "all" && (
                  <Legend
                    wrapperStyle={{ fontSize: 11, paddingTop: 10 }}
                    iconType="circle"
                    iconSize={8}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>

        <ChartCard
          title={t("dashboard.leadDistribution")}
          isEmpty={leadData.length === 0}
          emptyLabel={t("dashboard.noLeadData")}
          height={300}
        >
          <div className="flex h-full flex-col">
            <ResponsiveContainer width="100%" height="80%">
              <PieChart>
                <Pie
                  data={leadData}
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={75}
                  paddingAngle={3}
                  dataKey="value"
                >
                  {leadData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value: number) => [`${value} (${totalLeads ? ((value / totalLeads) * 100).toFixed(0) : 0}%)`, ""]}
                  contentStyle={{
                    backgroundColor: "hsl(var(--card))",
                    border: "1px solid hsl(var(--border))",
                    borderRadius: "8px",
                    fontSize: "12px"
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="flex flex-wrap justify-center gap-3">
              {leadData.map((item, index) => (
                <div key={index} className="flex items-center gap-1.5">
                  <div className="w-2 h-2 rounded-full" style={{ backgroundColor: item.color }} />
                  <span className="text-xs text-muted-foreground">{item.name}</span>
                  <span className="text-xs font-medium">{item.value}</span>
                </div>
              ))}
            </div>
          </div>
        </ChartCard>
      </div>

      {/* Secondary analytics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ChartCard
          title={t("dashboard.sentimentAnalysis")}
          isEmpty={sentimentData.length === 0}
          emptyLabel={t("dashboard.noSentimentData")}
          height={260}
        >
          <div className="flex h-full flex-col">
            <ResponsiveContainer width="100%" height="80%">
              <PieChart>
                <Pie
                  data={sentimentData}
                  cx="50%"
                  cy="50%"
                  innerRadius={50}
                  outerRadius={75}
                  paddingAngle={3}
                  dataKey="value"
                >
                  {sentimentData.map((entry, index) => (
                    <Cell key={`sentiment-cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(value: number) => [`${value} (${totalSentiment ? ((value / totalSentiment) * 100).toFixed(0) : 0}%)`, ""]}
                  contentStyle={{
                    backgroundColor: "hsl(var(--card))",
                    border: "1px solid hsl(var(--border))",
                    borderRadius: "8px",
                    fontSize: "12px"
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
            <div className="flex flex-wrap justify-center gap-3">
              {sentimentData.map((item, index) => (
                <div key={index} className="flex items-center gap-1.5">
                  <div className="w-2 h-2 rounded-full" style={{ backgroundColor: item.color }} />
                  <span className="text-xs text-muted-foreground">{item.name}</span>
                  <span className="text-xs font-medium">{item.value}</span>
                </div>
              ))}
            </div>
          </div>
        </ChartCard>

        <DataCard title={t("dashboard.callTypeBreakdown")}>
          <div className="space-y-3">
            {[
              {
                label: t("dashboard.incomingCalls"),
                icon: PhoneIncoming,
                count: dashboard?.callTypeStats?.incoming?.count || 0,
                total: dashboard?.totalCalls || 0,
              },
              {
                label: t("dashboard.outgoingCalls"),
                icon: PhoneOutgoing,
                count: dashboard?.callTypeStats?.outgoing?.count || 0,
                total: dashboard?.totalCalls || 0,
              },
              {
                label: t("dashboard.campaignsCard"),
                icon: Target,
                count: dashboard?.callTypeStats?.campaign?.totalCalls || 0,
                total: dashboard?.totalCalls || 0,
              },
            ].map((row) => {
              const pct = row.total > 0 ? Math.min(100, Math.round((row.count / row.total) * 100)) : 0;
              return (
                <div key={row.label} className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <row.icon className="h-3.5 w-3.5 text-muted-foreground" />
                      <span className="text-sm font-medium text-foreground">{row.label}</span>
                    </div>
                    <span className="text-sm font-semibold tabular-nums text-foreground">{row.count}</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </DataCard>
      </div>

      {/* Recent activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <DataCard
          className="lg:col-span-2"
          title={t("dashboard.recentCalls")}
          noPadding
          actions={
            <Button variant="ghost" size="sm" onClick={() => setLocation("/app/calls")} data-testid="button-view-all-calls">
              {t("common.viewAll")}
            </Button>
          }
        >
          {(dashboard?.recentCalls || []).length > 0 ? (
            <Table data-testid="list-recent-calls">
              <TableHeader>
                <TableRow>
                  <TableHead>Contact</TableHead>
                  <TableHead>Direction</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead>Lead Quality</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Time</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {dashboard!.recentCalls.slice(0, 8).map((call) => {
                  const classification = classificationBadge(call.classification);
                  const status = statusBadge(call.status);
                  const direction = directionLabel(call.callDirection, call.callType);
                  return (
                    <TableRow
                      key={call.id}
                      className="cursor-pointer"
                      onClick={() => setLocation(`/app/calls/${call.id}`)}
                      data-testid={`call-item-${call.id}`}
                    >
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <span className={cn(
                            "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                            direction === "Incoming" ? "bg-soft-blue text-primary" : "bg-muted text-muted-foreground"
                          )}>
                            {direction === "Incoming" ? (
                              <PhoneIncoming className="h-4 w-4" />
                            ) : (
                              <PhoneOutgoing className="h-4 w-4" />
                            )}
                          </span>
                          <span className="text-sm font-medium text-foreground">{call.phoneNumber || t("dashboard.unknown")}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">{direction}</TableCell>
                      <TableCell className="text-sm tabular-nums text-muted-foreground">{formatDuration(call.duration)}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={cn("font-medium", classification.className)}>
                          {classification.label}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={cn("font-medium", status.className)}>
                          {status.label}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">
                        {call.createdAt ? formatDistanceToNow(new Date(call.createdAt), { addSuffix: true }) : ""}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <div className="text-center py-12 text-muted-foreground">
              <Phone className="h-8 w-8 mx-auto mb-2 opacity-40" />
              <p className="text-sm">{t("dashboard.noRecentCalls")}</p>
            </div>
          )}
        </DataCard>

        {/* Recent Users (Admin only) / Lead Summary for regular users */}
        <DataCard title={(dashboard?.recentUsers || []).length > 0 ? t("dashboard.recentUsers") : t("dashboard.leadSummary")}>
          {(dashboard?.recentUsers || []).length > 0 ? (
            <div className="space-y-2" data-testid="list-recent-users">
              {dashboard?.recentUsers.map((user) => (
                <div
                  key={user.id}
                  className="flex items-center justify-between p-3 rounded-lg bg-muted/40"
                  data-testid={`user-item-${user.id}`}
                >
                  <div className="flex items-center gap-3">
                    <div className="p-2 rounded-lg bg-soft-blue text-primary">
                      <UserPlus className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-sm font-medium">{user.email}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-xs text-muted-foreground">
                      {user.createdAt ? formatDistanceToNow(new Date(user.createdAt), { addSuffix: true }) : "Recently"}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-2.5" data-testid="lead-summary">
              <div className="flex items-center justify-between rounded-lg border border-border bg-muted/30 p-3.5">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-destructive/10 text-destructive">
                    <Flame className="h-[18px] w-[18px]" />
                  </span>
                  <span className="text-sm font-medium">{t("dashboard.hot")}</span>
                </div>
                <span className="text-lg font-semibold tabular-nums text-destructive">{dashboard?.leadDistribution?.hot || 0}</span>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-border bg-muted/30 p-3.5">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-warning/10 text-warning">
                    <ThermometerSun className="h-[18px] w-[18px]" />
                  </span>
                  <span className="text-sm font-medium">{t("dashboard.warm")}</span>
                </div>
                <span className="text-lg font-semibold tabular-nums text-warning">{dashboard?.leadDistribution?.warm || 0}</span>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-border bg-muted/30 p-3.5">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-soft-blue text-primary">
                    <Snowflake className="h-[18px] w-[18px]" />
                  </span>
                  <span className="text-sm font-medium">{t("dashboard.cold")}</span>
                </div>
                <span className="text-lg font-semibold tabular-nums text-primary">{dashboard?.leadDistribution?.cold || 0}</span>
              </div>
              <div className="flex items-center justify-between rounded-lg border border-border bg-muted/30 p-3.5">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                    <XCircle className="h-[18px] w-[18px]" />
                  </span>
                  <span className="text-sm font-medium">{t("dashboard.lost")}</span>
                </div>
                <span className="text-lg font-semibold tabular-nums text-muted-foreground">{dashboard?.leadDistribution?.lost || 0}</span>
              </div>
            </div>
          )}
        </DataCard>
      </div>

      <CreateCampaignDialog open={createDialogOpen} onOpenChange={setCreateDialogOpen} />
    </div>
  );
}
