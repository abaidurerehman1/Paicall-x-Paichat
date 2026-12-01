import { useState, useEffect } from "react";
import { describeLaunch, isConsentBlock } from "@/components/calling/messages";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useTranslation } from "react-i18next";
import { format } from "date-fns";
import { StatusBadge, Status } from "@/components/StatusBadge";
import { CreateCampaignDialog } from "@/components/CreateCampaignDialog";
import { EditCampaignDialog } from "@/components/EditCampaignDialog";
import { PhoneConflictDialog, PhoneConflictState, initialPhoneConflictState } from "@/components/PhoneConflictDialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Plus,
  Search,
  Target,
  Play,
  CheckCircle2,
  Clock,
  Trash2,
  RotateCcw,
  AlertTriangle,
  Phone,
  MoreVertical,
  Pause,
  Eye,
  Pencil,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { FilterBar } from "@/components/ui/filter-bar";
import { SearchInput } from "@/components/ui/search-input";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { invalidateAgentsAndNumbers } from "@/lib/agent-number-lists";
import { useToast } from "@/hooks/use-toast";
import { usePluginStatus } from "@/hooks/use-plugin-status";
import { DataPagination, usePagination } from "@/components/ui/data-pagination";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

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
  deletedAt?: string | null;
  errorMessage?: string | null;
  errorCode?: string | null;
  createdAt: string;
  startedAt?: string | null;
  completedAt?: string | null;
  scheduledFor?: string | null;
}

interface User {
  id: string;
  name: string;
  email: string;
  planType: string;
}

interface Agent {
  id: string;
  name: string;
}

interface PhoneNumber {
  id: string;
  phoneNumber: string;
  friendlyName?: string;
}

export default function Campaigns() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { t } = useTranslation();
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<Campaign | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("all");
  const [activeTab, setActiveTab] = useState("active");
  const [restoringCampaignId, setRestoringCampaignId] = useState<string | null>(null);
  const [showPhoneNumberAlert, setShowPhoneNumberAlert] = useState(false);
  const [conflictDialog, setConflictDialog] = useState<PhoneConflictState>(initialPhoneConflictState);
  const [deleteTarget, setDeleteTarget] = useState<Campaign | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<Campaign | null>(null);
  const [permanentDeleteTarget, setPermanentDeleteTarget] = useState<Campaign | null>(null);

  const { data: user, isLoading: userLoading } = useQuery<User>({
    queryKey: ["/api/auth/me"],
  });

  const { data: campaigns = [], isLoading } = useQuery<Campaign[]>({
    queryKey: ["/api/campaigns"],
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
  const { data: sipPhoneNumbersResponse } = useQuery<{ success: boolean; data: Array<{ id: string; phoneNumber: string; label?: string }> }>({
    queryKey: ["/api/sip/phone-numbers"],
    enabled: isSipPluginEnabled,
  });
  const sipPhoneNumbers = sipPhoneNumbersResponse?.data || [];

  const agentNameById = (agentId?: string | null) => agents.find(a => a.id === agentId)?.name;
  const phoneLabelById = (campaign: Campaign) => {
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
  };

  const isPro = user?.planType === "pro";
  const campaignsWithoutPhoneNumber = campaigns.filter(c => !c.phoneNumberId && c.status !== "completed");
  const unassignedIds = campaignsWithoutPhoneNumber.map(c => c.id);

  useEffect(() => {
    if (userLoading || isLoading || !user || !isPro || unassignedIds.length === 0) {
      return;
    }

    const sessionKey = `phone_alert_dismissed_${user.id}`;
    try {
      const dismissedData = sessionStorage.getItem(sessionKey);

      if (dismissedData) {
        const { ids: dismissedIds } = JSON.parse(dismissedData);
        const dismissedSet = new Set(dismissedIds || []);
        const hasNewUnassigned = unassignedIds.some(id => !dismissedSet.has(id));

        if (!hasNewUnassigned) {
          return;
        }
      }
    } catch {
      sessionStorage.removeItem(sessionKey);
    }

    setShowPhoneNumberAlert(true);
  }, [userLoading, isLoading, user, isPro, unassignedIds.join(",")]);

  const handleDismissAlert = () => {
    if (user) {
      const sessionKey = `phone_alert_dismissed_${user.id}`;
      sessionStorage.setItem(sessionKey, JSON.stringify({ ids: unassignedIds }));
    }
    setShowPhoneNumberAlert(false);
  };

  const { data: deletedCampaigns = [], isLoading: deletedLoading } = useQuery<Campaign[]>({
    queryKey: ["/api/campaigns/deleted"],
  });

  const restoreMutation = useMutation({
    mutationFn: async (campaignId: string) => {
      setRestoringCampaignId(campaignId);
      const res = await apiRequest("PATCH", `/api/campaigns/${campaignId}/restore`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["/api/campaigns/deleted"] });
      toast({ title: t("campaigns.restoredSuccess") });
      setRestoringCampaignId(null);
      setRestoreTarget(null);
    },
    onError: (error: any) => {
      toast({
        title: t("campaigns.restoreFailed"),
        description: error.message || t("common.tryAgain"),
        variant: "destructive",
      });
      setRestoringCampaignId(null);
    },
  });

  const permanentDeleteMutation = useMutation({
    mutationFn: async (campaignId: string) => {
      const res = await apiRequest("DELETE", `/api/campaigns/${campaignId}/permanent`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/campaigns/deleted"] });
      toast({ title: t("campaigns.actions.permanentlyDeleted", "Campaign permanently deleted") });
      setPermanentDeleteTarget(null);
    },
    onError: (error: any) => {
      toast({
        title: t("campaigns.actions.permanentlyDeleteFailed", "Failed to permanently delete campaign"),
        description: error.message || t("common.tryAgain"),
        variant: "destructive",
      });
    },
  });

  // A finished campaign has no way back: /execute rejects non-pending, and its contacts are
  // marked completed/failed so the queue would skip them anyway. Restart clears the previous
  // run server-side, then we start it through the normal path.
  const restartMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/campaigns/${id}/restart`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Failed to restart");
      const started = await apiRequest("POST", `/api/campaigns/${id}/execute`);
      if (!started.ok) throw new Error((await started.json().catch(() => ({}))).error || "Failed to start");
      return started.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/campaigns"] });
      toast({ title: t("campaigns.toast.started", "Campaign started"), description: describeLaunch(data) ?? undefined });
    },
    onError: (e: any) => {
      toast({ title: t("campaigns.toast.startFailed", "Could not start"), description: e.message, variant: "destructive" });
    },
  });

  const executeMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/campaigns/${id}/execute`);
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/campaigns"] });
      toast({ title: t("campaigns.toast.startedSuccess", "Campaign started successfully"), description: describeLaunch(data) ?? undefined });
    },
    onError: (error: any) => {
      if (isConsentBlock(error)) {
        toast({ title: "Consent needed before launch", description: error.message, variant: "destructive" });
        return;
      }
      if (error.status === 409 || error.conflictType) {
        setConflictDialog({
          isOpen: true,
          title: error.error || "Phone Number Conflict",
          message: error.message || error.error || "This phone number has a conflict.",
          conflictType: error.conflictType,
          connectedAgentName: error.connectedAgentName,
          campaignName: error.campaignName,
        });
        return;
      }
      toast({
        title: t("campaigns.toast.startFailed", "Failed to start campaign"),
        description: error.message || t("common.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const stopMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/campaigns/${id}/stop`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/campaigns"] });
      toast({ title: t("campaigns.toast.pausedSuccess", "Campaign paused successfully") });
    },
    onError: (error: any) => {
      toast({
        title: t("campaigns.toast.pauseFailed", "Failed to pause campaign"),
        description: error.message || t("common.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const retryMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/campaigns/${id}/resume`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/campaigns"] });
      toast({ title: t("campaigns.toast.retriedSuccess", "Campaign retry started successfully") });
    },
    onError: (error: any) => {
      toast({
        title: t("campaigns.toast.retryFailed", "Failed to retry campaign"),
        description: error.message || t("common.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/campaigns/${id}`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/campaigns"] });
      invalidateAgentsAndNumbers();
      queryClient.invalidateQueries({ queryKey: ["/api/campaigns/deleted"] });
      toast({ title: t("campaigns.toast.deletedSuccess", "Campaign deleted successfully") });
      setDeleteTarget(null);
    },
    onError: (error: any) => {
      toast({
        title: t("campaigns.toast.deleteFailed", "Failed to delete campaign"),
        description: error.message || t("common.tryAgain"),
        variant: "destructive",
      });
    },
  });

  const matchesDate = (createdAt: string) => {
    if (dateFilter === "all") return true;
    const created = new Date(createdAt).getTime();
    const now = Date.now();
    const days = dateFilter === "7d" ? 7 : dateFilter === "30d" ? 30 : dateFilter === "90d" ? 90 : 0;
    if (!days) return true;
    return now - created <= days * 24 * 60 * 60 * 1000;
  };

  const filteredCampaigns = campaigns.filter((campaign) => {
    const matchesSearch = campaign.name.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesStatus = statusFilter === "all" || campaign.status === statusFilter;
    return matchesSearch && matchesStatus && matchesDate(campaign.createdAt);
  });

  const filteredDeletedCampaigns = deletedCampaigns.filter((campaign) => {
    const matchesSearch = campaign.name.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesSearch;
  });

  const activePagination = usePagination(filteredCampaigns, 10);
  const deletedPagination = usePagination(filteredDeletedCampaigns, 10);

  const activeCount = campaigns.filter(c => c.status === "in_progress" || c.status === "running").length;
  const completedCount = campaigns.filter(c => c.status === "completed").length;
  const pendingCount = campaigns.filter(c => c.status === "pending" || c.status === "scheduled" || c.status === "draft").length;
  const deletedCount = deletedCampaigns.length;

  const hasActiveFilters = searchQuery !== "" || statusFilter !== "all" || dateFilter !== "all";
  const clearFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setDateFilter("all");
  };

  const lastActivity = (campaign: Campaign) => campaign.completedAt || campaign.startedAt || campaign.createdAt;

  const columns: DataTableColumn<Campaign>[] = [
    {
      key: "name",
      header: t("campaigns.details.campaign", "Campaign"),
      cell: (campaign) => (
        <div className="min-w-0">
          <p className="font-medium text-foreground truncate max-w-[220px]" data-testid={`text-campaign-name-${campaign.id}`}>
            {campaign.name}
          </p>
          <p className="text-xs text-muted-foreground truncate max-w-[220px]">{campaign.type}</p>
        </div>
      ),
    },
    {
      key: "status",
      header: t("campaigns.details.status", "Status"),
      cell: (campaign) => (
        <div className="space-y-1">
          <StatusBadge status={campaign.status as Status} />
          {campaign.status === "failed" && campaign.errorMessage && (
            <p className="text-xs text-destructive max-w-[180px] truncate" title={campaign.errorMessage}>
              {campaign.errorMessage}
            </p>
          )}
        </div>
      ),
    },
    {
      key: "agent",
      header: t("campaigns.details.agent", "Agent"),
      cell: (campaign) => (
        <span className="text-sm text-foreground truncate max-w-[140px] inline-block">
          {agentNameById(campaign.agentId) || <span className="text-muted-foreground">—</span>}
        </span>
      ),
    },
    {
      key: "phone",
      header: t("campaigns.details.phoneNumber", "Phone number"),
      cell: (campaign) => (
        <span className="font-mono text-xs text-muted-foreground truncate max-w-[140px] inline-block">
          {phoneLabelById(campaign) || "—"}
        </span>
      ),
    },
    {
      key: "recipients",
      header: t("campaigns.details.totalContacts", "Recipients"),
      align: "right",
      cell: (campaign) => <span className="font-mono text-sm">{campaign.totalContacts}</span>,
    },
    {
      key: "completed",
      header: t("campaigns.completedCalls", "Calls completed"),
      align: "right",
      cell: (campaign) => (
        <span className="font-mono text-sm">{campaign.completedCalls}/{campaign.totalContacts}</span>
      ),
    },
    {
      key: "successRate",
      header: t("campaigns.details.successRate", "Success rate"),
      align: "right",
      cell: (campaign) => {
        const rate = campaign.completedCalls > 0 ? (campaign.successfulCalls / campaign.completedCalls) * 100 : 0;
        return <span className="font-mono text-sm">{campaign.completedCalls > 0 ? `${rate.toFixed(1)}%` : "—"}</span>;
      },
    },
    {
      key: "leads",
      header: t("campaigns.details.leadsGenerated", "Leads generated"),
      align: "right",
      cell: (campaign) => <span className="font-mono text-sm">{campaign.successfulCalls}</span>,
    },
    {
      key: "created",
      header: t("campaigns.details.created", "Created"),
      cell: (campaign) => (
        <span className="text-xs text-muted-foreground whitespace-nowrap">
          {format(new Date(campaign.createdAt), "MMM d, yyyy")}
        </span>
      ),
    },
    {
      key: "lastActivity",
      header: t("campaigns.details.lastActivity", "Last activity"),
      cell: (campaign) => (
        <span className="text-xs text-muted-foreground whitespace-nowrap">
          {format(new Date(lastActivity(campaign)), "MMM d, h:mm a")}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      cell: (campaign) => (
        <div className="flex items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
          {/* A campaign that is created but never started is the most common support question
              here: "Start" existed only inside the overflow menu, so a campaign sat in `pending`
              indefinitely while the user waited for something to happen. Surface it on the row
              for the states where it is the obvious next action. It remains in the menu too, so
              nothing moves for anyone who already knows where it lives. */}
          {(campaign.status === "pending" || campaign.status === "draft" || campaign.status === "scheduled") && (
            <Button
              size="sm"
              onClick={() => executeMutation.mutate(campaign.id)}
              disabled={executeMutation.isPending}
              data-testid={`button-start-campaign-inline-${campaign.id}`}
            >
              <Play className="mr-1.5 h-3.5 w-3.5" />
              {t("campaigns.actions.start", "Start")}
            </Button>
          )}
          {(campaign.status === "completed" || campaign.status === "failed") && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => restartMutation.mutate(campaign.id)}
              disabled={restartMutation.isPending}
              data-testid={`button-restart-campaign-inline-${campaign.id}`}
            >
              <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
              {t("campaigns.actions.runAgain", "Run again")}
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`Actions for ${campaign.name}`} data-testid={`button-campaign-menu-${campaign.id}`}>
                <MoreVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => setLocation(`/app/campaigns/${campaign.id}`)} data-testid={`button-view-details-${campaign.id}`}>
                <Eye className="mr-2 h-4 w-4" />
                {t("campaigns.actions.view", "View")}
              </DropdownMenuItem>
              {campaign.status !== "running" && campaign.status !== "completed" && campaign.status !== "in_progress" && (
                <DropdownMenuItem onClick={() => setEditingCampaign(campaign)} data-testid={`button-edit-campaign-${campaign.id}`}>
                  <Pencil className="mr-2 h-4 w-4" />
                  {t("campaigns.actions.edit", "Edit")}
                </DropdownMenuItem>
              )}
              {(campaign.status === "running" || campaign.status === "in_progress") && (
                <DropdownMenuItem
                  onClick={() => stopMutation.mutate(campaign.id)}
                  disabled={stopMutation.isPending}
                  data-testid={`button-pause-campaign-${campaign.id}`}
                >
                  <Pause className="mr-2 h-4 w-4" />
                  {t("campaigns.actions.pause", "Pause")}
                </DropdownMenuItem>
              )}
              {(campaign.status === "pending" || campaign.status === "draft" || campaign.status === "scheduled") && (
                <DropdownMenuItem
                  onClick={() => executeMutation.mutate(campaign.id)}
                  disabled={executeMutation.isPending}
                  data-testid={`button-start-campaign-${campaign.id}`}
                >
                  <Play className="mr-2 h-4 w-4" />
                  {t("campaigns.actions.start", "Start")}
                </DropdownMenuItem>
              )}
              {(campaign.status === "failed" || campaign.status === "paused") && (
                <DropdownMenuItem
                  onClick={() => retryMutation.mutate(campaign.id)}
                  disabled={retryMutation.isPending}
                  data-testid={`button-retry-campaign-${campaign.id}`}
                >
                  <RotateCcw className="mr-2 h-4 w-4" />
                  {t("campaigns.actions.retry", "Retry")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onClick={() => setDeleteTarget(campaign)}
                className="text-destructive focus:text-destructive"
                data-testid={`button-delete-campaign-${campaign.id}`}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                {t("campaigns.actions.delete", "Delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ),
    },
  ];

  const deletedColumns: DataTableColumn<Campaign>[] = [
    {
      key: "name",
      header: t("campaigns.details.campaign", "Campaign"),
      cell: (campaign) => (
        <div className="min-w-0">
          <p className="font-medium text-foreground truncate max-w-[220px]" data-testid="text-deleted-campaign-name">
            {campaign.name}
          </p>
          <p className="text-xs text-muted-foreground truncate max-w-[220px]">{campaign.type}</p>
        </div>
      ),
    },
    {
      key: "recipients",
      header: t("campaigns.details.totalContacts", "Recipients"),
      align: "right",
      cell: (campaign) => <span className="font-mono text-sm">{campaign.totalContacts}</span>,
    },
    {
      key: "completed",
      header: t("campaigns.completedCalls", "Calls completed"),
      align: "right",
      cell: (campaign) => <span className="font-mono text-sm">{campaign.completedCalls}</span>,
    },
    {
      key: "deletedAt",
      header: t("campaigns.details.deletedOn", "Deleted on"),
      cell: (campaign) => (
        <span className="text-xs text-muted-foreground whitespace-nowrap">
          {campaign.deletedAt ? format(new Date(campaign.deletedAt), "MMM d, yyyy") : "—"}
        </span>
      ),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      cell: (campaign) => (
        <div className="flex items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRestoreTarget(campaign)}
            disabled={restoringCampaignId === campaign.id}
            data-testid={`button-restore-campaign-${campaign.id}`}
          >
            <RotateCcw className={`h-4 w-4 mr-1 ${restoringCampaignId === campaign.id ? "animate-spin" : ""}`} />
            {t("campaigns.actions.restore", "Restore")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="text-destructive hover:text-destructive"
            onClick={() => setPermanentDeleteTarget(campaign)}
            data-testid={`button-permanent-delete-campaign-${campaign.id}`}
          >
            <Trash2 className="h-4 w-4 mr-1" />
            {t("campaigns.actions.permanentlyDelete", "Permanently delete")}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("campaigns.title")}
        description={t("campaigns.description")}
        icon={Target}
        actions={
          <Button onClick={() => setCreateDialogOpen(true)} data-testid="button-create-campaign">
            <Plus className="h-4 w-4 mr-2" />
            {t("campaigns.createNew")}
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard label={t("campaigns.totalCampaigns")} value={campaigns.length} icon={Target} accent="indigo" />
        <StatCard label={t("campaigns.status.active")} value={activeCount} icon={Play} accent="emerald" />
        <StatCard label={t("campaigns.status.completed")} value={completedCount} icon={CheckCircle2} accent="blue" />
        <StatCard label={t("campaigns.status.pending")} value={pendingCount} icon={Clock} accent="amber" />
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="active" data-testid="tab-active-campaigns">
            {t("campaigns.activeCampaigns")} ({campaigns.length})
          </TabsTrigger>
          <TabsTrigger value="deleted" data-testid="tab-deleted-campaigns">
            <Trash2 className="h-4 w-4 mr-1" />
            {t("campaigns.deletedCampaigns")} ({deletedCount})
          </TabsTrigger>
        </TabsList>

        <FilterBar hasActiveFilters={hasActiveFilters} onClearFilters={clearFilters}>
          <SearchInput
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder={t("campaigns.searchPlaceholder")}
            containerClassName="w-full sm:w-[240px]"
            data-testid="input-search-campaigns"
          />
          {activeTab === "active" && (
            <>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-full sm:w-[160px]" data-testid="select-filter-status">
                  <SelectValue placeholder={t("campaigns.filterByStatus")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("campaigns.allStatus")}</SelectItem>
                  <SelectItem value="draft">{t("campaigns.status.draft", "Draft")}</SelectItem>
                  <SelectItem value="pending">{t("campaigns.status.pending")}</SelectItem>
                  <SelectItem value="scheduled">{t("campaigns.status.scheduled")}</SelectItem>
                  <SelectItem value="in_progress">{t("campaigns.status.active")}</SelectItem>
                  <SelectItem value="running">{t("campaigns.status.running", "Running")}</SelectItem>
                  <SelectItem value="paused">{t("campaigns.status.paused", "Paused")}</SelectItem>
                  <SelectItem value="completed">{t("campaigns.status.completed")}</SelectItem>
                  <SelectItem value="failed">{t("campaigns.status.failed", "Failed")}</SelectItem>
                </SelectContent>
              </Select>
              <Select value={dateFilter} onValueChange={setDateFilter}>
                <SelectTrigger className="w-full sm:w-[150px]" data-testid="select-filter-date">
                  <SelectValue placeholder={t("campaigns.filterByDate", "Date created")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("campaigns.dateRanges.allTime", "All time")}</SelectItem>
                  <SelectItem value="7d">{t("campaigns.dateRanges.last7", "Last 7 days")}</SelectItem>
                  <SelectItem value="30d">{t("campaigns.dateRanges.last30", "Last 30 days")}</SelectItem>
                  <SelectItem value="90d">{t("campaigns.dateRanges.last90", "Last 90 days")}</SelectItem>
                </SelectContent>
              </Select>
            </>
          )}
        </FilterBar>

        <TabsContent value="active" className="space-y-3">
          <DataTable
            columns={columns}
            data={activePagination.paginatedItems}
            keyExtractor={(campaign) => campaign.id}
            isLoading={isLoading}
            onRowClick={(campaign) => setLocation(`/app/campaigns/${campaign.id}`)}
            emptyIcon={campaigns.length === 0 ? Target : Search}
            emptyTitle={campaigns.length === 0 ? t("campaigns.noActiveCampaigns") : t("campaigns.noMatchingCampaigns")}
            emptyDescription={campaigns.length === 0 ? t("campaigns.getStartedCreate") : undefined}
            emptyAction={
              campaigns.length === 0 ? (
                <Button onClick={() => setCreateDialogOpen(true)}>
                  <Plus className="h-4 w-4 mr-2" />
                  {t("campaigns.createFirstCampaign")}
                </Button>
              ) : undefined
            }
          />
          {activePagination.totalItems > 0 && (
            <DataPagination
              currentPage={activePagination.currentPage}
              totalPages={activePagination.totalPages}
              totalItems={activePagination.totalItems}
              itemsPerPage={activePagination.itemsPerPage}
              onPageChange={activePagination.handlePageChange}
              onItemsPerPageChange={activePagination.handleItemsPerPageChange}
              data-testid="pagination-active-campaigns"
            />
          )}
        </TabsContent>

        <TabsContent value="deleted" className="space-y-3">
          <DataTable
            columns={deletedColumns}
            data={deletedPagination.paginatedItems}
            keyExtractor={(campaign) => campaign.id}
            isLoading={deletedLoading}
            emptyIcon={Trash2}
            emptyTitle={deletedCampaigns.length === 0 ? t("campaigns.noDeletedCampaigns") : t("campaigns.noMatchingDeleted")}
            emptyDescription={deletedCampaigns.length === 0 ? t("campaigns.permanentlyRemoved") : undefined}
          />
          {deletedPagination.totalItems > 0 && (
            <DataPagination
              currentPage={deletedPagination.currentPage}
              totalPages={deletedPagination.totalPages}
              totalItems={deletedPagination.totalItems}
              itemsPerPage={deletedPagination.itemsPerPage}
              onPageChange={deletedPagination.handlePageChange}
              onItemsPerPageChange={deletedPagination.handleItemsPerPageChange}
              data-testid="pagination-deleted-campaigns"
            />
          )}
        </TabsContent>
      </Tabs>

      <CreateCampaignDialog open={createDialogOpen} onOpenChange={setCreateDialogOpen} />
      <EditCampaignDialog
        campaign={editingCampaign as any}
        open={!!editingCampaign}
        onOpenChange={(open: boolean) => !open && setEditingCampaign(null)}
      />

      <ConfirmationDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title={t("campaigns.deleteConfirm.title", "Delete Campaign?")}
        description={t("campaigns.deleteConfirm.description", `Are you sure you want to delete "${deleteTarget?.name}"? This action cannot be undone. All campaign data, calls, and contacts will be preserved for historical access.`).replace("${name}", deleteTarget?.name || "")}
        confirmLabel={t("campaigns.actions.delete", "Delete")}
        destructive
        loading={deleteMutation.isPending}
        onConfirm={() => { if (deleteTarget) deleteMutation.mutate(deleteTarget.id); }}
      />

      <ConfirmationDialog
        open={!!restoreTarget}
        onOpenChange={(open) => !open && setRestoreTarget(null)}
        title={t("campaigns.restoreConfirm.title", "Restore Campaign?")}
        description={t("campaigns.restoreConfirm.description", `"${restoreTarget?.name}" will be moved back to your active campaigns.`).replace("${name}", restoreTarget?.name || "")}
        confirmLabel={t("campaigns.actions.restore", "Restore")}
        loading={restoreMutation.isPending}
        onConfirm={() => { if (restoreTarget) restoreMutation.mutate(restoreTarget.id); }}
      />

      <ConfirmationDialog
        open={!!permanentDeleteTarget}
        onOpenChange={(open) => !open && setPermanentDeleteTarget(null)}
        title={t("campaigns.permanentDeleteConfirm.title", "Permanently Delete Campaign?")}
        description={t("campaigns.permanentDeleteConfirm.description", `"${permanentDeleteTarget?.name}" and all of its calls and contacts will be permanently erased. This cannot be undone.`).replace("${name}", permanentDeleteTarget?.name || "")}
        confirmLabel={t("campaigns.actions.permanentlyDelete", "Permanently delete")}
        destructive
        loading={permanentDeleteMutation.isPending}
        onConfirm={() => { if (permanentDeleteTarget) permanentDeleteMutation.mutate(permanentDeleteTarget.id); }}
      />

      <PhoneConflictDialog
        open={conflictDialog.isOpen}
        onClose={() => setConflictDialog(initialPhoneConflictState)}
        title={conflictDialog.title}
        message={conflictDialog.message}
        conflictType={conflictDialog.conflictType}
        connectedAgentName={conflictDialog.connectedAgentName}
        campaignName={conflictDialog.campaignName}
      />

      <AlertDialog open={showPhoneNumberAlert} onOpenChange={setShowPhoneNumberAlert}>
        <AlertDialogContent data-testid="dialog-phone-number-required">
          <AlertDialogHeader>
            <div className="flex items-center gap-3 mb-2">
              <div className="h-12 w-12 rounded-full bg-warning/10 flex items-center justify-center">
                <AlertTriangle className="h-6 w-6 text-warning" />
              </div>
              <AlertDialogTitle className="text-xl">
                {t("campaigns.phoneNumberRequired", "Phone Number Required")}
              </AlertDialogTitle>
            </div>
            <AlertDialogDescription className="text-base">
              {t("campaigns.phoneNumberRequiredMessage", "Your campaign needs a phone number before it can start.")}
            </AlertDialogDescription>
          </AlertDialogHeader>

          {campaignsWithoutPhoneNumber.length > 0 && (
            <div className="my-4 max-h-32 overflow-y-auto">
              <p className="text-sm text-muted-foreground mb-2">{t("campaigns.affectedCampaigns", "Affected campaigns:")}</p>
              <ul className="space-y-1">
                {campaignsWithoutPhoneNumber.slice(0, 5).map(campaign => (
                  <li key={campaign.id} className="text-sm flex items-center gap-2">
                    <span className="h-1.5 w-1.5 rounded-full bg-warning" />
                    {campaign.name}
                  </li>
                ))}
                {campaignsWithoutPhoneNumber.length > 5 && (
                  <li className="text-sm text-muted-foreground">
                    {t("campaigns.andMoreCampaigns", `...and ${campaignsWithoutPhoneNumber.length - 5} more`).replace("${count}", String(campaignsWithoutPhoneNumber.length - 5))}
                  </li>
                )}
              </ul>
            </div>
          )}

          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={handleDismissAlert}
              data-testid="button-dismiss-phone-alert"
            >
              {t("common.remindLater", "Remind Me Later")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setShowPhoneNumberAlert(false);
                setLocation("/app/phone-numbers");
              }}
              data-testid="button-get-phone-number"
            >
              <Phone className="h-4 w-4 mr-2" />
              {t("campaigns.buyNumber", "Buy Number")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
