import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState } from "@/components/layout/LoadingState";
import { FilterBar } from "@/components/ui/filter-bar";
import { SearchInput } from "@/components/ui/search-input";
import { ArrowLeft, Phone, Calendar, Clock, MessageSquare, CheckCircle2, ExternalLink, Bot, User, Sparkles, PhoneIncoming, PhoneOutgoing } from "lucide-react";
import { format } from "date-fns";
import { useLocation } from "wouter";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

interface Call {
  id: string;
  campaignId: string | null;
  contactId: string | null;
  status: string;
  duration: number | null;
  recordingUrl: string | null;
  transcript: string | null;
  aiSummary: string | null;
  classification: string | null;
  sentiment: string | null;
  metadata: Record<string, any> | null;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  callDirection?: string | null;
  contact?: { id: string; firstName: string; lastName?: string | null; phone: string; email?: string | null } | null;
  campaign?: { id: string; name: string } | null;
  agent?: { id: string; name: string } | null;
}

export default function Conversations() {
  const { t } = useTranslation();
  const [, setLocation] = useLocation();
  const [searchQuery, setSearchQuery] = useState("");
  const [filterStatus, setFilterStatus] = useState("all");
  const [filterSentiment, setFilterSentiment] = useState("all");
  const [activeTab, setActiveTab] = useState("all");
  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);

  const { data: calls, isLoading } = useQuery<Call[]>({
    queryKey: ["/api/calls"],
  });

  const formatDuration = (seconds: number | null) => {
    if (!seconds) return "0:00";
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "completed":
        return <Badge className="bg-success/10 text-success border-success/20">{t("conversations.status.completed")}</Badge>;
      case "failed":
        return <Badge className="bg-destructive/10 text-destructive border-destructive/20">{t("conversations.status.failed")}</Badge>;
      case "in_progress":
      case "in-progress":
        return <Badge className="bg-muted text-muted-foreground border-border">{t("conversations.status.inProgress")}</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const getSentimentBadge = (sentiment: string | null) => {
    if (!sentiment) return null;
    switch (sentiment) {
      case "positive":
        return <Badge className="bg-success/10 text-success border-success/20">{t("conversations.sentiment.positive")}</Badge>;
      case "negative":
        return <Badge className="bg-destructive/10 text-destructive border-destructive/20">{t("conversations.sentiment.negative")}</Badge>;
      case "neutral":
        return <Badge className="bg-muted text-muted-foreground border-border">{t("conversations.sentiment.neutral")}</Badge>;
      default:
        return <Badge variant="outline">{sentiment}</Badge>;
    }
  };

  const getClassificationBadge = (classification: string | null) => {
    if (!classification) return null;
    switch (classification) {
      case "hot":
        return <Badge className="bg-destructive/10 text-destructive border-destructive/20">{t("conversations.classification.hotLead")}</Badge>;
      case "warm":
        return <Badge className="bg-warning/10 text-warning border-warning/20">{t("conversations.classification.warmLead")}</Badge>;
      case "cold":
        return <Badge className="bg-info/10 text-info border-info/20">{t("conversations.classification.coldLead")}</Badge>;
      case "lost":
        return <Badge className="bg-muted text-muted-foreground border-border">{t("conversations.classification.lost")}</Badge>;
      default:
        return <Badge variant="outline">{classification}</Badge>;
    }
  };

  const getContactLabel = (call: Call) => {
    if (call.contact?.firstName) {
      return `${call.contact.firstName} ${call.contact.lastName || ""}`.trim();
    }
    return `${t("conversations.callId")} ${call.id.slice(0, 8)}`;
  };

  const filteredCalls = (calls || []).filter(call => {
    const matchesSearch = searchQuery === "" ||
      call.transcript?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      call.aiSummary?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      call.contact?.firstName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      call.contact?.phone?.toLowerCase().includes(searchQuery.toLowerCase());

    const matchesStatus = filterStatus === "all" || call.status === filterStatus;
    const matchesSentiment = filterSentiment === "all" || call.sentiment === filterSentiment;

    return matchesSearch && matchesStatus && matchesSentiment;
  });

  const callsWithTranscripts = filteredCalls.filter(call => call.transcript);
  const callsWithoutTranscripts = filteredCalls.filter(call => !call.transcript);

  const visibleCalls =
    activeTab === "transcribed" ? callsWithTranscripts :
    activeTab === "pending" ? callsWithoutTranscripts :
    filteredCalls;

  const selectedCall = visibleCalls.find(c => c.id === selectedCallId) || null;

  // Keep the preview selection valid as filters/tabs change; default to the first item on desktop.
  useEffect(() => {
    if (visibleCalls.length === 0) {
      setSelectedCallId(null);
      return;
    }
    if (!visibleCalls.some(c => c.id === selectedCallId)) {
      setSelectedCallId(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, filterStatus, filterSentiment, searchQuery, calls]);

  const hasActiveFilters = filterStatus !== "all" || filterSentiment !== "all" || searchQuery !== "";
  const clearFilters = () => {
    setSearchQuery("");
    setFilterStatus("all");
    setFilterSentiment("all");
  };

  if (isLoading) {
    return (
      <LoadingState />
    );
  }

  const renderListItem = (call: Call) => (
    <button
      key={call.id}
      type="button"
      onClick={() => setSelectedCallId(call.id)}
      className={cn(
        "w-full text-left px-4 py-3 border-b border-border/60 transition-colors hover:bg-muted/50",
        selectedCallId === call.id && "bg-muted"
      )}
      data-testid={`item-conversation-${call.id}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {call.callDirection === "incoming" ? (
            <PhoneIncoming className="h-3.5 w-3.5 text-success shrink-0" />
          ) : (
            <PhoneOutgoing className="h-3.5 w-3.5 text-primary shrink-0" />
          )}
          <span className="font-medium text-sm text-foreground truncate">{getContactLabel(call)}</span>
        </div>
        <span className="text-[11px] text-muted-foreground whitespace-nowrap shrink-0">
          {call.startedAt ? format(new Date(call.startedAt), "MMM d") : format(new Date(call.createdAt), "MMM d")}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground line-clamp-2">
        {call.aiSummary || call.transcript || t("conversations.transcriptPending")}
      </p>
      <div className="flex items-center gap-1.5 mt-2 flex-wrap">
        {getStatusBadge(call.status)}
        {getSentimentBadge(call.sentiment)}
        {getClassificationBadge(call.classification)}
      </div>
    </button>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("conversations.title")}
        description={t("conversations.subtitle")}
        icon={MessageSquare}
      />

      <FilterBar hasActiveFilters={hasActiveFilters} onClearFilters={clearFilters}>
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder={t("conversations.searchPlaceholder")}
          containerClassName="w-full sm:w-[260px]"
          data-testid="input-search-conversations"
        />
        <Select value={filterStatus} onValueChange={setFilterStatus}>
          <SelectTrigger className="w-full sm:w-[150px]" data-testid="select-filter-status">
            <SelectValue placeholder={t("conversations.filters.status")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("conversations.filters.allStatus")}</SelectItem>
            <SelectItem value="completed">{t("conversations.status.completed")}</SelectItem>
            <SelectItem value="failed">{t("conversations.status.failed")}</SelectItem>
            <SelectItem value="in_progress">{t("conversations.status.inProgress")}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={filterSentiment} onValueChange={setFilterSentiment}>
          <SelectTrigger className="w-full sm:w-[150px]" data-testid="select-filter-sentiment">
            <SelectValue placeholder={t("conversations.filters.sentiment")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("conversations.filters.allSentiment")}</SelectItem>
            <SelectItem value="positive">{t("conversations.sentiment.positive")}</SelectItem>
            <SelectItem value="neutral">{t("conversations.sentiment.neutral")}</SelectItem>
            <SelectItem value="negative">{t("conversations.sentiment.negative")}</SelectItem>
          </SelectContent>
        </Select>
      </FilterBar>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v)}>
        <TabsList>
          <TabsTrigger value="all" data-testid="tab-all">
            {t("conversations.tabs.allCalls", { count: filteredCalls.length })}
          </TabsTrigger>
          <TabsTrigger value="transcribed" data-testid="tab-transcribed">
            {t("conversations.tabs.transcribed", { count: callsWithTranscripts.length })}
          </TabsTrigger>
          <TabsTrigger value="pending" data-testid="tab-pending">
            {t("conversations.tabs.pending", { count: callsWithoutTranscripts.length })}
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {visibleCalls.length === 0 ? (
        <EmptyState
          icon={activeTab === "pending" ? CheckCircle2 : MessageSquare}
          title={
            activeTab === "transcribed" ? t("conversations.noTranscribedYet") :
            activeTab === "pending" ? t("conversations.allTranscribed") :
            t("conversations.noConversations")
          }
        />
      ) : (
        <div className="rounded-xl border border-card-border bg-card overflow-hidden flex h-[calc(100vh-22rem)] min-h-[420px]">
          {/* LEFT: conversation list — always visible on desktop, hidden on mobile once a conversation is open */}
          <div
            className={cn(
              "w-full md:w-[360px] md:shrink-0 md:border-r border-border/60 overflow-y-auto",
              selectedCallId ? "hidden md:block" : "block"
            )}
          >
            {visibleCalls.map(renderListItem)}
          </div>

          {/* RIGHT: conversation preview — always visible on desktop, only shown on mobile when a conversation is selected */}
          <div
            className={cn(
              "flex-1 min-w-0 overflow-y-auto",
              selectedCallId ? "flex flex-col" : "hidden md:flex md:flex-col"
            )}
          >
            {selectedCall ? (
              <>
                <div className="flex items-center gap-2 border-b border-border/60 px-5 py-4">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 md:hidden -ml-1"
                    onClick={() => setSelectedCallId(null)}
                    aria-label="Back to conversation list"
                    data-testid="button-back-to-list"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </Button>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-semibold text-foreground truncate">{getContactLabel(selectedCall)}</h3>
                    <div className="flex items-center gap-3 mt-0.5 text-xs text-muted-foreground flex-wrap">
                      <span className="flex items-center gap-1"><Clock className="h-3 w-3" />{formatDuration(selectedCall.duration)}</span>
                      <span className="flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {format(new Date(selectedCall.startedAt || selectedCall.createdAt), "MMM d, h:mm a")}
                      </span>
                      {selectedCall.contact?.phone && (
                        <span className="flex items-center gap-1"><Phone className="h-3 w-3" />{selectedCall.contact.phone}</span>
                      )}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setLocation(`/app/calls/${selectedCall.id}`)}
                    data-testid="button-open-full-call"
                  >
                    <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
                    Open
                  </Button>
                </div>

                <div className="px-5 py-4 space-y-4">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {getStatusBadge(selectedCall.status)}
                    {getSentimentBadge(selectedCall.sentiment)}
                    {getClassificationBadge(selectedCall.classification)}
                  </div>

                  {selectedCall.aiSummary && (
                    <div className="rounded-lg border border-border/60 bg-soft-blue/40 p-4">
                      <div className="flex items-center gap-2 mb-1.5">
                        <Sparkles className="h-3.5 w-3.5 text-primary" />
                        <p className="text-xs font-medium text-foreground">{t("conversations.aiSummary")}</p>
                      </div>
                      <p className="text-sm text-muted-foreground leading-relaxed">{selectedCall.aiSummary}</p>
                    </div>
                  )}

                  {selectedCall.transcript ? (
                    <div>
                      <div className="flex items-center gap-2 mb-2">
                        <MessageSquare className="h-3.5 w-3.5 text-muted-foreground" />
                        <p className="text-xs font-medium text-foreground">{t("conversations.transcript")}</p>
                      </div>
                      <div className="rounded-lg border border-border/60 bg-muted/30 p-4 max-h-[320px] overflow-y-auto space-y-3">
                        {renderTranscriptPreview(selectedCall.transcript)}
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground italic">{t("conversations.transcriptPending")}</p>
                  )}
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center p-8">
                <div className="text-center">
                  <MessageSquare className="h-10 w-10 text-muted-foreground/30 mx-auto mb-3" />
                  <p className="text-sm text-muted-foreground">Select a conversation to preview it here</p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function renderTranscriptPreview(transcript: string) {
  let parsed: any = transcript;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed); } catch { parsed = null; }
  }

  if (Array.isArray(parsed) && parsed.length > 0 && parsed[0]?.role && "message" in parsed[0]) {
    return parsed
      .filter((entry: any) => entry.message && entry.message.trim())
      .map((entry: any, index: number) => {
        const isAgent = entry.role === "agent" || entry.role === "ai" || entry.role === "assistant";
        return (
          <div key={index} className="flex items-start gap-2">
            {isAgent ? (
              <Bot className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
            ) : (
              <User className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
            )}
            <p className="text-sm text-muted-foreground leading-relaxed">
              <span className="font-medium text-foreground">{isAgent ? "AI Agent: " : "Customer: "}</span>
              {entry.message}
            </p>
          </div>
        );
      });
  }

  const textTranscript = typeof transcript === "string" ? transcript : JSON.stringify(transcript, null, 2);
  return (
    <p className="text-sm text-muted-foreground leading-relaxed whitespace-pre-line">{textTranscript}</p>
  );
}
