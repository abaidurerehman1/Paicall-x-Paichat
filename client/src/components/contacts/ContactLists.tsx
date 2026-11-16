/**
 * CAL-04: lists and segments on the Contacts page — the toolbar (which list is shown, new list / segment, import,
 * export), the segment editor with a live count, and the bulk actions on selected people (add to list, tag).
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, Filter, ListPlus, Loader2, Plus, Tag, Trash2, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { ImportWizard } from "@/components/contacts/ImportWizard";
import { EMPTY_FILTER, type SegmentFilter } from "@shared/segments";
import { useConfirm } from "@/components/ui/confirm";

export type ContactList = { id: string; name: string; kind: "static" | "segment"; count: number; summary: string | null; filter: SegmentFilter | null };
const KEY = "/api/contact-lists";
export const refreshLists = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(contact-lists|global-contacts)/.test(String(q.queryKey[0])) });

export function useLists() {
  return useQuery<{ data: ContactList[] }>({ queryKey: [KEY], staleTime: 0 });
}

/** The list selector and list actions above the people table. */
export function ListsToolbar({ listId, onList }: { listId: string | null; onList: (id: string | null) => void }) {
  const confirm = useConfirm();
  const { toast } = useToast();
  const { data } = useLists();
  const lists = data?.data ?? [];
  const current = lists.find((l) => l.id === listId) ?? null;
  const [editing, setEditing] = useState<{ kind: "static" | "segment"; list: ContactList | null } | null>(null);
  const [importing, setImporting] = useState(false);
  const del = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${KEY}/${id}`)).json(),
    onSuccess: () => { onList(null); refreshLists(); toast({ title: "List deleted (the people stay)" }); },
    onError: (e) => toast({ title: "Not deleted", description: errText(e), variant: "destructive" }),
  });
  const exportList = async () => {
    if (!current) return;
    const blob = await (await apiRequest("GET", `${KEY}/${current.id}/export.csv`)).blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${current.name}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const statics = lists.filter((l) => l.kind === "static");

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="lists-toolbar">
      <Select value={listId ?? "all"} onValueChange={(v) => onList(v === "all" ? null : v)}>
        <SelectTrigger className="w-[260px]" data-testid="select-list"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">All people</SelectItem>
          {lists.map((l) => <SelectItem key={l.id} value={l.id}>{l.kind === "segment" ? "⚲ " : ""}{l.name} ({l.count})</SelectItem>)}
        </SelectContent>
      </Select>
      {current?.kind === "segment" && <span className="text-xs text-muted-foreground" data-testid="segment-summary">{current.summary}</span>}
      <div className="ml-auto flex flex-wrap gap-2">
        {current && <>
          {current.kind === "segment" && <Button size="sm" variant="outline" onClick={() => setEditing({ kind: "segment", list: current })}><Filter className="mr-1 h-4 w-4" />Edit filter</Button>}
          <Button size="sm" variant="outline" onClick={exportList} data-testid="button-export-list"><Download className="mr-1 h-4 w-4" />Export</Button>
          <Button size="sm" variant="ghost" aria-label="Delete list" onClick={async () => { if (await confirm({ title: `Delete the list "${current.name}"?`, description: "The people in it stay.", confirmLabel: "Delete", destructive: true })) del.mutate(current.id); }}><Trash2 className="h-4 w-4" /></Button>
        </>}
        <Button size="sm" variant="outline" onClick={() => setImporting(true)} disabled={!statics.length} title={statics.length ? undefined : "Create a list first"} data-testid="button-import-contacts"><Upload className="mr-1 h-4 w-4" />Import</Button>
        <Button size="sm" variant="outline" onClick={() => setEditing({ kind: "static", list: null })} data-testid="button-new-list"><Plus className="mr-1 h-4 w-4" />List</Button>
        <Button size="sm" onClick={() => setEditing({ kind: "segment", list: null })} data-testid="button-new-segment"><Filter className="mr-1 h-4 w-4" />Segment</Button>
      </div>
      {editing && <ListDialog kind={editing.kind} list={editing.list} onClose={(id) => { setEditing(null); if (id) onList(id); }} />}
      {importing && (
        <ImportWizard
          target={current?.kind === "static" ? { type: "list", id: current.id, name: current.name } : undefined}
          targets={statics.map((l) => ({ type: "list" as const, id: l.id, name: l.name }))}
          onClose={() => { setImporting(false); refreshLists(); }}
        />
      )}
    </div>
  );
}

function ListDialog({ kind, list, onClose }: { kind: "static" | "segment"; list: ContactList | null; onClose: (id?: string) => void }) {
  const { toast } = useToast();
  const [name, setName] = useState(list?.name ?? "");
  const [f, setF] = useState<SegmentFilter>(list?.filter ?? EMPTY_FILTER);
  const [csv, setCsv] = useState<Record<string, string>>({});
  const set = (p: Partial<SegmentFilter>) => setF({ ...f, ...p });
  const listOf = (k: keyof SegmentFilter) => csv[k] ?? ((f[k] as string[]) ?? []).join(", ");
  const setList = (k: keyof SegmentFilter, v: string) => { setCsv({ ...csv, [k]: v }); set({ [k]: v.split(",").map((x) => x.trim()).filter(Boolean) } as Partial<SegmentFilter>); };
  const [preview, setPreview] = useState<{ count: number; sample: Array<{ name: string }>; summary: string } | null>(null);
  useEffect(() => {
    if (kind !== "segment") return;
    const t = setTimeout(() => {
      apiRequest("POST", `${KEY}/preview`, { filter: f }).then((r) => r.json()).then((r) => setPreview(r.data)).catch(() => setPreview(null));
    }, 400);
    return () => clearTimeout(t);
  }, [f, kind]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest(list ? "PATCH" : "POST", list ? `${KEY}/${list.id}` : KEY, { name, kind, ...(kind === "segment" ? { filter: f } : {}) })).json(),
    onSuccess: (r: { data: ContactList }) => { refreshLists(); toast({ title: list ? "Saved" : `${kind === "segment" ? "Segment" : "List"} created` }); onClose(r.data.id); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" data-testid="list-dialog">
        <DialogHeader>
          <DialogTitle>{list ? `Edit ${list.name}` : kind === "segment" ? "New segment" : "New list"}</DialogTitle>
          <DialogDescription>{kind === "segment" ? "A segment is a saved filter: its people update by themselves." : "Add people from the table (select → Add to list) or by importing a file."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          <div className="space-y-1"><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "segment" ? "Interested, not booked, last 30 days" : "Dubai leads"} data-testid="input-list-name" /></div>
          {kind === "segment" && (
            <div className="grid gap-3 sm:grid-cols-2" data-testid="segment-editor">
              <div className="space-y-1"><Label>Last call outcome</Label><Input value={listOf("lastOutcomes")} onChange={(e) => setList("lastOutcomes", e.target.value)} placeholder="interested, callback_requested" data-testid="seg-outcomes" /></div>
              <div className="space-y-1"><Label>Lead stage</Label><Input value={listOf("leadStages")} onChange={(e) => setList("leadStages", e.target.value)} placeholder="hot, follow_up" /></div>
              <div className="space-y-1"><Label>Booked an appointment</Label>
                <Select value={f.booked === null ? "any" : f.booked ? "yes" : "no"} onValueChange={(v) => set({ booked: v === "any" ? null : v === "yes" })}>
                  <SelectTrigger data-testid="seg-booked"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="any">Either</SelectItem><SelectItem value="yes">Booked</SelectItem><SelectItem value="no">Not booked</SelectItem></SelectContent>
                </Select>
              </div>
              <div className="space-y-1"><Label>Active in the last … days</Label><Input type="number" min={1} value={f.activeWithinDays ?? ""} onChange={(e) => set({ activeWithinDays: e.target.value ? Number(e.target.value) : null })} data-testid="seg-active-days" /></div>
              <div className="space-y-1"><Label>Not called in the last … days</Label><Input type="number" min={1} value={f.notCalledWithinDays ?? ""} onChange={(e) => set({ notCalledWithinDays: e.target.value ? Number(e.target.value) : null })} /></div>
              <div className="space-y-1"><Label>Countries (from the phone)</Label><Input value={listOf("countries")} onChange={(e) => setList("countries", e.target.value)} placeholder="AE, SA" /></div>
              <div className="space-y-1"><Label>Has any of these tags</Label><Input value={listOf("tagsAny")} onChange={(e) => setList("tagsAny", e.target.value)} placeholder="vip, investor" /></div>
              <div className="space-y-1"><Label>Doesn't have these tags</Label><Input value={listOf("tagsNone")} onChange={(e) => setList("tagsNone", e.target.value)} placeholder="customer" /></div>
              <div className="space-y-1"><Label>Source</Label><Input value={listOf("sources")} onChange={(e) => setList("sources", e.target.value)} placeholder="crm, chat, form" /></div>
              <div className="space-y-1"><Label>Custom field equals (key = value)</Label>
                <Input value={csv.cf ?? f.customFields.map((c) => `${c.key}=${c.value ?? ""}`).join(", ")} placeholder="city=Dubai"
                  onChange={(e) => { setCsv({ ...csv, cf: e.target.value }); set({ customFields: e.target.value.split(",").map((x) => x.trim()).filter((x) => x.includes("=")).map((x) => ({ key: x.split("=")[0].trim(), op: "equals" as const, value: x.split("=").slice(1).join("=").trim() })) }); }} />
              </div>
              <label className="flex items-center gap-2 sm:col-span-2"><Switch checked={f.hasPhone} onCheckedChange={(v) => set({ hasPhone: v })} />Only people with a phone number</label>
              <div className="rounded-md bg-muted/40 p-2 sm:col-span-2" data-testid="segment-preview">
                {preview ? <><span className="font-medium">{preview.count} people match now</span>{preview.sample.length > 0 && <span className="text-muted-foreground"> — {preview.sample.map((s) => s.name).join(", ")}{preview.count > preview.sample.length ? "…" : ""}</span>}</> : <Loader2 className="h-4 w-4 animate-spin" />}
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose()}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={!name.trim() || save.isPending} data-testid="button-save-list">Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Bulk actions for the selected people: add to a list, tag / untag. */
export function BulkActions({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const { toast } = useToast();
  const { data } = useLists();
  const statics = (data?.data ?? []).filter((l) => l.kind === "static");
  const [tag, setTag] = useState("");
  const add = useMutation({
    mutationFn: async (listId: string) => (await apiRequest("POST", `${KEY}/${listId}/members`, { contactIds: ids })).json(),
    onSuccess: (r: { data: { added: number } }) => { refreshLists(); toast({ title: `${r.data.added} added to the list` }); onDone(); },
    onError: (e) => toast({ title: "Not added", description: errText(e), variant: "destructive" }),
  });
  const tagIt = useMutation({
    mutationFn: async (remove: boolean) => (await apiRequest("POST", `${KEY}/bulk-tag`, { contactIds: ids, tag, remove })).json(),
    onSuccess: (r: { data: { changed: number } }) => { refreshLists(); toast({ title: `${r.data.changed} people updated` }); setTag(""); onDone(); },
    onError: (e) => toast({ title: "Not tagged", description: errText(e), variant: "destructive" }),
  });
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-2 text-sm" data-testid="bulk-actions">
      <Badge>{ids.length} selected</Badge>
      <Select onValueChange={(v) => add.mutate(v)}>
        <SelectTrigger className="h-8 w-[200px]" data-testid="select-add-to-list"><ListPlus className="mr-1 h-4 w-4" /><SelectValue placeholder="Add to list" /></SelectTrigger>
        <SelectContent>{statics.map((l) => <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>)}</SelectContent>
      </Select>
      <Input className="h-8 w-36" value={tag} onChange={(e) => setTag(e.target.value)} placeholder="tag" data-testid="input-bulk-tag" />
      <Button size="sm" variant="outline" disabled={!tag.trim()} onClick={() => tagIt.mutate(false)} data-testid="button-bulk-tag"><Tag className="mr-1 h-4 w-4" />Tag</Button>
      <Button size="sm" variant="ghost" disabled={!tag.trim()} onClick={() => tagIt.mutate(true)}>Remove tag</Button>
    </div>
  );
}
