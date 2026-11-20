/**
 * PRO-01 / PRO-02 / PRO-03 / PRO-04: Prospecting.
 *   Searches   briefs in plain words → criteria → prospects found (each search has its own page with the review,
 *              the draft campaign and its usage)
 *   Prospects  every prospect (the review screen), and import of the workspace's own list (CSV / Excel)
 *   Sources    the sources this workspace may use (only those the policy allows), with their conditions
 *   Opt-outs   people and companies never to be prospected
 *   Usage      calls and credits per source and month
 */
import { useRef, useState } from "react";
import { Link, useSearch, useLocation } from "wouter";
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
import { useConfirm } from "@/components/ui/confirm";
import { ProspectReview, refreshProspects } from "@/components/prospecting/ProspectReview";
import { EXAMPLE_BRIEF, NewSearchDialog } from "@/components/prospecting/NewSearch";
import { SEARCH_STATUS } from "./ProspectSearchPage";
import { ReplyPolicyCard, ResearchPanel } from "@/components/prospecting/ResearchPanel";

type Source = {
  key: string; name: string; category: string; accessMethod: string | null; conditions: string | null; industries: string[]; regions: string[];
  fieldRetention: Record<string, number | null>; ratePerMinute: number | null; ratePerDay: number | null; personalData: boolean; termsUrl: string | null;
};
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
  const importFile = useMutation({
    mutationFn: (file: File) => uploadCsv<{ data: { added: number; merged: number; suppressed: number; skipped: number; errors: string[] } }>("/api/prospecting/prospects/import", file),
    onSuccess: ({ data: r }) => {
      refreshProspects();
      toast({
        title: `${r.added} prospect${r.added === 1 ? "" : "s"} added`,
        description: [r.merged && `${r.merged} matched existing prospects (merged)`, r.suppressed && `${r.suppressed} opted out and not added`, r.skipped && `${r.skipped} skipped`, ...r.errors.slice(0, 2)].filter(Boolean).join(". ") || undefined,
      });
    },
    onError: (e) => toast({ title: "Import failed", description: errText(e), variant: "destructive" }),
  });
  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">All prospects</h2>
          <p className="text-sm text-muted-foreground">Kept apart from your customers until they are contacted. Every value records where it came from and when; duplicates are merged; nobody is contacted before you approve them.</p>
        </div>
        <input ref={fileRef} type="file" accept=".csv,.xlsx,text/csv" className="hidden" data-testid="input-prospect-file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile.mutate(f); e.target.value = ""; }} />
        <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={importFile.isPending} data-testid="button-prospect-import">
          {importFile.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}Import your own list
        </Button>
      </div>
      <ProspectReview />
    </Card>
  );
}

type SearchRow = { id: string; name: string; description: string; status: string; total: number; counts: Record<string, number>; createdAt: string; error: string | null };

function SearchesTab() {
  const confirm = useConfirm();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const { data, isLoading } = useQuery<{ data: SearchRow[] }>({
    queryKey: ["/api/prospecting/searches"], staleTime: 0,
    refetchInterval: (q) => ((q.state.data as any)?.data?.some((s: SearchRow) => ["queued", "running"].includes(s.status)) ? 3000 : false),
  });
  const rows = data?.data ?? [];
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `/api/prospecting/searches/${id}`)).json(),
    onSuccess: () => { refreshProspects(); toast({ title: "Search deleted" }); },
    onError: (e) => toast({ title: "Not deleted", description: errText(e), variant: "destructive" }),
  });
  const askRemove = async (s: SearchRow) => {
    const ok = await confirm({ title: `Delete the search "${s.name}"?`, description: "Its prospects stay in All prospects.", confirmLabel: "Delete", destructive: true });
    if (ok) remove.mutate(s.id);
  };
  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Searches</h2>
          <p className="text-sm text-muted-foreground">Describe who you want to find in your own words; the AI turns it into criteria and a draft campaign you check before anything happens.</p>
        </div>
        <Button onClick={() => setOpen(true)} data-testid="button-new-search"><Plus className="h-4 w-4 mr-2" />New search</Button>
      </div>
      {isLoading ? (
        <div className="py-10 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : rows.length === 0 ? (
        <EmptyState icon={Search} title="No searches yet" description={`Try: "${EXAMPLE_BRIEF}"`} />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Search</TableHead><TableHead>Status</TableHead><TableHead>Prospects</TableHead><TableHead>Approved</TableHead><TableHead>Contacted</TableHead><TableHead>Created</TableHead><TableHead className="w-10"><span className="sr-only">Delete</span></TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.id} data-testid={`row-search-${s.id}`}>
                  <TableCell><Link href={`/app/prospecting/searches/${s.id}`} className="font-medium underline">{s.name}</Link><div className="text-xs text-muted-foreground">{s.description}</div></TableCell>
                  <TableCell><Badge variant={SEARCH_STATUS[s.status]?.variant ?? "outline"}>{SEARCH_STATUS[s.status]?.label ?? s.status}</Badge>{s.error && <div className="text-xs text-destructive max-w-[240px]">{s.error}</div>}</TableCell>
                  <TableCell>{s.total}</TableCell>
                  <TableCell>{s.counts.approved ?? 0}</TableCell>
                  <TableCell>{["contacted", "replied", "interested", "meeting_booked", "won", "lost"].reduce((a, k) => a + (s.counts[k] ?? 0), 0)}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap">{when(s.createdAt)}</TableCell>
                  <TableCell>
                    <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-destructive" aria-label={`Delete ${s.name}`} title="Delete search"
                      disabled={remove.isPending} onClick={() => askRemove(s)} data-testid={`button-delete-search-${s.id}`}><Trash2 className="h-4 w-4" /></Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <NewSearchDialog open={open} onClose={() => setOpen(false)} />
    </Card>
  );
}

type UsageRow = { month: string; sourceName: string; action: string; calls: number; results: number; credits: number; costUsd: number | null };

function UsageTab() {
  const { data, isLoading } = useQuery<{ data: { balance: number; rows: UsageRow[] } }>({ queryKey: ["/api/prospecting/usage?months=6"], staleTime: 0 });
  return (
    <Card className="p-4 space-y-4">
      <div>
        <h2 className="font-semibold">Usage</h2>
        <p className="text-sm text-muted-foreground">API calls and new prospects per source and month, and the credits they used (from your balance: <span data-testid="text-credit-balance">{data?.data.balance ?? "…"}</span> credits).</p>
      </div>
      {isLoading ? <Loader2 className="h-5 w-5 animate-spin" /> : !data?.data.rows.length ? <p className="text-sm text-muted-foreground">Nothing used yet.</p> : (
        <Table data-testid="usage-table">
          <TableHeader><TableRow><TableHead>Month</TableHead><TableHead>Source</TableHead><TableHead>For</TableHead><TableHead className="text-right">Calls</TableHead><TableHead className="text-right">New prospects</TableHead><TableHead className="text-right">Credits</TableHead></TableRow></TableHeader>
          <TableBody>
            {data.data.rows.map((u, i) => (
              <TableRow key={i}><TableCell>{u.month}</TableCell><TableCell>{u.sourceName}</TableCell><TableCell>{u.action}</TableCell><TableCell className="text-right">{u.calls}</TableCell><TableCell className="text-right">{u.results}</TableCell><TableCell className="text-right">{u.credits}</TableCell></TableRow>
            ))}
          </TableBody>
        </Table>
      )}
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

const TABS = ["searches", "prospects", "research", "replies", "sources", "opt-outs", "usage"] as const;

export default function ProspectingPage() {
  const search = useSearch();
  const [, setLocation] = useLocation();
  const requested = new URLSearchParams(search).get("tab");
  const tab = TABS.includes(requested as any) ? requested! : "searches";
  return (
    <div className="space-y-6">
      <PageHeader title="Prospecting" description="Find new leads only from approved sources, with a record of where every detail came from." icon={Binoculars} />
      <Tabs value={tab} onValueChange={(v) => setLocation(`/app/prospecting?tab=${v}`)}>
        <TabsList>
          <TabsTrigger value="searches" data-testid="tab-searches"><Search className="h-4 w-4 mr-2" />Searches</TabsTrigger>
          <TabsTrigger value="prospects" data-testid="tab-prospects">Prospects</TabsTrigger>
          <TabsTrigger value="research" data-testid="tab-research">Web research</TabsTrigger>
          <TabsTrigger value="replies" data-testid="tab-replies">Reply handling</TabsTrigger>
          <TabsTrigger value="sources" data-testid="tab-sources"><ShieldCheck className="h-4 w-4 mr-2" />Approved sources</TabsTrigger>
          <TabsTrigger value="opt-outs" data-testid="tab-opt-outs">Opt-outs</TabsTrigger>
          <TabsTrigger value="usage" data-testid="tab-usage">Usage</TabsTrigger>
        </TabsList>
        <TabsContent value="searches" className="mt-4"><SearchesTab /></TabsContent>
        <TabsContent value="prospects" className="mt-4"><ProspectsTab /></TabsContent>
        <TabsContent value="research" className="mt-4"><ResearchPanel /></TabsContent>
        <TabsContent value="replies" className="mt-4"><ReplyPolicyCard /></TabsContent>
        <TabsContent value="sources" className="mt-4"><SourcesTab /></TabsContent>
        <TabsContent value="opt-outs" className="mt-4"><OptOutsPanel /></TabsContent>
        <TabsContent value="usage" className="mt-4"><UsageTab /></TabsContent>
      </Tabs>
    </div>
  );
}
