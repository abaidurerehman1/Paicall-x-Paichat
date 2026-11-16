/**
 * IND-02: custom fields in the UI.
 *   CustomFieldsSettings   Settings → Custom fields: add / edit / remove fields per record type
 *   CustomFieldsEditor     a record's values (lead drawer, contact, property …), checked by type
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { ENTITY_LABEL, FIELD_ENTITIES, FIELD_TYPE_LABEL, FIELD_TYPES, type FieldDef, type FieldEntity, type FieldType } from "@shared/custom-fields";
import { useConfirm } from "@/components/ui/confirm";

export type Def = FieldDef & { id: string };
const API = "/api/custom-fields";
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(API) });

export function useFieldDefs(entity: FieldEntity) {
  return useQuery<{ data: Def[] }>({ queryKey: [`${API}?entity=${entity}`] });
}

type Draft = { id?: string; entity: FieldEntity; label: string; labelAr: string; type: FieldType; options: string; currency: string; required: boolean; aiVisible: boolean };
const blank = (entity: FieldEntity): Draft => ({ entity, label: "", labelAr: "", type: "text", options: "", currency: "AED", required: false, aiVisible: true });

export function CustomFieldsSettings() {
  const confirm = useConfirm();
  const { toast } = useToast();
  const [entity, setEntity] = useState<FieldEntity>("lead");
  const { data, isLoading } = useFieldDefs(entity);
  const [draft, setDraft] = useState<Draft | null>(null);
  const save = useMutation({
    mutationFn: async (d: Draft) => {
      const body = { entity: d.entity, label: d.label, labelAr: d.labelAr || null, type: d.type, options: d.options, currency: d.currency, required: d.required, aiVisible: d.aiVisible };
      return (await apiRequest(d.id ? "PATCH" : "POST", d.id ? `${API}/${d.id}` : API, body)).json();
    },
    onSuccess: () => { refresh(); setDraft(null); toast({ title: "Field saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${API}/${id}`)).json(),
    onSuccess: (r) => { refresh(); toast({ title: "Field removed", description: r.data.note }); },
    onError: (e) => toast({ title: "Not removed", description: errText(e), variant: "destructive" }),
  });
  const defs = data?.data ?? [];
  return (
    <Card className="space-y-4 p-4" data-testid="custom-fields-settings">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">Custom fields</h2>
          <p className="text-sm text-muted-foreground">Your own fields on contacts, leads, properties, tasks and tickets. Use them in filters, reports, message personalisation ({"{{lead.customFields.<key>}}"}) and the AI's context.</p>
        </div>
        <Button onClick={() => setDraft(blank(entity))} data-testid="button-add-field"><Plus className="mr-1 h-4 w-4" />Add field</Button>
      </div>
      <Tabs value={entity} onValueChange={(v) => setEntity(v as FieldEntity)}>
        <TabsList>{FIELD_ENTITIES.map((e) => <TabsTrigger key={e} value={e} data-testid={`fields-tab-${e}`}>{ENTITY_LABEL[e]}</TabsTrigger>)}</TabsList>
      </Tabs>
      {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : !defs.length ? <p className="text-sm text-muted-foreground">No custom fields for {ENTITY_LABEL[entity].toLowerCase()} yet.</p> : (
        <table className="w-full text-sm" data-testid="field-list">
          <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-2">Field</th><th className="p-2">Key</th><th className="p-2">Type</th><th className="p-2" /><th className="w-20 p-2" /></tr></thead>
          <tbody className="divide-y">
            {defs.map((d) => (
              <tr key={d.id} data-testid={`field-${d.key}`}>
                <td className="p-2">{d.label}{d.labelAr && <span className="ml-2 text-muted-foreground" dir="rtl">{d.labelAr}</span>}</td>
                <td className="p-2 font-mono text-xs">{d.key}</td>
                <td className="p-2">{FIELD_TYPE_LABEL[d.type]}{d.currency ? ` (${d.currency})` : ""}{d.options.length ? `: ${d.options.join(", ")}` : ""}</td>
                <td className="p-2 space-x-1">{d.required && <Badge variant="outline">Required</Badge>}{!d.aiVisible && <Badge variant="outline">Hidden from AI</Badge>}</td>
                <td className="p-2 text-right">
                  <Button variant="ghost" size="icon" aria-label={`Edit ${d.label}`} onClick={() => setDraft({ id: d.id, entity: d.entity, label: d.label, labelAr: d.labelAr ?? "", type: d.type, options: d.options.join("\n"), currency: d.currency ?? "AED", required: d.required, aiVisible: d.aiVisible })}><Pencil className="h-4 w-4" /></Button>
                  <Button variant="ghost" size="icon" aria-label={`Remove ${d.label}`} onClick={async () => (await confirm({ title: `Remove "${d.label}"?`, description: "Values stay on the records.", confirmLabel: "Remove", destructive: true })) && remove.mutate(d.id)}><Trash2 className="h-4 w-4" /></Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {draft && (
        <Dialog open onOpenChange={(o) => !o && setDraft(null)}>
          <DialogContent>
            <DialogHeader><DialogTitle>{draft.id ? "Edit field" : `New field on ${ENTITY_LABEL[draft.entity].toLowerCase()}`}</DialogTitle></DialogHeader>
            <div className="grid gap-3">
              <div className="space-y-1"><Label>Name</Label><Input value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="e.g. Budget (AED)" data-testid="input-field-label" /></div>
              <div className="space-y-1"><Label>Name in Arabic (optional)</Label><Input dir="rtl" value={draft.labelAr} onChange={(e) => setDraft({ ...draft, labelAr: e.target.value })} /></div>
              <div className="space-y-1"><Label>Type</Label>
                <Select value={draft.type} disabled={!!draft.id} onValueChange={(v) => setDraft({ ...draft, type: v as FieldType })}>
                  <SelectTrigger data-testid="select-field-type"><SelectValue /></SelectTrigger>
                  <SelectContent>{FIELD_TYPES.map((t) => <SelectItem key={t} value={t}>{FIELD_TYPE_LABEL[t]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              {draft.type === "money" && <div className="space-y-1"><Label>Currency</Label><Input maxLength={3} value={draft.currency} onChange={(e) => setDraft({ ...draft, currency: e.target.value.toUpperCase() })} data-testid="input-field-currency" /></div>}
              {(draft.type === "select" || draft.type === "multi_select") && <div className="space-y-1"><Label>Options (one per line)</Label><Textarea rows={4} value={draft.options} onChange={(e) => setDraft({ ...draft, options: e.target.value })} data-testid="input-field-options" /></div>}
              <label className="flex items-center gap-2 text-sm"><Switch checked={draft.required} onCheckedChange={(v) => setDraft({ ...draft, required: v })} />Required</label>
              <label className="flex items-center gap-2 text-sm"><Switch checked={draft.aiVisible} onCheckedChange={(v) => setDraft({ ...draft, aiVisible: v })} />The AI may see it (as context in conversations)</label>
            </div>
            <DialogFooter><Button onClick={() => save.mutate(draft)} disabled={!draft.label.trim() || save.isPending} data-testid="button-save-field">Save</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}

/** Edit one record's custom-field values (nothing is shown when the type has no fields). */
export function CustomFieldsEditor({ entity, recordId }: { entity: FieldEntity; recordId: string }) {
  const { toast } = useToast();
  const key = `${API}/values/${entity}/${recordId}`;
  const { data } = useQuery<{ data: { defs: Def[]; values: Record<string, unknown> } }>({ queryKey: [key], enabled: !!recordId });
  const [values, setValues] = useState<Record<string, unknown>>({});
  useEffect(() => { if (data) setValues(data.data.values ?? {}); }, [data]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", key, { values: Object.fromEntries((data?.data.defs ?? []).map((d) => [d.key, values[d.key] ?? null])) })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [key] }); toast({ title: "Saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const defs = data?.data.defs ?? [];
  if (!defs.length) return null;
  const set = (k: string, v: unknown) => setValues({ ...values, [k]: v });
  return (
    <div className="space-y-2 rounded-md border p-3" data-testid={`custom-fields-${entity}`}>
      <div className="text-sm font-semibold">Details</div>
      <div className="grid gap-2 sm:grid-cols-2">
        {defs.map((d) => {
          const v = values[d.key];
          const id = `cf-${d.key}`;
          return (
            <div key={d.key} className="space-y-1">
              <Label htmlFor={id} className="text-xs">{d.label}{d.required ? " *" : ""}{d.currency ? ` (${d.currency})` : ""}</Label>
              {d.type === "select" ? (
                <Select value={v ? String(v) : ""} onValueChange={(x) => set(d.key, x)}>
                  <SelectTrigger className="h-8" data-testid={id}><SelectValue placeholder="—" /></SelectTrigger>
                  <SelectContent>{d.options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}</SelectContent>
                </Select>
              ) : d.type === "multi_select" ? (
                <div className="flex flex-wrap gap-2" data-testid={id}>
                  {d.options.map((o) => {
                    const list = Array.isArray(v) ? (v as string[]) : [];
                    return <label key={o} className="flex items-center gap-1 text-xs"><Checkbox checked={list.includes(o)} onCheckedChange={(c) => set(d.key, c ? [...list, o] : list.filter((x) => x !== o))} />{o}</label>;
                  })}
                </div>
              ) : d.type === "checkbox" ? (
                <Switch checked={v === true} onCheckedChange={(c) => set(d.key, c)} data-testid={id} />
              ) : d.type === "long_text" ? (
                <Textarea id={id} rows={2} value={String(v ?? "")} onChange={(e) => set(d.key, e.target.value)} data-testid={id} />
              ) : (
                <Input id={id} className="h-8" type={d.type === "date" ? "date" : d.type === "number" || d.type === "money" ? "text" : "text"} inputMode={d.type === "number" || d.type === "money" ? "decimal" : undefined}
                  value={v === null || v === undefined ? "" : String(v)} onChange={(e) => set(d.key, e.target.value)} data-testid={id} />
              )}
            </div>
          );
        })}
      </div>
      <Button size="sm" onClick={() => save.mutate()} disabled={save.isPending} data-testid={`button-save-cf-${entity}`}>Save details</Button>
    </div>
  );
}
