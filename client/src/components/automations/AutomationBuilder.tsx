/**
 * PLT-09: visual builder (React Flow, same library as the Flow Builder).
 * Left: steps to add. Middle: the diagram. Right: settings of the selected step or trigger.
 * Branching steps have one output per answer (yes / no, approved / rejected).
 */
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  ReactFlow, Background, Controls, Handle, Position, addEdge, useEdgesState, useNodesState, BackgroundVariant,
  type Connection, type Edge, type Node, type NodeProps, type NodeTypes,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Trash2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { STEPS, TRIGGERS, summarize, type StepType, type TriggerType } from "./catalog";
import { StepConfigForm, TriggerConfigForm } from "./ConfigForms";

export interface FlowGraph { nodes: Node[]; edges: Edge[] }
type StepData = { config?: Record<string, any>; label?: string; trigger?: { type: TriggerType; config: any }; problem?: boolean };

const StepNode = memo(({ data, type, selected }: NodeProps<Node<StepData>>) => {
  const isTrigger = type === "trigger";
  const meta = isTrigger ? null : STEPS[type as StepType];
  const trig = isTrigger ? TRIGGERS[(data.trigger?.type ?? "manual") as TriggerType] : null;
  const Icon = isTrigger ? trig?.icon ?? Zap : meta?.icon ?? Zap;
  const handles = meta?.handles;
  return (
    <div className={`w-[230px] rounded-lg border bg-card px-3 py-2 shadow-sm ${selected ? "border-primary ring-2 ring-primary/30" : data.problem ? "border-destructive" : "border-border"}`}>
      {!isTrigger && <Handle type="target" position={Position.Top} className="!h-3 !w-3 !bg-primary" />}
      <div className="flex items-center gap-2">
        <span className={`flex h-7 w-7 items-center justify-center rounded-md ${isTrigger ? "bg-amber-500/15 text-amber-500" : "bg-primary/10 text-primary"}`}><Icon className="h-4 w-4" /></span>
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{isTrigger ? `When: ${trig?.label}` : data.label || meta?.label}</div>
          <div className="truncate text-xs text-muted-foreground">{isTrigger ? trig?.hint : summarize(type as StepType, data.config ?? {})}</div>
        </div>
      </div>
      {handles ? (
        <>
          {handles.map((h, i) => (
            <Handle key={h} id={h} type="source" position={Position.Bottom} style={{ left: `${(i + 1) * (100 / (handles.length + 1))}%` }} className="!h-3 !w-3 !bg-primary" />
          ))}
          <div className="mt-2 flex justify-around text-[10px] uppercase tracking-wide text-muted-foreground">{handles.map((h) => <span key={h}>{h}</span>)}</div>
        </>
      ) : (
        <Handle type="source" position={Position.Bottom} className="!h-3 !w-3 !bg-primary" />
      )}
    </div>
  );
});
StepNode.displayName = "StepNode";

const nodeTypes: NodeTypes = Object.fromEntries(["trigger", ...Object.keys(STEPS)].map((t) => [t, StepNode]));

let counter = 0;
const newId = (type: string) => `${type}-${Date.now().toString(36)}${(counter++).toString(36)}`;

export function AutomationBuilder({ graph, trigger, problemNodeId, onChange }: {
  graph: FlowGraph;
  trigger: { type: TriggerType; config: any };
  problemNodeId?: string | null;
  onChange: (graph: FlowGraph, trigger: { type: TriggerType; config: any }) => void;
}) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<StepData>>(graph.nodes as Node<StepData>[]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(graph.edges);
  const [selectedId, setSelectedId] = useState<string | null>(problemNodeId ?? null);
  const [trig, setTrig] = useState(trigger);

  // Show the trigger on its node; flag the step the server complained about.
  const shown = useMemo(() => nodes.map((n) => ({
    ...n,
    data: { ...n.data, ...(n.type === "trigger" ? { trigger: trig } : {}), problem: n.id === problemNodeId },
  })), [nodes, trig, problemNodeId]);

  useEffect(() => {
    onChange({ nodes: nodes.map(({ id, type, position, data }) => ({ id, type, position, data: { config: data.config, label: data.label } })) as Node[], edges }, trig);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, edges, trig]);
  useEffect(() => { if (problemNodeId) setSelectedId(problemNodeId); }, [problemNodeId]);

  const onConnect = useCallback((c: Connection) => {
    setEdges((eds) => addEdge({ ...c, id: `${c.source}-${c.sourceHandle ?? "o"}-${c.target}`, animated: true, label: c.sourceHandle ?? undefined },
      // One connection per output: a new one replaces the old.
      eds.filter((e) => !(e.source === c.source && (e.sourceHandle ?? null) === (c.sourceHandle ?? null)))));
  }, [setEdges]);

  const addStep = (type: StepType) => {
    const anchor = nodes.find((n) => n.id === selectedId) ?? nodes[nodes.length - 1];
    const id = newId(type);
    const position = { x: anchor?.position.x ?? 250, y: (anchor?.position.y ?? 0) + 130 };
    setNodes((ns) => [...ns, { id, type, position, data: { config: structuredClone(STEPS[type].defaults), label: STEPS[type].label } }]);
    // Connect from the selected step when its (only) output is free.
    if (anchor && !STEPS[anchor.type as StepType]?.handles && !edges.some((e) => e.source === anchor.id)) {
      setEdges((eds) => [...eds, { id: `${anchor.id}-o-${id}`, source: anchor.id, target: id, animated: true }]);
    }
    setSelectedId(id);
  };

  const selected = nodes.find((n) => n.id === selectedId) ?? null;
  const updateSelected = (patch: Partial<StepData>) =>
    setNodes((ns) => ns.map((n) => (n.id === selectedId ? { ...n, data: { ...n.data, ...patch } } : n)));
  const removeSelected = () => {
    if (!selected || selected.type === "trigger") return;
    setNodes((ns) => ns.filter((n) => n.id !== selected.id));
    setEdges((es) => es.filter((e) => e.source !== selected.id && e.target !== selected.id));
    setSelectedId(null);
  };

  const groups = ["Send", "Flow", "Update", "Team"] as const;
  return (
    <div className="grid gap-4 lg:grid-cols-[200px_1fr_320px]" data-testid="automation-builder">
      <Card className="space-y-3 p-3 lg:max-h-[640px] lg:overflow-y-auto">
        {groups.map((g) => (
          <div key={g}>
            <p className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{g}</p>
            <div className="grid grid-cols-2 gap-1 lg:grid-cols-1">
              {(Object.entries(STEPS) as [StepType, (typeof STEPS)[StepType]][]).filter(([, s]) => s.group === g).map(([type, s]) => (
                <Button key={type} variant="ghost" size="sm" className="justify-start" onClick={() => addStep(type)} data-testid={`add-step-${type}`}>
                  <s.icon className="mr-2 h-4 w-4" />{s.label}
                </Button>
              ))}
            </div>
          </div>
        ))}
      </Card>

      <Card className="h-[520px] overflow-hidden lg:h-[640px]">
        <ReactFlow
          nodes={shown}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onNodeClick={(_, n) => setSelectedId(n.id)}
          onPaneClick={() => setSelectedId(null)}
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={{ maxZoom: 1 }}
          defaultEdgeOptions={{ animated: true, style: { strokeWidth: 2 } }}
          deleteKeyCode={null}
        >
          <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </Card>

      <Card className="space-y-4 p-4 lg:max-h-[640px] lg:overflow-y-auto" data-testid="step-panel">
        {!selected ? (
          <p className="text-sm text-muted-foreground">Select a step to edit it, or add one from the left. Drag from a step's bottom dot to another step to connect them.</p>
        ) : selected.type === "trigger" ? (
          <TriggerConfigForm value={trig} onChange={setTrig} />
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-medium">{STEPS[selected.type as StepType].label}</h3>
              <Button variant="ghost" size="icon" onClick={removeSelected} aria-label="Delete step" data-testid="button-delete-step"><Trash2 className="h-4 w-4" /></Button>
            </div>
            <StepConfigForm
              type={selected.type as StepType}
              label={selected.data.label ?? ""}
              config={selected.data.config ?? {}}
              onChange={(config, label) => updateSelected({ config, ...(label !== undefined ? { label } : {}) })}
            />
          </>
        )}
      </Card>
    </div>
  );
}
