import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "@/components/layout/PageHeader";
import { CallsTabs } from "@/components/calling/CallsTabs";
import { LoadingState } from "@/components/layout/LoadingState";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataPagination, usePagination } from "@/components/ui/data-pagination";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { FilterBar } from "@/components/ui/filter-bar";
import { SearchInput } from "@/components/ui/search-input";
import { Waveform } from "@/components/ui/waveform";
import {
  Download,
  Loader2,
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  Play,
  Pause,
  Globe,
  FileText,
  Mic,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { format } from "date-fns";
import { useToast } from "@/hooks/use-toast";
import { AuthStorage } from "@/lib/auth-storage";
import { formatSipEndpoint } from "@/lib/formatters";

interface CallsPage {
  data: Call[];
  pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
}

interface Call {
  id: string;
  contactId: string | null;
  campaignId: string | null;
  phoneNumber?: string | null;
  fromNumber?: string | null;
  toNumber?: string | null;
  status: string;
  duration: number | null;
  classification: string | null;
  sentiment: string | null;
  recordingUrl: string | null;
  transcript: string | null;
  aiSummary: string | null;
  metadata: Record<string, any> | null;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  callDirection: string | null;
  elevenLabsConversationId?: string | null;
  twilioSid?: string | null;
  plivoCallUuid?: string | null;
  campaign?: { id: string; name: string } | null;
  contact?: { id: string; firstName: string; lastName?: string; phone: string } | null;
  incomingConnection?: { id: string; agentId: string } | null;
  engine?: "elevenlabs" | "twilio-openai" | "plivo-openai" | "openai";
  agent?: { id: string; name: string } | null;
  widgetId?: string | null;
  widget?: { id: string; name: string } | null;
}

export default function Calls() {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sentimentFilter, setSentimentFilter] = useState("all");
  const [directionFilter, setDirectionFilter] = useState("all");
  const [leadFilter, setLeadFilter] = useState("all");
  const [activeTab, setActiveTab] = useState<"all" | "transcribed" | "recordings">("all");
  const [allCallsPage, setAllCallsPage] = useState(1);
  const [allCallsPageSize, setAllCallsPageSize] = useState(10);
  const [isExportingCsv, setIsExportingCsv] = useState(false);
  const [playingCallId, setPlayingCallId] = useState<string | null>(null);
  const [loadingRecording, setLoadingRecording] = useState<string | null>(null);
  const [audioProgress, setAudioProgress] = useState(0);
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const activeRecordingCallIdRef = useRef<string | null>(null);
  const recordingRequestIdRef = useRef(0);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
    };
  }, []);

  const hasActiveFilters = statusFilter !== "all" || sentimentFilter !== "all" || directionFilter !== "all" || leadFilter !== "all" || searchQuery !== "";

  // The full call history is only needed for features that can't work off a single page of
  // data: cross-field search/filtering, the "transcribed"/"recordings" tabs' own counts and
  // pagination, and CSV export. When the user is just browsing the default "All calls" tab
  // with no filters (the common case, and the one the perf issue is about), we skip this
  // fetch entirely and rely on the server-paginated query below instead - avoiding downloading
  // and JSON-parsing the user's entire call history just to render 10 rows.
  const needsFullCallList = hasActiveFilters || activeTab !== "all";
  const { data: fullCallList, isFetching: isFetchingFullList } = useQuery<Call[]>({
    queryKey: ["/api/calls"],
    enabled: needsFullCallList,
  });

  // Server-side pagination for the main "All calls" tab. Only active while no client-side
  // filters are applied - once a filter/search is active we fall back to slicing the full
  // list above (see filteredCalls/allPagination below) so existing search/filter behavior
  // over the entire call history keeps working exactly as before.
  const {
    data: allCallsPageData,
    isLoading: isLoadingAllCallsPage,
  } = useQuery<CallsPage>({
    queryKey: [`/api/calls?page=${allCallsPage}&pageSize=${allCallsPageSize}`],
    enabled: !hasActiveFilters,
  });

  const isLoading = hasActiveFilters
    ? isFetchingFullList && !fullCallList
    : activeTab === "all"
      ? isLoadingAllCallsPage && !allCallsPageData
      : isFetchingFullList && !fullCallList;

  const handleExportCsv = async () => {
    // Export always covers the user's complete call history (matching the pre-pagination
    // behavior), regardless of which page/tab/filter is currently shown - so fetch the full
    // unbounded list on demand here rather than relying on `calls` possibly being unloaded.
    setIsExportingCsv(true);
    let exportCalls: Call[] | undefined = fullCallList;
    try {
      if (!exportCalls) {
        const res = await fetch("/api/calls", { credentials: "include" });
        if (res.ok) {
          exportCalls = await res.json();
        }
      }
    } finally {
      setIsExportingCsv(false);
    }

    if (!exportCalls || exportCalls.length === 0) {
      toast({
        title: t("common.noData"),
        description: t("calls.noCallsToExport"),
        variant: "destructive",
      });
      return;
    }
    const calls = exportCalls;

    const headers = [
      "ID",
      "Phone Number",
      "Contact Name",
      "Status",
      "Direction",
      "Duration (seconds)",
      "Classification",
      "Sentiment",
      "Campaign",
      "Agent",
      "Engine",
      "Created At"
    ];

    const rows = calls.map(call => {
      const contactName = call.contact
        ? `${call.contact.firstName} ${call.contact.lastName || ""}`.trim()
        : "";
      const phoneNumber = call.phoneNumber || call.fromNumber || call.toNumber || "";

      return [
        call.id,
        phoneNumber,
        contactName,
        call.status,
        call.callDirection || "outgoing",
        call.duration?.toString() || "0",
        call.classification || "",
        call.sentiment || "",
        call.campaign?.name || "",
        call.agent?.name || "",
        call.engine || "elevenlabs",
        call.createdAt
      ];
    });

    const csvContent = [
      headers.join(","),
      ...rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(","))
    ].join("\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", `calls_export_${new Date().toISOString().split("T")[0]}.csv`);
    link.style.visibility = "hidden";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    toast({
      title: t("common.exportSuccess"),
      description: t("calls.exportedCalls", { count: calls.length }),
    });
  };

  const formatDuration = (seconds: number | null) => {
    if (!seconds) return "0:00";
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "completed":
        return <Badge className="bg-success/10 text-success border-success/20">{t("calls.status.completed")}</Badge>;
      case "failed":
        return <Badge className="bg-destructive/10 text-destructive border-destructive/20">{t("calls.status.failed")}</Badge>;
      case "in_progress":
      case "in-progress":
        return <Badge className="bg-warning/10 text-warning border-warning/20">{t("calls.status.inProgress")}</Badge>;
      case "ended":
        return <Badge className="bg-muted text-muted-foreground border-border">{t("calls.status.ended")}</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const getSentimentBadge = (sentiment: string | null) => {
    if (!sentiment) return <span className="text-xs text-muted-foreground">—</span>;
    switch (sentiment) {
      case "positive":
        return <Badge className="bg-success/10 text-success border-success/20">{t("calls.sentiment.positive")}</Badge>;
      case "negative":
        return <Badge className="bg-destructive/10 text-destructive border-destructive/20">{t("calls.sentiment.negative")}</Badge>;
      case "neutral":
        return <Badge className="bg-muted text-muted-foreground border-border">{t("calls.sentiment.neutral")}</Badge>;
      default:
        return <Badge variant="outline">{sentiment}</Badge>;
    }
  };

  const getClassificationBadge = (classification: string | null) => {
    if (!classification) return <span className="text-xs text-muted-foreground">—</span>;
    switch (classification) {
      case "hot":
        return <Badge className="bg-destructive/10 text-destructive border-destructive/20">{t("calls.classification.hot")}</Badge>;
      case "warm":
        return <Badge className="bg-warning/10 text-warning border-warning/20">{t("calls.classification.warm")}</Badge>;
      case "cold":
        return <Badge className="bg-info/10 text-info border-info/20">{t("calls.classification.cold")}</Badge>;
      case "lost":
        return <Badge className="bg-muted text-muted-foreground border-border">{t("calls.classification.lost")}</Badge>;
      case "completed_successful":
        return <Badge className="bg-success/10 text-success border-success/20">{t("calls.classification.successful")}</Badge>;
      case "completed_failed":
        return <Badge className="bg-destructive/10 text-destructive border-destructive/20">{t("calls.status.failed")}</Badge>;
      case "completed":
        return <Badge className="bg-muted text-muted-foreground border-border">{t("calls.status.completed")}</Badge>;
      default:
        return <Badge variant="outline">{classification}</Badge>;
    }
  };

  const getWidgetBadge = (call: Call) => {
    if (!call.widgetId) return null;
    return (
      <Badge className="bg-info/10 text-info border-info/20 gap-1">
        <Globe className="h-3 w-3" />
        {call.widget?.name || "Widget"}
      </Badge>
    );
  };

  const hasRecording = (call: Call) => {
    if (call.recordingUrl) return true;
    // ElevenLabs keeps audio only for a call that connected; an unanswered or failed one has none.
    if (call.elevenLabsConversationId) return (call.duration ?? 0) > 0;
    // Twilio/Plivo+OpenAI recordings are fetched on-demand from the provider using these
    // ids rather than a stored URL (see /api/calls/:id/recording) — checking engine alone
    // enabled the Play button for calls that ended before a recording ever started (e.g.
    // immediate failures), which then always 404'd.
    if (call.engine === "twilio-openai" && call.twilioSid) return true;
    if (call.engine === "plivo-openai" && call.plivoCallUuid) return true;
    return false;
  };

  const handlePlayRecording = async (e: React.MouseEvent, call: Call) => {
    e.stopPropagation();

    if (playingCallId === call.id) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (audioUrlRef.current) {
        URL.revokeObjectURL(audioUrlRef.current);
        audioUrlRef.current = null;
      }
      activeRecordingCallIdRef.current = null;
      setPlayingCallId(null);
      setAudioProgress(0);
      return;
    }

    // A different row's audio (playing or still loading) is active — stop and
    // clean it up before starting the new fetch so it doesn't keep playing
    // invisibly in the background with its blob URL leaked.
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }

    const requestId = ++recordingRequestIdRef.current;
    activeRecordingCallIdRef.current = call.id;
    setPlayingCallId(null);
    setLoadingRecording(call.id);

    try {
      const headers: Record<string, string> = {};
      const authHeader = AuthStorage.getAuthHeader();
      if (authHeader) {
        headers["Authorization"] = authHeader;
      }

      const response = await fetch(`/api/calls/${call.id}/recording`, {
        headers,
        credentials: "include",
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || "Failed to fetch recording");
      }

      const blob = await response.blob();

      // Stale response guard: the user has since clicked a different call
      // (or dismissed this one), so don't play this recording — just clean it up.
      if (recordingRequestIdRef.current !== requestId || activeRecordingCallIdRef.current !== call.id) {
        return;
      }

      const audioUrl = URL.createObjectURL(blob);
      audioUrlRef.current = audioUrl;

      const audio = new Audio(audioUrl);
      audioRef.current = audio;
      setPlayingCallId(call.id);
      setLoadingRecording(null);
      setAudioProgress(0);

      audio.ontimeupdate = () => {
        if (audio.duration) {
          setAudioProgress(audio.currentTime / audio.duration);
        }
      };

      audio.onended = () => {
        setPlayingCallId(null);
        audioRef.current = null;
        setAudioProgress(0);
        URL.revokeObjectURL(audioUrl);
        if (audioUrlRef.current === audioUrl) audioUrlRef.current = null;
        if (activeRecordingCallIdRef.current === call.id) activeRecordingCallIdRef.current = null;
      };

      audio.onerror = () => {
        toast({
          title: "Playback Error",
          description: "Unable to play this recording.",
          variant: "destructive",
        });
        setPlayingCallId(null);
        audioRef.current = null;
        URL.revokeObjectURL(audioUrl);
        if (audioUrlRef.current === audioUrl) audioUrlRef.current = null;
        if (activeRecordingCallIdRef.current === call.id) activeRecordingCallIdRef.current = null;
      };

      await audio.play();
    } catch (error: any) {
      // Only clear state if a newer request hasn't already taken over.
      if (recordingRequestIdRef.current === requestId) {
        setLoadingRecording(null);
        setPlayingCallId(null);
        if (activeRecordingCallIdRef.current === call.id) activeRecordingCallIdRef.current = null;
      }
      toast({
        title: "Recording Unavailable",
        description: error.message || "Could not load recording. Try syncing recordings first.",
        variant: "destructive",
      });
    }
  };

  const getDirectionIcon = (direction: string | null) => {
    if (direction === "incoming") {
      return <PhoneIncoming className="h-4 w-4 text-success" />;
    }
    return <PhoneOutgoing className="h-4 w-4 text-primary" />;
  };

  const getContactName = (call: Call) => {
    if (call.widgetId) {
      return call.widget?.name || (call.metadata as any)?.widgetName || "Website Widget";
    }
    const hasContactName = call.contact?.firstName && call.contact.firstName.toLowerCase() !== "unknown";
    if (hasContactName) {
      return `${call.contact!.firstName} ${call.contact!.lastName || ""}`.trim();
    }
    if (call.callDirection === "incoming") {
      return formatSipEndpoint(call.fromNumber, call.engine) || call.contact?.phone || call.phoneNumber || `Call ${call.id.slice(0, 8)}`;
    }
    return formatSipEndpoint(call.toNumber, call.engine) || call.contact?.phone || call.phoneNumber || `Call ${call.id.slice(0, 8)}`;
  };

  const getPhoneDisplay = (call: Call) => {
    if (call.callDirection === "incoming") {
      return formatSipEndpoint(call.fromNumber, call.engine) || call.contact?.phone || call.phoneNumber || "—";
    }
    return formatSipEndpoint(call.toNumber, call.engine) || call.contact?.phone || call.phoneNumber || "—";
  };

  const filteredCalls = (fullCallList || []).filter((call) => {
    const contactFullName = call.contact ? `${call.contact.firstName} ${call.contact.lastName || ""}`.toLowerCase() : "";
    const matchesSearch =
      searchQuery === "" ||
      contactFullName.includes(searchQuery.toLowerCase()) ||
      call.contact?.phone?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      call.phoneNumber?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      call.transcript?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      call.aiSummary?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      call.id.toLowerCase().includes(searchQuery.toLowerCase());

    const matchesStatus = statusFilter === "all" || call.status === statusFilter;
    const matchesSentiment = sentimentFilter === "all" || call.sentiment === sentimentFilter;
    const matchesDirection = directionFilter === "all" || call.callDirection === directionFilter;
    const matchesLead = leadFilter === "all" || call.classification === leadFilter;

    return matchesSearch && matchesStatus && matchesSentiment && matchesDirection && matchesLead;
  });

  // Trade-off: the "transcribed" and "recordings" tabs (and their badge counts) are left as
  // client-side filtering + pagination over the full call list, same as before. Giving each of
  // them their own server-side paginated/filtered endpoint (transcript IS NOT NULL, has-a-
  // recording per engine) is out of scope for this pass - see `needsFullCallList` above for
  // where that list is fetched from (lazily, only when one of these tabs or a filter is active).
  const callsWithTranscripts = filteredCalls.filter(call => call.transcript);
  const callsWithRecordings = filteredCalls.filter(call => hasRecording(call));

  const clientAllPagination = usePagination(filteredCalls, 10);
  const transcribedPagination = usePagination(callsWithTranscripts, 10);
  const recordingsPagination = usePagination(callsWithRecordings, 10);

  // "All calls" tab pagination: server-driven (from allCallsPageData) when no filters are
  // active - matches the shape usePagination() returns so renderTable() can consume either
  // interchangeably. Falls back to the client-side slice above whenever a filter/search is
  // active, since those aren't pushed down to the server (see needsFullCallList comment).
  const serverAllPagination = {
    currentPage: allCallsPageData?.pagination.page ?? allCallsPage,
    totalPages: Math.max(1, allCallsPageData?.pagination.totalPages ?? 1),
    totalItems: allCallsPageData?.pagination.totalItems ?? 0,
    itemsPerPage: allCallsPageData?.pagination.pageSize ?? allCallsPageSize,
    paginatedItems: allCallsPageData?.data ?? [],
    handlePageChange: (page: number) => {
      const totalPages = allCallsPageData?.pagination.totalPages ?? 1;
      setAllCallsPage(Math.max(1, Math.min(page, Math.max(1, totalPages))));
    },
    handleItemsPerPageChange: (itemsPerPage: number) => {
      setAllCallsPageSize(itemsPerPage);
      setAllCallsPage(1);
    },
  };
  const allPagination = hasActiveFilters ? clientAllPagination : serverAllPagination;

  const clearFilters = () => {
    setSearchQuery("");
    setStatusFilter("all");
    setSentimentFilter("all");
    setDirectionFilter("all");
    setLeadFilter("all");
  };

  if (isLoading) {
    return (
      <LoadingState />
    );
  }

  const columns: DataTableColumn<Call>[] = [
    {
      key: "contact",
      header: "Contact",
      cell: (call) => (
        <div className="flex items-center gap-2.5 min-w-0">
          <span className={`flex-shrink-0 h-8 w-8 rounded-full flex items-center justify-center ${
            call.callDirection === "incoming"
              ? "bg-success/10 text-success"
              : "bg-soft-blue text-primary"
          }`}>
            {getDirectionIcon(call.callDirection)}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-medium text-foreground truncate max-w-[180px]">{getContactName(call)}</span>
              {getWidgetBadge(call)}
            </div>
            {call.aiSummary && (
              <p className="text-xs text-muted-foreground truncate max-w-[220px]">{call.aiSummary}</p>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "phone",
      header: "Phone",
      cell: (call) => (
        <span className="font-mono text-xs text-muted-foreground">{getPhoneDisplay(call)}</span>
      ),
    },
    {
      key: "direction",
      header: "Direction",
      cell: (call) => (
        <span className="inline-flex items-center gap-1.5 text-sm">
          {getDirectionIcon(call.callDirection)}
          <span className="capitalize">{call.callDirection || "outgoing"}</span>
        </span>
      ),
    },
    {
      key: "agent",
      header: "Agent",
      cell: (call) => (
        <span className="text-sm text-foreground truncate max-w-[140px] inline-block">
          {call.agent?.name || <span className="text-muted-foreground">—</span>}
        </span>
      ),
    },
    {
      key: "campaign",
      header: "Campaign",
      cell: (call) => (
        <span className="text-sm text-foreground truncate max-w-[140px] inline-block">
          {call.campaign?.name || <span className="text-muted-foreground">—</span>}
        </span>
      ),
    },
    {
      key: "duration",
      header: "Duration",
      cell: (call) => (
        <span className="font-mono text-xs tabular-nums">{formatDuration(call.duration)}</span>
      ),
    },
    {
      key: "sentiment",
      header: "Sentiment",
      cell: (call) => getSentimentBadge(call.sentiment),
    },
    {
      key: "classification",
      header: "Lead Quality",
      cell: (call) => getClassificationBadge(call.classification),
    },
    {
      key: "status",
      header: "Status",
      cell: (call) => getStatusBadge(call.status),
    },
    {
      key: "date",
      header: "Date",
      cell: (call) => (
        <span className="text-xs text-muted-foreground whitespace-nowrap">
          {format(new Date(call.createdAt), "MMM d, h:mm a")}
        </span>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      align: "right",
      cell: (call) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {hasRecording(call) && (
            <div className="flex items-center gap-2 mr-1">
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 rounded-full"
                onClick={(e) => handlePlayRecording(e, call)}
                disabled={loadingRecording === call.id}
                aria-label={playingCallId === call.id ? "Pause recording" : "Play recording"}
                data-testid={`button-play-${call.id}`}
              >
                {loadingRecording === call.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : playingCallId === call.id ? (
                  <Pause className="h-3.5 w-3.5 text-primary" />
                ) : (
                  <Play className="h-3.5 w-3.5" />
                )}
              </Button>
              <Waveform
                data={undefined}
                progress={playingCallId === call.id ? audioProgress : 0}
                barCount={18}
                className="h-5 w-16"
              />
            </div>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={(e) => {
              e.stopPropagation();
              setLocation(`/app/calls/${call.id}`);
            }}
            data-testid={`button-view-details-${call.id}`}
          >
            View
          </Button>
        </div>
      ),
    },
  ];

  const renderTable = (
    pagination: ReturnType<typeof usePagination<Call>>,
    testIdPrefix: string,
    emptyIcon: typeof Phone,
    emptyTitle: string,
    emptyDescription: string
  ) => (
    <div className="space-y-3">
      <DataTable
        columns={columns}
        data={pagination.paginatedItems}
        keyExtractor={(call) => call.id}
        onRowClick={(call) => setLocation(`/app/calls/${call.id}`)}
        emptyIcon={emptyIcon}
        emptyTitle={emptyTitle}
        emptyDescription={emptyDescription}
      />
      {pagination.totalItems > 0 && (
        <DataPagination
          currentPage={pagination.currentPage}
          totalPages={pagination.totalPages}
          totalItems={pagination.totalItems}
          itemsPerPage={pagination.itemsPerPage}
          onPageChange={pagination.handlePageChange}
          onItemsPerPageChange={pagination.handleItemsPerPageChange}
          data-testid={`pagination-${testIdPrefix}`}
        />
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      <CallsTabs active="history" />
      <PageHeader
        title="Calls"
        description="Review, analyze and manage all voice conversations."
        icon={Phone}
        actions={
          <Button variant="default" onClick={handleExportCsv} disabled={isExportingCsv} data-testid="button-export-calls">
            {isExportingCsv ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />}
            Export CSV
          </Button>
        }
      />

      <FilterBar hasActiveFilters={hasActiveFilters} onClearFilters={clearFilters}>
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder={t("calls.searchPlaceholder")}
          containerClassName="w-full sm:w-[240px]"
          data-testid="input-search-calls"
        />
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-full sm:w-[130px]" data-testid="select-filter-status">
            <SelectValue placeholder={t("calls.details.status")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("calls.filters.allStatus")}</SelectItem>
            <SelectItem value="completed">{t("calls.status.completed")}</SelectItem>
            <SelectItem value="failed">{t("calls.status.failed")}</SelectItem>
            <SelectItem value="in_progress">{t("calls.status.inProgress")}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={sentimentFilter} onValueChange={setSentimentFilter}>
          <SelectTrigger className="w-full sm:w-[130px]" data-testid="select-filter-sentiment">
            <SelectValue placeholder={t("calls.details.sentiment")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("calls.filters.allSentiment")}</SelectItem>
            <SelectItem value="positive">{t("calls.sentiment.positive")}</SelectItem>
            <SelectItem value="neutral">{t("calls.sentiment.neutral")}</SelectItem>
            <SelectItem value="negative">{t("calls.sentiment.negative")}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={directionFilter} onValueChange={setDirectionFilter}>
          <SelectTrigger className="w-full sm:w-[130px]" data-testid="select-filter-direction">
            <SelectValue placeholder={t("calls.details.direction")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("calls.filters.allDirections")}</SelectItem>
            <SelectItem value="incoming">{t("calls.filters.incoming")}</SelectItem>
            <SelectItem value="outgoing">{t("calls.filters.outgoing")}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={leadFilter} onValueChange={setLeadFilter}>
          <SelectTrigger className="w-full sm:w-[130px]" data-testid="select-filter-lead">
            <SelectValue placeholder={t("calls.filters.leadQuality")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("calls.filters.allLeads")}</SelectItem>
            <SelectItem value="hot">{t("calls.classification.hot")}</SelectItem>
            <SelectItem value="warm">{t("calls.classification.warm")}</SelectItem>
            <SelectItem value="cold">{t("calls.classification.cold")}</SelectItem>
            <SelectItem value="lost">{t("calls.classification.lost")}</SelectItem>
          </SelectContent>
        </Select>
      </FilterBar>

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="space-y-4">
        <TabsList>
          <TabsTrigger value="all" data-testid="tab-all">
            {/* Count comes straight from the server's total when unfiltered (no need for the
                full list); falls back to the client-filtered count once filters are active. */}
            {t("calls.allCalls")} ({hasActiveFilters ? filteredCalls.length : (allCallsPageData?.pagination.totalItems ?? 0)})
          </TabsTrigger>
          <TabsTrigger value="transcribed" data-testid="tab-transcribed">
            {t("calls.transcribed")} ({callsWithTranscripts.length})
          </TabsTrigger>
          <TabsTrigger value="recordings" data-testid="tab-recordings">
            {t("calls.recordings")} ({callsWithRecordings.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="all">
          {renderTable(
            allPagination,
            "all-calls",
            Phone,
            t("calls.noCalls"),
            (hasActiveFilters ? fullCallList?.length === 0 : allCallsPageData?.pagination.totalItems === 0)
              ? t("calls.createCampaignToStart")
              : t("calls.noMatchingFilters")
          )}
        </TabsContent>

        <TabsContent value="transcribed">
          {renderTable(transcribedPagination, "transcribed-calls", FileText, t("calls.noTranscribed"), t("calls.transcriptsWillAppear"))}
        </TabsContent>

        <TabsContent value="recordings">
          {renderTable(recordingsPagination, "recordings-calls", Mic, t("calls.noRecordings"), t("calls.trySyncRecordings"))}
        </TabsContent>
      </Tabs>
    </div>
  );
}
