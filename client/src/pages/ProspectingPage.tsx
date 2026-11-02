/**
 * PRO-01: Prospecting. The sources this workspace may use (only those the policy allows),
 * prospect records with the source and capture date of every value, and the opt-out list.
 * Search briefs and the review screen come with PRO-02.
 */
import { useRef, useState } from "react";
import { useSearch, useLocation } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Binoculars, ExternalLink, Loader2, Plus, Search, ShieldCheck, Trash2, Upload, UserX } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText, uploadCsv } from "@/components/calling/api";

type Source = {
  key: string; name: string; category: string; accessMethod: string | null; conditions: string | null; industries: string[]; regions: string[];
  fieldRetention: Record<string, number | null>; ratePerMinute: number | null; ratePerDay: number | null; personalData: boolean; termsUrl: string | null;
};
type ProspectRow = { id: string; kind: string; displayName: string; sourceName: string; sourceUrl: string | null; capturedAt: string; dataPoints: number };
type DataPoint = { id: string; field: string; value: string; sourceName: string; sourceUrl: string | null; capturedAt: string; expiresAt: string | null };
type ProspectDetail = ProspectRow & { sourceRecordId: string | null; dataPoints: DataPoint[] };
type Suppression = { id: string; kind: string; hint: string; source: string; reason: string | null; createdAt: string };

export const CATEGORY_LABEL: Record<string, string> = {
  official_api: "Official API", data_partner: "Data partner", licensed_feed: "Licensed feed", public_registry: "Public registry",
  user_export: "Your own data", web_research: "Web research", marketplace: "Marketplace / social network",
};

/** "Kept", "Kept 30 days", "Not stored" per field, for the source card. */
export function retentionSummary(r: Record<string, number | null>): string {
  const def = r["*"];
  const parts = Object.entries(r).filter(([k]) => k !== "*").map(([k, d]) => `${k}: ${d === null ? "kept" : d === 0 ? "not stored" : `${d} days`}`);
  const head = def === null || def === undefined ? "Data kept" : def === 0 ? "Data not stored" : `Data kept ${def} day${def === 1 ? "" : "s"}`;
  return parts.length ? `${head} (except ${parts.join(", ")})` : head;
}

const when = (d: string) => new Date(d).toLocaleString();

function SourcesTab() {
  const { data, isLoading } = useQuery<{ data: Source[] }>({ queryKey: ["/api/prospecting/sources"], staleTime: 0 });
  if (isLoading) return <div className="py-10 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Only sources approved under your platform's prospecting policy are listed. Scraping LinkedIn, property portals, search engines and social networks is not allowed.</p>
      {(data?.data ?? []).map((s) => (
        <Card key={s.key} className="p-4 space-y-2" data-testid={`card-source-${s.key}`}>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">{s.name}</h3>
            <Badge variant="secondary">{CATEGORY_LABEL[s.category] ?? s.category}</Badge>
            {s.regions.length > 0 && <Badge variant="outline">{s.regions.join(", ")}</Badge>}
            {s.personalData && <Badge variant="outline">May include personal data</Badge>}
          </div>
          {s.accessMethod && <p className="text-sm">{s.accessMethod}</p>}
          {s.conditions && <p className="text-sm text-muted-foreground">{s.conditions}</p>}
          <div className="text-xs text-muted-foreground flex flex-wrap gap-x-4 gap-y-1">
            <span>{retentionSummary(s.fieldRetention)}</span>
            {(s.ratePerMinute || s.ratePerDay) && <span>Limits: {[s.ratePerMinute && `${s.ratePerMinute}/min`, s.ratePerDay && `${s.ratePerDay.toLocaleString()}/day`].filter(Boolean).join(", ")}</span>}
            {s.termsUrl && <a className="inline-flex items-center gap-1 underline" href={s.termsUrl} target="_blank" rel="noreferrer">Terms <ExternalLink className="h-3 w-3" /></a>}
          </div>
        </Card>
      ))}
    </div>
  );
}

function ProspectsTab() {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const url = `/api/prospecting/prospects?page=${page}`;
  const { data, isLoading } = useQuery<{ data: ProspectRow[]; total: number; pageSize: number }>({ queryKey: [url], staleTime: 0 });
  const { data: detail } = useQuery<{ data: ProspectDetail }>({ queryKey: [`/api/prospecting/prospects/${openId}`], enabled: !!openId, staleTime: 0 });
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/prospecting/prospects") });

  const importFile = useMutation({
    mutationFn: (file: File) => uploadCsv<{ data: { added: number; suppressed: number; skipped: number; errors: string[] } }>("/api/prospecting/prospects/import", file),
    onSuccess: ({ data: r }) => {
      refresh();
      toast({
        title: `${r.added} prospect${r.added === 1 ? "" : "s"} added`,
        description: [r.suppressed && `${r.suppressed} opted out and not added`, r.skipped && `${r.skipped} skipped`, ...r.errors.slice(0, 2)].filter(Boolean).join(". ") || undefined,
      });
    },
    onError: (e) => toast({ title: "Import failed", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `/api/prospecting/prospects/${id}`)).json(),
    onSuccess: () => { refresh(); setOpenId(null); toast({ title: "Prospect deleted" }); },
    onError: (e) => toast({ title: "Not deleted", description: errText(e), variant: "destructive" }),
  });

  const rows = data?.data ?? [];
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Prospects</h2>
          <p className="text-sm text-muted-foreground">Every value records where it came from and when. Opted-out people and companies can't be added.</p>
        </div>
        <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" data-testid="input-prospect-file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile.mutate(f); e.target.value = ""; }} />
        <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={importFile.isPending} data-testid="button-prospect-import">
          {importFile.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}Import your own list
        </Button>
      </div>
      {isLoading ? (
        <div className="py-10 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : rows.length === 0 ? (
        <EmptyState icon={Binoculars} title="No prospects yet" description="Import a list you already hold (CSV with name, company, email, phone, website…). Connectors to approved sources follow." />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow><TableHead>Name</TableHead><TableHead>Source</TableHead><TableHead>Captured</TableHead><TableHead>Values</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((p) => (
                <TableRow key={p.id} className="cursor-pointer" onClick={() => setOpenId(p.id)} data-testid={`row-prospect-${p.id}`}>
                  <TableCell className="font-medium">{p.displayName}</TableCell>
                  <TableCell className="text-sm">{p.sourceName}{p.sourceUrl && <div className="text-xs text-muted-foreground truncate max-w-[260px]">{p.sourceUrl}</div>}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap">{when(p.capturedAt)}</TableCell>
                  <TableCell className="text-sm">{p.dataPoints}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {pages > 1 && (
        <div className="flex justify-end items-center gap-2 text-sm">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>{page} / {pages}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}

      <Dialog open={!!openId} onOpenChange={(o) => !o && setOpenId(null)}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>{detail?.data.displayName ?? "Prospect"}</DialogTitle>
            <DialogDescription>{detail ? `From ${detail.data.sourceName} · captured ${when(detail.data.capturedAt)}` : ""}</DialogDescription>
          </DialogHeader>
          <div className="overflow-x-auto max-h-[55vh]">
            <Table>
              <TableHeader>
                <TableRow><TableHead>Field</TableHead><TableHead>Value</TableHead><TableHead>Source</TableHead><TableHead>Captured</TableHead><TableHead>Kept until</TableHead></TableRow>
              </TableHeader>
              <TableBody>
                {(detail?.data.dataPoints ?? []).map((d) => (
                  <TableRow key={d.id} data-testid={`row-datapoint-${d.field}`}>
                    <TableCell className="text-sm">{d.field}</TableCell>
                    <TableCell className="text-sm break-all">{d.value}</TableCell>
                    <TableCell className="text-sm">{d.sourceName}{d.sourceUrl && <div className="text-xs text-muted-foreground break-all">{d.sourceUrl}</div>}</TableCell>
                    <TableCell className="text-sm whitespace-nowrap">{when(d.capturedAt)}</TableCell>
                    <TableCell className="text-sm whitespace-nowrap">{d.expiresAt ? when(d.expiresAt) : "Kept"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => openId && confirm("Delete this prospect and all its data?") && remove.mutate(openId)} data-testid="button-prospect-delete">
              <Trash2 className="h-4 w-4 mr-2" />Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

const SUPPRESSION_SOURCE: Record<string, string> = { manual: "Added by hand", import: "Imported", public_request: "Opt-out page", reply: "Reply", admin: "Platform admin" };

export function OptOutsPanel({ baseUrl = "/api/prospecting", title = "Opt-outs", description }: { baseUrl?: string; title?: string; description?: string }) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ email: "", phone: "", website: "", linkedin: "", reason: "" });
  const url = `${baseUrl}/suppressions${search.trim() ? `?search=${encodeURIComponent(search.trim())}` : ""}`;
  const { data, isLoading } = useQuery<{ data: Suppression[]; total: number }>({ queryKey: [url], staleTime: 0 });
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(`${baseUrl}/suppressions`) });
  const summary = (r: { added: number; alreadySuppressed: number; invalid: number; prospectsRemoved: number }) =>
    [r.alreadySuppressed && `${r.alreadySuppressed} already opted out`, r.invalid && `${r.invalid} unreadable`, r.prospectsRemoved && `${r.prospectsRemoved} prospect record${r.prospectsRemoved === 1 ? "" : "s"} deleted`].filter(Boolean).join(", ") || undefined;

  const add = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${baseUrl}/suppressions`, form)).json(),
    onSuccess: ({ data: r }) => {
      refresh();
      setAdding(false);
      setForm({ email: "", phone: "", website: "", linkedin: "", reason: "" });
      toast({ title: "Opted out of prospecting", description: summary(r) });
    },
    onError: (e) => toast({ title: "Not added", description: errText(e), variant: "destructive" }),
  });
  const importFile = useMutation({
    mutationFn: (file: File) => uploadCsv<{ data: any }>(`${baseUrl}/suppressions/import`, file),
    onSuccess: ({ data: r }) => { refresh(); toast({ title: `${r.added} opt-out${r.added === 1 ? "" : "s"} added`, description: summary(r) }); },
    onError: (e) => toast({ title: "Import failed", description: errText(e), variant: "destructive" }),
  });

  return (
    <Card className="p-4 space-y-4" data-testid="panel-opt-outs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{title}</h2>
          <p className="text-sm text-muted-foreground">
            {description ?? "People and companies who must never be prospected. Opt-outs are permanent; only a fingerprint of each value is kept, and existing prospect data about them is deleted."}
          </p>
        </div>
        <div className="flex gap-2">
          <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" data-testid="input-optout-file"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile.mutate(f); e.target.value = ""; }} />
          <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={importFile.isPending}><Upload className="h-4 w-4 mr-2" />Import</Button>
          <Button onClick={() => setAdding(true)} data-testid="button-optout-add"><Plus className="h-4 w-4 mr-2" />Add opt-out</Button>
        </div>
      </div>
      <div className="relative max-w-sm">
        <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <Input className="pl-9" placeholder="Check an email, phone, website or LinkedIn URL" value={search} onChange={(e) => setSearch(e.target.value)} data-testid="input-optout-search" />
      </div>
      {isLoading ? (
        <div className="py-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : (data?.data ?? []).length === 0 ? (
        <EmptyState icon={UserX} title={search ? "Not on the opt-out list" : "No opt-outs yet"} description="Opt-outs from the public opt-out page apply to every workspace and show in the platform list." />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Opted out</TableHead><TableHead>Type</TableHead><TableHead>How</TableHead><TableHead>Reason</TableHead><TableHead>Date</TableHead></TableRow></TableHeader>
            <TableBody>
              {(data?.data ?? []).map((s) => (
                <TableRow key={s.id} data-testid={`row-optout-${s.id}`}>
                  <TableCell className="font-mono text-sm">{s.hint}</TableCell>
                  <TableCell className="text-sm">{s.kind}</TableCell>
                  <TableCell><Badge variant="secondary">{SUPPRESSION_SOURCE[s.source] ?? s.source}</Badge></TableCell>
                  <TableCell className="text-sm">{s.reason ?? "—"}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap">{when(s.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {data && data.total > 0 && <div className="text-sm text-muted-foreground" data-testid="text-optout-total">{data.total.toLocaleString()} opt-out{data.total === 1 ? "" : "s"}</div>}

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add an opt-out</DialogTitle>
            <DialogDescription>Permanent: they will never be prospected again. Fill in what you have.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {([["email", "Email"], ["phone", "Phone"], ["website", "Company website"], ["linkedin", "LinkedIn URL"], ["reason", "Reason"]] as const).map(([k, label]) => (
              <div key={k} className="space-y-1">
                <Label htmlFor={`oo-${k}`}>{label}</Label>
                <Input id={`oo-${k}`} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} data-testid={`input-optout-${k}`} />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAdding(false)}>Cancel</Button>
            <Button onClick={() => add.mutate()} disabled={add.isPending || !(form.email || form.phone || form.website || form.linkedin)} data-testid="button-optout-save">Opt out</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

const TABS = ["sources", "prospects", "opt-outs"] as const;

export default function ProspectingPage() {
  const search = useSearch();
  const [, setLocation] = useLocation();
  const requested = new URLSearchParams(search).get("tab");
  const tab = TABS.includes(requested as any) ? requested! : "sources";
  return (
    <div className="space-y-6">
      <PageHeader title="Prospecting" description="Find new leads only from approved sources, with a record of where every detail came from." icon={Binoculars} />
      <Tabs value={tab} onValueChange={(v) => setLocation(`/app/prospecting?tab=${v}`)}>
        <TabsList>
          <TabsTrigger value="sources" data-testid="tab-sources"><ShieldCheck className="h-4 w-4 mr-2" />Approved sources</TabsTrigger>
          <TabsTrigger value="prospects" data-testid="tab-prospects">Prospects</TabsTrigger>
          <TabsTrigger value="opt-outs" data-testid="tab-opt-outs">Opt-outs</TabsTrigger>
        </TabsList>
        <TabsContent value="sources" className="mt-4"><SourcesTab /></TabsContent>
        <TabsContent value="prospects" className="mt-4"><ProspectsTab /></TabsContent>
        <TabsContent value="opt-outs" className="mt-4"><OptOutsPanel /></TabsContent>
      </Tabs>
    </div>
  );
}
