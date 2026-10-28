import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DataTable, type DataTableColumn } from "@/components/ui/data-table";
import { DataPagination, usePagination } from "@/components/ui/data-pagination";
import { CheckCircle2, XCircle, Clock, Play, AlertCircle, Activity, Phone, User, ExternalLink } from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { StatCard } from "@/components/layout/StatCard";
import { format } from "date-fns";
import { Link } from "wouter";

interface FlowExecution {
  id: string;
  callId: string;
  flowId: string;
  flowName?: string;
  currentNodeId: string | null;
  status: string;
  variables: Record<string, any>;
  pathTaken: string[];
  metadata: Record<string, any>;
  error: string | null;
  startedAt: string;
  completedAt: string | null;
  contactPhone?: string | null;
  contactName?: string | null;
  callStatus?: string | null;
  duration?: number | null;
  transcriptPreview?: string | null;
  aiSummary?: string | null;
  detailedPath?: Array<{
    nodeId: string;
    stepNumber: number;
    type: string;
    label: string;
    content: string | null;
  }>;
}

export default function FlowExecutionLogsPage() {
  const [selectedExecution, setSelectedExecution] = useState<FlowExecution | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const { data: executions = [], isLoading } = useQuery<FlowExecution[]>({
    queryKey: ["/api/flow-automation/executions"],
  });

  const handleViewDetails = (execution: FlowExecution) => {
    setSelectedExecution(execution);
    setDetailsOpen(true);
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "completed":
        return <CheckCircle2 className="h-4 w-4 text-success" />;
      case "failed":
        return <XCircle className="h-4 w-4 text-destructive" />;
      case "running":
        return <Play className="h-4 w-4 text-info animate-pulse" />;
      default:
        return <Clock className="h-4 w-4 text-muted-foreground" />;
    }
  };

  const getStatusBadge = (status: string) => {
    const variants: Record<string, "default" | "secondary" | "destructive"> = {
      completed: "default",
      failed: "destructive",
      running: "secondary",
    };
    return (
      <Badge variant={variants[status] || "secondary"} className="gap-1" data-testid={`badge-status-${status}`}>
        {getStatusIcon(status)}
        <span className="capitalize">{status}</span>
      </Badge>
    );
  };

  const getDuration = (execution: FlowExecution) => {
    // Use API-provided duration if available (more accurate)
    if (execution.duration) {
      const durationSec = Math.floor(execution.duration);
      if (durationSec < 60) return `${durationSec}s`;
      const minutes = Math.floor(durationSec / 60);
      const seconds = durationSec % 60;
      return `${minutes}m ${seconds}s`;
    }
    // Fallback to calculated duration
    if (!execution.completedAt) return "In progress...";
    const start = new Date(execution.startedAt).getTime();
    const end = new Date(execution.completedAt).getTime();
    const durationSec = Math.floor((end - start) / 1000);
    if (durationSec < 60) return `${durationSec}s`;
    const minutes = Math.floor(durationSec / 60);
    const seconds = durationSec % 60;
    return `${minutes}m ${seconds}s`;
  };

  const formatPhoneNumber = (phone: string | null | undefined) => {
    if (!phone) return "Unknown";
    return phone;
  };

  const totalExecutions = executions.length;
  const completedCount = executions.filter(e => e.status === "completed").length;
  const failedCount = executions.filter(e => e.status === "failed").length;
  const runningCount = executions.filter(e => e.status === "running").length;

  const pagination = usePagination(executions, 10);

  const columns: DataTableColumn<FlowExecution>[] = [
    {
      key: "flow",
      header: "Flow",
      cell: (row) => (
        <div className="min-w-0">
          <div className="font-medium truncate" data-testid={`text-flow-name-${row.id}`}>
            {row.flowName || "Unknown Flow"}
          </div>
          <div className="flex items-center gap-3 text-xs text-muted-foreground mt-0.5">
            {row.contactPhone && (
              <span className="flex items-center gap-1">
                <Phone className="h-3 w-3" />
                {formatPhoneNumber(row.contactPhone)}
              </span>
            )}
            {row.contactName && (
              <span className="flex items-center gap-1">
                <User className="h-3 w-3" />
                {row.contactName}
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: "status",
      header: "Status",
      cell: (row) => getStatusBadge(row.status),
    },
    {
      key: "duration",
      header: "Duration",
      cell: (row) => <span data-testid={`text-duration-${row.id}`}>{getDuration(row)}</span>,
    },
    {
      key: "started",
      header: "Started",
      cell: (row) => (
        <span className="text-muted-foreground whitespace-nowrap">
          {format(new Date(row.startedAt), "MMM d, yyyy h:mm a")}
        </span>
      ),
    },
    {
      key: "completed",
      header: "Completed",
      cell: (row) => (
        <span className="text-muted-foreground whitespace-nowrap">
          {row.completedAt ? format(new Date(row.completedAt), "MMM d, yyyy h:mm a") : "—"}
        </span>
      ),
    },
    {
      key: "error",
      header: "Error",
      cell: (row) =>
        row.error ? (
          <span className="text-destructive text-xs truncate max-w-[200px] inline-block" data-testid={`text-error-${row.id}`}>
            {row.error}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: "actions",
      header: "",
      align: "right",
      cell: (row) => (
        <div onClick={(e) => e.stopPropagation()}>
          <Link href={`/app/calls/${row.callId}`}>
            <Button variant="ghost" size="icon" data-testid={`button-view-call-${row.id}`} title="View Call">
              <ExternalLink className="h-4 w-4" />
            </Button>
          </Link>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Flow Execution Logs"
        description="View detailed execution traces for all flow-based calls"
        icon={Activity}
        testId="text-page-title"
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard label="Total Executions" value={totalExecutions} icon={Activity} accent="slate" />
        <StatCard label="Completed" value={completedCount} icon={CheckCircle2} accent="emerald" />
        <StatCard label="Failed" value={failedCount} icon={XCircle} accent="rose" />
        <StatCard label="Running" value={runningCount} icon={Play} accent="blue" />
      </div>

      <DataTable
        columns={columns}
        data={pagination.paginatedItems}
        keyExtractor={(row) => row.id}
        isLoading={isLoading}
        onRowClick={handleViewDetails}
        emptyIcon={AlertCircle}
        emptyTitle="No Flow Executions Yet"
        emptyDescription="Flow execution logs will appear here when campaigns with visual flows make calls."
      />

      {pagination.totalItems > 0 && (
        <DataPagination
          currentPage={pagination.currentPage}
          totalPages={pagination.totalPages}
          totalItems={pagination.totalItems}
          itemsPerPage={pagination.itemsPerPage}
          onPageChange={pagination.handlePageChange}
          onItemsPerPageChange={pagination.handleItemsPerPageChange}
        />
      )}

      {/* Details Dialog */}
      <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle data-testid="text-dialog-title">Execution Details</DialogTitle>
            <DialogDescription>
              Call outcomes, collected data, and AI-generated insights from this flow execution
            </DialogDescription>
          </DialogHeader>

          {selectedExecution && (
            <div className="space-y-6">
              {/* Summary with Contact Info */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="text-sm text-muted-foreground">Flow Name</div>
                  <div className="font-medium" data-testid="text-detail-flow-name">
                    {selectedExecution.flowName || "Unknown"}
                  </div>
                </div>
                <div>
                  <div className="text-sm text-muted-foreground">Status</div>
                  <div className="font-medium capitalize" data-testid="text-detail-status">
                    {selectedExecution.status}
                  </div>
                </div>
                <div>
                  <div className="text-sm text-muted-foreground">Contact Phone</div>
                  <div className="font-medium flex items-center gap-1.5" data-testid="text-detail-phone">
                    <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                    {formatPhoneNumber(selectedExecution.contactPhone)}
                  </div>
                </div>
                <div>
                  <div className="text-sm text-muted-foreground">Contact Name</div>
                  <div className="font-medium flex items-center gap-1.5" data-testid="text-detail-name">
                    <User className="h-3.5 w-3.5 text-muted-foreground" />
                    {selectedExecution.contactName || "Unknown"}
                  </div>
                </div>
                <div>
                  <div className="text-sm text-muted-foreground">Started</div>
                  <div className="font-medium" data-testid="text-detail-started">
                    {format(new Date(selectedExecution.startedAt), "MMM d, yyyy h:mm:ss a")}
                  </div>
                </div>
                <div>
                  <div className="text-sm text-muted-foreground">Duration</div>
                  <div className="font-medium" data-testid="text-detail-duration">
                    {getDuration(selectedExecution)}
                  </div>
                </div>
              </div>

              {/* AI Summary */}
              {selectedExecution.aiSummary && (
                <div className="p-4 bg-muted/50 rounded-lg border">
                  <div className="text-sm font-medium mb-2">AI Summary</div>
                  <div className="text-sm text-muted-foreground" data-testid="text-detail-summary">
                    {selectedExecution.aiSummary}
                  </div>
                </div>
              )}

              {/* Execution Path — the per-node trace the page's header promises but the
                  server response (detailedPath) was never rendered anywhere before this. */}
              {selectedExecution.detailedPath && selectedExecution.detailedPath.length > 0 && (
                <div>
                  <h3 className="font-semibold mb-4">Execution Path</h3>
                  <ScrollArea className="h-56 border rounded-md">
                    <div className="p-4 space-y-2">
                      {selectedExecution.detailedPath.map((step) => (
                        <div
                          key={`${step.nodeId}-${step.stepNumber}`}
                          className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg"
                          data-testid={`execution-step-${step.stepNumber}`}
                        >
                          <div className="text-xs font-mono text-muted-foreground min-w-[28px] pt-0.5">
                            #{step.stepNumber}
                          </div>
                          <div className="flex-1">
                            <div className="text-sm font-medium">{step.label}</div>
                            {step.content && (
                              <div className="text-sm text-muted-foreground mt-0.5">{step.content}</div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </ScrollArea>
                </div>
              )}

              {/* Link to Call */}
              <div className="flex gap-2">
                <Link href={`/app/calls/${selectedExecution.callId}`}>
                  <Button variant="outline" size="sm" data-testid="button-detail-view-call">
                    <ExternalLink className="h-4 w-4 mr-2" />
                    View Full Call Details
                  </Button>
                </Link>
              </div>

              <Separator />

              {/* Variables Collected */}
              <div>
                <h3 className="font-semibold mb-4">Data Collected During Call</h3>
                {Object.keys(selectedExecution.variables || {}).length === 0 ? (
                  <div className="text-sm text-muted-foreground p-4 border rounded-md text-center">
                    No data was collected during this call execution
                  </div>
                ) : (
                  <ScrollArea className="h-48 border rounded-md">
                    <div className="p-4 space-y-2">
                      {Object.entries(selectedExecution.variables || {}).map(([key, value]) => (
                        <div
                          key={key}
                          className="flex items-start gap-3 p-3 bg-muted/50 rounded-lg"
                          data-testid={`variable-${key}`}
                        >
                          <div className="font-medium text-sm min-w-[140px] text-primary">
                            {key.replace(/_/g, " ").replace(/([A-Z])/g, " $1").trim()}
                          </div>
                          <div className="text-sm text-foreground flex-1">
                            {typeof value === "object" ? (
                              <pre className="text-xs bg-background rounded p-2 overflow-x-auto">
                                {JSON.stringify(value, null, 2)}
                              </pre>
                            ) : (
                              String(value) || <span className="text-muted-foreground italic">Empty</span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </ScrollArea>
                )}
              </div>

              {selectedExecution.error && (
                <>
                  <Separator />
                  <div>
                    <h3 className="font-semibold mb-4 text-destructive">Error Details</h3>
                    <div className="p-4 bg-destructive/10 border border-destructive/20 rounded-md">
                      <pre className="text-sm text-destructive whitespace-pre-wrap" data-testid="text-detail-error">
                        {selectedExecution.error}
                      </pre>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
