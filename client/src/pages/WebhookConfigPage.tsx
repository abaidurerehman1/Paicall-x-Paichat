import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from "@/components/ui/sheet";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { Plus, Webhook as WebhookIcon, Send, CheckCircle2, XCircle, Clock, AlertCircle, Trash2, RefreshCw, Eye, Zap, Info, Phone, Megaphone, FileText, ChevronDown, Shield, Filter, TestTube, History } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState } from "@/components/layout/LoadingState";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { format } from "date-fns";
import { DataPagination, usePagination } from "@/components/ui/data-pagination";

interface Campaign {
  id: string;
  name: string;
  status: string;
}

interface Webhook {
  id: string;
  userId: string;
  name: string;
  url: string;
  description: string | null;
  method: string;
  secret: string;
  events: string[];
  campaignIds: string[] | null;
  authType: string | null;
  authCredentials: Record<string, any> | null;
  headers: Record<string, string> | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface WebhookLog {
  id: number;
  webhookId: string;
  event: string;
  payload: Record<string, any>;
  httpStatus: number | null;
  responseBody: string | null;
  responseTime: number | null;
  attemptNumber: number;
  maxAttempts: number;
  success: boolean;
  error: string | null;
  nextRetryAt: string | null;
  createdAt: string;
}

interface WebhookLimits {
  current: number;
  max: number;
  remaining: number;
}

export default function WebhookConfigPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [createStep, setCreateStep] = useState("general");
  const [logsDialogOpen, setLogsDialogOpen] = useState(false);
  const [selectedWebhook, setSelectedWebhook] = useState<Webhook | null>(null);
  const [campaignFilter, setCampaignFilter] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    name: "",
    url: "",
    description: "",
    events: [] as string[],
    filterByCampaign: false,
    selectedCampaigns: [] as string[],
    authType: "none" as "none" | "basic" | "bearer" | "custom",
    authUsername: "",
    authPassword: "",
    authToken: "",
    authHeaders: "{}",
    payloadTemplate: "",
  });

  const eventGroups = [
    {
      name: t("webhooks.eventGroups.callEvents"),
      icon: Phone,
      description: t("webhooks.eventGroups.callEventsDesc"),
      events: [
        { value: "call.started", label: t("webhooks.events.callStarted"), description: t("webhooks.events.callStartedDesc") },
        { value: "call.ringing", label: t("webhooks.events.callRinging"), description: t("webhooks.events.callRingingDesc") },
        { value: "call.answered", label: t("webhooks.events.callAnswered"), description: t("webhooks.events.callAnsweredDesc") },
        { value: "call.completed", label: t("webhooks.events.callCompleted"), description: t("webhooks.events.callCompletedDesc") },
        { value: "call.failed", label: t("webhooks.events.callFailed"), description: t("webhooks.events.callFailedDesc") },
        { value: "call.transferred", label: t("webhooks.events.callTransferred"), description: t("webhooks.events.callTransferredDesc") },
        { value: "call.no_answer", label: t("webhooks.events.callNoAnswer"), description: t("webhooks.events.callNoAnswerDesc") },
        { value: "call.busy", label: t("webhooks.events.callBusy"), description: t("webhooks.events.callBusyDesc") },
        { value: "call.voicemail", label: t("webhooks.events.callVoicemail"), description: t("webhooks.events.callVoicemailDesc") },
      ]
    },
    {
      name: t("webhooks.eventGroups.inboundCallEvents"),
      icon: Phone,
      description: t("webhooks.eventGroups.inboundCallEventsDesc"),
      events: [
        { value: "inbound_call.received", label: t("webhooks.events.inboundCallReceived"), description: t("webhooks.events.inboundCallReceivedDesc") },
        { value: "inbound_call.answered", label: t("webhooks.events.inboundCallAnswered"), description: t("webhooks.events.inboundCallAnsweredDesc") },
        { value: "inbound_call.completed", label: t("webhooks.events.inboundCallCompleted"), description: t("webhooks.events.inboundCallCompletedDesc") },
        { value: "inbound_call.missed", label: t("webhooks.events.inboundCallMissed"), description: t("webhooks.events.inboundCallMissedDesc") },
      ]
    },
    {
      name: t("webhooks.eventGroups.campaignEvents"),
      icon: Megaphone,
      description: t("webhooks.eventGroups.campaignEventsDesc"),
      events: [
        { value: "campaign.started", label: t("webhooks.events.campaignStarted"), description: t("webhooks.events.campaignStartedDesc") },
        { value: "campaign.paused", label: t("webhooks.events.campaignPaused"), description: t("webhooks.events.campaignPausedDesc") },
        { value: "campaign.resumed", label: t("webhooks.events.campaignResumed"), description: t("webhooks.events.campaignResumedDesc") },
        { value: "campaign.completed", label: t("webhooks.events.campaignCompleted"), description: t("webhooks.events.campaignCompletedDesc") },
        { value: "campaign.failed", label: t("webhooks.events.campaignFailed"), description: t("webhooks.events.campaignFailedDesc") },
        { value: "campaign.cancelled", label: t("webhooks.events.campaignCancelled"), description: t("webhooks.events.campaignCancelledDesc") },
      ]
    },
    {
      name: t("webhooks.eventGroups.flowEvents"),
      icon: Zap,
      description: t("webhooks.eventGroups.flowEventsDesc"),
      events: [
        { value: "flow.started", label: t("webhooks.events.flowStarted"), description: t("webhooks.events.flowStartedDesc") },
        { value: "flow.completed", label: t("webhooks.events.flowCompleted"), description: t("webhooks.events.flowCompletedDesc") },
        { value: "flow.failed", label: t("webhooks.events.flowFailed"), description: t("webhooks.events.flowFailedDesc") },
      ]
    },
    {
      name: t("webhooks.eventGroups.appointmentEvents"),
      icon: Clock,
      description: t("webhooks.eventGroups.appointmentEventsDesc"),
      events: [
        { value: "appointment.booked", label: t("webhooks.events.appointmentBooked"), description: t("webhooks.events.appointmentBookedDesc") },
        { value: "appointment.confirmed", label: t("webhooks.events.appointmentConfirmed"), description: t("webhooks.events.appointmentConfirmedDesc") },
        { value: "appointment.cancelled", label: t("webhooks.events.appointmentCancelled"), description: t("webhooks.events.appointmentCancelledDesc") },
        { value: "appointment.rescheduled", label: t("webhooks.events.appointmentRescheduled"), description: t("webhooks.events.appointmentRescheduledDesc") },
        { value: "appointment.completed", label: t("webhooks.events.appointmentCompleted"), description: t("webhooks.events.appointmentCompletedDesc") },
        { value: "appointment.no_show", label: t("webhooks.events.appointmentNoShow"), description: t("webhooks.events.appointmentNoShowDesc") },
      ]
    },
    {
      name: t("webhooks.eventGroups.formEvents"),
      icon: FileText,
      description: t("webhooks.eventGroups.formEventsDesc"),
      events: [
        { value: "form.submitted", label: t("webhooks.events.formSubmitted"), description: t("webhooks.events.formSubmittedDesc") },
        { value: "form.lead_created", label: t("webhooks.events.formLeadCreated"), description: t("webhooks.events.formLeadCreatedDesc") },
      ]
    }
  ];

  const allEvents = eventGroups.flatMap(g => g.events.map(e => e.value));

  const { data: webhooks = [], isLoading, isError: webhooksError, refetch: refetchWebhooks } = useQuery<Webhook[]>({
    queryKey: ["/api/webhooks"],
  });

  const { data: campaigns = [] } = useQuery<Campaign[]>({
    queryKey: ["/api/campaigns"],
  });

  const { data: limits } = useQuery<WebhookLimits>({
    queryKey: ["/api/webhooks/limits"],
  });

  const { data: logs = [], isLoading: logsLoading } = useQuery<WebhookLog[]>({
    queryKey: ["/api/webhooks", selectedWebhook?.id, "logs"],
    enabled: !!selectedWebhook?.id && logsDialogOpen,
  });

  const campaignNameById = new Map(campaigns.map((c) => [c.id, c.name]));

  const filteredWebhooks = campaignFilter
    ? webhooks.filter((w) => w.campaignIds?.includes(campaignFilter))
    : webhooks;

  const {
    currentPage,
    totalPages,
    totalItems,
    itemsPerPage,
    paginatedItems,
    handlePageChange,
    handleItemsPerPageChange,
  } = usePagination(filteredWebhooks, 10);

  const createMutation = useMutation({
    mutationFn: async () => {
      try {
        const parsedUrl = new URL(formData.url);
        if (!["http:", "https:"].includes(parsedUrl.protocol)) {
          throw new Error();
        }
      } catch {
        throw new Error(t("webhooks.errors.invalidUrl", "Please enter a valid http:// or https:// URL"));
      }

      let authCredentials: Record<string, any> | null = null;
      let authType: string | null = null;

      if (formData.authType === "basic") {
        authType = "basic";
        authCredentials = {
          username: formData.authUsername,
          password: formData.authPassword,
        };
      } else if (formData.authType === "bearer") {
        authType = "bearer";
        authCredentials = { token: formData.authToken };
      } else if (formData.authType === "custom") {
        authType = "custom";
        try {
          authCredentials = JSON.parse(formData.authHeaders);
        } catch (e) {
          throw new Error(t("webhooks.errors.invalidJson"));
        }
      }

      const payload: any = {
        name: formData.name,
        url: formData.url,
        description: formData.description || null,
        events: formData.events,
        campaignIds: formData.filterByCampaign && formData.selectedCampaigns.length > 0 
          ? formData.selectedCampaigns 
          : null,
      };
      
      if (authType) {
        payload.authType = authType;
        payload.authCredentials = authCredentials;
      }

      // Blank means "send the standard envelope" - store null so the server check stays simple.
      payload.payloadTemplate = formData.payloadTemplate.trim() || null;

      const res = await apiRequest("POST", "/api/webhooks", payload);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/webhooks"] });
      queryClient.invalidateQueries({ queryKey: ["/api/webhooks/limits"] });
      toast({ title: t("webhooks.toast.created") });
      handleCloseCreate();
    },
    onError: (error: any) => {
      toast({
        title: t("webhooks.toast.createFailed"),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/webhooks/${id}`, {});
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/webhooks"] });
      queryClient.invalidateQueries({ queryKey: ["/api/webhooks/limits"] });
      toast({ title: t("webhooks.toast.deleted") });
    },
    onError: (error: any) => {
      toast({
        title: t("webhooks.toast.deleteFailed"),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const testMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/webhooks/${id}/test`, {});
      return res.json();
    },
    onSuccess: (_, id) => {
      toast({ title: t("webhooks.toast.testSent") });
      queryClient.invalidateQueries({ queryKey: ["/api/webhooks", id, "logs"] });
    },
    onError: (error: any) => {
      toast({
        title: t("webhooks.toast.testFailed"),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const retryMutation = useMutation({
    mutationFn: async (logId: number) => {
      await apiRequest("POST", `/api/webhooks/logs/${logId}/retry`, {});
    },
    onSuccess: () => {
      toast({ title: t("webhooks.toast.retryInitiated") });
      if (selectedWebhook) {
        queryClient.invalidateQueries({ queryKey: ["/api/webhooks", selectedWebhook.id, "logs"] });
      }
    },
    onError: (error: any) => {
      toast({
        title: t("webhooks.toast.retryFailed"),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handleCloseCreate = () => {
    setCreateDialogOpen(false);
    setCreateStep("general");
    setFormData({
      name: "",
      url: "",
      description: "",
      events: [],
      filterByCampaign: false,
      selectedCampaigns: [],
      authType: "none",
      authUsername: "",
      authPassword: "",
      authToken: "",
      authHeaders: "{}",
      payloadTemplate: "",
    });
  };

  const handleViewLogs = (webhook: Webhook) => {
    setSelectedWebhook(webhook);
    setLogsDialogOpen(true);
  };

  const toggleEvent = (event: string) => {
    if (formData.events.includes(event)) {
      setFormData({ ...formData, events: formData.events.filter((e) => e !== event) });
    } else {
      setFormData({ ...formData, events: [...formData.events, event] });
    }
  };

  const selectAllEvents = () => {
    setFormData({ ...formData, events: [...allEvents] });
  };

  const clearAllEvents = () => {
    setFormData({ ...formData, events: [] });
  };

  const selectGroupEvents = (groupEvents: string[]) => {
    const newEvents = Array.from(new Set([...formData.events, ...groupEvents]));
    setFormData({ ...formData, events: newEvents });
  };

  const clearGroupEvents = (groupEvents: string[]) => {
    setFormData({ ...formData, events: formData.events.filter(e => !groupEvents.includes(e)) });
  };

  const toggleCampaign = (campaignId: string) => {
    if (formData.selectedCampaigns.includes(campaignId)) {
      setFormData({ 
        ...formData, 
        selectedCampaigns: formData.selectedCampaigns.filter(id => id !== campaignId) 
      });
    } else {
      setFormData({ 
        ...formData, 
        selectedCampaigns: [...formData.selectedCampaigns, campaignId] 
      });
    }
  };

  const isGroupFullySelected = (groupEvents: string[]) => {
    return groupEvents.every(e => formData.events.includes(e));
  };

  const isGroupPartiallySelected = (groupEvents: string[]) => {
    return groupEvents.some(e => formData.events.includes(e)) && !isGroupFullySelected(groupEvents);
  };

  if (isLoading) {
    return (
      <LoadingState label={t("webhooks.loading")} />
    );
  }

  if (webhooksError) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={t("webhooks.title")}
          description={t("webhooks.subtitle")}
          icon={Zap}
          testId="text-page-title"
        />
        <EmptyState
          icon={AlertCircle}
          title={t("webhooks.errors.loadFailedTitle", "Unable to load webhooks")}
          description={t("webhooks.errors.loadFailedDescription", "Something went wrong while fetching your webhooks. Please try again.")}
          action={
            <Button onClick={() => refetchWebhooks()} data-testid="button-retry-webhooks">
              <RefreshCw className="h-4 w-4 mr-2" />
              {t("common.retry", "Retry")}
            </Button>
          }
        />
      </div>
    );
  }

  const totalWebhooks = webhooks.length;
  const activeWebhooks = webhooks.filter(w => w.isActive).length;
  const totalEvents = webhooks.reduce((sum, w) => sum + w.events.length, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("webhooks.title")}
        description={t("webhooks.subtitle")}
        icon={Zap}
        testId="text-page-title"
        actions={
          <Button
            onClick={() => setCreateDialogOpen(true)}
            data-testid="button-create-webhook"
          >
            <Plus className="h-4 w-4 mr-2" />
            {t("webhooks.createWebhook")}
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard label={t("webhooks.stats.totalWebhooks")} value={totalWebhooks} icon={WebhookIcon} accent="violet" />
        <StatCard label={t("common.active")} value={activeWebhooks} icon={CheckCircle2} accent="emerald" />
        <StatCard label={t("webhooks.stats.eventSubscriptions")} value={totalEvents} icon={Zap} accent="indigo" />
      </div>

      {webhooks.length === 0 ? (
        <EmptyState
          icon={WebhookIcon}
          title={t("webhooks.empty.title")}
          description={t("webhooks.empty.description")}
          action={
            <Button onClick={() => setCreateDialogOpen(true)} data-testid="button-create-first-webhook">
              <Plus className="h-4 w-4 mr-2" />
              {t("webhooks.empty.createFirst")}
            </Button>
          }
        />
      ) : (
        <>
          <div className="flex items-center gap-3 flex-wrap">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="gap-2" data-testid="button-filter-campaign">
                  <Filter className="h-4 w-4" />
                  {campaignFilter ? (campaignNameById.get(campaignFilter) || t("webhooks.labels.campaignFilter")) : t("webhooks.filters.allCampaigns")}
                  <ChevronDown className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={() => setCampaignFilter(null)}>
                  {t("webhooks.filters.allCampaigns")}
                </DropdownMenuItem>
                {campaigns.map((campaign) => (
                  <DropdownMenuItem key={campaign.id} onClick={() => setCampaignFilter(campaign.id)}>
                    {campaign.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {filteredWebhooks.length === 0 ? (
            <EmptyState
              icon={Filter}
              title={t("webhooks.empty.noMatchingTitle")}
              description={t("webhooks.empty.noMatchingDescription")}
            />
          ) : (
          <div className="rounded-md border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("common.name")}</TableHead>
                  <TableHead>{t("webhooks.labels.events")}</TableHead>
                  <TableHead>{t("webhooks.table.campaign")}</TableHead>
                  <TableHead>{t("common.status")}</TableHead>
                  <TableHead className="hidden lg:table-cell">{t("common.created")}</TableHead>
                  <TableHead className="w-[140px] text-right">{t("common.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paginatedItems.map((webhook) => {
                  const campaignNames = (webhook.campaignIds || []).map((id) => campaignNameById.get(id) || id);
                  return (
                    <TableRow key={webhook.id} data-testid={`row-webhook-${webhook.id}`}>
                      <TableCell className="font-medium max-w-[220px]">
                        <div className="flex items-center gap-2 min-w-0">
                          <WebhookIcon className="h-4 w-4 text-muted-foreground shrink-0" />
                          <div className="min-w-0">
                            <div className="truncate" data-testid={`text-webhook-name-${webhook.id}`}>{webhook.name}</div>
                            <div className="text-xs text-muted-foreground truncate">{webhook.url}</div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Badge variant="secondary" className="cursor-default">
                              {t("webhooks.labels.eventsSelected", { count: webhook.events.length })}
                            </Badge>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-xs">
                            <p className="break-words">{webhook.events.join(", ")}</p>
                          </TooltipContent>
                        </Tooltip>
                      </TableCell>
                      <TableCell>
                        {campaignNames.length > 0 ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Badge variant="outline" className="cursor-default">
                                {t("webhooks.labels.filteringByCampaigns", { count: campaignNames.length })}
                              </Badge>
                            </TooltipTrigger>
                            <TooltipContent>
                              <p>{campaignNames.join(", ")}</p>
                            </TooltipContent>
                          </Tooltip>
                        ) : (
                          <span className="text-sm text-muted-foreground">{t("webhooks.filters.allCampaigns")}</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={webhook.isActive ? "default" : "secondary"} data-testid={`badge-status-${webhook.id}`}>
                          {webhook.isActive ? t("common.active") : t("common.inactive")}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground hidden lg:table-cell">
                        {format(new Date(webhook.createdAt), "MMM d, yyyy")}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-1">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => testMutation.mutate(webhook.id)}
                                disabled={testMutation.isPending}
                                data-testid={`button-test-${webhook.id}`}
                              >
                                <Send className="h-4 w-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t("webhooks.actions.test")}</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => handleViewLogs(webhook)}
                                data-testid={`button-view-logs-${webhook.id}`}
                              >
                                <Eye className="h-4 w-4" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t("webhooks.actions.logs")}</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                onClick={() => deleteMutation.mutate(webhook.id)}
                                disabled={deleteMutation.isPending}
                                data-testid={`button-delete-${webhook.id}`}
                              >
                                <Trash2 className="h-4 w-4 text-destructive" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t("common.delete")}</TooltipContent>
                          </Tooltip>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          )}
          {filteredWebhooks.length > 0 && (
            <DataPagination
              currentPage={currentPage}
              totalPages={totalPages}
              totalItems={totalItems}
              itemsPerPage={itemsPerPage}
              onPageChange={handlePageChange}
              onItemsPerPageChange={handleItemsPerPageChange}
              data-testid="pagination-webhooks"
            />
          )}
        </>
      )}

      <Sheet open={createDialogOpen} onOpenChange={(open) => open ? setCreateDialogOpen(true) : handleCloseCreate()}>
        <SheetContent side="right" className="w-full sm:max-w-2xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle data-testid="text-create-dialog-title">{t("webhooks.dialog.createTitle")}</SheetTitle>
            <SheetDescription>{t("webhooks.dialog.createDescription")}</SheetDescription>
          </SheetHeader>

          <Tabs value={createStep} onValueChange={setCreateStep} className="mt-4">
            <TabsList className="grid w-full grid-cols-3 sm:grid-cols-6">
              <TabsTrigger value="general" data-testid="tab-step-general">{t("webhooks.steps.general")}</TabsTrigger>
              <TabsTrigger value="events" data-testid="tab-step-events">{t("webhooks.steps.events")}</TabsTrigger>
              <TabsTrigger value="auth" data-testid="tab-step-auth">{t("webhooks.steps.auth")}</TabsTrigger>
              <TabsTrigger value="campaigns" data-testid="tab-step-campaigns">{t("webhooks.steps.campaigns")}</TabsTrigger>
              <TabsTrigger value="test" data-testid="tab-step-test">{t("webhooks.steps.test")}</TabsTrigger>
              <TabsTrigger value="logs" data-testid="tab-step-logs">{t("webhooks.steps.logs")}</TabsTrigger>
            </TabsList>

            <TabsContent value="general" className="space-y-4 mt-4">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Label htmlFor="webhook-name">{t("webhooks.labels.webhookName")} *</Label>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Info className="h-4 w-4 text-muted-foreground cursor-help" />
                    </TooltipTrigger>
                    <TooltipContent side="right" className="max-w-xs">
                      <p>{t("webhooks.tooltips.webhookName")}</p>
                    </TooltipContent>
                  </Tooltip>
                </div>
                <Input
                  id="webhook-name"
                  placeholder={t("webhooks.placeholders.webhookName")}
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  data-testid="input-webhook-name"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <Label htmlFor="webhook-url">{t("webhooks.labels.endpointUrl")} *</Label>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Info className="h-4 w-4 text-muted-foreground cursor-help" />
                    </TooltipTrigger>
                    <TooltipContent side="right" className="max-w-xs">
                      <p>{t("webhooks.tooltips.endpointUrl")}</p>
                    </TooltipContent>
                  </Tooltip>
                </div>
                <Input
                  id="webhook-url"
                  placeholder={t("webhooks.placeholders.endpointUrl")}
                  value={formData.url}
                  onChange={(e) => setFormData({ ...formData, url: e.target.value })}
                  data-testid="input-webhook-url"
                />
              </div>
            </TabsContent>

            <TabsContent value="events" className="mt-4">
              <Card className="border-dashed">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Zap className="h-4 w-4 text-primary" />
                      <CardTitle className="text-base">{t("webhooks.labels.eventSubscriptions")} *</CardTitle>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Info className="h-4 w-4 text-muted-foreground cursor-help" />
                        </TooltipTrigger>
                        <TooltipContent side="right" className="max-w-xs">
                          <p>{t("webhooks.tooltips.eventSubscriptions")}</p>
                        </TooltipContent>
                      </Tooltip>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={selectAllEvents}
                        data-testid="button-select-all-events"
                      >
                        {t("webhooks.actions.selectAll")}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={clearAllEvents}
                        data-testid="button-clear-all-events"
                      >
                        {t("common.clear")}
                      </Button>
                    </div>
                  </div>
                  {formData.events.length > 0 && (
                    <p className="text-sm text-muted-foreground">{t("webhooks.labels.eventsSelected", { count: formData.events.length })}</p>
                  )}
                </CardHeader>
                <CardContent className="space-y-4">
                  {eventGroups.map((group) => {
                    const GroupIcon = group.icon;
                    const groupEventValues = group.events.map(e => e.value);
                    const isFullySelected = isGroupFullySelected(groupEventValues);
                    const isPartiallySelected = isGroupPartiallySelected(groupEventValues);

                    return (
                      <div key={group.name} className="space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <GroupIcon className="h-4 w-4 text-muted-foreground" />
                            <span className="text-sm font-medium">{group.name}</span>
                            <span className="text-xs text-muted-foreground">({group.events.length})</span>
                            {isFullySelected && (
                              <span
                                className="h-1.5 w-1.5 rounded-full bg-primary"
                                title="All events in this group are selected"
                                data-testid={`group-fully-selected-${group.name}`}
                              />
                            )}
                            {isPartiallySelected && (
                              <span
                                className="h-1.5 w-1.5 rounded-full border border-primary"
                                title="Some events in this group are selected"
                                data-testid={`group-partially-selected-${group.name}`}
                              />
                            )}
                          </div>
                          <div className="flex items-center gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-6 px-2 text-xs"
                              onClick={() => selectGroupEvents(groupEventValues)}
                            >
                              {t("common.all")}
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-6 px-2 text-xs"
                              onClick={() => clearGroupEvents(groupEventValues)}
                            >
                              {t("common.clear")}
                            </Button>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          {group.events.map((event) => (
                            <div
                              key={event.value}
                              className={`p-3 border rounded-md cursor-pointer transition-colors ${
                                formData.events.includes(event.value)
                                  ? "border-primary bg-primary/5 dark:bg-primary/10"
                                  : "hover:bg-muted/50"
                              }`}
                              onClick={() => toggleEvent(event.value)}
                              data-testid={`event-option-${event.value}`}
                            >
                              <div className="flex items-start gap-2">
                                <Checkbox
                                  checked={formData.events.includes(event.value)}
                                  className="mt-0.5"
                                />
                                <div>
                                  <span className="text-sm font-medium">{event.label}</span>
                                  <p className="text-xs text-muted-foreground mt-0.5">{event.description}</p>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="auth" className="mt-4">
              <Card className="border-dashed">
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2">
                    <Shield className="h-4 w-4 text-primary" />
                    <CardTitle className="text-base">{t("webhooks.labels.authentication")}</CardTitle>
                    <Badge variant="outline" className="text-xs">{t("common.optional")}</Badge>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Info className="h-4 w-4 text-muted-foreground cursor-help" />
                      </TooltipTrigger>
                      <TooltipContent side="right" className="max-w-sm">
                        <div className="space-y-2">
                          <p className="font-medium">{t("webhooks.tooltips.authTitle")}</p>
                          <ul className="text-sm space-y-1.5 list-none pl-0">
                            <li><span className="font-medium">{t("webhooks.auth.none")}:</span> {t("webhooks.auth.noneDesc")}</li>
                            <li><span className="font-medium">{t("webhooks.auth.basic")}:</span> {t("webhooks.auth.basicDesc")}</li>
                            <li><span className="font-medium">{t("webhooks.auth.bearer")}:</span> {t("webhooks.auth.bearerDesc")}</li>
                            <li><span className="font-medium">{t("webhooks.auth.custom")}:</span> {t("webhooks.auth.customDesc")}</li>
                          </ul>
                        </div>
                      </TooltipContent>
                    </Tooltip>
                  </div>
                  <CardDescription className="text-xs">
                    {formData.authType === "none"
                      ? t("webhooks.labels.noAuthConfigured")
                      : t("webhooks.labels.usingAuth", { type: formData.authType })}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2">
                    <Label htmlFor="auth-type">{t("webhooks.labels.authType")}</Label>
                    <Select
                      value={formData.authType}
                      onValueChange={(value: any) => setFormData({ ...formData, authType: value })}
                    >
                      <SelectTrigger data-testid="select-auth-type">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">{t("webhooks.auth.none")}</SelectItem>
                        <SelectItem value="basic">{t("webhooks.auth.basic")}</SelectItem>
                        <SelectItem value="bearer">{t("webhooks.auth.bearer")}</SelectItem>
                        <SelectItem value="custom">{t("webhooks.auth.custom")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {formData.authType === "basic" && (
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-2">
                        <Label htmlFor="auth-username">{t("webhooks.labels.username")}</Label>
                        <Input
                          id="auth-username"
                          value={formData.authUsername}
                          onChange={(e) => setFormData({ ...formData, authUsername: e.target.value })}
                          data-testid="input-auth-username"
                        />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="auth-password">{t("webhooks.labels.password")}</Label>
                        <Input
                          id="auth-password"
                          type="password"
                          value={formData.authPassword}
                          onChange={(e) => setFormData({ ...formData, authPassword: e.target.value })}
                          data-testid="input-auth-password"
                        />
                      </div>
                    </div>
                  )}

                  {formData.authType === "bearer" && (
                    <div className="space-y-2">
                      <Label htmlFor="auth-token">{t("webhooks.labels.bearerToken")}</Label>
                      <Input
                        id="auth-token"
                        type="password"
                        placeholder={t("webhooks.placeholders.bearerToken")}
                        value={formData.authToken}
                        onChange={(e) => setFormData({ ...formData, authToken: e.target.value })}
                        data-testid="input-auth-token"
                      />
                    </div>
                  )}

                  {formData.authType === "custom" && (
                    <div className="space-y-2">
                      <Label htmlFor="auth-headers">{t("webhooks.labels.customHeaders")}</Label>
                      <Textarea
                        id="auth-headers"
                        placeholder={t("webhooks.placeholders.customHeaders")}
                        value={formData.authHeaders}
                        onChange={(e) => setFormData({ ...formData, authHeaders: e.target.value })}
                        rows={4}
                        data-testid="input-auth-headers"
                      />
                    </div>
                  )}

                  <div className="space-y-2 border-t pt-4">
                    <Label htmlFor="payload-template">Custom payload format (optional)</Label>
                    <p className="text-xs text-muted-foreground">
                      Leave blank to send the standard event envelope. To match a system that expects its
                      own field names, write the JSON body it wants and pull values with a dotted path.
                    </p>
                    <Textarea
                      id="payload-template"
                      placeholder={'{"phone": "{{data.contact.phone}}", "call_id": "{{data.call.id}}", "duration": "{{data.call.duration}}"}'}
                      value={formData.payloadTemplate}
                      onChange={(e) => setFormData({ ...formData, payloadTemplate: e.target.value })}
                      rows={8}
                      className="font-mono text-xs"
                      data-testid="input-payload-template"
                    />
                    <p className="text-xs text-muted-foreground">
                      A whole value keeps its real type, so numbers stay numbers. Test sends through this
                      same template.
                    </p>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="campaigns" className="mt-4">
              <Card className="border-dashed">
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2">
                    <Filter className="h-4 w-4 text-primary" />
                    <CardTitle className="text-base">{t("webhooks.labels.campaignFilter")}</CardTitle>
                    <Badge variant="outline" className="text-xs">{t("common.optional")}</Badge>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Info className="h-4 w-4 text-muted-foreground cursor-help" />
                      </TooltipTrigger>
                      <TooltipContent side="right" className="max-w-xs">
                        <p>{t("webhooks.tooltips.campaignFilter")}</p>
                      </TooltipContent>
                    </Tooltip>
                  </div>
                  <CardDescription className="text-xs">
                    {formData.filterByCampaign && formData.selectedCampaigns.length > 0
                      ? t("webhooks.labels.filteringByCampaigns", { count: formData.selectedCampaigns.length })
                      : t("webhooks.labels.receivingFromAll")}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="flex items-center justify-between p-3 bg-muted/30 rounded-lg">
                    <div>
                      <Label htmlFor="filter-toggle" className="font-medium">{t("webhooks.labels.filterBySpecific")}</Label>
                      <p className="text-xs text-muted-foreground">{t("webhooks.labels.filterBySpecificDesc")}</p>
                    </div>
                    <Switch
                      id="filter-toggle"
                      checked={formData.filterByCampaign}
                      onCheckedChange={(checked) => setFormData({
                        ...formData,
                        filterByCampaign: checked,
                        selectedCampaigns: checked ? formData.selectedCampaigns : []
                      })}
                      data-testid="switch-filter-by-campaign"
                    />
                  </div>

                  {formData.filterByCampaign && (
                    <div className="space-y-2">
                      <Label>{t("webhooks.labels.selectCampaigns")}</Label>
                      {campaigns.length === 0 ? (
                        <p className="text-sm text-muted-foreground py-2">{t("webhooks.labels.noCampaigns")}</p>
                      ) : (
                        <div className="grid gap-2 max-h-64 overflow-y-auto">
                          {campaigns.map((campaign) => (
                            <div
                              key={campaign.id}
                              className={`flex items-center gap-3 p-2 border rounded-md cursor-pointer transition-colors ${
                                formData.selectedCampaigns.includes(campaign.id)
                                  ? "border-primary bg-primary/5"
                                  : "hover:bg-muted/50"
                              }`}
                              onClick={() => toggleCampaign(campaign.id)}
                              data-testid={`campaign-option-${campaign.id}`}
                            >
                              <Checkbox checked={formData.selectedCampaigns.includes(campaign.id)} />
                              <div className="flex-1 min-w-0">
                                <span className="text-sm font-medium truncate">{campaign.name}</span>
                              </div>
                              <Badge variant="outline" className="text-xs shrink-0">
                                {campaign.status}
                              </Badge>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="test" className="mt-4">
              <div className="rounded-lg border border-dashed p-8 text-center space-y-2">
                <TestTube className="h-8 w-8 mx-auto text-muted-foreground" />
                <p className="text-sm font-medium">{t("webhooks.steps.testEmptyTitle")}</p>
                <p className="text-sm text-muted-foreground">{t("webhooks.steps.testEmptyDesc")}</p>
              </div>
            </TabsContent>

            <TabsContent value="logs" className="mt-4">
              <div className="rounded-lg border border-dashed p-8 text-center space-y-2">
                <History className="h-8 w-8 mx-auto text-muted-foreground" />
                <p className="text-sm font-medium">{t("webhooks.steps.logsEmptyTitle")}</p>
                <p className="text-sm text-muted-foreground">{t("webhooks.steps.logsEmptyDesc")}</p>
              </div>
            </TabsContent>
          </Tabs>

          <SheetFooter className="mt-6">
            <Button variant="outline" onClick={handleCloseCreate} data-testid="button-cancel-create">
              {t("common.cancel")}
            </Button>
            <Button
              onClick={() => createMutation.mutate()}
              disabled={!formData.name || !formData.url || formData.events.length === 0 || createMutation.isPending}
              data-testid="button-submit-create"
            >
              {t("webhooks.createWebhook")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <Dialog open={logsDialogOpen} onOpenChange={setLogsDialogOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle data-testid="text-logs-dialog-title">
              {t("webhooks.logs.title")}
            </DialogTitle>
            <DialogDescription>
              {selectedWebhook?.name} - {selectedWebhook?.url}
            </DialogDescription>
          </DialogHeader>

          <Tabs defaultValue="recent" className="w-full">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="recent">{t("webhooks.logs.recentDeliveries")}</TabsTrigger>
              <TabsTrigger value="failed">{t("webhooks.logs.failedDeliveries")}</TabsTrigger>
            </TabsList>

            <TabsContent value="recent" className="space-y-3 mt-4">
              <ScrollArea className="h-96">
                {logsLoading ? (
                  <div className="text-center py-12 text-muted-foreground">
                    {t("webhooks.logs.loading")}
                  </div>
                ) : logs.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground">
                    {t("webhooks.logs.noLogs")}
                  </div>
                ) : (
                  <div className="space-y-3 pr-4">
                    {logs.map((log) => (
                      <Card key={log.id} className={log.success ? "" : "border-destructive/50"}>
                        <CardHeader className="pb-3">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              {log.success ? (
                                <CheckCircle2 className="h-4 w-4 text-success" />
                              ) : (
                                <XCircle className="h-4 w-4 text-destructive" />
                              )}
                              <span className="font-medium text-sm">{log.event}</span>
                              <Badge variant="outline" className="text-xs">
                                {t("webhooks.logs.attempt")} {log.attemptNumber}
                              </Badge>
                            </div>
                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                              {log.responseTime && (
                                <span className="text-success">{log.responseTime}ms</span>
                              )}
                              {format(new Date(log.createdAt), "MMM d, h:mm a")}
                            </div>
                          </div>
                        </CardHeader>
                        <CardContent className="space-y-2">
                          <div className="text-xs">
                            <span className="text-muted-foreground">{t("common.status")}: </span>
                            <Badge variant={log.success ? "default" : "destructive"}>
                              {log.httpStatus || t("webhooks.logs.noResponse")}
                            </Badge>
                          </div>
                          {log.error && (
                            <div className="text-xs text-destructive p-2 bg-destructive/10 rounded">
                              {log.error}
                            </div>
                          )}
                          {!log.success && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => retryMutation.mutate(log.id)}
                              disabled={retryMutation.isPending}
                              data-testid={`button-retry-${log.id}`}
                            >
                              <RefreshCw className="h-3 w-3 mr-2" />
                              {t("webhooks.actions.retry")}
                            </Button>
                          )}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </ScrollArea>
            </TabsContent>

            <TabsContent value="failed" className="space-y-3 mt-4">
              <ScrollArea className="h-96">
                {logsLoading ? (
                  <div className="text-center py-12 text-muted-foreground">
                    {t("webhooks.logs.loading")}
                  </div>
                ) : logs.filter((l) => !l.success).length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground">
                    {t("webhooks.logs.noFailed")}
                  </div>
                ) : (
                  <div className="space-y-3 pr-4">
                    {logs
                      .filter((l) => !l.success)
                      .map((log) => (
                        <Card key={log.id} className="border-destructive/50">
                          <CardHeader className="pb-3">
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <XCircle className="h-4 w-4 text-destructive" />
                                <span className="font-medium text-sm">{log.event}</span>
                                <Badge variant="outline" className="text-xs">
                                  {t("webhooks.logs.attempt")} {log.attemptNumber}/{log.maxAttempts}
                                </Badge>
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {format(new Date(log.createdAt), "MMM d, h:mm a")}
                              </div>
                            </div>
                          </CardHeader>
                          <CardContent className="space-y-2">
                            {log.error && (
                              <div className="text-xs text-destructive p-2 bg-destructive/10 rounded">
                                {log.error}
                              </div>
                            )}
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => retryMutation.mutate(log.id)}
                              disabled={retryMutation.isPending}
                              data-testid={`button-retry-failed-${log.id}`}
                            >
                              <RefreshCw className="h-3 w-3 mr-2" />
                              {t("webhooks.actions.retryDelivery")}
                            </Button>
                          </CardContent>
                        </Card>
                      ))}
                  </div>
                )}
              </ScrollArea>
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>
    </div>
  );
}
