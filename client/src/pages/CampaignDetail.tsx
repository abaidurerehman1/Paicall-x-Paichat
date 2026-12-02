import { CampaignOutcomes } from "@/components/campaigns/CampaignOutcomes";
import { CampaignDialing } from "@/components/campaigns/CampaignDialing";
import { CampaignAnalytics } from "@/components/campaigns/CampaignAnalytics";
import { CampaignVariants } from "@/components/campaigns/CampaignVariants";
import { CampaignQuickActions } from "@/components/campaigns/CampaignQuickActions";
import { RemoveContactButton, canRemoveContacts } from "@/components/campaigns/RemoveContactButton";
import { useQuery, useMutation } from "@tanstack/react-query";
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
  ArrowLeft, PhoneCall, Download, CheckCircle2, XCircle, Clock, Loader2, TrendingUp, Users, Target,
  Pause, StopCircle, Play, Flame, ThermometerSun, Snowflake, RotateCcw, Layers, Bot, Phone,
  CalendarCheck, CalendarDays, Sparkles,
} from "lucide-react";
import {
  ResponsiveContainer, AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from "recharts";
import { format } from "date-fns";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { usePluginStatus } from "@/hooks/use-plugin-status";
import { useTranslation } from "react-i18next";
import { AuthStorage } from "@/lib/auth-storage";
import { EntityTasks } from "@/components/tasks/TaskParts";
import { timeIn } from "@/components/campaigns/TimezoneSelect";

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

interface Campaign {
  id: string;
  name: string;
  type: string;
  status: string;
  agentId?: string | null;
  phoneNumberId?: string | null;
  sipPhoneNumberId?: string | null;
  plivoPhoneNumberId?: string | null;
  totalContacts: number;
  completedCalls: number;
  successfulCalls: number;
  failedCalls: number;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  batchJobId: string | null;
  batchJobStatus: string | null;
  retryEnabled: boolean;
  scheduledFor?: string | null;
  scheduleEnabled?: boolean;
  scheduleTimeStart?: string | null;
  scheduleTimeEnd?: string | null;
  scheduleDays?: string[] | null;
  scheduleTimezone?: string | null;
}

interface Agent {
  id: string;
  name: string;
  type: string;
  telephonyProvider?: string | null;
  voiceTone?: string | null;
  personality?: string | null;
}

interface PhoneNumber {
  id: string;
  phoneNumber: string;
  friendlyName?: string;
  label?: string;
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

export default function CampaignDetail() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [, setLocation] = useLocation();
  const { toast } = useToast();

  const { data: campaign, isLoading: campaignLoading } = useQuery<Campaign>({
    queryKey: [`/api/campaigns/${id}`],
    enabled: !!id,
    refetchInterval: (query) => {
      const data = query.state.data as Campaign | undefined;
      return data?.status === "running" || data?.status === "in-progress" ? 3000 : false;
    },
  });

  const { data: contacts = [], isLoading: contactsLoading } = useQuery<Contact[]>({
    queryKey: [`/api/campaigns/${id}/contacts`],
    enabled: !!id,
    refetchInterval: (query) => {
      return campaign?.status === "running" || campaign?.status === "in-progress" ? 5000 : false;
    },
  });

  const { data: calls = [] } = useQuery<Call[]>({
    queryKey: [`/api/campaigns/${id}/calls`],
    enabled: !!id,
    refetchInterval: (query) => {
      return campaign?.status === "running" || campaign?.status === "in-progress" ? 3000 : false;
    },
  });

  const { data: agents = [] } = useQuery<Agent[]>({
    queryKey: ["/api/agents"],
  });

  const { data: phoneNumbers = [] } = useQuery<PhoneNumber[]>({
    queryKey: ["/api/phone-numbers"],
  });

  const { data: plivoPhoneNumbers = [] } = useQuery<PhoneNumber[]>({
    queryKey: ["/api/plivo/phone-numbers"],
  });

  // SIP numbers exist only with the SIP plugin (its API is absent otherwise).
  const { isSipPluginEnabled } = usePluginStatus();
  const { data: sipPhoneNumbersResponse } = useQuery<{ success: boolean; data: PhoneNumber[] }>({
    queryKey: ["/api/sip/phone-numbers"],
    enabled: isSipPluginEnabled,
  });
  const sipPhoneNumbers = sipPhoneNumbersResponse?.data || [];

  const pauseMutation = useMutation({
    mutationFn: async () => apiRequest("POST", `/api/campaigns/${id}/pause`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${id}`] });
      toast({
        title: t("campaignDetail.toast.campaignPaused"),
        description: t("campaignDetail.toast.campaignPausedDesc"),
      });
    },
    onError: () => {
      toast({
        title: t("campaignDetail.toast.pauseFailed"),
        description: t("common.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const resumeMutation = useMutation({
    mutationFn: async () => apiRequest("POST", `/api/campaigns/${id}/resume`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${id}`] });
      toast({
        title: t("campaignDetail.toast.campaignResumed"),
        description: t("campaignDetail.toast.campaignResumedDesc"),
      });
    },
    onError: (error: Error) => {
      toast({
        title: t("campaignDetail.toast.resumeFailed"),
        description: error.message || t("common.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const stopMutation = useMutation({
    mutationFn: async () => apiRequest("POST", `/api/campaigns/${id}/stop`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${id}`] });
      toast({
        title: t("campaignDetail.toast.campaignStopped"),
        description: t("campaignDetail.toast.campaignStoppedDesc"),
      });
    },
    onError: () => {
      toast({
        title: t("campaignDetail.toast.stopFailed"),
        description: t("common.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const cancelBatchMutation = useMutation({
    mutationFn: async () => apiRequest("POST", `/api/campaigns/${id}/batch/cancel`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${id}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${id}/batch`] });
      toast({
        title: t("campaignDetail.toast.batchCancelled"),
        description: t("campaignDetail.toast.batchCancelledDesc"),
      });
    },
    onError: (error: any) => {
      toast({
        title: t("campaignDetail.toast.batchCancelFailed"),
        description: error.message || t("common.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const retryBatchMutation = useMutation({
    mutationFn: async () => apiRequest("POST", `/api/campaigns/${id}/batch/retry`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${id}`] });
      queryClient.invalidateQueries({ queryKey: [`/api/campaigns/${id}/batch`] });
      toast({
        title: t("campaignDetail.toast.retryInitiated"),
        description: t("campaignDetail.toast.retryInitiatedDesc"),
      });
    },
    onError: (error: any) => {
      toast({
        title: t("campaignDetail.toast.retryFailed"),
        description: error.message || t("common.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const { data: batchJobData, isLoading: batchLoading } = useQuery<{ batchJob: any; stats: BatchJobStats }>({
    queryKey: [`/api/campaigns/${id}/batch`],
    enabled: !!id && !!campaign?.batchJobId,
    refetchInterval: (query) => {
      const data = query.state.data;
      const status = data?.batchJob?.status;
      return status === "in_progress" || status === "pending" || status === "scheduled" ? 5000 : false;
    },
  });

  const handleExportCSV = async () => {
    try {
      const headers: Record<string, string> = {};
      const authHeader = AuthStorage.getAuthHeader();
      if (authHeader) {
        headers["Authorization"] = authHeader;
      }

      const response = await fetch(`/api/campaigns/${id}/export`, {
        headers
      });

      if (!response.ok) {
        throw new Error("Failed to export campaign");
      }

      const contentDisposition = response.headers.get("Content-Disposition");
      let filename = `campaign-export-${new Date().toISOString().split("T")[0]}.csv`;
      if (contentDisposition) {
        const filenameMatch = contentDisposition.match(/filename="(.+)"/);
        if (filenameMatch) {
          filename = filenameMatch[1];
        }
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      toast({
        title: t("campaignDetail.toast.exportSuccess"),
        description: t("campaignDetail.toast.exportSuccessDesc"),
      });
    } catch (error) {
      toast({
        title: t("campaignDetail.toast.exportFailed"),
        description: t("campaignDetail.toast.exportFailedDesc"),
        variant: "destructive",
      });
    }
  };

  if (campaignLoading || contactsLoading) {
    return (
      <LoadingState />
    );
  }

  if (!campaign) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" onClick={() => setLocation("/app/campaigns")} data-testid="button-back">
          <ArrowLeft className="h-4 w-4 mr-2" />
          {t("campaignDetail.backToCampaigns")}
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

  const agent = agents.find(a => a.id === campaign.agentId);
  const phoneLabel = (() => {
    if (campaign.sipPhoneNumberId) {
      const p = sipPhoneNumbers.find(p => p.id === campaign.sipPhoneNumberId);
      return p?.label || p?.phoneNumber;
    }
    if (campaign.plivoPhoneNumberId) {
      const p = plivoPhoneNumbers.find(p => p.id === campaign.plivoPhoneNumberId);
      return p?.friendlyName || p?.phoneNumber;
    }
    if (campaign.phoneNumberId) {
      const p = phoneNumbers.find(p => p.id === campaign.phoneNumberId);
      return p?.friendlyName || p?.phoneNumber;
    }
    return undefined;
  })();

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
        return <Badge variant="outline">{t("campaignDetail.status.paused")}</Badge>;
      case "failed":
        return <Badge className="bg-destructive/10 text-destructive border-destructive/20">{t("common.failed", "Failed")}</Badge>;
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

  const dayLabels: Record<string, string> = {
    monday: t("campaignDetail.schedule.monday", "Mon"),
    tuesday: t("campaignDetail.schedule.tuesday", "Tue"),
    wednesday: t("campaignDetail.schedule.wednesday", "Wed"),
    thursday: t("campaignDetail.schedule.thursday", "Thu"),
    friday: t("campaignDetail.schedule.friday", "Fri"),
    saturday: t("campaignDetail.schedule.saturday", "Sat"),
    sunday: t("campaignDetail.schedule.sunday", "Sun"),
  };

  return (
    <div className="space-y-6">
      <Button variant="ghost" onClick={() => setLocation("/app/campaigns")} className="-ml-2" data-testid="button-back">
        <ArrowLeft className="h-4 w-4 mr-2" />
        {t("campaignDetail.backToCampaigns")}
      </Button>

      <PageHeader
        title={campaign.name}
        description={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
            {getStatusBadge(campaign.status)}
            {agent && (
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Bot className="h-3.5 w-3.5" />
                {agent.name}
              </span>
            )}
            {phoneLabel && (
              <span className="flex items-center gap-1 text-xs text-muted-foreground">
                <Phone className="h-3.5 w-3.5" />
                {phoneLabel}
              </span>
            )}
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <CalendarDays className="h-3.5 w-3.5" />
              {format(new Date(campaign.createdAt), "MMM d, yyyy")}
            </span>
          </span>
        }
        icon={Target}
        actions={
          <>
          {(campaign.status === "in-progress" || campaign.status === "in_progress" || campaign.status === "running") && (
            <Button
              variant="outline"
              data-testid="button-pause"
              onClick={() => pauseMutation.mutate()}
              disabled={pauseMutation.isPending}
            >
              {pauseMutation.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Pause className="h-4 w-4 mr-2" />
              )}
              {t("campaignDetail.actions.pauseCampaign")}
            </Button>
          )}
          {campaign.status === "paused" && (
            <Button
              variant="outline"
              data-testid="button-resume"
              onClick={() => resumeMutation.mutate()}
              disabled={resumeMutation.isPending}
            >
              {resumeMutation.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <Play className="h-4 w-4 mr-2" />
              )}
              {t("campaignDetail.actions.resumeCampaign")}
            </Button>
          )}
          {campaign.status === "failed" && (
            <Button
              variant="outline"
              data-testid="button-retry"
              onClick={() => resumeMutation.mutate()}
              disabled={resumeMutation.isPending}
            >
              {resumeMutation.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <RotateCcw className="h-4 w-4 mr-2" />
              )}
              {t("campaignDetail.actions.retryCampaign", "Retry Campaign")}
            </Button>
          )}
          {(campaign.status === "in-progress" || campaign.status === "in_progress" || campaign.status === "running" || campaign.status === "paused" || campaign.status === "pending") && (
            <Button
              variant="destructive"
              data-testid="button-stop"
              onClick={() => stopMutation.mutate()}
              disabled={stopMutation.isPending}
            >
              {stopMutation.isPending ? (
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              ) : (
                <StopCircle className="h-4 w-4 mr-2" />
              )}
              {t("campaignDetail.actions.stopCampaign")}
            </Button>
          )}
          <CampaignQuickActions campaignId={campaign.id} canAddContacts={campaign.status !== "completed"} />
          <Button variant="outline" onClick={handleExportCSV} data-testid="button-export">
            <Download className="h-4 w-4 mr-2" />
            {t("campaignDetail.actions.exportCSV")}
          </Button>
          </>
        }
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
          <TabsTrigger value="ab-test" data-testid="tab-ab-test">A/B test</TabsTrigger>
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

          <EntityTasks link={{ campaignId: campaign.id }} title="Tasks" defaultType="follow_up" description="Follow-ups and other work for this campaign." />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <DataCard title={t("campaignDetail.schedule.title", "Campaign Schedule")} icon={CalendarCheck}>
              <div className="space-y-3 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">{t("campaignDetail.labels.created")}</span>
                  <span className="font-medium">{format(new Date(campaign.createdAt), "MMM d, yyyy 'at' h:mm a")}</span>
                </div>
                {campaign.scheduledFor && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t("campaignDetail.schedule.scheduledFor", "Scheduled for")}</span>
                    <span className="font-medium">{format(new Date(campaign.scheduledFor), "MMM d, yyyy 'at' h:mm a")}</span>
                  </div>
                )}
                {campaign.startedAt && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t("campaignDetail.labels.started")}</span>
                    <span className="font-medium">{format(new Date(campaign.startedAt), "MMM d, yyyy 'at' h:mm a")}</span>
                  </div>
                )}
                {campaign.completedAt && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t("campaignDetail.labels.completedAt")}</span>
                    <span className="font-medium">{format(new Date(campaign.completedAt), "MMM d, yyyy 'at' h:mm a")}</span>
                  </div>
                )}
                {campaign.scheduleEnabled ? (
                  <>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">{t("campaignDetail.schedule.timeWindow", "Time window")}</span>
                      <span className="font-medium">
                        {campaign.scheduleTimeStart} – {campaign.scheduleTimeEnd} ({campaign.scheduleTimezone})
                        {campaign.scheduleTimezone && (
                          <span className="block text-xs font-normal text-muted-foreground" data-testid="text-schedule-now">
                            Now {timeIn(campaign.scheduleTimezone)} there
                          </span>
                        )}
                      </span>
                    </div>
                    {campaign.scheduleDays && campaign.scheduleDays.length > 0 && (
                      <div className="flex justify-between items-start">
                        <span className="text-muted-foreground">{t("campaignDetail.schedule.activeDays", "Active days")}</span>
                        <div className="flex flex-wrap gap-1 justify-end max-w-[60%]">
                          {campaign.scheduleDays.map(day => (
                            <Badge key={day} variant="outline" className="text-xs">{dayLabels[day] || day}</Badge>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-muted-foreground text-xs pt-1">{t("campaignDetail.schedule.noRestrictions", "No time-of-day restrictions — calls run continuously.")}</p>
                )}
              </div>
            </DataCard>

            <DataCard title={t("campaignDetail.agentSummary.title", "Agent Configuration")} icon={Bot}>
              {agent ? (
                <div className="space-y-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t("campaignDetail.agentSummary.name", "Agent")}</span>
                    <span className="font-medium">{agent.name}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t("campaignDetail.agentSummary.type", "Type")}</span>
                    <Badge variant="outline" className="capitalize">{agent.type}</Badge>
                  </div>
                  {agent.telephonyProvider && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">{t("campaignDetail.agentSummary.provider", "Telephony")}</span>
                      <span className="font-medium capitalize">{agent.telephonyProvider}</span>
                    </div>
                  )}
                  {agent.voiceTone && (
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">{t("campaignDetail.agentSummary.tone", "Voice tone")}</span>
                      <span className="font-medium capitalize">{agent.voiceTone}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t("campaignDetail.labels.campaignType")}</span>
                    <span className="font-medium capitalize">{campaign.type}</span>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">{t("campaignDetail.agentSummary.none", "No agent assigned to this campaign.")}</p>
              )}
            </DataCard>
          </div>

          {campaign.batchJobId && (
            <Card className="p-6" data-testid="card-batch-job-status">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold flex items-center gap-2">
                  <Layers className="h-5 w-5" />
                  {t("campaignDetail.batch.title")}
                </h3>
                <div className="flex gap-2">
                  {(batchJobData?.batchJob?.status === "in_progress" || batchJobData?.batchJob?.status === "pending" || batchJobData?.batchJob?.status === "scheduled") && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => cancelBatchMutation.mutate()}
                      disabled={cancelBatchMutation.isPending}
                      data-testid="button-cancel-batch"
                    >
                      {cancelBatchMutation.isPending ? (
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      ) : (
                        <StopCircle className="h-4 w-4 mr-2" />
                      )}
                      {t("campaignDetail.batch.cancel")}
                    </Button>
                  )}
                  {(batchJobData?.stats?.failed ?? 0) > 0 && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => retryBatchMutation.mutate()}
                      disabled={retryBatchMutation.isPending}
                      data-testid="button-retry-batch"
                    >
                      {retryBatchMutation.isPending ? (
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      ) : (
                        <RotateCcw className="h-4 w-4 mr-2" />
                      )}
                      {t("campaignDetail.batch.retryFailed")}
                    </Button>
                  )}
                </div>
              </div>

              {batchLoading ? (
                <div className="flex items-center justify-center py-4">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : batchJobData?.batchJob ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                    <div>
                      <p className="text-muted-foreground">{t("campaignDetail.labels.status")}</p>
                      <Badge
                        variant={
                          batchJobData.batchJob.status === "completed" ? "default" :
                          batchJobData.batchJob.status === "in_progress" ? "secondary" :
                          batchJobData.batchJob.status === "failed" ? "destructive" : "outline"
                        }
                        className={
                          batchJobData.batchJob.status === "completed" ? "bg-success/10 text-success border-success/20" :
                          batchJobData.batchJob.status === "in_progress" ? "bg-warning/10 text-warning border-warning/20" :
                          ""
                        }
                        data-testid="badge-batch-status"
                      >
                        {batchJobData.batchJob.status === "in_progress" && (
                          <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                        )}
                        {batchJobData.batchJob.status}
                      </Badge>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{t("campaignDetail.batch.jobId")}</p>
                      <p className="font-mono text-xs" data-testid="text-batch-job-id">
                        {campaign.batchJobId?.slice(0, 12)}...
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{t("campaignDetail.batch.totalCalls")}</p>
                      <p className="font-medium" data-testid="text-batch-total-calls">
                        {batchJobData.stats?.total || batchJobData.batchJob.total_calls_scheduled || 0}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{t("campaignDetail.batch.dispatched")}</p>
                      <p className="font-medium" data-testid="text-batch-dispatched">
                        {batchJobData.batchJob.total_calls_dispatched || 0}
                      </p>
                    </div>
                  </div>

                  {batchJobData.stats && (
                    <>
                      <div className="space-y-2">
                        <div className="flex justify-between text-sm">
                          <span className="text-muted-foreground">{t("campaignDetail.labels.progress")}</span>
                          <span className="font-medium" data-testid="text-batch-progress">
                            {batchJobData.stats.progress}%
                          </span>
                        </div>
                        <Progress value={batchJobData.stats.progress} className="h-2" />
                      </div>

                      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-sm">
                        <div className="flex items-center gap-2">
                          <div className="w-2 h-2 rounded-full bg-muted-foreground" />
                          <span className="text-muted-foreground">{t("campaignDetail.batch.pending")}:</span>
                          <span className="font-medium" data-testid="text-batch-pending">
                            {batchJobData.stats.pending}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="w-2 h-2 rounded-full bg-info" />
                          <span className="text-muted-foreground">{t("campaignDetail.batch.scheduled")}:</span>
                          <span className="font-medium" data-testid="text-batch-scheduled">
                            {batchJobData.stats.scheduled}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="w-2 h-2 rounded-full bg-warning animate-pulse" />
                          <span className="text-muted-foreground">{t("campaignDetail.batch.inProgress")}:</span>
                          <span className="font-medium" data-testid="text-batch-in-progress">
                            {batchJobData.stats.in_progress}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="w-2 h-2 rounded-full bg-success" />
                          <span className="text-muted-foreground">{t("campaignDetail.batch.completed")}:</span>
                          <span className="font-medium" data-testid="text-batch-completed">
                            {batchJobData.stats.completed}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <div className="w-2 h-2 rounded-full bg-destructive" />
                          <span className="text-muted-foreground">{t("campaignDetail.batch.failed")}:</span>
                          <span className="font-medium" data-testid="text-batch-failed">
                            {batchJobData.stats.failed}
                          </span>
                        </div>
                      </div>
                    </>
                  )}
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
          <CampaignAnalytics campaignId={id!} campaignName={campaign.name} />
          <ChartCard
            title={t("campaignDetail.analytics.callsOverTime", "Calls Over Time")}
            isEmpty={callsOverTimeData.length === 0}
            height={260}
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={callsOverTimeData}>
                <defs>
                  <linearGradient id="campaignAreaGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={CHART_BLUE} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={CHART_BLUE} stopOpacity={0.03} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" className="stroke-border/50" vertical={false} />
                <XAxis dataKey="name" className="text-xs" tick={{ fill: "hsl(var(--muted-foreground))" }} axisLine={{ stroke: "hsl(var(--border))" }} />
                <YAxis allowDecimals={false} className="text-xs" tick={{ fill: "hsl(var(--muted-foreground))" }} axisLine={{ stroke: "hsl(var(--border))" }} />
                <Tooltip {...chartTooltipStyle} />
                <Area type="monotone" dataKey="value" name={t("campaignDetail.summary.calls", "Calls")} stroke={CHART_BLUE} strokeWidth={2} fill="url(#campaignAreaGradient)" />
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

        <TabsContent value="recipients" className="space-y-4">
          <CampaignDialing campaignId={id!} campaignName={campaign.name} />
          <Card>
            <div className="p-6 border-b">
              <h2 className="text-lg font-semibold">{t("campaignDetail.recipients.title")}</h2>
            </div>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("campaignDetail.recipients.phoneNumber")}</TableHead>
                    <TableHead>{t("campaignDetail.recipients.name")}</TableHead>
                    <TableHead>{t("campaignDetail.recipients.email")}</TableHead>
                    <TableHead>{t("campaignDetail.recipients.language")}</TableHead>
                    <TableHead>{t("campaignDetail.recipients.city")}</TableHead>
                    <TableHead>{t("campaignDetail.labels.status")}</TableHead>
                    <TableHead>{t("campaignDetail.recipients.actions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {contacts.map((contact) => {
                    const call = calls.find(c => c.contactId === contact.id);
                    const wasCalled = calls.some(c => c.contactId === contact.id && c.status === "completed");
                    const name = contact.firstName && contact.firstName.toLowerCase() !== "unknown"
                      ? `${contact.firstName} ${contact.lastName || ""}`.trim()
                      : "";
                    return (
                      <TableRow key={contact.id}>
                        <TableCell className="font-medium">{contact.phone}</TableCell>
                        <TableCell>{name || "—"}</TableCell>
                        <TableCell className="text-muted-foreground">{contact.email || "—"}</TableCell>
                        <TableCell>
                          {contact.customFields?.language ? (
                            <Badge variant="outline" className="text-xs">
                              {contact.customFields.language === "en" && t("campaignDetail.languages.english")}
                              {contact.customFields.language === "hi" && t("campaignDetail.languages.hindi")}
                              {contact.customFields.language === "es" && t("campaignDetail.languages.spanish")}
                              {contact.customFields.language === "fr" && t("campaignDetail.languages.french")}
                              {contact.customFields.language === "de" && t("campaignDetail.languages.german")}
                              {contact.customFields.language === "it" && t("campaignDetail.languages.italian")}
                              {contact.customFields.language === "pt" && t("campaignDetail.languages.portuguese")}
                              {contact.customFields.language === "ja" && t("campaignDetail.languages.japanese")}
                              {contact.customFields.language === "ko" && t("campaignDetail.languages.korean")}
                              {contact.customFields.language === "zh" && t("campaignDetail.languages.chinese")}
                            </Badge>
                          ) : "—"}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {contact.customFields?.city || "—"}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            {getCallStatusIcon(contact.id)}
                            <span className="text-sm">{getCallStatus(contact.id)}</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1">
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
                            <RemoveContactButton
                              campaignId={campaign.id}
                              contactId={contact.id}
                              label={name ? `${name} (${contact.phone})` : contact.phone}
                              disabled={!canRemoveContacts(campaign.status) || wasCalled}
                              disabledReason={wasCalled
                                ? t("campaignDetail.removeContact.wasCalled", "Already called: kept with its call history")
                                : t("campaignDetail.removeContact.whileRunning", "Pause or stop the campaign to remove contacts")}
                            />
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {contacts.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center text-muted-foreground py-8">
                        {t("campaignDetail.recipients.noContacts")}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </Card>
        </TabsContent>

        <TabsContent value="ab-test" className="space-y-4">
          <CampaignVariants campaignId={id!} />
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

          <CampaignOutcomes campaignId={id!} calls={calls as any} />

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
