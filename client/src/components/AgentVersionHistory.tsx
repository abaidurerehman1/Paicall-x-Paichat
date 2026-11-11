import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import { useTranslation } from "react-i18next";
import { format } from "date-fns";
import { 
  History, 
  RotateCcw, 
  ChevronDown, 
  ChevronRight,
  FileText,
  Clock,
  User,
  AlertCircle
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { 
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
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
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";

interface AgentVersion {
  id: string;
  agentId: string;
  versionNumber: number;
  snapshot: {
    name: string;
    type: string;
    voiceTone?: string | null;
    personality?: string | null;
    systemPrompt?: string | null;
    language?: string | null;
    firstMessage?: string | null;
    llmModel?: string | null;
    temperature?: number | null;
    elevenLabsVoiceId?: string | null;
    voiceStability?: number | null;
    voiceSimilarityBoost?: number | null;
    voiceSpeed?: number | null;
    transferPhoneNumber?: string | null;
    transferEnabled?: boolean | null;
    detectLanguageEnabled?: boolean | null;
    endConversationEnabled?: boolean | null;
    knowledgeBaseIds?: string[] | null;
    maxDurationSeconds?: number | null;
  };
  changesSummary?: string | null;
  changedFields?: string[] | null;
  editedBy?: string | null;
  note?: string | null;
  createdAt: string;
}

interface AgentVersionHistoryProps {
  agentId: string;
  agentName: string;
}

export default function AgentVersionHistory({ agentId, agentName }: AgentVersionHistoryProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [isOpen, setIsOpen] = useState(false);
  const [expandedVersions, setExpandedVersions] = useState<Set<number>>(new Set());
  const [rollbackVersion, setRollbackVersion] = useState<AgentVersion | null>(null);

  // AGT-06: scenario results per version (the configuration each version holds) and for the live one.
  const { data: testData } = useQuery<{ data: Array<{ version: number | null; total: number; passed: number }> }>({
    queryKey: [`/api/agent-sandbox/${agentId}/versions`],
    enabled: isOpen,
  });
  const tests = new Map((testData?.data ?? []).map((r) => [r.version, r]));
  const testBadge = (v: number) => {
    const r = tests.get(v);
    if (!r) return null;
    const ok = r.passed === r.total;
    return (
      <Badge variant={ok ? "outline" : "destructive"} className={ok ? "border-emerald-500/50 text-emerald-600 dark:text-emerald-400" : ""} data-testid={`version-tests-${v}`}>
        Scenarios {r.passed}/{r.total}
      </Badge>
    );
  };

  const { data: versions = [], isLoading } = useQuery<AgentVersion[]>({
    queryKey: ["/api/agents", agentId, "versions"],
    queryFn: async () => {
      const authHeader = AuthStorage.getAuthHeader();
      const headers: HeadersInit = {};
      if (authHeader) {
        headers["Authorization"] = authHeader;
      }
      const response = await fetch(`/api/agents/${agentId}/versions`, {
        headers,
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new Error(error.error || "Failed to load versions");
      }
      return response.json();
    },
    enabled: isOpen,
  });

  const rollbackMutation = useMutation({
    mutationFn: async (versionNumber: number) => {
      return apiRequest("POST", `/api/agents/${agentId}/versions/${versionNumber}/rollback`);
    },
    onSuccess: () => {
      toast({
        title: t("agentVersions.rollbackSuccess", "Version Restored"),
        description: t("agentVersions.rollbackSuccessDesc", "Agent has been reverted to the selected version."),
      });
      queryClient.invalidateQueries({ queryKey: ["/api/agents"] });
      queryClient.invalidateQueries({ queryKey: ["/api/agents", agentId, "versions"] });
      setRollbackVersion(null);
    },
    onError: (error: Error) => {
      toast({
        title: t("agentVersions.rollbackError", "Rollback Failed"),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const toggleExpand = (versionNumber: number) => {
    const newExpanded = new Set(expandedVersions);
    if (newExpanded.has(versionNumber)) {
      newExpanded.delete(versionNumber);
    } else {
      newExpanded.add(versionNumber);
    }
    setExpandedVersions(newExpanded);
  };

  const formatFieldName = (field: string) => {
    return field
      .replace(/([A-Z])/g, " $1")
      .replace(/^./, str => str.toUpperCase())
      .trim();
  };

  const renderSnapshotValue = (key: string, value: unknown) => {
    if (value === null || value === undefined) {
      return <span className="text-muted-foreground italic">Not set</span>;
    }
    if (typeof value === "boolean") {
      return value ? (
        <Badge variant="outline" className="bg-green-50 text-green-700 dark:bg-green-900/20 dark:text-green-400">Yes</Badge>
      ) : (
        <Badge variant="outline" className="bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-400">No</Badge>
      );
    }
    if (Array.isArray(value)) {
      return value.length > 0 ? value.join(", ") : <span className="text-muted-foreground italic">None</span>;
    }
    if (key === "systemPrompt" || key === "firstMessage") {
      const text = String(value);
      return text.length > 100 ? `${text.substring(0, 100)}...` : text;
    }
    return String(value);
  };

  return (
    <>
      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogTrigger asChild>
          <Button 
            variant="ghost" 
            size="icon" 
            className="h-8 w-8"
            data-testid="button-version-history"
          >
            <History className="h-4 w-4" />
          </Button>
        </DialogTrigger>
        <DialogContent className="max-w-2xl max-h-[80vh]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <History className="h-5 w-5" />
              {t("agentVersions.historyTitle", "Version History")}
            </DialogTitle>
            <DialogDescription>
              {t("agentVersions.historyDesc", "View and restore previous versions of {{agentName}}", { agentName })}
            </DialogDescription>
          </DialogHeader>
          
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm" data-testid="current-version-tests">
            <span className="font-medium">Current version</span>
            {testBadge((versions[0]?.versionNumber ?? 0) + 1) ?? <span className="text-muted-foreground">no scenario results yet</span>}
            <a href={`/app/agents/${agentId}/sandbox`} className="ml-auto text-primary underline">Test sandbox</a>
          </div>
          <ScrollArea className="max-h-[60vh] pr-4">
            {isLoading ? (
              <div className="space-y-4">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="space-y-2">
                    <Skeleton className="h-6 w-40" />
                    <Skeleton className="h-4 w-full" />
                    <Skeleton className="h-4 w-3/4" />
                  </div>
                ))}
              </div>
            ) : versions.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <History className="h-12 w-12 text-muted-foreground mb-4" />
                <h3 className="font-medium text-lg">{t("agentVersions.noVersions", "No Version History")}</h3>
                <p className="text-muted-foreground text-sm mt-2">
                  {t("agentVersions.noVersionsDesc", "Version history will appear here when you make changes to this agent.")}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {versions.map((version, index) => (
                  <Collapsible
                    key={version.id}
                    open={expandedVersions.has(version.versionNumber)}
                    onOpenChange={() => toggleExpand(version.versionNumber)}
                  >
                    <div className="border rounded-lg p-4 hover-elevate">
                      <div className="flex items-start justify-between gap-4">
                        <CollapsibleTrigger asChild>
                          <button className="flex items-start gap-3 text-left flex-1" data-testid={`version-${version.versionNumber}`}>
                            <div className="mt-0.5">
                              {expandedVersions.has(version.versionNumber) ? (
                                <ChevronDown className="h-4 w-4 text-muted-foreground" />
                              ) : (
                                <ChevronRight className="h-4 w-4 text-muted-foreground" />
                              )}
                            </div>
                            <div className="flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <Badge variant="secondary">
                                  v{version.versionNumber}
                                </Badge>
                                {index === 0 && (
                                  <Badge variant="default" className="bg-primary">
                                    {t("agentVersions.latest", "Latest")}
                                  </Badge>
                                )}
                                {testBadge(version.versionNumber)}
                              </div>
                              <div className="flex items-center gap-4 text-sm text-muted-foreground mt-1">
                                <span className="flex items-center gap-1">
                                  <Clock className="h-3 w-3" />
                                  {(() => {
                                    const d = new Date(version.createdAt);
                                    return isNaN(d.getTime()) ? "Unknown date" : format(d, "MMM d, yyyy 'at' h:mm a");
                                  })()}
                                </span>
                              </div>
                              {version.changesSummary && (
                                <p className="text-sm mt-2">{version.changesSummary}</p>
                              )}
                              {version.editedBy && (
                                <p className="text-xs text-muted-foreground mt-1">
                                  {t("agentVersions.editedBy", "Edited by")} {version.editedBy}
                                </p>
                              )}
                              {version.note && (
                                <p className="text-sm mt-1 italic text-muted-foreground">{version.note}</p>
                              )}
                              {version.changedFields && version.changedFields.length > 0 && (
                                <div className="flex gap-1 flex-wrap mt-2">
                                  {version.changedFields.map((field) => (
                                    <Badge key={field} variant="outline" className="text-xs">
                                      {formatFieldName(field)}
                                    </Badge>
                                  ))}
                                </div>
                              )}
                            </div>
                          </button>
                        </CollapsibleTrigger>
                        
                        {index > 0 && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="shrink-0 gap-1"
                            onClick={(e) => {
                              e.stopPropagation();
                              setRollbackVersion(version);
                            }}
                            data-testid={`button-rollback-${version.versionNumber}`}
                          >
                            <RotateCcw className="h-3 w-3" />
                            {t("agentVersions.restore", "Restore")}
                          </Button>
                        )}
                      </div>
                      
                      <CollapsibleContent className="mt-4">
                        <div className="bg-muted/50 rounded-lg p-4 space-y-3">
                          <h4 className="font-medium text-sm flex items-center gap-2">
                            <FileText className="h-4 w-4" />
                            {t("agentVersions.snapshot", "Configuration Snapshot")}
                          </h4>
                          <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
                            {Object.entries(version.snapshot ?? {}).map(([key, value]) => {
                              if (key === "config" || key === "type") return null;
                              return (
                                <div key={key} className="flex flex-col">
                                  <span className="text-muted-foreground text-xs">
                                    {formatFieldName(key)}
                                  </span>
                                  <span className="truncate">
                                    {renderSnapshotValue(key, value)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </CollapsibleContent>
                    </div>
                  </Collapsible>
                ))}
              </div>
            )}
          </ScrollArea>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!rollbackVersion} onOpenChange={(open) => !open && setRollbackVersion(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2">
              <AlertCircle className="h-5 w-5 text-orange-500" />
              {t("agentVersions.confirmRollback", "Restore Previous Version?")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("agentVersions.confirmRollbackDesc", 
                "This will restore the agent to version {{version}}. Your current configuration will be saved as a new version before the restore.",
                { version: rollbackVersion?.versionNumber }
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-cancel-rollback">
              {t("common.cancel", "Cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                // AlertDialogAction dismisses the dialog synchronously on click by default —
                // without preventDefault, the confirmation closed before the mutation
                // resolved, so the "Restoring..." pending state was never visible and a
                // failed rollback looked indistinguishable from a successful one (the toast
                // was the only remaining feedback, easy to miss once the modal is gone).
                // onSuccess/onError above manage closing (or not) explicitly instead.
                e.preventDefault();
                rollbackVersion && rollbackMutation.mutate(rollbackVersion.versionNumber);
              }}
              disabled={rollbackMutation.isPending}
              className="bg-primary text-primary-foreground"
              data-testid="button-confirm-rollback"
            >
              {rollbackMutation.isPending 
                ? t("agentVersions.restoring", "Restoring...") 
                : t("agentVersions.confirmRestore", "Yes, Restore")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
