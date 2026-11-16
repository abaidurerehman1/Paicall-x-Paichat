/**
 * AGT-04: /app/knowledge — one library for every AI employee, chatbot and voice agent: uploads (PDF, Word, text,
 * images), web pages (re-crawled daily / weekly), text, FAQ, products & prices, opening hours, policies. Saving an
 * entry re-indexes it at once; each item shows where it is used.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BookOpen, Clock, FileText, Globe, Loader2, Pencil, Plus, RefreshCw, Trash2, Upload, XCircle, CheckCircle2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { authFetch, getApiBase } from "@/chat/lib/api";
import { KNOWLEDGE_KIND_LABEL, WEEKDAYS, type KnowledgeKind } from "@shared/knowledge";
import { useConfirm } from "@/components/ui/confirm";

type Item = {
  id: string; name: string; fileType: string; kind: KnowledgeKind; status: string; sourceUrl: string | null; refresh: string; refreshedAt: string | null;
  structured: any; migratedFromVoice: boolean; chunks: number; updatedAt: string;
  usedBy: { employees: Array<{ id: string; name: string }>; chatbots: Array<{ id: string; name: string }>; agents: Array<{ id: string; name: string }> };
};
type EditKind = Exclude<KnowledgeKind, "document">;

const KEY = "/api/knowledge-library";
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(knowledge-library|chat-platform\/knowledge|ai-employees)/.test(String(q.queryKey[0])) });
const STATUS: Record<string, { icon: typeof Clock; label: string; cls: string }> = {
  ready: { icon: CheckCircle2, label: "Ready", cls: "text-emerald-600" },
  failed: { icon: XCircle, label: "Failed", cls: "text-destructive" },
  error: { icon: XCircle, label: "Failed", cls: "text-destructive" },
};

export default function KnowledgeLibraryPage() {
  const confirm = useConfirm();
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: Item[] }>({ queryKey: [KEY], staleTime: 0, refetchInterval: (q) => (q.state.data?.data.some((i) => !["ready", "failed", "error"].includes(i.status)) ? 4000 : 30_000) });
  const [editing, setEditing] = useState<{ kind: EditKind; item: Item | null } | null>(null);
  const [uploading, setUploading] = useState(false);
  const items = data?.data ?? [];

  const act = useMutation({
    mutationFn: async (v: { id: string; op: "reindex" | "delete" }) =>
      (await apiRequest(v.op === "delete" ? "DELETE" : "POST", v.op === "delete" ? `${KEY}/${v.id}` : `${KEY}/${v.id}/reindex`)).json(),
    onSuccess: (_r, v) => { refresh(); toast({ title: v.op === "delete" ? "Removed everywhere" : "Indexed again" }); },
    onError: (e) => { refresh(); toast({ title: "Not done", description: errText(e), variant: "destructive" }); },
  });

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await authFetch(`${getApiBase()}/api/chat-platform/knowledge/upload`, { method: "POST", body: fd });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Upload failed");
      refresh();
      toast({ title: `${file.name} added`, description: "Available to every agent it's given to." });
    } catch (e) {
      toast({ title: "Upload failed", description: errText(e), variant: "destructive" });
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="knowledge-library">
      <PageHeader
        title="Knowledge library"
        description="Upload once, use everywhere: documents, web pages, FAQs, products and prices, opening hours and policies answer on calls, website chat, WhatsApp, SMS and email."
        icon={BookOpen}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" asChild disabled={uploading}>
              <label className="cursor-pointer" data-testid="button-upload-knowledge">
                {uploading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}Upload file
                <input type="file" className="hidden" accept=".pdf,.docx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp" data-testid="input-knowledge-file"
                  onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
              </label>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button data-testid="button-add-knowledge"><Plus className="mr-2 h-4 w-4" />Add</Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {(["website", "faq", "catalog", "hours", "policy", "text"] as EditKind[]).map((k) => (
                  <DropdownMenuItem key={k} onClick={() => setEditing({ kind: k, item: null })} data-testid={`add-${k}`}>{KNOWLEDGE_KIND_LABEL[k]}</DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        }
      />
      {isLoading ? <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /> : !items.length ? (
        <EmptyState icon={BookOpen} title="The library is empty" description="Upload a brochure or price list, or add your FAQ and opening hours. Then give it to an AI employee." />
      ) : (
        <div className="grid gap-2" data-testid="list-knowledge">
          {items.map((i) => {
            const s = STATUS[i.status] ?? { icon: Loader2, label: "Indexing…", cls: "text-muted-foreground animate-spin" };
            const used = [...i.usedBy.employees.map((x) => x.name), ...i.usedBy.chatbots.map((x) => x.name), ...i.usedBy.agents.map((x) => x.name)];
            return (
              <Card key={i.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center" data-testid={`knowledge-${i.id}`}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {i.kind === "website" ? <Globe className="h-4 w-4 text-muted-foreground" /> : <FileText className="h-4 w-4 text-muted-foreground" />}
                    <span className="truncate font-medium">{i.name}</span>
                    <Badge variant="outline">{KNOWLEDGE_KIND_LABEL[i.kind] ?? i.kind}</Badge>
                    <span className={`inline-flex items-center gap-1 text-xs ${s.cls.includes("animate") ? "text-muted-foreground" : s.cls}`} data-testid="knowledge-status">
                      <s.icon className={`h-3.5 w-3.5 ${s.cls}`} />{s.label}
                    </span>
                    {i.migratedFromVoice && <Badge variant="secondary">From the voice library</Badge>}
                    {i.kind === "website" && i.refresh !== "off" && <span className="text-xs text-muted-foreground">re-read {i.refresh}</span>}
                  </div>
                  <div className="mt-1 truncate text-xs text-muted-foreground" data-testid="knowledge-used-by">
                    {used.length ? `Used by ${used.slice(0, 4).join(", ")}${used.length > 4 ? ` +${used.length - 4}` : ""}` : "Not given to any agent yet"} · {i.chunks} passages · updated {new Date(i.updatedAt).toLocaleString()}
                  </div>
                </div>
                <div className="flex shrink-0 gap-1">
                  {i.kind !== "document" && <Button size="sm" variant="ghost" onClick={() => setEditing({ kind: i.kind as EditKind, item: i })} data-testid="button-edit-knowledge"><Pencil className="mr-1 h-4 w-4" />Edit</Button>}
                  <Button size="sm" variant="ghost" onClick={() => act.mutate({ id: i.id, op: "reindex" })} disabled={act.isPending} aria-label="Index again"><RefreshCw className="h-4 w-4" /></Button>
                  <Button size="sm" variant="ghost" aria-label="Delete" onClick={async () => { if (await confirm({ title: `Remove "${i.name}"?`, description: "It is removed from every agent and chatbot.", confirmLabel: "Remove", destructive: true })) act.mutate({ id: i.id, op: "delete" }); }}><Trash2 className="h-4 w-4" /></Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      {editing && <EntryDialog kind={editing.kind} item={editing.item} onClose={() => setEditing(null)} />}
    </div>
  );
}

function EntryDialog({ kind, item, onClose }: { kind: EditKind; item: Item | null; onClose: () => void }) {
  const { toast } = useToast();
  const s = item?.structured ?? {};
  const [name, setName] = useState(item?.name ?? "");
  const [text, setText] = useState<string>(s.text ?? "");
  const [url, setUrl] = useState<string>(s.url ?? item?.sourceUrl ?? "");
  const [refreshRate, setRefreshRate] = useState<string>(s.refresh ?? item?.refresh ?? "off");
  const [faq, setFaq] = useState<Array<{ question: string; answer: string }>>(s.items && kind === "faq" ? s.items : [{ question: "", answer: "" }]);
  const [catalog, setCatalog] = useState<Array<{ name: string; description: string; price: string; currency: string; unit: string }>>(
    kind === "catalog" && s.items ? s.items.map((x: any) => ({ name: x.name, description: x.description ?? "", price: x.price == null ? "" : String(x.price), currency: x.currency ?? "", unit: x.unit ?? "" }))
      : [{ name: "", description: "", price: "", currency: "", unit: "" }]);
  const [hours, setHours] = useState<Array<{ day: string; closed: boolean; open: string; close: string }>>(
    WEEKDAYS.map((day) => {
      const d = s.hours?.days?.find((x: any) => x.day === day);
      return { day, closed: d ? d.closed : day === "Sunday", open: d?.open ?? "09:00", close: d?.close ?? "18:00" };
    }));
  const [note, setNote] = useState<string>(s.hours?.note ?? "");

  const structured = () => {
    switch (kind) {
      case "text": case "policy": return { text };
      case "website": return { url, refresh: refreshRate };
      case "faq": return { items: faq.filter((x) => x.question.trim() || x.answer.trim()) };
      case "catalog": return { items: catalog.filter((x) => x.name.trim()).map((x) => ({ ...x, price: x.price.trim() === "" ? null : x.price })) };
      case "hours": return { days: hours, note: note || null };
    }
  };
  const save = useMutation({
    mutationFn: async () => (await apiRequest(item ? "PATCH" : "POST", item ? `${KEY}/${item.id}` : KEY, { kind, name, structured: structured() })).json(),
    onSuccess: () => { refresh(); toast({ title: "Saved and indexed", description: "Agents answer with it from now on." }); onClose(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto" data-testid="knowledge-dialog">
        <DialogHeader>
          <DialogTitle>{item ? `Edit ${item.name}` : `Add: ${KNOWLEDGE_KIND_LABEL[kind]}`}</DialogTitle>
          <DialogDescription>{kind === "catalog" ? "Prices here are what every agent quotes; a change is used in answers right after saving." : "Saved entries are indexed at once."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm">
          {kind !== "website" && <div className="space-y-1"><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={KNOWLEDGE_KIND_LABEL[kind]} data-testid="input-knowledge-name" /></div>}
          {(kind === "text" || kind === "policy") && <Textarea rows={12} value={text} onChange={(e) => setText(e.target.value)} data-testid="input-knowledge-text" />}
          {kind === "website" && (
            <div className="grid gap-2 sm:grid-cols-[1fr_160px]">
              <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://yourcompany.com/prices" data-testid="input-knowledge-url" />
              <Select value={refreshRate} onValueChange={setRefreshRate}>
                <SelectTrigger data-testid="select-knowledge-refresh"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="off">Read once</SelectItem><SelectItem value="daily">Re-read daily</SelectItem><SelectItem value="weekly">Re-read weekly</SelectItem></SelectContent>
              </Select>
            </div>
          )}
          {kind === "faq" && (
            <div className="space-y-2" data-testid="faq-editor">
              {faq.map((x, i) => (
                <div key={i} className="space-y-1 rounded-md border p-2">
                  <Input value={x.question} onChange={(e) => setFaq(faq.map((y, j) => (j === i ? { ...y, question: e.target.value } : y)))} placeholder="Question" data-testid={`faq-q-${i}`} />
                  <Textarea rows={2} value={x.answer} onChange={(e) => setFaq(faq.map((y, j) => (j === i ? { ...y, answer: e.target.value } : y)))} placeholder="Answer" data-testid={`faq-a-${i}`} />
                  {faq.length > 1 && <Button size="sm" variant="ghost" onClick={() => setFaq(faq.filter((_, j) => j !== i))}>Remove</Button>}
                </div>
              ))}
              <Button size="sm" variant="outline" onClick={() => setFaq([...faq, { question: "", answer: "" }])}><Plus className="mr-1 h-4 w-4" />Question</Button>
            </div>
          )}
          {kind === "catalog" && (
            <div className="space-y-2" data-testid="catalog-editor">
              {catalog.map((x, i) => (
                <div key={i} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[2fr_1fr_80px_90px_auto]">
                  <Input value={x.name} onChange={(e) => setCatalog(catalog.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} placeholder="Product or service" data-testid={`catalog-name-${i}`} />
                  <Input value={x.price} onChange={(e) => setCatalog(catalog.map((y, j) => (j === i ? { ...y, price: e.target.value } : y)))} placeholder="Price" inputMode="decimal" data-testid={`catalog-price-${i}`} />
                  <Input value={x.currency} onChange={(e) => setCatalog(catalog.map((y, j) => (j === i ? { ...y, currency: e.target.value.toUpperCase() } : y)))} placeholder="AED" maxLength={3} />
                  <Input value={x.unit} onChange={(e) => setCatalog(catalog.map((y, j) => (j === i ? { ...y, unit: e.target.value } : y)))} placeholder="per…" />
                  <Button size="icon" variant="ghost" aria-label="Remove" disabled={catalog.length === 1} onClick={() => setCatalog(catalog.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
                  <Textarea rows={1} className="sm:col-span-5" value={x.description} onChange={(e) => setCatalog(catalog.map((y, j) => (j === i ? { ...y, description: e.target.value } : y)))} placeholder="Description (optional)" />
                </div>
              ))}
              <Button size="sm" variant="outline" onClick={() => setCatalog([...catalog, { name: "", description: "", price: "", currency: catalog[0]?.currency ?? "", unit: "" }])}><Plus className="mr-1 h-4 w-4" />Item</Button>
            </div>
          )}
          {kind === "hours" && (
            <div className="space-y-2" data-testid="hours-editor">
              {hours.map((d, i) => (
                <div key={d.day} className="flex flex-wrap items-center gap-2">
                  <span className="w-24">{d.day}</span>
                  <label className="flex items-center gap-1 text-xs"><Switch checked={!d.closed} onCheckedChange={(v) => setHours(hours.map((y, j) => (j === i ? { ...y, closed: !v } : y)))} />Open</label>
                  {!d.closed && <>
                    <Input type="time" className="w-28" value={d.open} onChange={(e) => setHours(hours.map((y, j) => (j === i ? { ...y, open: e.target.value } : y)))} />
                    <span>–</span>
                    <Input type="time" className="w-28" value={d.close} onChange={(e) => setHours(hours.map((y, j) => (j === i ? { ...y, close: e.target.value } : y)))} />
                  </>}
                </div>
              ))}
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note, e.g. closed on public holidays" />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-knowledge">{save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
