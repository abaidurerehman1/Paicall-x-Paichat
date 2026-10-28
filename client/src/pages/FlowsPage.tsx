import { useState, useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocation, useSearch } from "wouter";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";
import { Switch } from "@/components/ui/switch";
import { Plus, Edit, Trash2, Copy, GitBranch, Play, FileText, LayoutTemplate, Workflow, Sparkles } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState } from "@/components/layout/LoadingState";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { nanoid } from "nanoid";
import { TestFlowDialog } from "@/components/TestFlowDialog";
import { DataPagination, usePagination } from "@/components/ui/data-pagination";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import FlowTemplatesPage from "@/pages/FlowTemplatesPage";
import FlowExecutionLogsPage from "@/pages/FlowExecutionLogsPage";

export default function FlowsPage() {
  const [, setLocation] = useLocation();
  const searchString = useSearch();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [flowToDelete, setFlowToDelete] = useState<any>(null);
  const [flowToTest, setFlowToTest] = useState<any>(null);
  const [activeTab, setActiveTab] = useState("flows");
  // toggleActiveMutation/duplicateMutation are single shared hook instances used by every
  // card in the grid — .isPending on either one is true for ALL cards while any one of them
  // is in flight, disabling buttons on flows the user never touched. Track which specific
  // flow is mid-request instead.
  const [togglingFlowId, setTogglingFlowId] = useState<string | null>(null);
  const [duplicatingFlowId, setDuplicatingFlowId] = useState<string | null>(null);
  const [aiGenerateOpen, setAiGenerateOpen] = useState(false);
  const [aiDescription, setAiDescription] = useState("");
  // generateFlowMutation.isPending only reflects in the DOM's `disabled` attribute after
  // React's next paint - a double-click fast enough to land inside that window could fire
  // the mutation twice. Checked/set synchronously in the click handler to close that gap.
  const generateSubmitInFlightRef = useRef(false);
  // Guards generateFlowMutation's onSuccess/onError against running after unmount (e.g. user
  // navigates away while a generate is in flight) - React Query does not cancel a mutation
  // on unmount, so without this the callback would still fire and call setLocation/toast
  // against a component no longer on screen.
  const isMountedRef = useRef(true);
  useEffect(() => {
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(searchString);
    const tab = params.get("tab");
    if (tab === "templates") {
      setActiveTab("templates");
    } else if (tab === "execution") {
      setActiveTab("execution");
    } else {
      // No ?tab param (e.g. browser-Back to a plain /app/flows URL) — without this,
      // activeTab kept whatever tab was last selected while the URL showed the flows page.
      setActiveTab("flows");
    }
  }, [searchString]);

  const handleTabChange = (value: string) => {
    setActiveTab(value);
    if (value === "flows") {
      setLocation("/app/flows");
    } else {
      setLocation(`/app/flows?tab=${value}`);
    }
  };

  // Fetch all flows
  const { data: flows, isLoading } = useQuery<any[]>({
    queryKey: ["/api/flow-automation/flows"],
  });

  // Pagination
  const {
    currentPage,
    totalPages,
    totalItems,
    itemsPerPage,
    paginatedItems: paginatedFlows,
    handlePageChange,
    handleItemsPerPageChange,
  } = usePagination(flows || [], 9);

  // Delete flow mutation
  const deleteMutation = useMutation({
    mutationFn: async (flowId: string) => {
      return apiRequest("DELETE", `/api/flow-automation/flows/${flowId}`);
    },
    onSuccess: () => {
      toast({
        title: "Flow deleted",
        description: "The flow has been deleted successfully",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/flow-automation/flows"] });
      setFlowToDelete(null);
    },
    onError: (error: any) => {
      toast({
        title: "Error deleting flow",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Toggle active status mutation
  const toggleActiveMutation = useMutation({
    mutationFn: async ({ flowId, isActive }: { flowId: string; isActive: boolean }) => {
      return apiRequest("PATCH", `/api/flow-automation/flows/${flowId}`, { isActive });
    },
    onSuccess: () => {
      toast({
        title: "Flow updated",
        description: "Flow status has been updated",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/flow-automation/flows"] });
    },
    onError: (error: any) => {
      toast({
        title: "Error updating flow",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Create new flow mutation
  const createNewFlowMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", "/api/flow-automation/flows", {
        name: "Untitled Flow",
        description: "",
        nodes: [],
        edges: [],
        isActive: false,
      });
      return await response.json();
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/flow-automation/flows"] });
      if (data?.id) {
        setLocation(`/app/flows/${data.id}`);
      }
    },
    onError: (error: any) => {
      toast({
        title: "Error creating flow",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Create template flow mutation
  const createTemplateFlowMutation = useMutation({
    mutationFn: async () => {
      // Generate unique IDs for each node to avoid collisions
      const nodeIds = {
        start: `node-${nanoid()}`,
        question: `node-${nanoid()}`,
        condition: `node-${nanoid()}`,
        transfer: `node-${nanoid()}`,
        end: `node-${nanoid()}`,
      };

      // Pre-configured Call Transfer Flow template
      // Node type must match data.type for React Flow to render correctly
      const templateNodes = [
        {
          id: nodeIds.start,
          type: "message",
          position: { x: 250, y: 50 },
          data: {
            type: "message",
            label: "Greeting",
            config: {
              type: "message",
              message: "Hello! Thank you for calling. How can I help you today?",
            },
          },
        },
        {
          id: nodeIds.question,
          type: "question",
          position: { x: 250, y: 180 },
          data: {
            type: "question",
            label: "Ask Transfer",
            config: {
              type: "question",
              question: "Would you like me to transfer your call to a specialist?",
              variableName: "transfer_consent",
            },
          },
        },
        {
          id: nodeIds.condition,
          type: "condition",
          position: { x: 250, y: 310 },
          data: {
            type: "condition",
            label: "Check Response",
            config: {
              type: "condition",
              condition: "The caller wants to be transferred or said yes",
            },
          },
        },
        {
          id: nodeIds.transfer,
          type: "transfer",
          position: { x: 100, y: 440 },
          data: {
            type: "transfer",
            label: "Transfer Call",
            config: {
              type: "transfer",
              transferNumber: "+1234567890",
              message: "I'll transfer you now. Please hold.",
            },
          },
        },
        {
          id: nodeIds.end,
          type: "end",
          position: { x: 400, y: 440 },
          data: {
            type: "end",
            label: "End Call",
            config: {
              type: "end",
              endMessage: "Thank you for calling. Have a great day!",
            },
          },
        },
      ];

      const templateEdges = [
        {
          id: `edge-${nanoid()}`,
          source: nodeIds.start,
          target: nodeIds.question,
          animated: true,
        },
        {
          id: `edge-${nanoid()}`,
          source: nodeIds.question,
          target: nodeIds.condition,
          animated: true,
        },
        {
          id: `edge-${nanoid()}`,
          source: nodeIds.condition,
          sourceHandle: "true",
          target: nodeIds.transfer,
          animated: true,
        },
        {
          id: `edge-${nanoid()}`,
          source: nodeIds.condition,
          sourceHandle: "false",
          target: nodeIds.end,
          animated: true,
        },
      ];

      const response = await apiRequest("POST", "/api/flow-automation/flows", {
        name: "Call Transfer Flow (Template)",
        description: "Example flow showing how to ask permission and transfer calls based on user response",
        nodes: templateNodes,
        edges: templateEdges,
        isActive: false,
      });
      return await response.json();
    },
    onSuccess: (data: any) => {
      toast({
        title: "Template created",
        description: "Call Transfer Flow template has been created",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/flow-automation/flows"] });
      if (data?.id) {
        setLocation(`/app/flows/${data.id}`);
      }
    },
    onError: (error: any) => {
      toast({
        title: "Error creating template",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Generate a starter flow from a plain-English description via an LLM call, then create
  // it like any other new flow. Two requests (generate, then create) rather than one so the
  // generation endpoint stays a pure preview step with no side effects if the user cancels.
  const generateFlowMutation = useMutation({
    mutationFn: async (description: string) => {
      // 90s timeout on each leg: without this, a hung LLM call or stalled connection left
      // the dialog stuck on "Generating..." forever - Cancel/close are both disabled while
      // pending, apiRequest has no default timeout, and mutations don't retry.
      const generateResponse = await apiRequest(
        "POST",
        "/api/flow-automation/flows/generate",
        { description },
        { signal: AbortSignal.timeout(90_000) }
      );
      const generated = await generateResponse.json();
      const createResponse = await apiRequest(
        "POST",
        "/api/flow-automation/flows",
        { name: generated.name, description: generated.description, nodes: generated.nodes, edges: generated.edges, isActive: false },
        { signal: AbortSignal.timeout(90_000) }
      );
      return await createResponse.json();
    },
    onSuccess: (data: any) => {
      if (!isMountedRef.current) return;
      toast({
        title: "Flow generated",
        description: "Review and adjust the generated flow, then publish when ready",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/flow-automation/flows"] });
      setAiGenerateOpen(false);
      setAiDescription("");
      if (data?.id) {
        setLocation(`/app/flows/${data.id}`);
      }
    },
    onError: (error: any) => {
      if (!isMountedRef.current) return;
      toast({
        title: "Error generating flow",
        description: error.name === "AbortError" || error.name === "TimeoutError" ? "The request timed out. Please try again." : error.message,
        variant: "destructive",
      });
    },
    onSettled: () => {
      generateSubmitInFlightRef.current = false;
    },
  });

  // Duplicate flow mutation - clones an existing flow's nodes/edges into a new flow
  const duplicateMutation = useMutation({
    mutationFn: async (sourceFlow: any) => {
      const response = await apiRequest("POST", "/api/flow-automation/flows", {
        name: `${sourceFlow.name} (Copy)`,
        description: sourceFlow.description || "",
        nodes: sourceFlow.nodes || [],
        edges: sourceFlow.edges || [],
        isActive: false,
      });
      return await response.json();
    },
    onSuccess: () => {
      toast({
        title: "Flow duplicated",
        description: "A copy of the flow has been created",
      });
      queryClient.invalidateQueries({ queryKey: ["/api/flow-automation/flows"] });
    },
    onError: (error: any) => {
      toast({
        title: "Error duplicating flow",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  if (isLoading) {
    return (
      <LoadingState />
    );
  }

  return (
    <div className="p-4 md:p-8 space-y-4 md:space-y-6">
      <PageHeader
        title="Flows"
        description="Build automated AI calling and business workflows."
        icon={Workflow}
        testId="text-page-title"
      />

      <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <TabsList data-testid="tabs-flows">
            <TabsTrigger value="flows" data-testid="tab-flows">
              <GitBranch className="w-4 h-4 mr-2" />
              My Flows ({flows?.length || 0})
            </TabsTrigger>
            <TabsTrigger value="templates" data-testid="tab-templates">
              <LayoutTemplate className="w-4 h-4 mr-2" />
              Templates
            </TabsTrigger>
            <TabsTrigger value="execution" data-testid="tab-execution-logs">
              <Play className="w-4 h-4 mr-2" />
              Logs
            </TabsTrigger>
          </TabsList>

          {activeTab === "flows" && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  disabled={createNewFlowMutation.isPending || createTemplateFlowMutation.isPending}
                  data-testid="button-create-flow"
                >
                  <Plus className="w-4 h-4 mr-2" />
                  {createNewFlowMutation.isPending || createTemplateFlowMutation.isPending ? "Creating..." : "Create Flow"}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setAiGenerateOpen(true)} data-testid="menu-item-generate-flow">
                  <Sparkles className="w-4 h-4 mr-2" />
                  Generate with AI
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => createNewFlowMutation.mutate()} data-testid="menu-item-blank-flow">
                  <Plus className="w-4 h-4 mr-2" />
                  Blank Flow
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => createTemplateFlowMutation.mutate()} data-testid="menu-item-template-flow">
                  <FileText className="w-4 h-4 mr-2" />
                  Call Transfer Template
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        <TabsContent value="flows" className="space-y-4">

      {!flows || flows.length === 0 ? (
        <EmptyState
          icon={GitBranch}
          title="No flows yet"
          description="Create your first visual conversation flow to build complex multi-step conversations"
          action={
            <div className="space-y-3">
              <Button
                onClick={() => setAiGenerateOpen(true)}
                data-testid="button-generate-flow"
                className="w-full"
              >
                <Sparkles className="w-4 h-4 mr-2" />
                Generate with AI
              </Button>
              <Button
                onClick={() => createNewFlowMutation.mutate()}
                disabled={createNewFlowMutation.isPending}
                variant="outline"
                data-testid="button-create-first-flow"
                className="w-full"
              >
                <Plus className="w-4 h-4 mr-2" />
                {createNewFlowMutation.isPending ? "Creating..." : "Create Blank Flow"}
              </Button>
              <Button
                onClick={() => createTemplateFlowMutation.mutate()}
                disabled={createTemplateFlowMutation.isPending}
                variant="outline"
                data-testid="button-create-template-flow"
                className="w-full"
              >
                <FileText className="w-4 h-4 mr-2" />
                {createTemplateFlowMutation.isPending ? "Creating..." : "Use Call Transfer Template"}
              </Button>
            </div>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {paginatedFlows.map((flow) => (
              <Card key={flow.id} className="hover-elevate flex flex-col" data-testid={`card-flow-${flow.id}`}>
                <CardHeader>
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-soft-blue text-primary shrink-0">
                      <GitBranch className="h-4.5 w-4.5" />
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={flow.isActive ? "default" : "secondary"} className="text-xs">
                        {flow.isActive ? "Active" : "Inactive"}
                      </Badge>
                      <Switch
                        checked={flow.isActive}
                        disabled={togglingFlowId === flow.id}
                        onCheckedChange={(checked) => {
                          setTogglingFlowId(flow.id);
                          toggleActiveMutation.mutate(
                            { flowId: flow.id, isActive: checked },
                            { onSettled: () => setTogglingFlowId(null) }
                          );
                        }}
                        data-testid={`switch-flow-active-${flow.id}`}
                      />
                    </div>
                  </div>
                  <CardTitle className="text-lg" data-testid={`text-flow-name-${flow.id}`}>
                    {flow.name}
                  </CardTitle>
                  {flow.description && (
                    <CardDescription className="text-sm mt-1.5 line-clamp-2">{flow.description}</CardDescription>
                  )}
                </CardHeader>
                <CardContent className="space-y-3 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge variant="outline" className="text-xs">
                      {flow.nodes?.length || 0} nodes
                    </Badge>
                    <Badge variant="outline" className="text-xs">
                      {flow.edges?.length || 0} connections
                    </Badge>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Last updated: {new Date(flow.updatedAt).toLocaleDateString()}
                  </div>
                </CardContent>
                <CardFooter className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1"
                    onClick={() => setLocation(`/app/flows/${flow.id}`)}
                    data-testid={`button-edit-flow-${flow.id}`}
                  >
                    <Edit className="w-4 h-4 mr-2" />
                    Edit
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1"
                    onClick={() => setFlowToTest(flow)}
                    disabled={!flow.isActive}
                    title={!flow.isActive ? "Activate this flow before testing it" : undefined}
                    data-testid={`button-test-flow-${flow.id}`}
                  >
                    <Play className="w-4 h-4 mr-2" />
                    Test
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => {
                      setDuplicatingFlowId(flow.id);
                      duplicateMutation.mutate(flow, { onSettled: () => setDuplicatingFlowId(null) });
                    }}
                    disabled={duplicatingFlowId === flow.id}
                    data-testid={`button-duplicate-flow-${flow.id}`}
                    title="Duplicate flow"
                  >
                    <Copy className="w-4 h-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setFlowToDelete(flow)}
                    data-testid={`button-delete-flow-${flow.id}`}
                  >
                    <Trash2 className="w-4 h-4 text-destructive" />
                  </Button>
                </CardFooter>
              </Card>
            ))}
          </div>
          <DataPagination
            currentPage={currentPage}
            totalPages={totalPages}
            totalItems={totalItems}
            itemsPerPage={itemsPerPage}
            onPageChange={handlePageChange}
            onItemsPerPageChange={handleItemsPerPageChange}
            itemsPerPageOptions={[6, 9, 12, 24]}
          />
        </>
      )}

      {/* Test Flow Dialog */}
      {flowToTest && (
        <TestFlowDialog
          open={!!flowToTest}
          onOpenChange={(open) => !open && setFlowToTest(null)}
          flowId={flowToTest.id}
          flowName={flowToTest.name}
        />
      )}

      {/* Delete Confirmation Dialog */}
      <ConfirmationDialog
        open={!!flowToDelete}
        onOpenChange={(open) => !open && setFlowToDelete(null)}
        title="Delete Flow"
        description={`Are you sure you want to delete "${flowToDelete?.name}"? This action cannot be undone. Any campaigns using this flow will need to be updated.`}
        confirmLabel="Delete Flow"
        destructive
        loading={deleteMutation.isPending}
        onConfirm={() => flowToDelete && deleteMutation.mutate(flowToDelete.id)}
      />
        </TabsContent>

        <TabsContent value="templates" className="space-y-4">
          <FlowTemplatesPage />
        </TabsContent>

        <TabsContent value="execution" className="space-y-4">
          <FlowExecutionLogsPage />
        </TabsContent>
      </Tabs>

      {/* Generate Flow with AI Dialog */}
      <Dialog open={aiGenerateOpen} onOpenChange={(open) => { if (!generateFlowMutation.isPending) { setAiGenerateOpen(open); if (!open) setAiDescription(""); } }}>
        <DialogContent data-testid="dialog-generate-flow">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="w-5 h-5" />
              Generate Flow with AI
            </DialogTitle>
            <DialogDescription>
              Describe what the call should do in plain English. The AI will generate a starter flow you can review and edit before publishing.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="ai-flow-description">Description</Label>
            <Textarea
              id="ai-flow-description"
              data-testid="textarea-ai-flow-description"
              placeholder='e.g. "Book appointments for a dental clinic. Ask what service they need, then their preferred date and time. If they say it&apos;s an emergency, transfer to the front desk instead of booking."'
              value={aiDescription}
              onChange={(e) => setAiDescription(e.target.value)}
              disabled={generateFlowMutation.isPending}
              rows={5}
              maxLength={2000}
            />
            <p className="text-xs text-muted-foreground text-right">{aiDescription.length}/2000</p>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setAiGenerateOpen(false)}
              disabled={generateFlowMutation.isPending}
              data-testid="button-cancel-generate-flow"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (generateSubmitInFlightRef.current) return;
                generateSubmitInFlightRef.current = true;
                generateFlowMutation.mutate(aiDescription);
              }}
              disabled={generateFlowMutation.isPending || !aiDescription.trim()}
              data-testid="button-confirm-generate-flow"
            >
              <Sparkles className="w-4 h-4 mr-2" />
              {generateFlowMutation.isPending ? "Generating..." : "Generate Flow"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
