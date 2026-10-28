import { useQuery } from "@tanstack/react-query";
import { useParams, useLocation } from "wouter";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { DataCard } from "@/components/layout/DataCard";
import { ChartCard } from "@/components/layout/ChartCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState } from "@/components/layout/LoadingState";
import {
  ArrowLeft, CheckCircle2, XCircle, Clock, Users, User, Mail, Layers, Eye, Target, TrendingUp,
  PhoneCall, Flame, ThermometerSun, Snowflake, Sparkles, CalendarDays,
} from "lucide-react";
import {
  ResponsiveContainer, AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from "recharts";
import { format } from "date-fns";
import { useTranslation } from "react-i18next";

interface Contact {
  id: string;
  firstName: string;
  lastName?: string;
  phone: string;
  email?: string;
  customFields?: Record<string, any>;
  status: string;
  createdAt: string;
}

interface Call {
  id: string;
  contactId: string | null;
  status: string;
  duration: number | null;
  startedAt: string | null;
  endedAt: string | null;
  classification: string | null;
  sentiment: string | null;
}

interface CampaignOwner {
  id: string;
  name: string;
  email: string;
}

interface Campaign {
  id: string;
  name: string;
  type: string;
  status: string;
  totalContacts: number;
  completedCalls: number;
  successfulCalls: number;
  failedCalls: number;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  batchJobId: string | null;
  batchJobStatus: string | null;
  owner?: CampaignOwner;
}

interface BatchJobStats {
  pending: number;
  scheduled: number;
  dispatched: number;
  in_progress: number;
  completed: number;
  failed: number;
  total: number;
  progress: number;
}

const CHART_BLUE = "hsl(var(--chart-1))";
const CHART_COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))"];

const chartTooltipStyle = {
  contentStyle: {
    backgroundColor: "hsl(var(--popover))",
    border: "1px solid hsl(var(--border))",
    borderRadius: "8px",
    boxShadow: "0 4px 6px -1px rgba(0, 0, 0, 0.1)",
  },
  labelStyle: { color: "hsl(var(--foreground))" },
};

export default function AdminCampaignDetail() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [, setLocation] = useLocation();

  const { data: campaign, isLoading: campaignLoading } = useQuery<Campaign>({
    queryKey: [`/api/admin/campaigns/${id}`],
    enabled: !!id,
    refetchInterval: (query) => {
      const data = query.state.data as Campaign | undefined;
      return data?.status === "running" || data?.status === "in-progress" ? 5000 : false;
    },
  });

  const { data: contacts = [], isLoading: contactsLoading } = useQuery<Contact[]>({
    queryKey: [`/api/admin/campaigns/${id}/contacts`],
    enabled: !!id,
    refetchInterval: (query) => {
      return campaign?.status === "running" || campaign?.status === "in-progress" ? 10000 : false;
    },
  });

  const { data: calls = [] } = useQuery<Call[]>({
    queryKey: [`/api/admin/campaigns/${id}/calls`],
    enabled: !!id,
    refetchInterval: (query) => {
      return campaign?.status === "running" || campaign?.status === "in-progress" ? 5000 : false;
    },
  });

  const { data: batchJobData, isLoading: batchLoading } = useQuery<{ batchJob: any; stats: BatchJobStats }>({
    queryKey: [`/api/admin/campaigns/${id}/batch`],
    enabled: !!id && !!campaign?.batchJobId,
    refetchInterval: (query) => {
      const data = query.state.data;
      const status = data?.batchJob?.status;
      return status === "in_progress" || status === "pending" || status === "scheduled" ? 5000 : false;
    },
  });

  if (campaignLoading || contactsLoading) {
    return (
      <LoadingState />
    );
  }

  if (!campaign) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" onClick={() => setLocation("/admin")} data-testid="button-back">
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to Admin
        </Button>
        <EmptyState
          icon={Target}
          title={t("campaignDetail.notFound")}
          description={t("campaignDetail.notFoundDesc")}
        />
      </div>
    );
  }

  const progress = campaign.totalContacts > 0
    ? Math.round((campaign.completedCalls / campaign.totalContacts) * 100)
    : 0;

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "completed":
        return <Badge className="bg-success/10 text-success border-success/20">{t("campaignDetail.status.completed")}</Badge>;
      case "in_progress":
      case "in-progress":
      case "running":
        return <Badge className="bg-info/10 text-info border-info/20">{t("campaignDetail.status.inProgress")}</Badge>;
      case "pending":
        return <Badge className="bg-warning/10 text-warning border-warning/20">{t("campaignDetail.status.pending")}</Badge>;
      case "scheduled":
        return <Badge variant="secondary">{t("campaignDetail.status.scheduled")}</Badge>;
      case "paused":
        return <Badge variant="outline">Paused</Badge>;
      case "failed":
        return <Badge className="bg-destructive/10 text-destructive border-destructive/20">Failed</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const getCallStatusIcon = (contactId: string) => {
    const call = calls.find(c => c.contactId === contactId);
    if (!call) return <Clock className="h-4 w-4 text-muted-foreground" />;

    switch (call.status) {
      case "completed":
        return <CheckCircle2 className="h-4 w-4 text-success" />;
      case "failed":
      case "no-answer":
      case "busy":
        return <XCircle className="h-4 w-4 text-destructive" />;
      default:
        return <Clock className="h-4 w-4 text-warning" />;
    }
  };

  const getCallStatus = (contactId: string) => {
    const call = calls.find(c => c.contactId === contactId);
    if (!call) return t("campaignDetail.callStatus.pending");

    switch (call.status) {
      case "completed":
        return t("campaignDetail.callStatus.completed");
      case "failed":
        return t("campaignDetail.callStatus.failed");
      case "no-answer":
        return t("campaignDetail.callStatus.noAnswer");
      case "busy":
        return t("campaignDetail.callStatus.busy");
      case "in-progress":
      case "ringing":
        return t("campaignDetail.callStatus.inProgress");
      default:
        return call.status;
    }
  };

  // Derived analytics — computed only from fields the API actually returns
  const hotLeads = calls.filter(c => c.classification === "hot").length;
  const warmLeads = calls.filter(c => c.classification === "warm").length;
  const lostLeads = calls.filter(c => c.classification === "cold" || c.classification === "lost").length;
  const qualifiedLeads = hotLeads + warmLeads;
  const successRate = campaign.completedCalls > 0 ? Math.round((campaign.successfulCalls / campaign.completedCalls) * 100) : 0;

  const connectedCalls = calls.filter(c => !["no-answer", "busy", "failed"].includes(c.status)).length;
  const connectionRateData = [
    { name: t("campaignDetail.analytics.connected", "Connected"), value: connectedCalls },
    { name: t("campaignDetail.analytics.notConnected", "Not connected"), value: Math.max(calls.length - connectedCalls, 0) },
  ];

  const leadConversionData = [
    { name: t("campaignDetail.leads.hot"), value: hotLeads },
    { name: t("campaignDetail.leads.warm"), value: warmLeads },
    { name: t("campaignDetail.leads.lost"), value: lostLeads },
  ];

  const sentimentData = [
    { name: t("campaignDetail.sentiment.positive"), value: calls.filter(c => c.sentiment === "positive").length },
    { name: t("campaignDetail.sentiment.neutral"), value: calls.filter(c => c.sentiment === "neutral").length },
    { name: t("campaignDetail.sentiment.negative"), value: calls.filter(c => c.sentiment === "negative").length },
  ];

  const durationBuckets = [
    { name: "0-30s", min: 0, max: 30 },
    { name: "30-60s", min: 30, max: 60 },
    { name: "1-2m", min: 60, max: 120 },
    { name: "2-5m", min: 120, max: 300 },
    { name: "5m+", min: 300, max: Infinity },
  ];
  const durationData = durationBuckets.map(b => ({
    name: b.name,
    value: calls.filter(c => (c.duration ?? -1) >= b.min && (c.duration ?? -1) < b.max).length,
  }));

  const callsOverTimeData = (() => {
    const byDay = new Map<string, number>();
    calls
      .filter(c => c.startedAt)
      .forEach(c => {
        const day = format(new Date(c.startedAt as string), "MMM d");
        byDay.set(day, (byDay.get(day) || 0) + 1);
      });
    return Array.from(byDay.entries()).map(([name, value]) => ({ name, value }));
  })();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <Button variant="ghost" onClick={() => setLocation("/admin")} data-testid="button-back">
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to Admin
        </Button>
        <Badge variant="outline" className="bg-warning/10 text-warning border-warning/20" data-testid="badge-admin-view">
          <Eye className="h-3 w-3 mr-1" />
          Admin View (Read Only)
        </Badge>
      </div>

      {campaign.owner && (
        <Card className="p-4 bg-muted/50">
          <div className="flex items-center gap-4">
            <div className="p-2 bg-primary/10 rounded-lg">
              <User className="h-5 w-5 text-primary" />
            </div>
            <div>
              <p className="text-sm text-muted-foreground">Campaign Owner</p>
              <div className="flex items-center gap-2">
                <p className="font-medium">{campaign.owner.name}</p>
                <span className="text-muted-foreground">•</span>
                <div className="flex items-center gap-1 text-sm text-muted-foreground">
                  <Mail className="h-3 w-3" />
                  {campaign.owner.email}
                </div>
              </div>
            </div>
          </div>
        </Card>
      )}

      <PageHeader
        title={campaign.name}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
            {getStatusBadge(campaign.status)}
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <CalendarDays className="h-3.5 w-3.5" />
              {format(new Date(campaign.createdAt), "MMM d, yyyy")}
            </span>
          </span>
        }
        icon={Target}
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <StatCard
          testId="card-recipients"
          label={t("campaignDetail.labels.totalRecipients")}
          value={campaign.totalContacts}
          icon={Users}
          accent="indigo"
        />
        <StatCard
          testId="card-calls"
          label={t("campaignDetail.summary.calls", "Calls")}
          value={campaign.completedCalls}
          icon={PhoneCall}
          accent="blue"
          hint={`${progress}% ${t("campaignDetail.summary.ofRecipients", "of recipients")}`}
        />
        <StatCard
          testId="card-qualified-leads"
          label={t("campaignDetail.summary.qualifiedLeads", "Qualified Leads")}
          value={qualifiedLeads}
          icon={Sparkles}
          accent="amber"
          hint={`${calls.length > 0 ? Math.round((qualifiedLeads / calls.length) * 100) : 0}% ${t("campaignDetail.leads.ofLeads")}`}
        />
        <StatCard
          testId="card-success-rate"
          label={t("campaignDetail.stats.successRate", "success rate")}
          value={`${successRate}%`}
          icon={TrendingUp}
          accent="emerald"
        />
      </div>

      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList className="sticky top-0 z-10 -mx-4 px-4 md:-mx-6 md:px-6 lg:-mx-8 lg:px-8 py-2 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80 border-b border-border">
          <TabsTrigger value="overview" data-testid="tab-overview">{t("campaignDetail.tabs.overview")}</TabsTrigger>
          <TabsTrigger value="analytics" data-testid="tab-analytics">{t("campaignDetail.tabs.analytics")}</TabsTrigger>
          <TabsTrigger value="recipients" data-testid="tab-recipients">{t("campaignDetail.tabs.recipients")}</TabsTrigger>
          <TabsTrigger value="lead-quality" data-testid="tab-lead-quality">{t("campaignDetail.tabs.leadQuality")}</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          <DataCard title={t("campaignDetail.summary.health", "Campaign Health")} icon={TrendingUp}>
            <div className="space-y-4">
              <div>
                <div className="flex justify-between text-sm mb-2">
                  <span className="text-muted-foreground">{t("campaignDetail.summary.recipientsContacted", "Recipients contacted")}</span>
                  <span className="font-medium" data-testid="text-recipients-contacted">
                    {campaign.completedCalls} / {campaign.totalContacts}
                  </span>
                </div>
                <Progress value={progress} className="h-2" />
              </div>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm pt-2">
                <div data-testid="card-successful-calls">
                  <p className="text-muted-foreground">{t("campaignDetail.stats.successfulCalls")}</p>
                  <p className="text-lg font-semibold text-success" data-testid="text-successful-calls-count">{campaign.successfulCalls}</p>
                </div>
                <div data-testid="card-failed-calls">
                  <p className="text-muted-foreground">{t("campaignDetail.stats.failedCalls")}</p>
                  <p className="text-lg font-semibold text-destructive" data-testid="text-failed-calls-count">{campaign.failedCalls}</p>
                </div>
                <div data-testid="card-pending-calls">
                  <p className="text-muted-foreground">{t("campaignDetail.stats.pendingCalls")}</p>
                  <p className="text-lg font-semibold text-warning" data-testid="text-pending-calls-count">{campaign.totalContacts - campaign.completedCalls}</p>
                </div>
              </div>
            </div>
          </DataCard>

          <DataCard title={t("campaignDetail.sections.campaignDetails")} icon={Target}>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-muted-foreground">{t("campaignDetail.labels.campaignType")}</p>
                <p className="font-medium capitalize">{campaign.type}</p>
              </div>
              <div>
                <p className="text-muted-foreground">{t("campaignDetail.labels.created")}</p>
                <p className="font-medium">
                  {format(new Date(campaign.createdAt), "MMM d, yyyy")}
                </p>
              </div>
              {campaign.completedAt && (
                <div>
                  <p className="text-muted-foreground">{t("campaignDetail.labels.completed")}</p>
                  <p className="font-medium">
                    {format(new Date(campaign.completedAt), "MMM d, yyyy 'at' h:mm a")}
                  </p>
                </div>
              )}
              {campaign.batchJobId && (
                <div>
                  <p className="text-muted-foreground">Batch Job ID</p>
                  <p className="font-mono text-xs">{campaign.batchJobId}</p>
                </div>
              )}
            </div>
          </DataCard>

          {campaign.batchJobId && (
            <Card className="p-6" data-testid="card-batch-job-status">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold flex items-center gap-2">
                  <Layers className="h-5 w-5" />
                  {t("campaignDetail.batch.title")}
                </h3>
              </div>

              {batchLoading ? (
                <div className="flex items-center justify-center py-4">
                  <Clock className="h-6 w-6 text-muted-foreground animate-pulse" />
                </div>
              ) : batchJobData?.batchJob && batchJobData.stats ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div className="p-4 rounded-lg bg-muted/50">
                      <p className="text-sm text-muted-foreground">{t("campaignDetail.batch.pending")}</p>
                      <p className="text-2xl font-semibold">{batchJobData.stats.pending}</p>
                    </div>
                    <div className="p-4 rounded-lg bg-info/10">
                      <p className="text-sm text-muted-foreground">{t("campaignDetail.batch.inProgress")}</p>
                      <p className="text-2xl font-semibold text-info">{batchJobData.stats.in_progress}</p>
                    </div>
                    <div className="p-4 rounded-lg bg-success/10">
                      <p className="text-sm text-muted-foreground">{t("campaignDetail.batch.completed")}</p>
                      <p className="text-2xl font-semibold text-success">{batchJobData.stats.completed}</p>
                    </div>
                    <div className="p-4 rounded-lg bg-destructive/10">
                      <p className="text-sm text-muted-foreground">{t("campaignDetail.batch.failed")}</p>
                      <p className="text-2xl font-semibold text-destructive">{batchJobData.stats.failed}</p>
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm text-muted-foreground">{t("campaignDetail.labels.progress")}</span>
                      <span className="text-sm font-medium">{batchJobData.stats.progress}%</span>
                    </div>
                    <Progress value={batchJobData.stats.progress} />
                  </div>
                </div>
              ) : (
                <div className="text-center py-4 text-muted-foreground">
                  <p>{t("campaignDetail.batch.unavailable")}</p>
                  <p className="text-xs mt-1">{t("campaignDetail.batch.jobId")}: {campaign.batchJobId}</p>
                </div>
              )}
            </Card>
          )}
        </TabsContent>

        <TabsContent value="analytics" className="space-y-4">
          <ChartCard
            title={t("campaignDetail.analytics.callsOverTime", "Calls Over Time")}
            isEmpty={callsOverTimeData.length === 0}
            height={260}
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={callsOverTimeData}>
                <defs>
                  <linearGradient id="adminCampaignAreaGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={CHART_BLUE} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={CHART_BLUE} stopOpacity={0.03} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" className="stroke-border/50" vertical={false} />
                <XAxis dataKey="name" className="text-xs" tick={{ fill: "hsl(var(--muted-foreground))" }} axisLine={{ stroke: "hsl(var(--border))" }} />
                <YAxis allowDecimals={false} className="text-xs" tick={{ fill: "hsl(var(--muted-foreground))" }} axisLine={{ stroke: "hsl(var(--border))" }} />
                <Tooltip {...chartTooltipStyle} />
                <Area type="monotone" dataKey="value" name={t("campaignDetail.summary.calls", "Calls")} stroke={CHART_BLUE} strokeWidth={2} fill="url(#adminCampaignAreaGradient)" />
              </AreaChart>
            </ResponsiveContainer>
          </ChartCard>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <ChartCard
              title={t("campaignDetail.analytics.connectionRate", "Connection Rate")}
              isEmpty={calls.length === 0}
            >
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={connectionRateData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={60} outerRadius={95} paddingAngle={2}>
                    {connectionRateData.map((_, i) => (
                      <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Legend />
                  <Tooltip {...chartTooltipStyle} />
                </PieChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard
              title={t("campaignDetail.analytics.leadConversion", "Lead Conversion")}
              isEmpty={calls.length === 0}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={leadConversionData}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border/50" vertical={false} />
                  <XAxis dataKey="name" className="text-xs" tick={{ fill: "hsl(var(--muted-foreground))" }} axisLine={{ stroke: "hsl(var(--border))" }} />
                  <YAxis allowDecimals={false} className="text-xs" tick={{ fill: "hsl(var(--muted-foreground))" }} axisLine={{ stroke: "hsl(var(--border))" }} />
                  <Tooltip {...chartTooltipStyle} />
                  <Bar dataKey="value" name={t("campaignDetail.tabs.leadQuality")} fill={CHART_BLUE} radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard
              title={t("campaignDetail.analytics.sentimentAnalysis")}
              isEmpty={calls.length === 0}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={sentimentData}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border/50" vertical={false} />
                  <XAxis dataKey="name" className="text-xs" tick={{ fill: "hsl(var(--muted-foreground))" }} axisLine={{ stroke: "hsl(var(--border))" }} />
                  <YAxis allowDecimals={false} className="text-xs" tick={{ fill: "hsl(var(--muted-foreground))" }} axisLine={{ stroke: "hsl(var(--border))" }} />
                  <Tooltip {...chartTooltipStyle} />
                  <Bar dataKey="value" name={t("campaignDetail.analytics.sentimentAnalysis")} fill={CHART_BLUE} radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>

            <ChartCard
              title={t("campaignDetail.analytics.callDuration", "Call Duration")}
              isEmpty={calls.every(c => c.duration == null)}
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={durationData}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border/50" vertical={false} />
                  <XAxis dataKey="name" className="text-xs" tick={{ fill: "hsl(var(--muted-foreground))" }} axisLine={{ stroke: "hsl(var(--border))" }} />
                  <YAxis allowDecimals={false} className="text-xs" tick={{ fill: "hsl(var(--muted-foreground))" }} axisLine={{ stroke: "hsl(var(--border))" }} />
                  <Tooltip {...chartTooltipStyle} />
                  <Bar dataKey="value" name={t("campaignDetail.analytics.callDuration", "Call Duration")} fill={CHART_BLUE} radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </ChartCard>
          </div>
        </TabsContent>

        <TabsContent value="recipients">
          <Card>
            <div className="p-4 border-b">
              <div className="flex items-center gap-2">
                <Users className="h-5 w-5 text-muted-foreground" />
                <h3 className="font-semibold">{t("campaignDetail.sections.recipients")}</h3>
                <Badge variant="secondary">{contacts.length}</Badge>
              </div>
            </div>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("campaignDetail.table.name")}</TableHead>
                    <TableHead>{t("campaignDetail.table.phone")}</TableHead>
                    <TableHead>{t("campaignDetail.table.email")}</TableHead>
                    <TableHead>{t("campaignDetail.table.status")}</TableHead>
                    <TableHead>{t("campaignDetail.recipients.actions")}</TableHead>
                  </TableRow>
                </TableHeader>
              <TableBody>
                {contacts.slice(0, 50).map((contact) => {
                  const call = calls.find(c => c.contactId === contact.id);
                  return (
                    <TableRow key={contact.id} data-testid={`row-contact-${contact.id}`}>
                      <TableCell className="font-medium">
                        {contact.firstName} {contact.lastName || ""}
                      </TableCell>
                      <TableCell>{contact.phone}</TableCell>
                      <TableCell className="text-muted-foreground">{contact.email || "-"}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {getCallStatusIcon(contact.id)}
                          <span className="text-sm">{getCallStatus(contact.id)}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        {call && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setLocation(`/app/calls/${call.id}`)}
                            data-testid={`button-view-call-${contact.id}`}
                          >
                            <PhoneCall className="h-4 w-4 mr-2" />
                            {t("common.view")}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
              </Table>
            </div>
            {contacts.length > 50 && (
              <div className="p-4 border-t text-center text-sm text-muted-foreground">
                Showing 50 of {contacts.length} recipients
              </div>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="lead-quality" className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <StatCard
              testId="card-hot-leads"
              label={t("campaignDetail.leads.hotLeads")}
              value={hotLeads}
              valueTestId="text-hot-leads-count"
              icon={Flame}
              accent="rose"
              hint={`${calls.length > 0 ? Math.round((hotLeads / calls.length) * 100) : 0}% ${t("campaignDetail.leads.ofLeads")}`}
            />

            <StatCard
              testId="card-warm-leads"
              label={t("campaignDetail.leads.warmLeads")}
              value={warmLeads}
              valueTestId="text-warm-leads-count"
              icon={ThermometerSun}
              accent="amber"
              hint={`${calls.length > 0 ? Math.round((warmLeads / calls.length) * 100) : 0}% ${t("campaignDetail.leads.ofLeads")}`}
            />

            <StatCard
              testId="card-lost-leads"
              label={t("campaignDetail.leads.lostLeads")}
              value={lostLeads}
              valueTestId="text-lost-leads-count"
              icon={Snowflake}
              accent="blue"
              hint={`${calls.length > 0 ? Math.round((lostLeads / calls.length) * 100) : 0}% ${t("campaignDetail.leads.ofLeads")}`}
            />
          </div>

          <Card className="p-6">
            <h3 className="text-lg font-semibold mb-4">{t("campaignDetail.leads.classificationDetails")}</h3>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("campaignDetail.leads.contact")}</TableHead>
                    <TableHead>{t("campaignDetail.leads.phone")}</TableHead>
                    <TableHead>{t("campaignDetail.leads.classification")}</TableHead>
                    <TableHead>{t("campaignDetail.leads.sentiment")}</TableHead>
                    <TableHead>{t("campaignDetail.leads.callDuration")}</TableHead>
                    <TableHead>{t("campaignDetail.recipients.actions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {calls
                    .filter(call => call.classification === "hot" || call.classification === "warm" || call.classification === "cold" || call.classification === "lost")
                    .map((call) => {
                      const contact = contacts.find(c => c.id === call.contactId);
                      return (
                        <TableRow key={call.id} data-testid={`row-lead-${call.id}`}>
                          <TableCell className="font-medium">
                            {contact && contact.firstName && contact.firstName.toLowerCase() !== "unknown"
                              ? `${contact.firstName} ${contact.lastName || ""}`
                              : (contact?.phone || "—")}
                          </TableCell>
                          <TableCell className="font-mono text-sm">
                            {contact?.phone || "—"}
                          </TableCell>
                          <TableCell>
                            {call.classification === "hot" && (
                              <Badge className="bg-destructive/10 text-destructive border-destructive/20">
                                <Flame className="h-3 w-3 mr-1" />
                                {t("campaignDetail.leads.hot")}
                              </Badge>
                            )}
                            {call.classification === "warm" && (
                              <Badge className="bg-warning/10 text-warning border-warning/20">
                                <ThermometerSun className="h-3 w-3 mr-1" />
                                {t("campaignDetail.leads.warm")}
                              </Badge>
                            )}
                            {(call.classification === "cold" || call.classification === "lost") && (
                              <Badge className="bg-info/10 text-info border-info/20">
                                <Snowflake className="h-3 w-3 mr-1" />
                                {t("campaignDetail.leads.lost")}
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell>
                            {call.sentiment && (
                              <Badge variant="outline" className="text-xs">
                                {call.sentiment}
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="font-mono text-sm">
                            {call.duration ? `${Math.floor(call.duration / 60)}:${(call.duration % 60).toString().padStart(2, "0")}` : "—"}
                          </TableCell>
                          <TableCell>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setLocation(`/app/calls/${call.id}`)}
                              data-testid={`button-view-lead-call-${call.id}`}
                            >
                              <PhoneCall className="h-4 w-4 mr-2" />
                              {t("campaignDetail.leads.viewCall")}
                            </Button>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  {calls.filter(c => c.classification === "hot" || c.classification === "warm" || c.classification === "cold" || c.classification === "lost").length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                        {t("campaignDetail.leads.noClassifiedLeads")}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
