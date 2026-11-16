/**
 * IND-02: /app/crm/pipelines — several lead pipelines (e.g. buyers and owners), each with its own stages.
 * A board per pipeline (drag a lead to another stage), filters on custom fields ("Budget (AED) ≥ 1,000,000"), and a
 * report on a number / amount field grouped by stage (count, total, average, min, max).
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Pencil, Plus, Trash2, Workflow, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { useFieldDefs } from "@/components/custom-fields/CustomFields";
import { displayValue, type FieldDef } from "@shared/custom-fields";
import { useConfirm } from "@/components/ui/confirm";

type Stage = { id: string; name: string; color: string; key: string; count?: number };
type Pipeline = { id: string; name: string; isDefault: boolean; leads: number; stages: Stage[] };
type BoardLead = { id: string; name: string; phone: string | null; email: string | null; company: string | null; customFields: Record<string, unknown>; stageId: string | null };
type Board = { pipeline: { id: string; name: string; isDefault: boolean }; stages: Stage[]; leads: BoardLead[]; total: number };
type Filter = { key: string; op: string; value: string };

const API = "/api/crm/pipelines";
const OPS: Record<string, string> = { eq: "is", neq: "is not", contains: "contains", gte: "≥", lte: "≤", gt: ">", lt: "<", empty: "is empty", not_empty: "is not empty" };
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(API) || String(q.queryKey[0]).startsWith("/api/custom-fields/report") });

export default function PipelinesPage() {
  const confirm = useConfirm();
  const { toast } = useToast();
  const { data: pipes } = useQuery<{ data: Pipeline[] }>({ queryKey: [API] });
  const { data: defsData } = useFieldDefs("lead");
  const defs = (defsData?.data ?? []) as Array<FieldDef & { id: string }>;
  const [selected, setSelected] = useState<string | null>(null);
  const pipelines = pipes?.data ?? [];
  const current = pipelines.find((p) => p.id === selected) ?? pipelines[0];
  const [filters, setFilters] = useState<Filter[]>([]);
  const [draftF, setDraftF] = useState<Filter>({ key: "", op: "gte", value: "" });
  const [search, setSearch] = useState("");
  const filterParam = filters.map((f) => `${f.key}:${f.op}:${f.value}`).join(",");
  const { data: board, isLoading } = useQuery<{ data: Board }>({
    queryKey: [`${API}/${current?.id}/board?filters=${encodeURIComponent(filterParam)}&search=${encodeURIComponent(search)}`], enabled: !!current,
  });
  const [editing, setEditing] = useState<{ id?: string; name: string; stages: string } | null>(null);
  const [drag, setDrag] = useState<string | null>(null);

  const move = useMutation({
    mutationFn: async (v: { leadId: string; stageId: string }) => (await apiRequest("POST", `${API}/move`, v)).json(),
    onSuccess: () => refresh(),
    onError: (e) => toast({ title: "Not moved", description: errText(e), variant: "destructive" }),
  });
  const save = useMutation({
    mutationFn: async (d: { id?: string; name: string; stages: string }) => {
      const names = d.stages.split("\n").map((s) => s.trim()).filter(Boolean);
      const old = d.id ? pipelines.find((p) => p.id === d.id)?.stages ?? [] : [];
      const stages = names.map((n) => ({ id: old.find((s) => s.name === n)?.id, name: n, color: old.find((s) => s.name === n)?.color }));
      return (await apiRequest(d.id ? "PATCH" : "POST", d.id ? `${API}/${d.id}` : API, { name: d.name, stages })).json();
    },
    onSuccess: (r) => { refresh(); setSelected(r.data.id); setEditing(null); toast({ title: "Pipeline saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${API}/${id}`)).json(),
    onSuccess: () => { setSelected(null); refresh(); toast({ title: "Pipeline deleted" }); },
    onError: (e) => toast({ title: "Not deleted", description: errText(e), variant: "destructive" }),
  });

  const shown = defs.slice(0, 3);
  const fieldOf = (k: string) => defs.find((d) => d.key === k);
  return (
    <div className="space-y-4 p-6" data-testid="pipelines-page">
      <PageHeader title="Pipelines" description="Separate pipelines (for example buyers and owners), each with its own stages. Filter and report on your custom fields." icon={Workflow}
        actions={<Button onClick={() => setEditing({ name: "", stages: "New\nContacted\nProposal\nWon\nLost" })} data-testid="button-new-pipeline"><Plus className="mr-1 h-4 w-4" />New pipeline</Button>} />
      <div className="flex flex-wrap items-center gap-2">
        {pipelines.map((p) => (
          <Button key={p.id} size="sm" variant={current?.id === p.id ? "default" : "outline"} onClick={() => setSelected(p.id)} data-testid={`pipeline-${p.id}`}>
            {p.name} <span className="ml-1 text-xs opacity-70">{p.leads}</span>
          </Button>
        ))}
        {current && <>
          <Button size="sm" variant="ghost" onClick={() => setEditing({ id: current.id, name: current.name, stages: current.stages.map((s) => s.name).join("\n") })} data-testid="button-edit-pipeline"><Pencil className="mr-1 h-4 w-4" />Edit</Button>
          {!current.isDefault && <Button size="sm" variant="ghost" onClick={async () => (await confirm({ title: `Delete "${current.name}"?`, description: "Its stages are deleted too. A pipeline that still has leads can't be deleted: move them first.", confirmLabel: "Delete", destructive: true })) && remove.mutate(current.id)}><Trash2 className="mr-1 h-4 w-4" />Delete</Button>}
        </>}
      </div>

      <Card className="flex flex-wrap items-end gap-2 p-3" data-testid="field-filters">
        <div className="space-y-1"><Label className="text-xs">Search</Label><Input className="h-8 w-44" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        {defs.length > 0 && <>
          <div className="space-y-1"><Label className="text-xs">Field</Label>
            <Select value={draftF.key} onValueChange={(k) => setDraftF({ ...draftF, key: k })}>
              <SelectTrigger className="h-8 w-44" data-testid="filter-field-key"><SelectValue placeholder="Custom field" /></SelectTrigger>
              <SelectContent>{defs.map((d) => <SelectItem key={d.key} value={d.key}>{d.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <Select value={draftF.op} onValueChange={(op) => setDraftF({ ...draftF, op })}>
            <SelectTrigger className="h-8 w-32" data-testid="filter-field-op"><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(OPS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
          </Select>
          {!["empty", "not_empty"].includes(draftF.op) && <Input className="h-8 w-36" value={draftF.value} onChange={(e) => setDraftF({ ...draftF, value: e.target.value })} placeholder="value" data-testid="filter-field-value" />}
          <Button size="sm" disabled={!draftF.key || (!draftF.value && !["empty", "not_empty"].includes(draftF.op))} onClick={() => { setFilters([...filters, draftF]); setDraftF({ key: "", op: "gte", value: "" }); }} data-testid="button-add-filter">Add filter</Button>
        </>}
        {filters.map((f, i) => (
          <Badge key={i} variant="secondary" className="gap-1" data-testid={`active-filter-${i}`}>
            {fieldOf(f.key)?.label ?? f.key} {OPS[f.op]} {f.value}
            <button type="button" aria-label="Remove filter" onClick={() => setFilters(filters.filter((_, j) => j !== i))}><X className="h-3 w-3" /></button>
          </Badge>
        ))}
      </Card>

      {isLoading || !board ? <Loader2 className="h-5 w-5 animate-spin" /> : (
        <div className="flex gap-3 overflow-x-auto pb-2" data-testid="pipeline-board">
          {board.data.stages.map((s) => (
            <div key={s.id} className="w-64 shrink-0 rounded-md border bg-muted/20" data-testid={`stage-${s.key}`}
              onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag) move.mutate({ leadId: drag, stageId: s.id }); setDrag(null); }}>
              <div className="flex items-center justify-between border-b p-2 text-sm font-medium" style={{ borderTop: `3px solid ${s.color}` }}>{s.name}<span className="text-xs text-muted-foreground">{s.count}</span></div>
              <div className="space-y-2 p-2">
                {board.data.leads.filter((l) => l.stageId === s.id).map((l) => (
                  <div key={l.id} draggable onDragStart={() => setDrag(l.id)} className="cursor-grab rounded border bg-background p-2 text-sm" data-testid={`board-lead-${l.id}`}>
                    <div className="font-medium">{l.name}</div>
                    {shown.map((d) => l.customFields[d.key] !== undefined && l.customFields[d.key] !== null && (
                      <div key={d.key} className="text-xs text-muted-foreground">{d.label}: {displayValue(d, l.customFields[d.key])}</div>
                    ))}
                    <Select value={s.id} onValueChange={(stageId) => move.mutate({ leadId: l.id, stageId })}>
                      <SelectTrigger className="mt-1 h-7 text-xs" data-testid={`move-${l.id}`}><SelectValue /></SelectTrigger>
                      <SelectContent>{pipelines.flatMap((p) => p.stages.map((st) => <SelectItem key={st.id} value={st.id}>{p.name}: {st.name}</SelectItem>))}</SelectContent>
                    </Select>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <FieldReport defs={defs} filters={filterParam} />

      {editing && (
        <Dialog open onOpenChange={(o) => !o && setEditing(null)}>
          <DialogContent>
            <DialogHeader><DialogTitle>{editing.id ? "Edit pipeline" : "New pipeline"}</DialogTitle></DialogHeader>
            <div className="space-y-3">
              <div className="space-y-1"><Label>Name</Label><Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="e.g. Owners" data-testid="input-pipeline-name" /></div>
              <div className="space-y-1"><Label>Stages, in order (one per line)</Label><Textarea rows={7} value={editing.stages} onChange={(e) => setEditing({ ...editing, stages: e.target.value })} data-testid="input-pipeline-stages" /></div>
            </div>
            <DialogFooter><Button onClick={() => save.mutate(editing)} disabled={!editing.name.trim() || save.isPending} data-testid="button-save-pipeline">Save</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

type Report = { field: { label: string; type: string; currency: string | null }; groups?: Array<{ group: string; records: number; withValue: number; sum: number | null; avg: number | null; min: number | null; max: number | null }>; total?: { records: number; withValue: number; sum: number; avg: number | null }; counts?: Array<{ group: string; value: string; records: number }> };

function FieldReport({ defs, filters }: { defs: Array<FieldDef & { id: string }>; filters: string }) {
  const reportable = defs.filter((d) => ["number", "money", "select"].includes(d.type));
  const [field, setField] = useState("");
  const [groupBy, setGroupBy] = useState("stage");
  const key = field ? `/api/custom-fields/report/lead?field=${field}&groupBy=${groupBy}&filters=${encodeURIComponent(filters)}` : null;
  const { data } = useQuery<{ data: Report }>({ queryKey: [key], enabled: !!key });
  const d = defs.find((x) => x.key === field);
  const fmt = useMemo(() => (n: number | null | undefined) => (n === null || n === undefined ? "—" : d ? displayValue(d.type === "money" ? d : { type: "number", currency: null }, Math.round(n)) : String(n)), [d]);
  if (!reportable.length) return null;
  return (
    <Card className="space-y-3 p-4" data-testid="field-report">
      <div className="flex flex-wrap items-end gap-2">
        <h3 className="mr-2 font-semibold">Report</h3>
        <Select value={field} onValueChange={setField}><SelectTrigger className="h-8 w-48" data-testid="report-field"><SelectValue placeholder="Field" /></SelectTrigger>
          <SelectContent>{reportable.map((x) => <SelectItem key={x.key} value={x.key}>{x.label}</SelectItem>)}</SelectContent></Select>
        <Select value={groupBy} onValueChange={setGroupBy}><SelectTrigger className="h-8 w-44" data-testid="report-group"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value="stage">By stage</SelectItem><SelectItem value="pipeline">By pipeline</SelectItem>{defs.filter((x) => x.type === "select" && x.key !== field).map((x) => <SelectItem key={x.key} value={x.key}>By {x.label}</SelectItem>)}</SelectContent></Select>
        {filters && <span className="text-xs text-muted-foreground">(with the filters above)</span>}
      </div>
      {data?.data.groups && (
        <table className="w-full text-sm" data-testid="report-table">
          <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-1">Group</th><th className="p-1 text-right">Leads</th><th className="p-1 text-right">With a value</th><th className="p-1 text-right">Total</th><th className="p-1 text-right">Average</th><th className="p-1 text-right">Min</th><th className="p-1 text-right">Max</th></tr></thead>
          <tbody className="divide-y">
            {data.data.groups.map((g) => <tr key={g.group}><td className="p-1">{g.group}</td><td className="p-1 text-right">{g.records}</td><td className="p-1 text-right">{g.withValue}</td><td className="p-1 text-right">{fmt(g.sum)}</td><td className="p-1 text-right">{fmt(g.avg)}</td><td className="p-1 text-right">{fmt(g.min)}</td><td className="p-1 text-right">{fmt(g.max)}</td></tr>)}
            {data.data.total && <tr className="font-medium" data-testid="report-total"><td className="p-1">Total</td><td className="p-1 text-right">{data.data.total.records}</td><td className="p-1 text-right">{data.data.total.withValue}</td><td className="p-1 text-right">{fmt(data.data.total.sum)}</td><td className="p-1 text-right">{fmt(data.data.total.avg)}</td><td /><td /></tr>}
          </tbody>
        </table>
      )}
      {data?.data.counts && (
        <table className="w-full text-sm" data-testid="report-table">
          <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-1">Group</th><th className="p-1">Value</th><th className="p-1 text-right">Leads</th></tr></thead>
          <tbody className="divide-y">{data.data.counts.map((c, i) => <tr key={i}><td className="p-1">{c.group}</td><td className="p-1">{c.value}</td><td className="p-1 text-right">{c.records}</td></tr>)}</tbody>
        </table>
      )}
    </Card>
  );
}
