import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { ChartCard } from "@/components/layout/ChartCard";
import { DataCard } from "@/components/layout/DataCard";
import { LoadingState } from "@/components/layout/LoadingState";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Download, Phone, Users, TrendingUp, Clock, Loader2, PhoneIncoming, PhoneOutgoing,
  Target, BarChart3
} from "lucide-react";
import { useState, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell
} from "recharts";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useTranslation } from "react-i18next";

interface TypeBreakdown {
  incoming: number;
  outgoing: number;
  batch: number;
  campaigns: number;
  total: number;
}

interface AnalyticsData {
  totalCalls: number;
  successRate: number;
  qualifiedLeads: number;
  avgDuration: number;
  leadDistribution: Array<{ name: string; value: number }>;
  sentimentDistribution: Array<{ name: string; value: number }>;
  campaignPerformance: Array<{ name: string; value: number }>;
  dailyCalls: Array<{ date: string; count: number }>;
  typeBreakdown?: TypeBreakdown;
}

const leadColor = (name: string) => {
  const n = name.toLowerCase();
  if (n.includes("hot")) return "hsl(var(--destructive))";
  if (n.includes("warm")) return "hsl(var(--warning))";
  if (n.includes("qualified")) return "hsl(var(--success))";
  if (n.includes("cold")) return "hsl(var(--primary))";
  return "hsl(var(--muted-foreground))";
};

const sentimentColor = (name: string) => {
  const n = name.toLowerCase();
  if (n.includes("positive")) return "hsl(var(--success))";
  if (n.includes("negative")) return "hsl(var(--destructive))";
  return "hsl(var(--muted-foreground))";
};

const chartTooltipStyle = {
  backgroundColor: "hsl(var(--card))",
  border: "1px solid hsl(var(--border))",
  borderRadius: "8px",
  fontSize: "12px",
  boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
};

export default function Analytics() {
  const { t } = useTranslation();
  const [timeRange, setTimeRange] = useState("7days");
  const [callType, setCallType] = useState("all");
  const [isExporting, setIsExporting] = useState(false);
  const reportRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();

  const { data: analytics, isLoading } = useQuery<AnalyticsData>({
    queryKey: ["/api/analytics", timeRange, callType],
    // Keep showing the previous range/tab's data while the new one loads instead of
    // unmounting the whole page (including the controls just clicked) to a blank spinner —
    // isLoading flips true again for every new queryKey regardless of placeholderData, so
    // the render below only blanks on the true first load (no data at all yet).
    placeholderData: (previousData) => previousData,
    queryFn: async () => {
      // apiRequest (unlike a raw fetch) calls ensureValidToken() first and transparently
      // retries once on a 401 via refresh token, matching every other page's behavior —
      // without it, an expired token here surfaces as a hard failure instead of recovering.
      const response = await apiRequest("GET", `/api/analytics?timeRange=${timeRange}&callType=${callType}`);
      if (!response.ok) throw new Error("Failed to fetch analytics");
      return response.json();
    }
  });

  const formatDuration = (seconds: number) => {
    if (!seconds) return "0:00";
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const handleExportPDF = async () => {
    setIsExporting(true);
    try {
      const response = await apiRequest("POST", "/api/analytics/export-pdf", {
        timeRange,
        callType
      });

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `analytics-report-${new Date().toISOString().split("T")[0]}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
      toast({
        title: t("analytics.toast.reportExported"),
        description: t("analytics.toast.reportExportedDesc")
      });
    } catch (error) {
      toast({
        title: t("analytics.toast.exportFailed"),
        description: t("analytics.toast.exportFailedDesc"),
        variant: "destructive"
      });
    } finally {
      setIsExporting(false);
    }
  };

  if (isLoading && !analytics) {
    return <LoadingState />;
  }

  const {
    totalCalls = 0,
    successRate = 0,
    qualifiedLeads = 0,
    avgDuration = 0,
    leadDistribution = [],
    sentimentDistribution = [],
    campaignPerformance = [],
    dailyCalls = [],
    typeBreakdown = { incoming: 0, outgoing: 0, batch: 0, campaigns: 0, total: 0 }
  } = analytics || {};

  // dailyCalls buckets by day for 7days, by week for 30/90days, and by month for year (see
  // server/storage/analytics-helpers.ts calculateDailyCalls) — always formatting as a weekday
  // name made every 30-day bar show the same "Mon" label and the year view show weekdays
  // instead of months, since week/month starts are ~7-28 days apart, not aligned to a cycle
  // that a weekday label would meaningfully distinguish.
  const dailyCallsDateFormat: Intl.DateTimeFormatOptions =
    timeRange === "year" ? { month: "short" }
    : timeRange === "30days" || timeRange === "90days" ? { month: "short", day: "numeric" }
    : { weekday: "short" };
  const formattedDailyCalls = dailyCalls.map(d => ({
    name: new Date(d.date).toLocaleDateString("en-US", dailyCallsDateFormat),
    value: d.count
  }));
  const totalCallsSparkline = formattedDailyCalls.map(d => d.value);

  const totalLeads = leadDistribution.reduce((sum, d) => sum + d.value, 0);
  const totalSentiment = sentimentDistribution.reduce((sum, d) => sum + d.value, 0);

  const getCallVolumeTitle = () => {
    if (timeRange === "year") return t("analytics.monthlyCallVolume");
    if (timeRange === "30days" || timeRange === "90days") return t("analytics.weeklyCallVolume");
    return t("analytics.dailyCallVolume");
  };

  return (
    <div className="space-y-6" ref={reportRef}>
      <PageHeader
        icon={BarChart3}
        title={<span data-testid="text-analytics-title">{t("analytics.title")}</span>}
        description={t("analytics.subtitle")}
        actions={
          <>
            <Select value={timeRange} onValueChange={setTimeRange}>
              <SelectTrigger className="w-[150px]" data-testid="select-time-range">
                <SelectValue placeholder={t("analytics.selectPeriod")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="7days">{t("analytics.timeRange.last7Days")}</SelectItem>
                <SelectItem value="30days">{t("analytics.timeRange.last30Days")}</SelectItem>
                <SelectItem value="90days">{t("analytics.timeRange.last90Days")}</SelectItem>
                <SelectItem value="year">{t("analytics.timeRange.thisYear")}</SelectItem>
              </SelectContent>
            </Select>
            <Button
              onClick={handleExportPDF}
              disabled={isExporting}
              data-testid="button-export-report"
            >
              {isExporting ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Download className="h-4 w-4 mr-2" />
              )}
              {t("analytics.exportReport")}
            </Button>
          </>
        }
      />

      <Tabs value={callType} onValueChange={setCallType} className="w-full">
        <TabsList className="grid w-full grid-cols-4 lg:w-auto lg:inline-grid" data-testid="tabs-call-type">
          <TabsTrigger value="all" className="flex items-center gap-2" data-testid="tab-all-calls">
            <Phone className="h-4 w-4" />
            <span className="hidden sm:inline">{t("analytics.callTypes.all")}</span>
            <span className="sm:hidden">{t("analytics.callTypes.allShort")}</span>
            {typeBreakdown.total > 0 && (
              <span className="ml-1 text-xs bg-muted px-1.5 py-0.5 rounded-full">{typeBreakdown.total}</span>
            )}
          </TabsTrigger>
          <TabsTrigger value="incoming" className="flex items-center gap-2" data-testid="tab-incoming-calls">
            <PhoneIncoming className="h-4 w-4" />
            <span className="hidden sm:inline">{t("analytics.callTypes.incoming")}</span>
            <span className="sm:hidden">{t("analytics.callTypes.incomingShort")}</span>
            {typeBreakdown.incoming > 0 && (
              <span className="ml-1 text-xs bg-muted px-1.5 py-0.5 rounded-full">{typeBreakdown.incoming}</span>
            )}
          </TabsTrigger>
          <TabsTrigger value="outgoing" className="flex items-center gap-2" data-testid="tab-outgoing-calls">
            <PhoneOutgoing className="h-4 w-4" />
            <span className="hidden sm:inline">{t("analytics.callTypes.outgoing")}</span>
            <span className="sm:hidden">{t("analytics.callTypes.outgoingShort")}</span>
            {typeBreakdown.outgoing > 0 && (
              <span className="ml-1 text-xs bg-muted px-1.5 py-0.5 rounded-full">{typeBreakdown.outgoing}</span>
            )}
          </TabsTrigger>
          <TabsTrigger value="batch" className="flex items-center gap-2" data-testid="tab-campaign-calls">
            <Target className="h-4 w-4" />
            <span className="hidden sm:inline">{t("analytics.callTypes.campaigns")}</span>
            <span className="sm:hidden">{t("analytics.callTypes.campaignsShort")}</span>
            {typeBreakdown.batch > 0 && (
              <span className="ml-1 text-xs bg-muted px-1.5 py-0.5 rounded-full">{typeBreakdown.batch}</span>
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value={callType} className="mt-6 space-y-8">
          {/* Primary metrics */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label={t("analytics.totalCalls")}
              value={totalCalls.toLocaleString()}
              icon={Phone}
              accent="indigo"
              sparklineData={totalCallsSparkline}
              testId="metric-total-calls"
            />
            <StatCard
              label={t("analytics.successRate")}
              value={`${successRate}%`}
              icon={TrendingUp}
              accent="emerald"
              testId="metric-success-rate"
            />
            <StatCard
              label={t("analytics.qualifiedLeads")}
              value={qualifiedLeads.toLocaleString()}
              icon={Users}
              accent="blue"
              testId="metric-qualified-leads"
            />
            <StatCard
              label={t("analytics.avgDurationLabel")}
              value={formatDuration(avgDuration)}
              icon={Clock}
              accent="violet"
              hint={t("analytics.minutesPerCall")}
              testId="metric-avg-duration"
            />
          </div>

          {/* Call analytics */}
          <div className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {t("analytics.callAnalytics", { defaultValue: "Call Analytics" })}
            </h2>
            <ChartCard
              title={getCallVolumeTitle()}
              isEmpty={formattedDailyCalls.length === 0}
              emptyLabel={t("analytics.noData")}
              height={280}
            >
              <div data-testid="chart-calls-this-week" className="h-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={formattedDailyCalls} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border/40" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} width={40} allowDecimals={false} />
                    <Tooltip contentStyle={chartTooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                    <Bar dataKey="value" fill="hsl(var(--primary))" radius={[6, 6, 0, 0]} maxBarSize={40} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>
          </div>

          {/* Lead analytics */}
          <div className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {t("analytics.leadAnalytics", { defaultValue: "Lead Analytics" })}
            </h2>
            <ChartCard
              title={t("analytics.leadDistribution")}
              isEmpty={leadDistribution.length === 0}
              emptyLabel={t("analytics.noData")}
              height={280}
            >
              <div data-testid="chart-lead-distribution" className="flex h-full flex-col">
                <ResponsiveContainer width="100%" height="80%">
                  <PieChart>
                    <Pie data={leadDistribution} cx="50%" cy="50%" innerRadius={50} outerRadius={80} paddingAngle={3} dataKey="value">
                      {leadDistribution.map((entry, index) => (
                        <Cell key={`lead-cell-${index}`} fill={leadColor(entry.name)} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value: number, name: string) => [`${value} (${totalLeads ? ((value / totalLeads) * 100).toFixed(0) : 0}%)`, name]}
                      contentStyle={chartTooltipStyle}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="flex flex-wrap justify-center gap-3">
                  {leadDistribution.map((item, index) => (
                    <div key={index} className="flex items-center gap-1.5">
                      <div className="w-2 h-2 rounded-full" style={{ backgroundColor: leadColor(item.name) }} />
                      <span className="text-xs text-muted-foreground">{item.name}</span>
                      <span className="text-xs font-medium">{item.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            </ChartCard>
          </div>

          {/* Campaign analytics */}
          <div className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {t("analytics.campaignAnalytics", { defaultValue: "Campaign Analytics" })}
            </h2>
            <ChartCard
              title={t("analytics.campaignSuccessRate")}
              isEmpty={campaignPerformance.length === 0}
              emptyLabel={t("analytics.noCampaigns")}
              height={280}
            >
              <div data-testid="chart-campaign-success" className="h-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={campaignPerformance} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-border/40" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} width={40} unit="%" />
                    <Tooltip contentStyle={chartTooltipStyle} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} formatter={(value: number) => [`${value}%`, t("analytics.campaignSuccessRate")]} />
                    <Bar dataKey="value" fill="hsl(var(--primary))" radius={[6, 6, 0, 0]} maxBarSize={40} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>
          </div>

          {/* Sentiment */}
          <div className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
              {t("analytics.sentiment", { defaultValue: "Sentiment" })}
            </h2>
            <ChartCard
              title={t("analytics.sentimentAnalysis")}
              isEmpty={sentimentDistribution.length === 0}
              emptyLabel={t("analytics.noData")}
              height={280}
            >
              <div data-testid="chart-sentiment-analysis" className="flex h-full flex-col">
                <ResponsiveContainer width="100%" height="80%">
                  <PieChart>
                    <Pie data={sentimentDistribution} cx="50%" cy="50%" innerRadius={50} outerRadius={80} paddingAngle={3} dataKey="value">
                      {sentimentDistribution.map((entry, index) => (
                        <Cell key={`sentiment-cell-${index}`} fill={sentimentColor(entry.name)} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(value: number, name: string) => [`${value} (${totalSentiment ? ((value / totalSentiment) * 100).toFixed(0) : 0}%)`, name]}
                      contentStyle={chartTooltipStyle}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="flex flex-wrap justify-center gap-3">
                  {sentimentDistribution.map((item, index) => (
                    <div key={index} className="flex items-center gap-1.5">
                      <div className="w-2 h-2 rounded-full" style={{ backgroundColor: sentimentColor(item.name) }} />
                      <span className="text-xs text-muted-foreground">{item.name}</span>
                      <span className="text-xs font-medium">{item.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            </ChartCard>
          </div>

          {callType === "all" && typeBreakdown.total > 0 && (
            <DataCard title={t("analytics.callTypeBreakdown")}>
              <div className="space-y-3">
                {[
                  { label: t("analytics.callTypes.incoming"), icon: PhoneIncoming, count: typeBreakdown.incoming, testId: "breakdown-incoming" },
                  { label: t("analytics.callTypes.outgoing"), icon: PhoneOutgoing, count: typeBreakdown.outgoing, testId: "breakdown-outgoing" },
                  { label: t("analytics.callTypes.campaigns"), icon: Target, count: typeBreakdown.batch, testId: "breakdown-campaigns" },
                ].map((row) => {
                  const pct = typeBreakdown.total > 0 ? Math.min(100, Math.round((row.count / typeBreakdown.total) * 100)) : 0;
                  return (
                    <div key={row.label} className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <row.icon className="h-3.5 w-3.5 text-muted-foreground" />
                          <span className="text-sm font-medium text-foreground">{row.label}</span>
                        </div>
                        <span className="text-sm font-semibold tabular-nums text-foreground" data-testid={row.testId}>{row.count}</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </DataCard>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
