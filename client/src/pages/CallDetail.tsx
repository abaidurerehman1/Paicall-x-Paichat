import { useQuery } from "@tanstack/react-query";
import { useParams, useLocation } from "wouter";
import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState } from "@/components/layout/LoadingState";
import { AudioPlayer } from "@/components/ui/audio-player";
import {
  ArrowLeft,
  Download,
  Loader2,
  Phone,
  Clock,
  Calendar,
  MessageSquare,
  PhoneIncoming,
  PhoneOutgoing,
  CheckCircle2,
  User,
  Volume2,
  Heart,
  Target,
  Mail,
  Bot,
  ChevronLeft,
  ChevronRight,
  Globe,
  Sparkles,
} from "lucide-react";
import { format } from "date-fns";
import { AuthStorage } from "@/lib/auth-storage";
import { formatSipEndpoint } from "@/lib/formatters";

interface Contact {
  id: string;
  firstName: string;
  lastName?: string | null;
  phone: string;
  email?: string | null;
}

interface Campaign {
  id: string;
  name: string;
}

interface Call {
  id: string;
  campaignId: string | null;
  contactId: string | null;
  phoneNumber?: string | null;
  fromNumber?: string | null;
  toNumber?: string | null;
  status: string;
  duration: number | null;
  recordingUrl: string | null;
  elevenLabsConversationId?: string | null;
  transcript: string | null;
  aiSummary: string | null;
  classification: string | null;
  sentiment: string | null;
  metadata: Record<string, any> | null;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  callDirection: string | null;
  contact?: Contact | null;
  campaign?: Campaign | null;
  engine?: "elevenlabs" | "twilio-openai" | "plivo-openai" | "openai";
  agent?: { id: string; name: string } | null;
  widgetId?: string | null;
  widget?: { id: string; name: string } | null;
}

/** Statuses of a call that has not ended yet (its recording does not exist until it does). */
const IN_PROGRESS_STATUSES = new Set(["pending", "queued", "initiated", "connecting", "ringing", "answered", "in-progress", "in_progress", "active"]);
/** How often an unfinished call is reloaded, and for how long after it started (a call whose end was never reported stops polling). */
const LIVE_REFRESH_MS = 4000;
const LIVE_REFRESH_WINDOW_MS = 3 * 60 * 60 * 1000;

const isInProgress = (call: Pick<Call, "status"> | undefined) => !!call && IN_PROGRESS_STATUSES.has(call.status);
const isRecent = (call: Pick<Call, "startedAt" | "createdAt">) =>
  Date.now() - new Date(call.startedAt ?? call.createdAt).getTime() < LIVE_REFRESH_WINDOW_MS;

type RecordingState = "loading" | "ready" | "unavailable";

export default function CallDetail() {
  const { id } = useParams();
  const [, setLocation] = useLocation();
  const [recordingBlobUrl, setRecordingBlobUrl] = useState<string | null>(null);
  const [recordingState, setRecordingState] = useState<RecordingState>("loading");
  const [seekToTime, setSeekToTime] = useState<number | null>(null);

  const { data: call, isLoading: callLoading } = useQuery<Call>({
    queryKey: [`/api/calls/${id}`],
    enabled: !!id,
    // Keeps the status live (ringing → in progress → ended) while the call is still going.
    refetchInterval: (query) => {
      const current = query.state.data;
      return current && isInProgress(current) && isRecent(current) ? LIVE_REFRESH_MS : false;
    },
  });
  const callInProgress = isInProgress(call);

  // Fetch all calls to enable next/previous navigation
  const { data: allCalls } = useQuery<Call[]>({
    queryKey: ["/api/calls"],
  });

  // Find current call index and get prev/next call IDs
  const currentIndex = allCalls?.findIndex(c => c.id === id) ?? -1;
  const prevCall = currentIndex > 0 ? allCalls?.[currentIndex - 1] : null;
  const nextCall = currentIndex >= 0 && currentIndex < (allCalls?.length ?? 0) - 1 ? allCalls?.[currentIndex + 1] : null;

  // Extract contact and campaign from the call object (now embedded)
  const contact = call?.contact;
  const campaign = call?.campaign;

  // Check if call has recording available (either stored URL or ElevenLabs conversation)
  // OpenAI widget calls use WebRTC and don't have server-side recordings
  const hasRecording = call?.engine !== "openai" && (call?.recordingUrl || call?.elevenLabsConversationId);

  // Fetch recording as blob with authentication
  useEffect(() => {
    const abortController = new AbortController();
    let fetchedBlobUrl: string | null = null;

    // Fetch recording if we have either a recordingUrl OR an elevenLabsConversationId
    // Skip OpenAI widget calls - they use WebRTC and don't have server-side recordings
    if (call?.engine !== "openai" && (call?.recordingUrl || call?.elevenLabsConversationId) && id && !callInProgress) {
      setRecordingState("loading");
      const fetchRecording = async () => {
        try {
          if (!AuthStorage.isAuthenticated()) {
            console.error("No authentication token found");
            return;
          }

          const headers: Record<string, string> = {};
          const authHeader = AuthStorage.getAuthHeader();
          if (authHeader) {
            headers["Authorization"] = authHeader;
          }

          const response = await fetch(`/api/calls/${id}/recording`, {
            headers,
            credentials: "include",
            signal: abortController.signal
          });

          if (response.ok) {
            const blob = await response.blob();

            // Check if this fetch was aborted before creating blob URL
            if (!abortController.signal.aborted) {
              fetchedBlobUrl = URL.createObjectURL(blob);

              // Revoke old blob URL before setting new one
              setRecordingBlobUrl((prevUrl) => {
                if (prevUrl) {
                  URL.revokeObjectURL(prevUrl);
                }
                return fetchedBlobUrl;
              });
              setRecordingState("ready");
            }
          } else {
            // 404: the call has no recording (e.g. it was never answered).
            setRecordingState("unavailable");
          }
        } catch (error: any) {
          // Ignore abort errors
          if (error.name !== "AbortError") {
            console.error("Failed to fetch recording:", error);
            setRecordingState("unavailable");
          }
        }
      };

      fetchRecording();
    }

    // Cleanup: abort in-flight request and revoke any blob URLs
    return () => {
      abortController.abort();

      // Revoke the blob URL created by this effect instance
      if (fetchedBlobUrl) {
        URL.revokeObjectURL(fetchedBlobUrl);
      }

      // Clear state on unmount
      setRecordingBlobUrl((prevUrl) => {
        if (prevUrl) {
          URL.revokeObjectURL(prevUrl);
        }
        return null;
      });
    };
  }, [call?.engine, call?.recordingUrl, call?.elevenLabsConversationId, id, callInProgress]);

  // Whenever a transcript timestamp is clicked, seek the underlying <audio> element
  useEffect(() => {
    if (seekToTime === null) return;
    const audio = document.querySelector<HTMLAudioElement>("[data-call-audio-player] audio");
    if (audio) {
      audio.currentTime = seekToTime;
      if (audio.paused) {
        audio.play().catch(() => {});
      }
    }
    setSeekToTime(null);
  }, [seekToTime]);

  if (callLoading) {
    return (
      <LoadingState />
    );
  }

  if (!call) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" onClick={() => setLocation("/app/calls")} data-testid="button-back">
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to Calls
        </Button>
        <EmptyState
          icon={Phone}
          title="Call not found"
          description="The call you're looking for doesn't exist"
        />
      </div>
    );
  }

  const getStatusBadge = (status: string) => {
    switch (status) {
      case "completed":
        return <Badge className="bg-success/10 text-success border-success/20">Successful</Badge>;
      case "failed":
        return <Badge className="bg-destructive/10 text-destructive border-destructive/20">Failed</Badge>;
      case "no-answer":
        return <Badge className="bg-warning/10 text-warning border-warning/20">No answer</Badge>;
      case "busy":
        return <Badge className="bg-warning/10 text-warning border-warning/20">Busy</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const getSentimentBadge = (sentiment: string | null) => {
    if (!sentiment) return null;
    switch (sentiment) {
      case "positive":
        return <Badge className="bg-success/10 text-success border-success/20">Positive</Badge>;
      case "negative":
        return <Badge className="bg-destructive/10 text-destructive border-destructive/20">Negative</Badge>;
      case "neutral":
        return <Badge className="bg-muted text-muted-foreground border-border">Neutral</Badge>;
      default:
        return <Badge variant="outline">{sentiment}</Badge>;
    }
  };

  const getEngineBadge = (engine?: string) => {
    if (engine === "twilio-openai") {
      return <Badge className="bg-soft-blue text-primary border-primary/20">Twilio+OpenAI</Badge>;
    }
    if (engine === "plivo-openai") {
      return <Badge className="bg-warning/10 text-warning border-warning/20">Plivo+OpenAI</Badge>;
    }
    if (engine === "openai") {
      return <Badge className="bg-success/10 text-success border-success/20">OpenAI</Badge>;
    }
    return <Badge className="bg-info/10 text-info border-info/20">ElevenLabs</Badge>;
  };

  const getWidgetBadge = () => {
    if (!call.widgetId) return null;
    return (
      <Badge className="bg-info/10 text-info border-info/20 gap-1">
        <Globe className="h-3 w-3" />
        Widget
      </Badge>
    );
  };

  const formatDuration = (seconds: number | null) => {
    if (!seconds) return "0:00";
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const isIncoming = call.callDirection === "incoming";
  const primaryNumber = isIncoming
    ? formatSipEndpoint(call.fromNumber, call.engine) || contact?.phone || call.phoneNumber || "Unknown"
    : formatSipEndpoint(call.toNumber, call.engine) || contact?.phone || call.phoneNumber || "Unknown";
  const secondaryNumber = isIncoming
    ? formatSipEndpoint(call.toNumber, call.engine) || "Your number"
    : formatSipEndpoint(call.fromNumber, call.engine) || "Your number";

  // For widget calls, show widget name instead of Unknown
  const contactName = call.widgetId
    ? (call.widget?.name || (call.metadata as any)?.widgetName || "Website Widget")
    : (contact && contact.firstName && contact.firstName.toLowerCase() !== "unknown"
      ? `${contact.firstName} ${contact.lastName || ""}`.trim()
      : primaryNumber);

  const downloadRecording = () => {
    if (!recordingBlobUrl) return;
    const link = document.createElement("a");
    link.href = recordingBlobUrl;
    link.download = `call-recording-${call.id}.mp3`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {/* Navigation row */}
      <div className="flex items-center justify-between">
        <Button
          variant="ghost"
          onClick={() => setLocation("/app/calls")}
          className="-ml-2"
          data-testid="button-back"
        >
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to Calls
        </Button>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => prevCall && setLocation(`/app/calls/${prevCall.id}`)}
            disabled={!prevCall}
            data-testid="button-prev-call"
          >
            <ChevronLeft className="h-4 w-4 mr-1" />
            Previous
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => nextCall && setLocation(`/app/calls/${nextCall.id}`)}
            disabled={!nextCall}
            data-testid="button-next-call"
          >
            Next
            <ChevronRight className="h-4 w-4 ml-1" />
          </Button>
        </div>
      </div>

      <PageHeader
        icon={isIncoming ? PhoneIncoming : PhoneOutgoing}
        title={
          <span className="flex items-center gap-2 flex-wrap">
            {contactName}
            {getEngineBadge(call.engine)}
            {getWidgetBadge()}
            {getStatusBadge(call.status)}
            {getSentimentBadge(call.sentiment)}
          </span>
        }
        description={
          <span className="flex items-center gap-2 flex-wrap">
            <span>{isIncoming ? "Incoming Call" : "Outgoing Call"}</span>
            <span>•</span>
            {isIncoming ? (
              <>
                <span className="font-mono text-sm">From: {primaryNumber}</span>
                {secondaryNumber !== "Your number" && <span className="font-mono text-sm">To: {secondaryNumber}</span>}
              </>
            ) : (
              <>
                <span className="font-mono text-sm">To: {primaryNumber}</span>
                {secondaryNumber !== "Your number" && <span className="font-mono text-sm">From: {secondaryNumber}</span>}
              </>
            )}
          </span>
        }
        actions={
          hasRecording && recordingBlobUrl ? (
            <Button
              data-testid="button-download"
              onClick={downloadRecording}
            >
              <Download className="h-4 w-4 mr-2" />
              Download Recording
            </Button>
          ) : undefined
        }
      />

      {/* Stats Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard label="Duration" value={formatDuration(call.duration)} icon={Clock} accent="blue" />
        <StatCard label="Direction" value={isIncoming ? "Incoming" : "Outgoing"} icon={isIncoming ? PhoneIncoming : PhoneOutgoing} accent="indigo" />
        <StatCard label="Agent" value={call.agent?.name || "—"} icon={Bot} accent="cyan" />
        <StatCard label="Campaign" value={call.campaign?.name || "—"} icon={Target} accent="emerald" />
      </div>

      {hasRecording && (
        <div className="rounded-xl border border-card-border bg-card p-4">
          <div className="flex items-center gap-2 mb-3">
            <Volume2 className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-medium text-foreground">Audio Recording</h3>
          </div>

          {callInProgress ? (
            <p className="py-4 text-sm text-muted-foreground">The recording will be available when the call ends.</p>
          ) : recordingBlobUrl ? (
            <div data-call-audio-player>
              <AudioPlayer src={recordingBlobUrl} />
            </div>
          ) : recordingState === "unavailable" ? (
            <p className="py-4 text-sm text-muted-foreground" data-testid="text-no-recording">No recording for this call.</p>
          ) : (
            <div className="flex items-center gap-3 py-4">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
              <span className="text-sm text-muted-foreground">Loading recording...</span>
            </div>
          )}
        </div>
      )}

      <Tabs defaultValue="overview" className="space-y-4">
        <TabsList>
          <TabsTrigger value="overview" data-testid="tab-overview">Overview</TabsTrigger>
          <TabsTrigger value="transcription" data-testid="tab-transcription">Transcription</TabsTrigger>
          <TabsTrigger value="metadata" data-testid="tab-metadata">Client data</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-6">
          {/* AI Summary Card */}
          <div className="relative overflow-hidden rounded-xl bg-soft-blue/60 border border-primary/15 p-6">
            <div className="absolute top-0 right-0 w-32 h-32 bg-gradient-to-bl from-primary/10 to-transparent rounded-full -mr-16 -mt-16" />
            <div className="relative">
              <div className="flex items-center gap-2 mb-3">
                <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center">
                  <Sparkles className="h-4 w-4 text-primary" />
                </div>
                <h3 className="text-lg font-semibold text-foreground">AI Summary</h3>
              </div>
              <p className="text-foreground/80 leading-relaxed">
                {call.aiSummary || "No AI summary available for this call. The call may still be processing or did not complete successfully."}
              </p>
            </div>
          </div>

          {/* Call Metrics Grid */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            {/* Call Status */}
            <div className="bg-card rounded-xl p-4 border border-card-border hover-elevate">
              <div className="flex items-center gap-2 mb-3">
                <CheckCircle2 className="h-4 w-4 text-muted-foreground" />
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Status</p>
              </div>
              <div>{getStatusBadge(call.status)}</div>
            </div>

            {/* Duration */}
            <div className="bg-card rounded-xl p-4 border border-card-border hover-elevate">
              <div className="flex items-center gap-2 mb-3">
                <Clock className="h-4 w-4 text-muted-foreground" />
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Duration</p>
              </div>
              <p className="text-2xl font-bold text-foreground">{formatDuration(call.duration)}</p>
            </div>

            {/* Sentiment */}
            {call.sentiment && (
              <div className="bg-card rounded-xl p-4 border border-card-border hover-elevate">
                <div className="flex items-center gap-2 mb-3">
                  <Heart className="h-4 w-4 text-muted-foreground" />
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Sentiment</p>
                </div>
                <div>{getSentimentBadge(call.sentiment)}</div>
              </div>
            )}

            {/* Lead Classification */}
            {call.classification && (
              <div className="bg-card rounded-xl p-4 border border-card-border hover-elevate">
                <div className="flex items-center gap-2 mb-3">
                  <Target className="h-4 w-4 text-muted-foreground" />
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Lead Score</p>
                </div>
                <Badge variant="outline" className="text-sm font-medium">
                  {call.classification.charAt(0).toUpperCase() + call.classification.slice(1)}
                </Badge>
              </div>
            )}

            {/* Call Time */}
            {call.startedAt && (
              <div className="bg-card rounded-xl p-4 border border-card-border hover-elevate">
                <div className="flex items-center gap-2 mb-3">
                  <Calendar className="h-4 w-4 text-muted-foreground" />
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Call Time</p>
                </div>
                <p className="text-sm font-medium text-foreground">{format(new Date(call.startedAt), "MMM d, yyyy")}</p>
                <p className="text-xs text-muted-foreground">{format(new Date(call.startedAt), "h:mm a")}</p>
              </div>
            )}

            {/* Direction (for incoming calls) */}
            {call.callDirection === "incoming" && (
              <div className="bg-card rounded-xl p-4 border border-card-border hover-elevate">
                <div className="flex items-center gap-2 mb-3">
                  <PhoneIncoming className="h-4 w-4 text-muted-foreground" />
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Direction</p>
                </div>
                <Badge className="bg-success/10 text-success border-success/20">Incoming</Badge>
              </div>
            )}
          </div>

          {/* Contact & Campaign Info */}
          {(contact || campaign || (call.callDirection === "incoming" && call.metadata?.incomingAgentName)) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Contact Card */}
              {contact && (
                <div className="bg-card rounded-xl p-5 border border-card-border">
                  <div className="flex items-center gap-3 mb-4">
                    <div className="h-10 w-10 rounded-full bg-soft-blue flex items-center justify-center">
                      <User className="h-5 w-5 text-primary" />
                    </div>
                    <div>
                      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Contact</p>
                      <p className="font-semibold text-foreground">{contact.firstName} {contact.lastName || ""}</p>
                    </div>
                  </div>
                  <div className="space-y-2 pl-[52px]">
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <Phone className="h-3.5 w-3.5" />
                      <span>{contact.phone}</span>
                    </div>
                    {contact.email && (
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Mail className="h-3.5 w-3.5" />
                        <span>{contact.email}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Campaign Card */}
              {campaign && (
                <div className="bg-card rounded-xl p-5 border border-card-border">
                  <div className="flex items-center gap-3 mb-4">
                    <div className="h-10 w-10 rounded-full bg-muted flex items-center justify-center">
                      <Target className="h-5 w-5 text-foreground" />
                    </div>
                    <div>
                      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Campaign</p>
                      <Button
                        variant="ghost"
                        className="p-0 h-auto font-semibold text-foreground underline-offset-4 hover:underline"
                        onClick={() => setLocation(`/app/campaigns/${campaign.id}`)}
                        data-testid="link-campaign"
                      >
                        {campaign.name}
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {/* Incoming Agent Card */}
              {call.callDirection === "incoming" && call.metadata?.incomingAgentName && (
                <div className="bg-card rounded-xl p-5 border border-card-border">
                  <div className="flex items-center gap-3 mb-4">
                    <div className="h-10 w-10 rounded-full bg-warning/10 flex items-center justify-center">
                      <Bot className="h-5 w-5 text-warning" />
                    </div>
                    <div>
                      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Incoming Agent</p>
                      <p className="font-semibold text-foreground">{call.metadata.incomingAgentName}</p>
                    </div>
                  </div>
                  {call.metadata?.calledNumber && (
                    <div className="pl-[52px]">
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Phone className="h-3.5 w-3.5" />
                        <span>Called: {call.metadata.calledNumber}</span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </TabsContent>

        <TabsContent value="transcription">
          <div className="relative overflow-hidden rounded-xl bg-card border border-card-border p-6">
            <div className="flex items-center justify-between gap-2 mb-6">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 rounded-lg bg-soft-blue flex items-center justify-center">
                  <MessageSquare className="h-4 w-4 text-primary" />
                </div>
                <h3 className="text-lg font-semibold">Call Transcript</h3>
              </div>
              {call.classification && getClassificationChip(call.classification)}
            </div>

            {call.transcript ? (
              <div className="max-h-[600px] overflow-y-auto space-y-4 pr-2">
                {(() => {
                  let parsed: any = call.transcript;
                  if (typeof parsed === "string") {
                    try { parsed = JSON.parse(parsed); } catch { parsed = null; }
                  }
                  if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].role && "message" in parsed[0]) {
                    return parsed
                      .filter((entry: any) => entry.message && entry.message.trim())
                      .map((entry: any, index: number) => {
                        const isAgent = entry.role === "agent" || entry.role === "ai" || entry.role === "assistant";
                        const speaker = isAgent ? "AI Agent" : "Customer";
                        const hasTimestamp = typeof entry.time_in_call_secs === "number";
                        return (
                          <div
                            key={index}
                            className={`flex gap-3 ${isAgent ? "flex-row" : "flex-row-reverse"}`}
                            data-testid={`transcript-entry-${index}`}
                          >
                            <div className={`flex-shrink-0 h-8 w-8 rounded-full flex items-center justify-center ${
                              isAgent
                                ? "bg-blue-500/10 dark:bg-blue-500/20"
                                : "bg-emerald-500/10 dark:bg-emerald-500/20"
                            }`}>
                              {isAgent ? (
                                <Bot className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                              ) : (
                                <User className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                              )}
                            </div>
                            <div className={`flex-1 max-w-[80%] ${isAgent ? "" : "flex flex-col items-end"}`}>
                              <div className={`rounded-2xl px-4 py-3 ${
                                isAgent
                                  ? "bg-slate-100 dark:bg-slate-800/80 rounded-tl-md"
                                  : "bg-blue-500/10 dark:bg-blue-600/20 rounded-tr-md"
                              }`}>
                                <div className="flex items-center gap-2 mb-1">
                                  <span className={`text-xs font-medium ${
                                    isAgent ? "text-blue-600 dark:text-blue-400" : "text-emerald-600 dark:text-emerald-400"
                                  }`} data-testid={`transcript-speaker-${index}`}>
                                    {speaker}
                                  </span>
                                  {hasTimestamp && (
                                    <button
                                      type="button"
                                      onClick={() => setSeekToTime(entry.time_in_call_secs)}
                                      className="text-[10px] text-muted-foreground font-mono hover:text-primary hover:underline"
                                      data-testid={`transcript-timestamp-${index}`}
                                    >
                                      {formatDuration(entry.time_in_call_secs)}
                                    </button>
                                  )}
                                </div>
                                <p className="text-sm leading-relaxed" data-testid={`transcript-message-${index}`}>{entry.message}</p>
                              </div>
                            </div>
                          </div>
                        );
                      });
                  }
                  const textTranscript = typeof call.transcript === "string" ? call.transcript : JSON.stringify(call.transcript, null, 2);
                  return textTranscript.split("\n").filter((line: string) => line.trim()).map((line: string, index: number) => {
                    const timestampMatch = line.match(/^\[(\d{2}:\d{2})\]\s*(.+)/);
                    const speakerMatch = timestampMatch ? timestampMatch[2].match(/^(Agent|User|AI|Customer):\s*(.+)/) : null;

                    if (timestampMatch && speakerMatch) {
                      const timestamp = timestampMatch[1];
                      const speaker = speakerMatch[1];
                      const message = speakerMatch[2];
                      const isAgent = speaker === "Agent" || speaker === "AI";
                      const [mm, ss] = timestamp.split(":").map(Number);
                      const seekSeconds = mm * 60 + ss;

                      return (
                        <div
                          key={index}
                          className={`flex gap-3 ${isAgent ? "flex-row" : "flex-row-reverse"}`}
                          data-testid={`transcript-entry-${index}`}
                        >
                          <div className={`flex-shrink-0 h-8 w-8 rounded-full flex items-center justify-center ${
                            isAgent
                              ? "bg-blue-500/10 dark:bg-blue-500/20"
                              : "bg-emerald-500/10 dark:bg-emerald-500/20"
                          }`}>
                            {isAgent ? (
                              <Bot className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                            ) : (
                              <User className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                            )}
                          </div>
                          <div className={`flex-1 max-w-[80%] ${isAgent ? "" : "flex flex-col items-end"}`}>
                            <div className={`rounded-2xl px-4 py-3 ${
                              isAgent
                                ? "bg-slate-100 dark:bg-slate-800/80 rounded-tl-md"
                                : "bg-blue-500/10 dark:bg-blue-600/20 rounded-tr-md"
                            }`}>
                              <div className="flex items-center gap-2 mb-1">
                                <span className={`text-xs font-medium ${
                                  isAgent ? "text-blue-600 dark:text-blue-400" : "text-emerald-600 dark:text-emerald-400"
                                }`} data-testid={`transcript-speaker-${index}`}>
                                  {isAgent ? "AI Agent" : "Customer"}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setSeekToTime(seekSeconds)}
                                  className="text-[10px] text-muted-foreground font-mono hover:text-primary hover:underline"
                                  data-testid={`transcript-timestamp-${index}`}
                                >
                                  {timestamp}
                                </button>
                              </div>
                              <p className="text-sm leading-relaxed" data-testid={`transcript-message-${index}`}>{message}</p>
                            </div>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div key={index} className="px-4 py-2">
                        <p className="text-sm leading-relaxed text-muted-foreground">{line}</p>
                      </div>
                    );
                  });
                })()}
              </div>
            ) : (
              <div className="text-center py-8">
                <MessageSquare className="h-12 w-12 text-muted-foreground/30 mx-auto mb-3" />
                <p className="text-muted-foreground">
                  No transcript available for this call. The call may still be processing or did not complete successfully.
                </p>
              </div>
            )}
          </div>
        </TabsContent>

        <TabsContent value="metadata">
          <Card className="p-6">
            <h3 className="text-lg font-semibold mb-4">Client Data</h3>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div className="text-muted-foreground">Name</div>
                <div>{contact ? `${contact.firstName} ${contact.lastName || ""}`.trim() : (call.metadata as any)?.extractedName || "—"}</div>

                <div className="text-muted-foreground">Phone</div>
                <div className="font-mono">{contact?.phone || call.phoneNumber || primaryNumber || "—"}</div>

                <div className="text-muted-foreground">Email</div>
                <div>{contact?.email || (call.metadata as any)?.extractedEmail || "—"}</div>

                <div className="text-muted-foreground">Intent</div>
                <div>{(call.metadata as any)?.intent || "—"}</div>

                <div className="text-muted-foreground">Lead Quality</div>
                <div>{call.classification ? getClassificationChip(call.classification) : "—"}</div>

                <div className="text-muted-foreground">Summary</div>
                <div>{call.aiSummary || "—"}</div>

                <div className="text-muted-foreground">Notes</div>
                <div>{(call.metadata as any)?.notes || "—"}</div>

                <div className="text-muted-foreground">Call ID</div>
                <div className="font-mono">{call.id}</div>

                {call.metadata?.twilioCallSid && (
                  <>
                    <div className="text-muted-foreground">Twilio Call SID</div>
                    <div className="font-mono text-xs">{call.metadata.twilioCallSid}</div>
                  </>
                )}

                {contact && (
                  <>
                    <div className="text-muted-foreground">Contact ID</div>
                    <div className="font-mono">{contact.id}</div>
                  </>
                )}

                <div className="text-muted-foreground">Created At</div>
                <div>{format(new Date(call.createdAt), "MMM d, yyyy 'at' h:mm:ss a")}</div>

                {call.endedAt && (
                  <>
                    <div className="text-muted-foreground">Ended At</div>
                    <div>{format(new Date(call.endedAt), "MMM d, yyyy 'at' h:mm:ss a")}</div>
                  </>
                )}

                {call.metadata && Object.keys(call.metadata).length > 0 && (
                  <>
                    <div className="text-muted-foreground col-span-2 mt-4 font-medium">Custom Fields</div>
                    <div className="col-span-2">
                      <pre className="text-xs bg-muted p-3 rounded overflow-x-auto">
                        {JSON.stringify(call.metadata, null, 2)}
                      </pre>
                    </div>
                  </>
                )}
              </div>
            </div>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function getClassificationChip(classification: string) {
  const toneMap: Record<string, string> = {
    hot: "bg-success/10 text-success border-success/20",
    warm: "bg-warning/10 text-warning border-warning/20",
    cold: "bg-muted text-muted-foreground border-border",
    lost: "bg-destructive/10 text-destructive border-destructive/20",
  };
  return (
    <Badge className={toneMap[classification] || "bg-muted text-muted-foreground border-border"}>
      {classification.charAt(0).toUpperCase() + classification.slice(1)}
    </Badge>
  );
}
