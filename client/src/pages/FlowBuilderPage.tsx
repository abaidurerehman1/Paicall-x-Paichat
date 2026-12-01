import { useCallback, useState, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  Handle,
  Position,
  type Node,
  type Edge,
  type Connection,
  type NodeTypes,
  BackgroundVariant,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Save,
  Play,
  Rocket,
  MessageSquare,
  HelpCircle,
  GitBranch,
  Calendar,
  FileText,
  Webhook,
  Phone,
  Clock,
  StopCircle,
  ArrowLeft,
  X,
  Trash2,
  Info,
  Volume2,
  Upload,
  AlertTriangle,
  Mail,
  MessageCircle,
  Undo2,
  Redo2,
  Zap,
  Sparkles,
  Workflow as WorkflowIcon,
  Database,
  CalendarClock,
  Users,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useToast } from "@/hooks/use-toast";
import { useMutation, useQueryClient, useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { AuthStorage } from "@/lib/auth-storage";
import { useRoute, useLocation } from "wouter";
import { TestFlowDialog } from "@/components/TestFlowDialog";
import { cn } from "@/lib/utils";

// Flow node data interface
interface FlowNodeConfig {
  type?: string;
  message?: string;
  waitForResponse?: boolean;
  question?: string;
  variableName?: string;
  condition?: string;
  trueBranch?: string;
  falseBranch?: string;
  phoneNumber?: string;
  duration?: number;
  webhookUrl?: string;
  formId?: string;
  serviceName?: string;
  // Play Audio node config
  audioUrl?: string;
  audioFileName?: string;
  interruptible?: boolean;
  waitForComplete?: boolean;
  // Email / template node config
  templateName?: string;
  recipientEmail?: string;
  templateBody?: string;
  templateVariables?: string[];
}

interface FlowNodeData extends Record<string, unknown> {
  type: string;
  label: string;
  config?: FlowNodeConfig;
}

type FlowNode = Node<FlowNodeData>;
type FlowEdge = Edge;

// Icon mapping
const nodeTypeIcons = {
  message: MessageSquare,
  question: HelpCircle,
  condition: GitBranch,
  appointment: Calendar,
  form: FileText,
  webhook: Webhook,
  transfer: Phone,
  delay: Clock,
  end: StopCircle,
  play_audio: Volume2,
  send_email: Mail,
  send_whatsapp: MessageCircle,
};

// Accent color per node type - used for small icon chips and handles/minimap, not full node backgrounds
const nodeTypeColors = {
  message: { chip: "bg-blue-500/10 dark:bg-blue-500/15", icon: "text-blue-600 dark:text-blue-400", handle: "#3b82f6" },
  question: { chip: "bg-purple-500/10 dark:bg-purple-500/15", icon: "text-purple-600 dark:text-purple-400", handle: "#a855f7" },
  condition: { chip: "bg-amber-500/10 dark:bg-amber-500/15", icon: "text-amber-600 dark:text-amber-400", handle: "#f59e0b" },
  appointment: { chip: "bg-emerald-500/10 dark:bg-emerald-500/15", icon: "text-emerald-600 dark:text-emerald-400", handle: "#10b981" },
  form: { chip: "bg-cyan-500/10 dark:bg-cyan-500/15", icon: "text-cyan-600 dark:text-cyan-400", handle: "#06b6d4" },
  webhook: { chip: "bg-violet-500/10 dark:bg-violet-500/15", icon: "text-violet-600 dark:text-violet-400", handle: "#8b5cf6" },
  transfer: { chip: "bg-pink-500/10 dark:bg-pink-500/15", icon: "text-pink-600 dark:text-pink-400", handle: "#ec4899" },
  delay: { chip: "bg-orange-500/10 dark:bg-orange-500/15", icon: "text-orange-600 dark:text-orange-400", handle: "#f97316" },
  end: { chip: "bg-red-500/10 dark:bg-red-500/15", icon: "text-red-600 dark:text-red-400", handle: "#ef4444" },
  play_audio: { chip: "bg-teal-500/10 dark:bg-teal-500/15", icon: "text-teal-600 dark:text-teal-400", handle: "#06b6d4" },
  send_email: { chip: "bg-indigo-500/10 dark:bg-indigo-500/15", icon: "text-indigo-600 dark:text-indigo-400", handle: "#6366f1" },
  send_whatsapp: { chip: "bg-green-500/10 dark:bg-green-500/15", icon: "text-green-600 dark:text-green-400", handle: "#22c55e" },
};

// Node palette organized into logical automation-builder categories
const nodeGroups: Array<{ key: string; label: string; icon: any; types: string[] }> = [
  { key: "triggers", label: "Triggers", icon: Zap, types: ["message"] },
  { key: "ai", label: "AI", icon: Sparkles, types: ["question", "condition"] },
  { key: "logic", label: "Logic", icon: WorkflowIcon, types: ["delay"] },
  { key: "calls", label: "Calls", icon: Phone, types: ["transfer", "play_audio", "end"] },
  { key: "data", label: "Data", icon: Database, types: ["webhook"] },
  { key: "communication", label: "Communication", icon: MessageCircle, types: ["send_email", "send_whatsapp"] },
  { key: "scheduling", label: "Scheduling", icon: CalendarClock, types: ["appointment"] },
  { key: "crm", label: "CRM", icon: Users, types: ["form"] },
];

/**
 * Sanitizes nodes/edges coming from the server (a saved flow load, or an AI generate/refine
 * response) before they ever reach setNodes/setEdges. Without this, a malformed node (e.g.
 * missing `data`, which the AI generator/backend cannot fully guarantee against) reaches
 * FlowNode's renderer, which accesses `data.type` unconditionally - since there is no
 * ErrorBoundary anywhere in this app, that throws and blanks the entire page with no recovery
 * path other than a reload. Drops irreparable nodes (no id) and any edge referencing a node
 * that didn't survive, rather than letting a bad node take down the whole canvas.
 */
function sanitizeFlowGraph(rawNodes: unknown[], rawEdges: unknown[]): { nodes: FlowNode[]; edges: FlowEdge[]; droppedNodes: number; droppedEdges: number } {
  const nodes: FlowNode[] = [];
  let droppedNodes = 0;

  for (const raw of rawNodes || []) {
    const n = raw as Partial<FlowNode> & { data?: Partial<FlowNodeData> };
    if (!n || typeof n.id !== "string" || !n.id) {
      droppedNodes++;
      continue;
    }
    const type = (n.data?.type as string) || (n.type as string) || "message";
    const position = n.position && typeof n.position.x === "number" && typeof n.position.y === "number" ? n.position : { x: 250, y: 50 };
    nodes.push({
      ...n,
      id: n.id,
      type,
      position,
      data: {
        ...(n.data || {}),
        type,
        label: (n.data?.label as string) || "Untitled",
        config: n.data?.config || {},
      },
    } as FlowNode);
  }

  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges: FlowEdge[] = [];
  let droppedEdges = 0;
  for (const raw of rawEdges || []) {
    const e = raw as Partial<FlowEdge>;
    if (!e || typeof e.source !== "string" || typeof e.target !== "string" || !nodeIds.has(e.source) || !nodeIds.has(e.target)) {
      droppedEdges++;
      continue;
    }
    edges.push({ ...e, id: e.id || `edge-${e.source}-${e.target}` } as FlowEdge);
  }

  return { nodes, edges, droppedNodes, droppedEdges };
}

// Custom node component with connection handles - flat surface, blue accent when selected
function FlowNode({ data, selected }: { data: any; selected?: boolean }) {
  const Icon = nodeTypeIcons[data.type as keyof typeof nodeTypeIcons] || MessageSquare;
  const colors = nodeTypeColors[data.type as keyof typeof nodeTypeColors] || nodeTypeColors.message;
  const hasMultipleOutputs = data.type === "condition";
  const preview = data.config?.message || data.config?.question;

  return (
    <div className="relative">
      <Handle
        type="target"
        position={Position.Top}
        style={{ background: colors.handle }}
        className="!w-2.5 !h-2.5 !border-2 !border-background"
      />

      <div
        className={cn(
          "rounded-lg border bg-card px-3 py-2.5 min-w-[210px] shadow-sm transition-all hover:shadow-md",
          selected ? "border-primary ring-2 ring-primary/25" : "border-card-border"
        )}
      >
        <div className="flex items-center gap-2.5">
          <div className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-md", colors.chip)}>
            <Icon className={cn("w-4 h-4", colors.icon)} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="font-medium text-sm text-foreground truncate">{data.label}</div>
            {preview && (
              <div className="text-xs text-muted-foreground mt-0.5 truncate">
                {String(preview).substring(0, 40)}
              </div>
            )}
          </div>
        </div>
      </div>

      {hasMultipleOutputs ? (
        <>
          <Handle
            type="source"
            position={Position.Bottom}
            id="true"
            style={{ left: "30%", background: "#22c55e" }}
            className="!w-2.5 !h-2.5 !border-2 !border-background"
          />
          <Handle
            type="source"
            position={Position.Bottom}
            id="false"
            style={{ left: "70%", background: "#ef4444" }}
            className="!w-2.5 !h-2.5 !border-2 !border-background"
          />
        </>
      ) : (
        <Handle
          type="source"
          position={Position.Bottom}
          style={{ background: colors.handle }}
          className="!w-2.5 !h-2.5 !border-2 !border-background"
        />
      )}
    </div>
  );
}

const nodeTypes: NodeTypes = {
  message: FlowNode,
  question: FlowNode,
  condition: FlowNode,
  appointment: FlowNode,
  form: FlowNode,
  webhook: FlowNode,
  transfer: FlowNode,
  delay: FlowNode,
  end: FlowNode,
  play_audio: FlowNode,
  send_email: FlowNode,
  send_whatsapp: FlowNode,
  custom: FlowNode,
};

const MAX_HISTORY = 50;

export default function FlowBuilderPage() {
  const { t } = useTranslation();
  const [, params] = useRoute("/app/flows/:id");
  const [, setLocation] = useLocation();
  const flowId = params?.id;

  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>([]);
  const [flowName, setFlowName] = useState(t("flows.flowNamePlaceholder"));
  const [flowDescription, setFlowDescription] = useState("");
  const [aiRefineOpen, setAiRefineOpen] = useState(false);
  const [aiInstruction, setAiInstruction] = useState("");
  // refineMutation.isPending only reflects in the DOM's `disabled` attribute after React's
  // next paint - a double-click fast enough to land inside that window could fire the
  // mutation twice. This ref is checked/set synchronously in the click handler itself, so
  // it closes that gap regardless of render timing.
  const refineSubmitInFlightRef = useRef(false);
  // Guards refineMutation's onSuccess/onError against running after the component has
  // unmounted (e.g. user navigates away from the flow while a refine is still in flight) -
  // React Query does not cancel a mutation on unmount, so without this the callback would
  // still fire and call setNodes/setEdges/toast against a component no longer on screen.
  const isMountedRef = useRef(true);
  useEffect(() => {
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const [agentId, setAgentId] = useState<string>("");
  const [selectedNode, setSelectedNode] = useState<FlowNode | null>(null);
  // Staging text for the Delay node's duration input, separate from committed config. A
  // fully-controlled input bound straight to config snaps back to the last valid number the
  // instant the field is cleared (parseInt('') is NaN, falls back to 1, re-renders as "1"
  // before the next keystroke lands) — this lets the field hold an empty/partial value while
  // editing and only clamps on blur.
  const [delayDurationInput, setDelayDurationInput] = useState<string>("1");
  useEffect(() => {
    if (selectedNode?.data.type === "delay") {
      setDelayDurationInput(String(selectedNode.data.config?.duration ?? 1));
    }
  }, [selectedNode?.id]);
  const [testDialogOpen, setTestDialogOpen] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Simple client-side undo/redo history over node/edge snapshots
  const [history, setHistory] = useState<{ nodes: FlowNode[]; edges: FlowEdge[] }[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const isRestoringRef = useRef(false);
  const historyIndexRef = useRef(historyIndex);
  historyIndexRef.current = historyIndex;

  useEffect(() => {
    if (isRestoringRef.current) {
      isRestoringRef.current = false;
      return;
    }
    const timeout = setTimeout(() => {
      const snapshot = { nodes: JSON.parse(JSON.stringify(nodes)), edges: JSON.parse(JSON.stringify(edges)) };
      setHistory((prev) => {
        const next = [...prev.slice(0, historyIndexRef.current + 1), snapshot].slice(-MAX_HISTORY);
        return next;
      });
      setHistoryIndex((idx) => Math.min(idx + 1, MAX_HISTORY - 1));
    }, 350);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, edges]);

  const canUndo = historyIndex > 0;
  const canRedo = historyIndex >= 0 && historyIndex < history.length - 1;

  const undo = () => {
    if (!canUndo) return;
    const snapshot = history[historyIndex - 1];
    isRestoringRef.current = true;
    setNodes(snapshot.nodes);
    setEdges(snapshot.edges);
    setSelectedNode(null);
    setHistoryIndex(historyIndex - 1);
  };

  const redo = () => {
    if (!canRedo) return;
    const snapshot = history[historyIndex + 1];
    isRestoringRef.current = true;
    setNodes(snapshot.nodes);
    setEdges(snapshot.edges);
    setSelectedNode(null);
    setHistoryIndex(historyIndex + 1);
  };

  // Available node types for the palette (using translations)
  const availableNodeTypes = [
    { type: "message", label: t("flows.nodeTypes.message"), description: t("flows.nodeDescriptions.message"), icon: MessageSquare },
    { type: "question", label: t("flows.nodeTypes.question"), description: t("flows.nodeDescriptions.question"), icon: HelpCircle },
    { type: "condition", label: t("flows.nodeTypes.condition"), description: t("flows.nodeDescriptions.condition"), icon: GitBranch },
    { type: "appointment", label: t("flows.nodeTypes.appointment"), description: t("flows.nodeDescriptions.appointment"), icon: Calendar },
    { type: "form", label: t("flows.nodeTypes.form"), description: t("flows.nodeDescriptions.form"), icon: FileText },
    { type: "webhook", label: t("flows.nodeTypes.webhook"), description: t("flows.nodeDescriptions.webhook"), icon: Webhook },
    { type: "transfer", label: t("flows.nodeTypes.transfer"), description: t("flows.nodeDescriptions.transfer"), icon: Phone },
    { type: "delay", label: t("flows.nodeTypes.delay"), description: t("flows.nodeDescriptions.delay"), icon: Clock },
    { type: "play_audio", label: t("flows.nodeTypes.playAudio"), description: t("flows.nodeDescriptions.playAudio"), icon: Volume2 },
    { type: "send_email", label: t("flows.nodeTypes.sendEmail", "Send Email"), description: t("flows.nodeDescriptions.sendEmail", "Send an email"), icon: Mail },
    { type: "send_whatsapp", label: t("flows.nodeTypes.sendWhatsapp", "Send WhatsApp"), description: t("flows.nodeDescriptions.sendWhatsapp", "Send WhatsApp msg"), icon: MessageCircle },
    { type: "end", label: t("flows.nodeTypes.end"), description: t("flows.nodeDescriptions.end"), icon: StopCircle },
  ];
  const nodeTypeLookup = new Map(availableNodeTypes.map((n) => [n.type, n]));

  // Fetch agents for selection
  const { data: agents } = useQuery<any[]>({
    queryKey: ["/api/agents"],
    refetchOnMount: "always",
  });

  // Check if selected agent uses ElevenLabs engine (doesn't support audio playback)
  const selectedAgent = agents?.find((a: any) => a.id === agentId);
  const isElevenLabsEngine = selectedAgent?.telephonyProvider === "twilio" ||
                             selectedAgent?.telephonyProvider === "elevenlabs-sip" ||
                             !selectedAgent?.telephonyProvider; // Default is twilio (ElevenLabs)

  // Fetch forms for form node selection
  const { data: availableForms, isLoading: isLoadingForms } = useQuery<Array<{
    id: string;
    name: string;
    description: string | null;
    fields?: Array<{
      id: string;
      question: string;
      fieldType: string;
      isRequired: boolean;
      order: number;
    }>;
  }>>({
    queryKey: ["/api/flow-automation/forms"],
  });

  const { data: emailTemplatesForFlow } = useQuery<any[]>({
    queryKey: ["/api/messaging/email-templates"],
    select: (res: any) => Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []),
  });

  const { data: metaWhatsAppSettings } = useQuery<any>({
    queryKey: ["/api/messaging/meta-whatsapp/settings"],
    select: (res: any) => res?.data || res,
  });

  const { data: whatswaySettings } = useQuery<any>({
    queryKey: ["/api/messaging/whatsway/settings"],
    select: (res: any) => res?.data || res,
  });

  const { data: metaTemplatesRaw } = useQuery<any[]>({
    queryKey: ["/api/messaging/meta-whatsapp/templates"],
    enabled: !!metaWhatsAppSettings?.isActive,
    select: (res: any) => Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []),
  });

  const { data: whatswayTemplates } = useQuery<any[]>({
    queryKey: ["/api/messaging/whatsway/templates"],
    enabled: !!whatswaySettings?.isActive,
    select: (res: any) => Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []),
  });

  const waTemplatesForFlow = (() => {
    if (metaWhatsAppSettings?.isActive && metaTemplatesRaw) {
      return metaTemplatesRaw.map((tmpl: any) => {
        const bodyComponent = (tmpl.components || []).find((c: any) => c.type === "BODY");
        return {
          name: tmpl.name,
          language: tmpl.language,
          body: bodyComponent?.text || "",
          status: tmpl.status,
        };
      });
    }
    if (whatswaySettings?.isActive && whatswayTemplates) {
      return whatswayTemplates;
    }
    return [];
  })();

  // Load existing flow if editing (not for new flows)
  const { data: flow, isLoading: flowLoading } = useQuery<any>({
    queryKey: [`/api/flow-automation/flows/${flowId}`],
    enabled: !!flowId && flowId !== "new",
  });

  // Load flow data when fetched
  useEffect(() => {
    if (flow) {
      const { nodes: safeNodes, edges: safeEdges, droppedNodes, droppedEdges } = sanitizeFlowGraph(flow.nodes || [], flow.edges || []);
      if (droppedNodes > 0 || droppedEdges > 0) {
        toast({
          title: "Flow loaded with issues",
          description: `${droppedNodes} malformed node(s) and ${droppedEdges} dangling edge(s) were skipped.`,
          variant: "destructive",
        });
      }
      isRestoringRef.current = true;
      setNodes(safeNodes);
      setEdges(safeEdges);
      setFlowName(flow.name);
      setFlowDescription(flow.description || "");
      setAgentId(flow.agentId || "");
      setHistory([{ nodes: safeNodes, edges: safeEdges }]);
      setHistoryIndex(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow, setNodes, setEdges]);

  // Handle connection creation with validation
  const onConnect = useCallback(
    (connection: Connection) => {
      // Prevent self-connections
      if (connection.source === connection.target) {
        toast({
          title: t("flows.toast.invalidConnection"),
          description: t("flows.toast.cannotConnectSelf"),
          variant: "destructive",
        });
        return;
      }

      // Add edge with ID immediately (required for state management)
      const edgeWithId = {
        ...connection,
        id: `edge-${connection.source}-${connection.target}${connection.sourceHandle ? `-${connection.sourceHandle}` : ""}`,
        animated: true,
      };

      // @ts-expect-error - xyflow's addEdge has overly strict animated type requirement
      setEdges((eds) => addEdge(edgeWithId, eds));
    },
    [setEdges, toast, t]
  );

  // Condition node True/False Branch selectors set this directly: replace whatever edge
  // currently occupies that output handle with one pointing at the chosen node.
  const setBranchEdge = useCallback(
    (handle: "true" | "false", targetNodeId: string) => {
      if (!selectedNode) return;
      const sourceId = selectedNode.id;
      setEdges((eds) => {
        const withoutOldBranch = eds.filter(
          (edge) => !(edge.source === sourceId && edge.sourceHandle === handle)
        );
        if (!targetNodeId) return withoutOldBranch;
        const newEdge: FlowEdge = {
          id: `edge-${sourceId}-${targetNodeId}-${handle}`,
          source: sourceId,
          sourceHandle: handle,
          target: targetNodeId,
          animated: true,
        };
        return [...withoutOldBranch, newEdge];
      });
    },
    [setEdges, selectedNode]
  );

  // Handle node click (single click to select)
  const onNodeClick = useCallback((_event: React.MouseEvent, node: Node) => {
    setSelectedNode(node as FlowNode);
  }, []);

  // Save/publish flow mutation. `publish=true` marks the flow active (live), otherwise
  // the flow keeps its current active state - there's no separate publish concept server-side.
  const saveMutation = useMutation({
    mutationFn: async (publish: boolean) => {
      const edgesWithIds = edges.map((edge) => ({
        ...edge,
        id: edge.id || `edge-${edge.source}-${edge.target}`,
      }));

      const nodesWithCorrectFormat = nodes.map((node) => ({
        ...node,
        type: node.data.type,
      }));

      const flowData = {
        name: flowName,
        description: flowDescription,
        nodes: nodesWithCorrectFormat,
        edges: edgesWithIds,
        agentId: agentId || null,
        // A brand-new flow (flow undefined) that's being Saved rather than Published must
        // stay inactive — defaulting to true here made "Save" activate new flows exactly
        // like "Publish", defeating the draft/publish distinction the two buttons imply.
        isActive: publish ? true : (flow?.isActive ?? false),
      };

      const isNewFlow = !flowId || flowId === "new";
      const response = isNewFlow
        ? await apiRequest("POST", "/api/flow-automation/flows", flowData)
        : await apiRequest("PATCH", `/api/flow-automation/flows/${flowId}`, flowData);

      const data = await response.json();
      return data;
    },
    onSuccess: (data: any, publish: boolean) => {
      toast({
        title: publish ? t("flows.toast.published", "Flow published") : t("flows.toast.saved"),
        description: publish
          ? t("flows.toast.publishedDescription", "This flow is now live and active")
          : t("flows.toast.savedDescription"),
      });
      queryClient.invalidateQueries({ queryKey: ["/api/flow-automation/flows"] });

      const isNewFlow = !flowId || flowId === "new";

      if (!isNewFlow) {
        queryClient.invalidateQueries({ queryKey: [`/api/flow-automation/flows/${flowId}`] });
      }

      if (isNewFlow && data?.id) {
        setLocation(`/app/flows/${data.id}`);
      }
    },
    onError: (error: any) => {
      toast({
        title: t("flows.toast.saveError"),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Apply an AI refinement instruction to the current in-canvas nodes/edges (works on
  // unsaved changes since it sends the live canvas state, not a saved flow id). Not
  // persisted automatically - the debounced history effect above picks up the resulting
  // setNodes/setEdges call like any other edit, so the user can Undo it, and still has to
  // hit Save/Publish themselves.
  const refineMutation = useMutation({
    mutationFn: async (instruction: string) => {
      const existingNodes = nodes.map((node) => ({ ...node, type: node.data.type }));
      const existingEdges = edges.map((edge) => ({
        ...edge,
        id: edge.id || `edge-${edge.source}-${edge.target}`,
      }));
      // 90s timeout: without this, a hung LLM call or stalled connection leaves the dialog
      // stuck on "Refining..." forever - Cancel/close are both disabled while pending, and
      // apiRequest has no default timeout and mutations don't retry, so nothing else would
      // ever resolve this request.
      const response = await apiRequest(
        "POST",
        "/api/flow-automation/flows/generate",
        { instruction, existingNodes, existingEdges },
        { signal: AbortSignal.timeout(90_000) }
      );
      return await response.json();
    },
    onSuccess: (data: any) => {
      if (!isMountedRef.current) return;
      const { nodes: safeNodes, edges: safeEdges, droppedNodes, droppedEdges } = sanitizeFlowGraph(data.nodes || [], data.edges || []);
      if (safeNodes.length === 0) {
        toast({
          title: "Refine failed",
          description: "The AI's response could not be applied - no valid nodes were returned. Your canvas was not changed.",
          variant: "destructive",
        });
        return;
      }

      // Push this as an immediate history checkpoint rather than waiting for the normal
      // 350ms debounced push (see the history effect above): if the user hits Undo inside
      // that window, historyIndex still points at the pre-refine state, so Undo would jump
      // back an extra step past it, and the refined state itself - never having been
      // recorded - becomes unreachable via Redo either. isRestoringRef=true suppresses the
      // debounced effect from redundantly re-recording the same state a moment later.
      isRestoringRef.current = true;
      setNodes(safeNodes);
      setEdges(safeEdges);
      setHistory((prev) => {
        const next = [...prev.slice(0, historyIndexRef.current + 1), { nodes: safeNodes, edges: safeEdges }].slice(-MAX_HISTORY);
        return next;
      });
      setHistoryIndex((idx) => Math.min(idx + 1, MAX_HISTORY - 1));
      setSelectedNode(null);

      toast({
        title: "Flow updated",
        description:
          droppedNodes > 0 || droppedEdges > 0
            ? `Review the changes, then Save or Publish when ready. ${droppedNodes} malformed node(s) and ${droppedEdges} dangling edge(s) were skipped.`
            : "Review the changes, then Save or Publish when ready",
      });
      setAiRefineOpen(false);
      setAiInstruction("");
    },
    onError: (error: any) => {
      if (!isMountedRef.current) return;
      toast({
        title: "Error refining flow",
        description: error.name === "AbortError" || error.name === "TimeoutError" ? "The request timed out. Please try again." : error.message,
        variant: "destructive",
      });
    },
    onSettled: () => {
      refineSubmitInFlightRef.current = false;
    },
  });

  // Add new node to canvas
  const addNode = (type: string) => {
    const nodeLabel = nodeTypeLookup.get(type)?.label || type;
    const newNode: FlowNode = {
      id: `node-${Date.now()}`,
      type: type,
      position: { x: 250, y: 50 + nodes.length * 100 },
      data: {
        type,
        label: nodeLabel,
        config: {
          type,
        },
      },
    };
    setNodes((nds) => [...nds, newNode]);
    setSelectedNode(newNode);
  };

  // Update selected node configuration
  const updateNodeConfig = (config: any) => {
    if (!selectedNode) return;

    setNodes((nds) =>
      nds.map((node) =>
        node.id === selectedNode.id
          ? { ...node, data: { ...node.data, config: { ...node.data.config, ...config } } }
          : node
      )
    );

    setSelectedNode((prev) =>
      prev ? { ...prev, data: { ...prev.data, config: { ...prev.data.config, ...config } } } : null
    );
  };

  // Delete selected node
  const deleteNode = () => {
    if (!selectedNode) return;

    setNodes((nds) => nds.filter((node) => node.id !== selectedNode.id));
    setEdges((eds) => eds.filter((edge) => edge.source !== selectedNode.id && edge.target !== selectedNode.id));
    setSelectedNode(null);
  };

  // Get available nodes for dropdowns
  const getAvailableNodes = () => {
    return nodes.map((node) => ({
      id: node.id,
      label: `${node.data.label} (${node.id.substring(node.id.length - 8)})`,
    }));
  };

  return (
    <div className="flex h-screen w-full bg-background">
      {/* Left - Node Palette */}
      <div className="w-64 flex-shrink-0 flex flex-col border-r border-card-border bg-card">
        <div className="p-4 border-b border-card-border">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setLocation("/app/flows")}
            className="mb-3 -ml-2"
            data-testid="button-back"
          >
            <ArrowLeft className="w-4 h-4 mr-2" />
            {t("flows.backToFlows")}
          </Button>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-soft-blue text-primary shrink-0">
              <WorkflowIcon className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-sm truncate" data-testid="text-node-types-title">{t("flows.title")}</h3>
              <p className="text-xs text-muted-foreground truncate">
                {t("flows.subtitle")}
              </p>
            </div>
          </div>
        </div>

        {/* Grouped node palette */}
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {nodeGroups.map((group) => {
            const GroupIcon = group.icon;
            const typesInGroup = group.types
              .map((type) => nodeTypeLookup.get(type))
              .filter(Boolean) as typeof availableNodeTypes;
            if (typesInGroup.length === 0) return null;
            return (
              <div key={group.key}>
                <div className="flex items-center gap-1.5 px-1 mb-1.5 text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  <GroupIcon className="w-3 h-3" />
                  {group.label}
                </div>
                <div className="space-y-0.5">
                  {typesInGroup.map((nodeType) => {
                    const Icon = nodeType.icon;
                    const colors = nodeTypeColors[nodeType.type as keyof typeof nodeTypeColors] || nodeTypeColors.message;
                    return (
                      <button
                        key={nodeType.type}
                        type="button"
                        onClick={() => addNode(nodeType.type)}
                        className="w-full flex items-center gap-2.5 rounded-md px-2 py-2 text-left hover-elevate active-elevate-2"
                        data-testid={`button-add-${nodeType.type}-node`}
                        title={nodeType.description}
                      >
                        <div className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-md", colors.chip)}>
                          <Icon className={cn("w-3.5 h-3.5", colors.icon)} />
                        </div>
                        <span className="text-sm font-medium truncate">{nodeType.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="p-3 border-t border-card-border">
          <p className="text-xs text-muted-foreground">
            {t("flows.tipClickNodes")}
          </p>
        </div>
      </div>

      {/* Center - Canvas */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Toolbar */}
        <div className="border-b border-card-border px-4 py-3 flex items-center justify-between gap-4 bg-card">
          <div className="flex-1 min-w-0">
            <input
              type="text"
              value={flowName}
              onChange={(e) => setFlowName(e.target.value)}
              className="text-lg font-semibold bg-transparent border-none outline-none w-full"
              placeholder={t("flows.flowName")}
              data-testid="input-flow-name"
            />
            <input
              type="text"
              value={flowDescription}
              onChange={(e) => setFlowDescription(e.target.value)}
              className="text-sm text-muted-foreground bg-transparent border-none outline-none w-full mt-0.5"
              placeholder={t("flows.flowDescriptionPlaceholder")}
              data-testid="input-flow-description"
            />
          </div>

          <div className="flex items-center gap-2">
            {/* Agent Selection */}
            <div className="min-w-[190px]">
              <Label className="text-xs text-muted-foreground mb-1">{t("flows.voiceAgent")}</Label>
              <Select value={agentId || "none"} onValueChange={(val) => setAgentId(val === "none" ? "" : val)}>
                <SelectTrigger className="h-8 text-sm" data-testid="select-agent">
                  <SelectValue placeholder={t("flows.selectAgent")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t("flows.noAgent")}</SelectItem>
                  {agents?.filter((agent: any) => agent.type === "flow").map((agent: any) => (
                    <SelectItem key={agent.id} value={agent.id}>
                      {agent.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" onClick={undo} disabled={!canUndo} data-testid="button-undo">
                    <Undo2 className="w-4 h-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Undo</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="ghost" size="icon" onClick={redo} disabled={!canRedo} data-testid="button-redo">
                    <Redo2 className="w-4 h-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Redo</TooltipContent>
              </Tooltip>
            </TooltipProvider>

            <TooltipProvider>
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="ghost" size="icon" data-testid="button-help">
                    <Info className="w-4 h-4" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-96" align="end">
                  <div className="space-y-4">
                    <div>
                      <h4 className="font-semibold text-sm mb-2">{t("flows.helpContent.howToBuild")}</h4>
                      <p className="text-xs text-muted-foreground">
                        {t("flows.helpContent.howToBuildDesc")}
                      </p>
                    </div>

                    <div>
                      <h4 className="font-semibold text-sm mb-2">{t("flows.helpContent.questionVariables")}</h4>
                      <p className="text-xs text-muted-foreground mb-2">
                        {t("flows.helpContent.questionVariablesDesc")}
                      </p>
                      <div className="bg-muted/50 p-2 rounded text-xs font-mono">
                        Question: "Can I transfer your call?"<br/>
                        Variable: transfer_consent
                      </div>
                    </div>

                    <div>
                      <h4 className="font-semibold text-sm mb-2">{t("flows.helpContent.usingConditions")}</h4>
                      <p className="text-xs text-muted-foreground mb-2">
                        {t("flows.helpContent.usingConditionsDesc")}
                      </p>
                      <div className="bg-muted/50 p-2 rounded text-xs font-mono space-y-1">
                        <div>transfer_consent == "yes"</div>
                        <div>age &gt; 18</div>
                        <div>response contains "help"</div>
                      </div>
                    </div>

                    <div>
                      <h4 className="font-semibold text-sm mb-2">{t("flows.helpContent.callTransferExample")}</h4>
                      <p className="text-xs text-muted-foreground">
                        {t("flows.helpContent.callTransferExampleDesc")}
                      </p>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
            </TooltipProvider>

            <div className="w-px h-6 bg-border mx-1" />

            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (!flowId) {
                  toast({
                    title: t("flows.toast.saveFirst"),
                    description: t("flows.toast.saveFirstDescription"),
                    variant: "destructive",
                  });
                  return;
                }
                setTestDialogOpen(true);
              }}
              disabled={!flowId}
              data-testid="button-test-flow"
            >
              <Play className="w-4 h-4 mr-2" />
              {t("flows.test")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setAiRefineOpen(true)}
              disabled={nodes.length === 0 || refineMutation.isPending || saveMutation.isPending}
              data-testid="button-refine-flow-ai"
            >
              <Sparkles className="w-4 h-4 mr-2" />
              {refineMutation.isPending ? "Refining..." : "Refine with AI"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => saveMutation.mutate(false)}
              disabled={saveMutation.isPending || refineMutation.isPending}
              data-testid="button-save-flow"
            >
              <Save className="w-4 h-4 mr-2" />
              {saveMutation.isPending ? t("flows.saving") : t("flows.save")}
            </Button>
            <Button
              size="sm"
              onClick={() => saveMutation.mutate(true)}
              disabled={saveMutation.isPending || refineMutation.isPending}
              data-testid="button-publish-flow"
            >
              <Rocket className="w-4 h-4 mr-2" />
              {t("flows.publish", "Publish")}
            </Button>
          </div>
        </div>

        {/* React Flow Canvas */}
        <div className="flex-1 relative">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={onNodeClick}
            nodeTypes={nodeTypes}
            fitView
            snapToGrid
            snapGrid={[15, 15]}
            defaultEdgeOptions={{
              animated: true,
              style: {
                strokeWidth: 2,
                stroke: "hsl(var(--primary))",
              },
            }}
            data-testid="flow-canvas"
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={20}
              size={1}
              className="!bg-background"
              color="hsl(var(--border))"
            />
            <Controls className="!bg-card !border !border-card-border !shadow-sm !rounded-lg" />
            <MiniMap
              className="!bg-card !border !border-card-border !shadow-sm !rounded-lg"
              nodeColor={(node) => {
                const type = node.data?.type as keyof typeof nodeTypeColors;
                const colors = nodeTypeColors[type];
                if (colors) {
                  return colors.handle;
                }
                return "hsl(var(--primary))";
              }}
              maskColor="rgba(0, 0, 0, 0.08)"
            />
          </ReactFlow>

          {/* Right - Properties Panel */}
          {selectedNode && (
            <div className="absolute right-0 top-0 bottom-0 w-80 bg-card border-l border-card-border shadow-lg overflow-y-auto z-10">
              <div className="p-4 border-b border-card-border flex items-center justify-between sticky top-0 bg-card z-10">
                <div className="flex items-center gap-2">
                  {(() => {
                    const Icon = nodeTypeIcons[selectedNode.data.type as keyof typeof nodeTypeIcons] || MessageSquare;
                    const colors = nodeTypeColors[selectedNode.data.type as keyof typeof nodeTypeColors] || nodeTypeColors.message;
                    return (
                      <div className={cn("flex h-7 w-7 items-center justify-center rounded-md", colors.chip)}>
                        <Icon className={cn("w-4 h-4", colors.icon)} />
                      </div>
                    );
                  })()}
                  <h3 className="font-semibold text-sm">{t("flows.nodeProperties")}</h3>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={deleteNode}
                    data-testid="button-delete-node"
                  >
                    <Trash2 className="w-4 h-4 text-destructive" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    onClick={() => setSelectedNode(null)}
                    data-testid="button-close-properties"
                  >
                    <X className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              <div className="p-4 space-y-4">
                {/* Node ID (read-only reference) */}
                <div>
                  <Label className="text-xs text-muted-foreground">{t("flows.nodeId")}</Label>
                  <div className="text-sm font-mono bg-muted/50 px-2 py-1.5 rounded mt-1 break-all">
                    {selectedNode.id}
                  </div>
                </div>

                {/* Message Node */}
                {selectedNode.data.type === "message" && (
                  <div className="space-y-4">
                    <div>
                      <Label htmlFor="message">{t("flows.nodeConfig.message")}</Label>
                      <Textarea
                        id="message"
                        value={selectedNode.data.config?.message || ""}
                        onChange={(e) => updateNodeConfig({ message: e.target.value })}
                        placeholder={t("flows.nodeConfig.messagePlaceholder")}
                        className="mt-1"
                        data-testid="input-message"
                      />
                    </div>
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="waitForResponse"
                        checked={selectedNode.data.config?.waitForResponse ?? false}
                        onCheckedChange={(checked) => updateNodeConfig({ waitForResponse: !!checked })}
                        data-testid="checkbox-wait-for-response-message"
                      />
                      <Label htmlFor="waitForResponse" className="text-sm font-normal cursor-pointer">
                        {t("flows.nodeConfig.waitForResponse")}
                      </Label>
                    </div>
                  </div>
                )}

                {/* Question Node */}
                {selectedNode.data.type === "question" && (
                  <>
                    <div>
                      <Label htmlFor="question">{t("flows.nodeConfig.question")}</Label>
                      <Textarea
                        id="question"
                        value={selectedNode.data.config?.question || ""}
                        onChange={(e) => updateNodeConfig({ question: e.target.value })}
                        placeholder={t("flows.nodeConfig.questionPlaceholder")}
                        className="mt-1"
                        data-testid="input-question"
                      />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <Label htmlFor="variableName">{t("flows.nodeConfig.variableName")}</Label>
                        <TooltipProvider>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Info className="w-3.5 h-3.5 text-muted-foreground cursor-help" />
                            </TooltipTrigger>
                            <TooltipContent className="max-w-xs">
                              <p className="text-xs">
                                {t("flows.nodeConfig.variableTooltip")}
                              </p>
                              <div className="mt-2 p-2 bg-muted rounded text-xs font-mono">
                                {t("flows.nodeConfig.variableExample")}<br/>
                                Variable: transfer_consent<br/>
                                Use in condition: transfer_consent == "yes"
                              </div>
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      </div>
                      <Input
                        id="variableName"
                        value={selectedNode.data.config?.variableName || ""}
                        onChange={(e) => updateNodeConfig({ variableName: e.target.value })}
                        placeholder={t("flows.nodeConfig.variableNamePlaceholder")}
                        className="mt-1"
                        data-testid="input-variable-name"
                      />
                      <p className="text-xs text-muted-foreground mt-1">
                        {t("flows.nodeConfig.variableNameHint")}
                      </p>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="waitForResponseQuestion"
                        checked={selectedNode.data.config?.waitForResponse ?? true}
                        onCheckedChange={(checked) => updateNodeConfig({ waitForResponse: !!checked })}
                        data-testid="checkbox-wait-for-response-question"
                      />
                      <Label htmlFor="waitForResponseQuestion" className="text-sm font-normal cursor-pointer">
                        {t("flows.nodeConfig.waitForResponse")}
                      </Label>
                    </div>
                  </>
                )}

                {/* Condition Node with Smart Node Selector */}
                {selectedNode.data.type === "condition" && (
                  <>
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <Label htmlFor="condition">{t("flows.nodeConfig.condition")}</Label>
                        <TooltipProvider>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Info className="w-3.5 h-3.5 text-muted-foreground cursor-help" />
                            </TooltipTrigger>
                            <TooltipContent className="max-w-xs">
                              <p className="text-xs mb-2">
                                {t("flows.nodeConfig.conditionTooltip")}
                              </p>
                              <div className="space-y-1 text-xs font-mono bg-muted p-2 rounded">
                                <div>transfer_consent == "yes"</div>
                                <div>age &gt; 18</div>
                                <div>response contains "help"</div>
                              </div>
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      </div>
                      <Textarea
                        id="condition"
                        value={selectedNode.data.config?.condition || ""}
                        onChange={(e) => updateNodeConfig({ condition: e.target.value })}
                        placeholder={t("flows.nodeConfig.conditionPlaceholder")}
                        className="mt-1"
                        data-testid="input-condition"
                      />
                      <p className="text-xs text-muted-foreground mt-1">
                        {t("flows.nodeConfig.conditionHint")}
                      </p>
                    </div>

                    {/* True Branch - Node Selector. Actual routing is driven entirely by which
                        edge is attached to this node's true/false output handle (resolved
                        server-side via edge.sourceHandle) — config.trueBranch/falseBranch were
                        never read by any compiler, so this selector reads and writes the real
                        edge directly instead of a config field nothing consumes. */}
                    <div>
                      <Label htmlFor="trueBranch">{t("flows.nodeConfig.trueBranch")}</Label>
                      <Select
                        value={edges.find((e) => e.source === selectedNode.id && e.sourceHandle === "true")?.target || ""}
                        onValueChange={(value) => setBranchEdge("true", value)}
                      >
                        <SelectTrigger className="mt-1" data-testid="select-true-branch">
                          <SelectValue placeholder={t("flows.nodeConfig.selectNextNode")} />
                        </SelectTrigger>
                        <SelectContent>
                          {getAvailableNodes()
                            .filter((n) => n.id !== selectedNode.id)
                            .map((node) => (
                              <SelectItem key={node.id} value={node.id}>
                                {node.label}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {/* False Branch - Node Selector (see True Branch note above) */}
                    <div>
                      <Label htmlFor="falseBranch">{t("flows.nodeConfig.falseBranch")}</Label>
                      <Select
                        value={edges.find((e) => e.source === selectedNode.id && e.sourceHandle === "false")?.target || ""}
                        onValueChange={(value) => setBranchEdge("false", value)}
                      >
                        <SelectTrigger className="mt-1" data-testid="select-false-branch">
                          <SelectValue placeholder={t("flows.nodeConfig.selectNextNode")} />
                        </SelectTrigger>
                        <SelectContent>
                          {getAvailableNodes()
                            .filter((n) => n.id !== selectedNode.id)
                            .map((node) => (
                              <SelectItem key={node.id} value={node.id}>
                                {node.label}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </>
                )}

                {/* Transfer Node */}
                {selectedNode.data.type === "transfer" && (
                  <div>
                    <Label htmlFor="phoneNumber">{t("flows.nodeConfig.phoneNumber")}</Label>
                    <Input
                      id="phoneNumber"
                      value={selectedNode.data.config?.phoneNumber || ""}
                      onChange={(e) => updateNodeConfig({ phoneNumber: e.target.value })}
                      placeholder={t("flows.nodeConfig.phoneNumberPlaceholder")}
                      className="mt-1"
                      data-testid="input-phone-number"
                    />
                  </div>
                )}

                {/* Delay Node */}
                {selectedNode.data.type === "delay" && (
                  <div className="space-y-4">
                    <div>
                      <Label htmlFor="duration">{t("flows.nodeConfig.duration")}</Label>
                      <Input
                        id="duration"
                        type="number"
                        value={delayDurationInput}
                        onChange={(e) => {
                          setDelayDurationInput(e.target.value);
                          const parsed = parseInt(e.target.value, 10);
                          if (!isNaN(parsed) && parsed > 0) {
                            updateNodeConfig({ duration: parsed });
                          }
                        }}
                        onBlur={() => {
                          const parsed = parseInt(delayDurationInput, 10);
                          if (isNaN(parsed) || parsed < 1) {
                            setDelayDurationInput("1");
                            updateNodeConfig({ duration: 1 });
                          }
                        }}
                        placeholder={t("flows.nodeConfig.durationPlaceholder")}
                        min="1"
                        className="mt-1"
                        data-testid="input-duration"
                      />
                    </div>
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="waitForResponseDelay"
                        checked={selectedNode.data.config?.waitForResponse ?? false}
                        onCheckedChange={(checked) => updateNodeConfig({ waitForResponse: !!checked })}
                        data-testid="checkbox-wait-for-response-delay"
                      />
                      <Label htmlFor="waitForResponseDelay" className="text-sm font-normal cursor-pointer">
                        {t("flows.nodeConfig.waitForResponse")}
                      </Label>
                    </div>
                  </div>
                )}

                {/* Play Audio Node */}
                {selectedNode.data.type === "play_audio" && (
                  <div className="space-y-4">
                    {/* Warning for ElevenLabs engines that don't support audio playback */}
                    {isElevenLabsEngine && agentId && (
                      <Alert variant="destructive" className="bg-warning/10 border-warning/30">
                        <AlertTriangle className="h-4 w-4 text-warning" />
                        <AlertTitle className="text-warning">{t("flows.nodeConfig.playAudioWarningTitle")}</AlertTitle>
                        <AlertDescription className="text-warning/90 text-xs">
                          {t("flows.nodeConfig.playAudioWarningElevenLabs")}
                        </AlertDescription>
                      </Alert>
                    )}
                    <div>
                      <Label>{t("flows.nodeConfig.audioFile")}</Label>
                      {selectedNode.data.config?.audioUrl ? (
                        <div className="mt-2 p-3 bg-muted/50 rounded-lg border">
                          <div className="flex items-center gap-2">
                            <Volume2 className="w-4 h-4 text-cyan-600" />
                            <span className="text-sm font-medium truncate flex-1">
                              {selectedNode.data.config?.audioFileName || "Audio file"}
                            </span>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-7 w-7 flex-shrink-0"
                              onClick={() => updateNodeConfig({ audioUrl: "", audioFileName: "" })}
                              data-testid="button-remove-audio"
                            >
                              <X className="w-4 h-4 text-destructive" />
                            </Button>
                          </div>
                          <audio
                            controls
                            src={selectedNode.data.config?.audioUrl}
                            className="w-full mt-2 h-8"
                            data-testid="audio-preview"
                          />
                        </div>
                      ) : (
                        <div className="mt-2">
                          <label className="flex flex-col items-center justify-center w-full h-24 border-2 border-dashed rounded-lg cursor-pointer bg-muted/30 hover:bg-muted/50 border-cyan-300 dark:border-cyan-700">
                            <div className="flex flex-col items-center justify-center pt-2 pb-2">
                              <Upload className="w-6 h-6 mb-1 text-cyan-600" />
                              <p className="text-xs text-muted-foreground">{t("flows.nodeConfig.uploadAudio")}</p>
                              <p className="text-xs text-muted-foreground/70">MP3, WAV (max 5MB)</p>
                            </div>
                            <input
                              type="file"
                              className="hidden"
                              accept=".mp3,.wav,audio/mpeg,audio/wav"
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                if (!file) return;
                                if (file.size > 5 * 1024 * 1024) {
                                  toast({ title: t("flows.nodeConfig.fileTooLarge"), variant: "destructive" });
                                  return;
                                }
                                const formData = new FormData();
                                formData.append("audio", file);
                                try {
                                  const authHeader = AuthStorage.getAuthHeader();
                                  const res = await fetch("/api/audio/upload", {
                                    method: "POST",
                                    body: formData,
                                    headers: authHeader ? { Authorization: authHeader } : {},
                                    credentials: "include",
                                  });
                                  if (!res.ok) throw new Error("Upload failed");
                                  const data = await res.json();
                                  updateNodeConfig({ audioUrl: data.url, audioFileName: file.name });
                                  toast({ title: t("flows.nodeConfig.audioUploaded") });
                                } catch (err) {
                                  toast({ title: t("flows.nodeConfig.uploadFailed"), variant: "destructive" });
                                }
                              }}
                              data-testid="input-audio-upload"
                            />
                          </label>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="interruptible"
                        checked={selectedNode.data.config?.interruptible ?? false}
                        onCheckedChange={(checked) => updateNodeConfig({ interruptible: !!checked })}
                        data-testid="checkbox-interruptible"
                      />
                      <Label htmlFor="interruptible" className="text-sm font-normal cursor-pointer">
                        {t("flows.nodeConfig.interruptible")}
                      </Label>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="waitForComplete"
                        checked={selectedNode.data.config?.waitForComplete ?? true}
                        onCheckedChange={(checked) => updateNodeConfig({ waitForComplete: !!checked })}
                        data-testid="checkbox-wait-for-complete"
                      />
                      <Label htmlFor="waitForComplete" className="text-sm font-normal cursor-pointer">
                        {t("flows.nodeConfig.waitForComplete")}
                      </Label>
                    </div>
                  </div>
                )}

                {/* Webhook Node */}
                {selectedNode.data.type === "webhook" && (
                  <div>
                    <Label htmlFor="webhookUrl">{t("flows.nodeConfig.webhookUrl")}</Label>
                    <Input
                      id="webhookUrl"
                      value={selectedNode.data.config?.webhookUrl || ""}
                      onChange={(e) => updateNodeConfig({ webhookUrl: e.target.value })}
                      placeholder={t("flows.nodeConfig.webhookUrlPlaceholder")}
                      className="mt-1"
                      data-testid="input-webhook-url"
                    />
                    <p className="text-xs text-muted-foreground mt-1">
                      {t("flows.nodeConfig.webhookHint")}
                    </p>
                  </div>
                )}

                {/* Form Node */}
                {selectedNode.data.type === "form" && (
                  <div className="space-y-4">
                    <div>
                      <Label htmlFor="formId">{t("flows.nodeConfig.selectForm")}</Label>
                      <Select
                        value={selectedNode.data.config?.formId || ""}
                        onValueChange={(value) => {
                          const selectedForm = availableForms?.find(f => f.id === value);
                          updateNodeConfig({
                            formId: value,
                            formName: selectedForm?.name || ""
                          });
                        }}
                      >
                        <SelectTrigger className="mt-1" data-testid="select-form">
                          <SelectValue placeholder={t("flows.nodeConfig.selectFormPlaceholder")} />
                        </SelectTrigger>
                        <SelectContent>
                          {availableForms?.map((form) => (
                            <SelectItem key={form.id} value={form.id}>
                              {form.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {(!availableForms || availableForms.length === 0) && (
                        <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                          {t("flows.nodeConfig.noFormsAvailable")}
                        </p>
                      )}
                    </div>

                    <div>
                      <Label htmlFor="formIntroMessage">{t("flows.nodeConfig.introMessage")}</Label>
                      <Textarea
                        id="formIntroMessage"
                        value={selectedNode.data.config?.message || ""}
                        onChange={(e) => updateNodeConfig({ message: e.target.value })}
                        placeholder={t("flows.nodeConfig.formIntroPlaceholder")}
                        className="mt-1"
                        rows={2}
                        data-testid="input-form-intro"
                      />
                      <p className="text-xs text-muted-foreground mt-1">
                        {t("flows.nodeConfig.formIntroHint")}
                      </p>
                    </div>

                    {selectedNode.data.config?.formId && (() => {
                      const selectedForm = availableForms?.find(f => f.id === selectedNode.data.config?.formId);
                      const formFields = selectedForm?.fields;

                      return (
                        <div className="p-3 bg-muted/50 rounded-md">
                          <p className="text-xs font-medium text-muted-foreground mb-2">
                            {t("flows.nodeConfig.formFieldsPreview")}
                          </p>
                          {isLoadingForms || !availableForms ? (
                            <p className="text-xs text-muted-foreground italic">
                              {t("flows.nodeConfig.loadingFields")}
                            </p>
                          ) : !selectedForm ? (
                            <p className="text-xs text-amber-600 dark:text-amber-400">
                              {t("flows.nodeConfig.formNotFound")}
                            </p>
                          ) : formFields && formFields.length > 0 ? (
                            <ul className="text-xs space-y-1">
                              {formFields
                                .sort((a, b) => a.order - b.order)
                                .map((field, idx) => (
                                  <li key={field.id} className="flex items-center gap-2">
                                    <span className="text-muted-foreground">{idx + 1}.</span>
                                    <span>{field.question}</span>
                                    {field.isRequired && (
                                      <span className="text-amber-600 dark:text-amber-400">*</span>
                                    )}
                                  </li>
                                ))}
                            </ul>
                          ) : (
                            <p className="text-xs text-muted-foreground italic">
                              {t("flows.nodeConfig.noFieldsDefined")}
                            </p>
                          )}
                        </div>
                      );
                    })()}
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="waitForResponseForm"
                        checked={selectedNode.data.config?.waitForResponse ?? true}
                        onCheckedChange={(checked) => updateNodeConfig({ waitForResponse: !!checked })}
                        data-testid="checkbox-wait-for-response-form"
                      />
                      <Label htmlFor="waitForResponseForm" className="text-sm font-normal cursor-pointer">
                        {t("flows.nodeConfig.waitForResponse")}
                      </Label>
                    </div>
                  </div>
                )}

                {/* Appointment Node */}
                {selectedNode.data.type === "appointment" && (
                  <div className="space-y-4">
                    <div>
                      <Label htmlFor="appointmentType">{t("flows.nodeConfig.appointmentType")}</Label>
                      <Input
                        id="appointmentType"
                        value={selectedNode.data.config?.serviceName || ""}
                        onChange={(e) => updateNodeConfig({ serviceName: e.target.value })}
                        placeholder={t("flows.nodeConfig.appointmentTypePlaceholder")}
                        className="mt-1"
                        data-testid="input-appointment-type"
                      />
                      <p className="text-xs text-muted-foreground mt-1">
                        {t("flows.nodeConfig.appointmentHint")}
                      </p>
                    </div>
                    <div className="flex items-center space-x-2">
                      <Checkbox
                        id="waitForResponseAppointment"
                        checked={selectedNode.data.config?.waitForResponse ?? true}
                        onCheckedChange={(checked) => updateNodeConfig({ waitForResponse: !!checked })}
                        data-testid="checkbox-wait-for-response-appointment"
                      />
                      <Label htmlFor="waitForResponseAppointment" className="text-sm font-normal cursor-pointer">
                        {t("flows.nodeConfig.waitForResponse")}
                      </Label>
                    </div>
                  </div>
                )}

                {/* Send Email Node */}
                {selectedNode.data.type === "send_email" && (
                  <div className="space-y-4">
                    <div>
                      <Label>{t("flows.nodeConfig.emailTemplate", "Email Template")}</Label>
                      <Select
                        value={selectedNode.data.config?.templateName || ""}
                        onValueChange={(val) => updateNodeConfig({ templateName: val })}
                      >
                        <SelectTrigger className="mt-1" data-testid="select-email-template-name">
                          <SelectValue placeholder={t("flows.nodeConfig.emailTemplatePlaceholder", "Select an email template")} />
                        </SelectTrigger>
                        <SelectContent>
                          {(emailTemplatesForFlow || []).map((tmpl: any) => (
                            <SelectItem key={tmpl.id || tmpl.name} value={tmpl.name}>
                              {tmpl.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-xs text-muted-foreground mt-1">
                        {t("flows.nodeConfig.emailTemplateHint", "Select an email template from your Messaging settings.")}
                      </p>
                    </div>
                    <div>
                      <Label htmlFor="recipientEmail">{t("flows.nodeConfig.recipientEmail", "Recipient Email")}</Label>
                      <Input
                        id="recipientEmail"
                        value={selectedNode.data.config?.recipientEmail || ""}
                        onChange={(e) => updateNodeConfig({ recipientEmail: e.target.value })}
                        placeholder={t("flows.nodeConfig.recipientEmailPlaceholder", "Leave empty to collect during call")}
                        className="mt-1"
                        data-testid="input-recipient-email"
                      />
                      <p className="text-xs text-muted-foreground mt-1">
                        {t("flows.nodeConfig.recipientEmailHint", "Leave empty to ask the caller for their email. The agent will collect it before sending.")}
                      </p>
                    </div>
                  </div>
                )}

                {/* Send WhatsApp Node */}
                {selectedNode.data.type === "send_whatsapp" && (
                  <div className="space-y-4">
                    <div>
                      <Label>{t("flows.nodeConfig.whatsappTemplate", "WhatsApp Template")}</Label>
                      <Select
                        value={selectedNode.data.config?.templateName || ""}
                        onValueChange={(val) => {
                          const tmpl = (waTemplatesForFlow || []).find((t: any) => t.name === val);
                          const body = tmpl?.body || "";
                          const varMatches = body.match(/\{\{(\d+)\}\}/g) || [];
                          const varPositions: number[] = varMatches.map((m: string) => parseInt(m.replace(/[{}]/g, ""), 10));
                          const positions: number[] = [...new Set(varPositions)].sort((a: number, b: number) => a - b);
                          const existingVars = selectedNode.data.config?.templateVariables || [];
                          const templateVariables = positions.map((pos: number) => {
                            const existing = existingVars.find((v: any) => v.position === pos);
                            return existing || { position: pos, source: "custom", value: "" };
                          });
                          updateNodeConfig({ templateName: val, language: tmpl?.language || "en_US", templateBody: body, templateVariables });
                        }}
                      >
                        <SelectTrigger className="mt-1" data-testid="select-whatsapp-template-name">
                          <SelectValue placeholder={t("flows.nodeConfig.whatsappTemplatePlaceholder", "Select a WhatsApp template")} />
                        </SelectTrigger>
                        <SelectContent>
                          {(waTemplatesForFlow || []).map((tmpl: any, idx: number) => (
                            <SelectItem key={`${tmpl.name}-${idx}`} value={tmpl.name}>
                              {tmpl.name} ({tmpl.language})
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <p className="text-xs text-muted-foreground mt-1">
                        {t("flows.nodeConfig.whatsappTemplateHint", "Select an approved WhatsApp template from your connected account.")}
                      </p>
                    </div>

                    {selectedNode.data.config?.templateBody && (
                      <div className="bg-muted/50 rounded p-3 text-xs text-muted-foreground border">
                        <p className="font-medium text-foreground mb-1">Template Preview</p>
                        {selectedNode.data.config.templateBody}
                      </div>
                    )}

                    {(selectedNode.data.config?.templateVariables || []).length > 0 && (
                      <div className="space-y-3">
                        <Label className="text-sm font-medium">Variable Mapping</Label>
                        {(selectedNode.data.config?.templateVariables as any[]).map((tv: any) => (
                          <div key={tv.position} className="space-y-1.5">
                            <Label className="text-xs text-muted-foreground">{`Variable {{${tv.position}}}`}</Label>
                            <Select
                              value={tv.source || "custom"}
                              onValueChange={(src) => {
                                const updated = (selectedNode.data.config?.templateVariables as any[]).map((v: any) =>
                                  v.position === tv.position
                                    ? { ...v, source: src, value: src === "custom" ? v.value : `{{${src}}}` }
                                    : v
                                );
                                updateNodeConfig({ templateVariables: updated });
                              }}
                            >
                              <SelectTrigger className="h-8 text-xs" data-testid={`select-wa-var-source-${tv.position}`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="custom">Custom text</SelectItem>
                                <SelectItem value="contact_name">Contact Name</SelectItem>
                                <SelectItem value="contact_phone">Phone Number</SelectItem>
                                <SelectItem value="contact_email">Email</SelectItem>
                                <SelectItem value="agent_name">Agent Name</SelectItem>
                                <SelectItem value="system__caller_id">Caller ID</SelectItem>
                              </SelectContent>
                            </Select>
                            {(tv.source === "custom" || !tv.source) && (
                              <Input
                                value={tv.value || ""}
                                onChange={(e) => {
                                  const updated = (selectedNode.data.config?.templateVariables as any[]).map((v: any) =>
                                    v.position === tv.position ? { ...v, value: e.target.value } : v
                                  );
                                  updateNodeConfig({ templateVariables: updated });
                                }}
                                placeholder={`Value for {{${tv.position}}}`}
                                className="h-8 text-xs"
                                data-testid={`input-wa-var-value-${tv.position}`}
                              />
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* End Node */}
                {selectedNode.data.type === "end" && (
                  <div>
                    <Label htmlFor="endMessage">{t("flows.nodeConfig.endMessage")}</Label>
                    <Textarea
                      id="endMessage"
                      value={selectedNode.data.config?.message || ""}
                      onChange={(e) => updateNodeConfig({ message: e.target.value })}
                      placeholder={t("flows.nodeConfig.endMessagePlaceholder")}
                      className="mt-1"
                      data-testid="input-end-message"
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Test Flow Dialog */}
      {flowId && (
        <TestFlowDialog
          open={testDialogOpen}
          onOpenChange={setTestDialogOpen}
          flowId={flowId}
          flowName={flowName}
        />
      )}

      {/* Refine Flow with AI Dialog */}
      <Dialog open={aiRefineOpen} onOpenChange={(open) => { if (!refineMutation.isPending) { setAiRefineOpen(open); if (!open) setAiInstruction(""); } }}>
        <DialogContent data-testid="dialog-refine-flow">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Sparkles className="w-5 h-5" />
              Refine Flow with AI
            </DialogTitle>
            <DialogDescription>
              Describe a change in plain English and the AI will update this flow's nodes and edges. Nothing is saved until you hit Save or Publish, and you can Undo the change like any other edit.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="ai-flow-instruction">Change</Label>
            <Textarea
              id="ai-flow-instruction"
              data-testid="textarea-ai-flow-instruction"
              placeholder='e.g. "Add a step after the greeting that asks for their email address" or "Add a branch: if they mention pricing, transfer to sales"'
              value={aiInstruction}
              onChange={(e) => setAiInstruction(e.target.value)}
              disabled={refineMutation.isPending}
              rows={4}
              maxLength={2000}
            />
            <p className="text-xs text-muted-foreground text-right">{aiInstruction.length}/2000</p>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setAiRefineOpen(false)}
              disabled={refineMutation.isPending}
              data-testid="button-cancel-refine-flow"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (refineSubmitInFlightRef.current) return;
                refineSubmitInFlightRef.current = true;
                refineMutation.mutate(aiInstruction);
              }}
              disabled={refineMutation.isPending || !aiInstruction.trim()}
              data-testid="button-confirm-refine-flow"
            >
              <Sparkles className="w-4 h-4 mr-2" />
              {refineMutation.isPending ? "Refining..." : "Apply Change"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
