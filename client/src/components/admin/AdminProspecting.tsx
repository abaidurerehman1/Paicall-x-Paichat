/**
 * PRO-01 admin: the prospecting source matrix (status, access method, conditions, field
 * retention, rate limits), its sign-off by the business owner and the legal advisor, the
 * blocked-domain list and the platform-wide opt-out list.
 * PRO-04: each source's connector (API key, stored encrypted and never shown; a partner feed's URL and field
 * mapping), its price in credits per call and per new prospect, and usage per workspace.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { CATEGORY_LABEL, OptOutsPanel, retentionSummary } from "@/pages/ProspectingPage";
import { useConfirm } from "@/components/ui/confirm";

const BASE = "/api/admin/prospecting";
type Source = {
  key: string; name: string; category: string; status: string; accessMethod: string | null; industries: string[]; regions: string[];
  domains: string[]; termsUrl: string | null; termsCheckedAt: string | null; robotsNote: string | null; conditions: string | null;
  fieldRetention: Record<string, number | null>; ratePerMinute: number | null; ratePerDay: number | null; personalData: boolean; notes: string | null;
  creditsPerCall: number; creditsPerResult: number; costPerCallUsd: number | null; hasApiKey: boolean;
  connectorConfig: { url?: string; format?: string; itemsPath?: string; authHeader?: string; mapping?: Record<string, string> };
};
type Approval = { name: string; note: string | null; approvedAt: string; current: boolean } | null;
type Policy = { version: string; approved: boolean; approvals: { business_owner: Approval; legal_advisor: Approval } };
type Blocked = { domain: string; reason: string; createdAt: string };

const STATUS: Record<string, { label: string; variant: "secondary" | "outline" | "destructive" }> = {
  allowed: { label: "Allowed", variant: "secondary" },
  under_review: { label: "Under review", variant: "outline" },
  not_allowed: { label: "Not allowed", variant: "destructive" },
};
const ROLE_LABEL = { business_owner: "Business owner", legal_advisor: "Legal advisor" } as const;

type Form = Omit<Source, "industries" | "regions" | "domains" | "fieldRetention" | "connectorConfig"> & {
  industries: string; regions: string; domains: string; fieldRetention: string; isNew: boolean;
  apiKey: string; removeKey: boolean; feedUrl: string; feedFormat: string; itemsPath: string; authHeader: string; mapping: string;
};
const CONNECTED = ["google_places", "companies_house", "hunter"];
const list = (s: string) => s.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
const toForm = (s: Source): Form => ({
  ...s, industries: s.industries.join(", "), regions: s.regions.join(", "), domains: s.domains.join(", "),
  fieldRetention: JSON.stringify(s.fieldRetention), isNew: false, apiKey: "", removeKey: false,
  feedUrl: s.connectorConfig?.url ?? "", feedFormat: s.connectorConfig?.format ?? "", itemsPath: s.connectorConfig?.itemsPath ?? "",
  authHeader: s.connectorConfig?.authHeader ?? "", mapping: s.connectorConfig?.mapping ? JSON.stringify(s.connectorConfig.mapping) : "",
});
const blank = (): Form => ({
  key: "", name: "", category: "official_api", status: "under_review", accessMethod: "", industries: "", regions: "", domains: "",
  termsUrl: "", termsCheckedAt: new Date().toISOString().slice(0, 10), robotsNote: "", conditions: "", fieldRetention: '{"*": null}',
  ratePerMinute: null, ratePerDay: null, personalData: false, notes: "", isNew: true,
  creditsPerCall: 0, creditsPerResult: 0, costPerCallUsd: null, hasApiKey: false, apiKey: "", removeKey: false,
  feedUrl: "", feedFormat: "", itemsPath: "", authHeader: "", mapping: "",
});

function PolicyApproval() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: Policy }>({ queryKey: [`${BASE}/policy`], staleTime: 0 });
  const [role, setRole] = useState<keyof typeof ROLE_LABEL | null>(null);
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const approve = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${BASE}/policy/approve`, { role, name, note })).json(),
    onSuccess: (res) => { queryClient.setQueryData([`${BASE}/policy`], res); setRole(null); setName(""); setNote(""); toast({ title: "Sign-off recorded" }); },
    onError: (e) => toast({ title: "Not recorded", description: errText(e), variant: "destructive" }),
  });
  const p = data?.data;
  return (
    <Card className="p-4 space-y-3" data-testid="panel-policy-approval">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Source matrix sign-off</h2>
          <p className="text-sm text-muted-foreground">The matrix needs the business owner's and the legal advisor's approval. Any change to sources or blocked domains needs a new sign-off.</p>
        </div>
        {p && (p.approved
          ? <Badge variant="secondary" className="gap-1" data-testid="text-policy-status"><CheckCircle2 className="h-3 w-3" />Approved (version {p.version})</Badge>
          : <Badge variant="outline" className="gap-1" data-testid="text-policy-status"><AlertTriangle className="h-3 w-3" />Not approved (version {p.version})</Badge>)}
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        {(Object.keys(ROLE_LABEL) as (keyof typeof ROLE_LABEL)[]).map((r) => {
          const a = p?.approvals[r];
          return (
            <div key={r} className="rounded-md border p-3 space-y-1 text-sm" data-testid={`approval-${r}`}>
              <div className="font-medium">{ROLE_LABEL[r]}</div>
              {a ? (
                <div className={a.current ? "" : "text-muted-foreground"}>
                  {a.name}, {new Date(a.approvedAt).toLocaleDateString()} {!a.current && <Badge variant="outline" className="ml-1">Earlier version</Badge>}
                </div>
              ) : <div className="text-muted-foreground">Not signed off</div>}
              <Button size="sm" variant="outline" onClick={() => setRole(r)} data-testid={`button-approve-${r}`}>Record sign-off</Button>
            </div>
          );
        })}
      </div>
      <Dialog open={!!role} onOpenChange={(o) => !o && setRole(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{role ? ROLE_LABEL[role] : ""} sign-off</DialogTitle>
            <DialogDescription>Records that this person approved the source matrix as it is now (version {p?.version}).</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1"><Label htmlFor="ap-name">Name</Label><Input id="ap-name" value={name} onChange={(e) => setName(e.target.value)} data-testid="input-approval-name" /></div>
            <div className="space-y-1"><Label htmlFor="ap-note">Note</Label><Textarea id="ap-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Reviewed with the written matrix dated …" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRole(null)}>Cancel</Button>
            <Button onClick={() => approve.mutate()} disabled={!name.trim() || approve.isPending} data-testid="button-approval-save">Sign off</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function SourceMatrix() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: Source[] }>({ queryKey: [`${BASE}/sources`], staleTime: 0 });
  const [form, setForm] = useState<Form | null>(null);
  const save = useMutation({
    mutationFn: async (f: Form) => {
      let fieldRetention: Record<string, number | null>;
      try { fieldRetention = JSON.parse(f.fieldRetention || "{}"); } catch { throw new Error('Field retention must be JSON, e.g. {"*": null, "place_id": null}'); }
      let mapping: Record<string, string> | undefined;
      try { mapping = f.mapping.trim() ? JSON.parse(f.mapping) : undefined; } catch { throw new Error('Field mapping must be JSON, e.g. {"listing_id": "ref", "area": "community.name"}'); }
      const feed = f.category === "licensed_feed";
      return (await apiRequest("PUT", `${BASE}/sources/${f.key.trim().toLowerCase()}`, {
        name: f.name, category: f.category, status: f.status, accessMethod: f.accessMethod || null, industries: list(f.industries),
        regions: list(f.regions), domains: list(f.domains), termsUrl: f.termsUrl || null, termsCheckedAt: f.termsCheckedAt || null,
        robotsNote: f.robotsNote || null, conditions: f.conditions || null, fieldRetention,
        ratePerMinute: f.ratePerMinute || null, ratePerDay: f.ratePerDay || null, personalData: f.personalData, notes: f.notes || null,
        creditsPerCall: Number(f.creditsPerCall) || 0, creditsPerResult: Number(f.creditsPerResult) || 0,
        costPerCallUsd: f.costPerCallUsd === null || (f.costPerCallUsd as any) === "" ? null : Number(f.costPerCallUsd),
        apiKey: f.removeKey ? null : f.apiKey.trim() || undefined,
        connectorConfig: feed ? { url: f.feedUrl.trim(), format: (f.feedFormat || "") as any, itemsPath: f.itemsPath.trim(), authHeader: f.authHeader.trim(), mapping } : undefined,
      })).json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(BASE) || String(q.queryKey[0]).startsWith("/api/prospecting") });
      setForm(null);
      toast({ title: "Source saved", description: "The matrix changed, so it needs a new sign-off." });
    },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f));
  const num = (v: string) => (v.trim() ? Math.max(1, Math.floor(Number(v))) || null : null);

  return (
    <Card className="p-4 space-y-3" data-testid="panel-source-matrix">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="font-semibold">Source matrix</h2>
          <p className="text-sm text-muted-foreground">Workspaces are only offered sources marked Allowed. See docs/PRO-01_PROSPECTING_SOURCE_POLICY.md for the reasoning behind each row.</p>
        </div>
        <Button onClick={() => setForm(blank())} data-testid="button-add-source"><Plus className="h-4 w-4 mr-2" />Add source</Button>
      </div>
      {isLoading ? <div className="py-8 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div> : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Source</TableHead><TableHead>Type</TableHead><TableHead>Status</TableHead><TableHead>Storage</TableHead><TableHead>Limits</TableHead><TableHead>Connector · price</TableHead><TableHead className="w-12" /></TableRow></TableHeader>
            <TableBody>
              {(data?.data ?? []).map((s) => (
                <TableRow key={s.key} data-testid={`row-source-${s.key}`}>
                  <TableCell>
                    <div className="font-medium">{s.name}</div>
                    <div className="text-xs text-muted-foreground max-w-md">{s.conditions}</div>
                    {s.termsUrl && <a className="text-xs inline-flex items-center gap-1 underline" href={s.termsUrl} target="_blank" rel="noreferrer">Terms{s.termsCheckedAt ? ` (checked ${s.termsCheckedAt})` : ""} <ExternalLink className="h-3 w-3" /></a>}
                  </TableCell>
                  <TableCell className="text-sm">{CATEGORY_LABEL[s.category] ?? s.category}</TableCell>
                  <TableCell><Badge variant={STATUS[s.status]?.variant ?? "outline"}>{STATUS[s.status]?.label ?? s.status}</Badge></TableCell>
                  <TableCell className="text-xs max-w-[220px]">{retentionSummary(s.fieldRetention)}</TableCell>
                  <TableCell className="text-xs whitespace-nowrap">{[s.ratePerMinute && `${s.ratePerMinute}/min`, s.ratePerDay && `${s.ratePerDay.toLocaleString()}/day`].filter(Boolean).join(", ") || "—"}</TableCell>
                  <TableCell className="text-xs" data-testid={`connector-${s.key}`}>
                    {CONNECTED.includes(s.key) ? (s.hasApiKey ? "API key set" : "No key (env?)") : s.category === "licensed_feed" ? (s.connectorConfig?.url ? "Feed set" : "No feed URL") : s.key === "user_import" || s.key === "manual_entry" ? "Built in" : "No connector"}
                    {(s.creditsPerCall > 0 || s.creditsPerResult > 0) && <div>{s.creditsPerCall ? `${s.creditsPerCall} cr/call` : ""}{s.creditsPerCall && s.creditsPerResult ? " · " : ""}{s.creditsPerResult ? `${s.creditsPerResult} cr/prospect` : ""}</div>}
                  </TableCell>
                  <TableCell><Button variant="ghost" size="icon" aria-label={`Edit ${s.name}`} onClick={() => setForm(toForm(s))} data-testid={`button-edit-source-${s.key}`}><Pencil className="h-4 w-4" /></Button></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className="max-w-2xl">
          {form && (
            <>
              <DialogHeader>
                <DialogTitle>{form.isNew ? "Add a source" : form.name}</DialogTitle>
                <DialogDescription>Saving changes the matrix version: both sign-offs must be recorded again.</DialogDescription>
              </DialogHeader>
              <div className="grid sm:grid-cols-2 gap-3 max-h-[60vh] overflow-y-auto pr-1">
                <div className="space-y-1"><Label>Key</Label><Input value={form.key} disabled={!form.isNew} placeholder="e.g. apollo" onChange={(e) => set({ key: e.target.value })} data-testid="input-source-key" /></div>
                <div className="space-y-1"><Label>Name</Label><Input value={form.name} onChange={(e) => set({ name: e.target.value })} data-testid="input-source-name" /></div>
                <div className="space-y-1"><Label>Type</Label>
                  <Select value={form.category} onValueChange={(v) => set({ category: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(CATEGORY_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1"><Label>Status</Label>
                  <Select value={form.status} onValueChange={(v) => set({ status: v })}>
                    <SelectTrigger data-testid="select-source-status"><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(STATUS).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="space-y-1 sm:col-span-2"><Label>Access method</Label><Input value={form.accessMethod ?? ""} onChange={(e) => set({ accessMethod: e.target.value })} /></div>
                <div className="space-y-1 sm:col-span-2"><Label>Conditions of use</Label><Textarea rows={2} value={form.conditions ?? ""} onChange={(e) => set({ conditions: e.target.value })} /></div>
                <div className="space-y-1"><Label>Terms URL</Label><Input value={form.termsUrl ?? ""} onChange={(e) => set({ termsUrl: e.target.value })} /></div>
                <div className="space-y-1"><Label>Terms checked on</Label><Input type="date" value={form.termsCheckedAt ?? ""} onChange={(e) => set({ termsCheckedAt: e.target.value })} /></div>
                <div className="space-y-1 sm:col-span-2"><Label>robots.txt / automated access</Label><Input value={form.robotsNote ?? ""} onChange={(e) => set({ robotsNote: e.target.value })} /></div>
                <div className="space-y-1"><Label>Official domains (comma separated)</Label><Input value={form.domains} onChange={(e) => set({ domains: e.target.value })} /></div>
                <div className="space-y-1"><Label>Regions (country codes)</Label><Input value={form.regions} onChange={(e) => set({ regions: e.target.value })} /></div>
                <div className="space-y-1"><Label>Industries</Label><Input value={form.industries} onChange={(e) => set({ industries: e.target.value })} /></div>
                <div className="space-y-1"><Label>Field retention (days, JSON)</Label><Input className="font-mono text-xs" value={form.fieldRetention} onChange={(e) => set({ fieldRetention: e.target.value })} data-testid="input-source-retention" /></div>
                <div className="space-y-1"><Label>Calls per minute</Label><Input type="number" value={form.ratePerMinute ?? ""} onChange={(e) => set({ ratePerMinute: num(e.target.value) })} data-testid="input-source-rpm" /></div>
                <div className="space-y-1"><Label>Calls per day</Label><Input type="number" value={form.ratePerDay ?? ""} onChange={(e) => set({ ratePerDay: num(e.target.value) })} /></div>
                <label className="flex items-center gap-2 text-sm sm:col-span-2"><Switch checked={form.personalData} onCheckedChange={(v) => set({ personalData: v })} />May return personal data</label>
                <div className="space-y-1 sm:col-span-2"><Label>Notes</Label><Textarea rows={2} value={form.notes ?? ""} onChange={(e) => set({ notes: e.target.value })} /></div>
                <div className="sm:col-span-2 border-t pt-2 text-sm font-semibold">Connector and price (PRO-04)</div>
                <div className="space-y-1"><Label>Credits per API call</Label><Input type="number" min={0} step="0.1" value={form.creditsPerCall} onChange={(e) => set({ creditsPerCall: Number(e.target.value) })} data-testid="input-source-credits-call" /></div>
                <div className="space-y-1"><Label>Credits per new prospect</Label><Input type="number" min={0} step="0.1" value={form.creditsPerResult} onChange={(e) => set({ creditsPerResult: Number(e.target.value) })} data-testid="input-source-credits-result" /></div>
                <div className="space-y-1"><Label>Provider cost per call (USD)</Label><Input type="number" min={0} step="0.001" value={form.costPerCallUsd ?? ""} onChange={(e) => set({ costPerCallUsd: e.target.value === "" ? null : Number(e.target.value) })} /></div>
                <div className="space-y-1"><Label>API key {form.hasApiKey ? "(set; leave empty to keep)" : ""}</Label>
                  <Input type="password" autoComplete="off" value={form.apiKey} onChange={(e) => set({ apiKey: e.target.value })} placeholder={form.hasApiKey ? "••••••••" : "paste the key"} data-testid="input-source-api-key" />
                  {form.hasApiKey && <label className="flex items-center gap-2 text-xs"><Switch checked={form.removeKey} onCheckedChange={(v) => set({ removeKey: v })} />Remove the stored key</label>}
                </div>
                {form.category === "licensed_feed" && (
                  <>
                    <div className="space-y-1 sm:col-span-2"><Label>Feed URL (https)</Label><Input value={form.feedUrl} onChange={(e) => set({ feedUrl: e.target.value })} placeholder="https://partner.example/api/listings" data-testid="input-feed-url" /></div>
                    <div className="space-y-1"><Label>Format</Label>
                      <Select value={form.feedFormat || "auto"} onValueChange={(v) => set({ feedFormat: v === "auto" ? "" : v })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="auto">Detect</SelectItem><SelectItem value="json">JSON</SelectItem><SelectItem value="csv">CSV</SelectItem></SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1"><Label>List in the JSON at</Label><Input value={form.itemsPath} onChange={(e) => set({ itemsPath: e.target.value })} placeholder="data.listings" /></div>
                    <div className="space-y-1"><Label>Key header</Label><Input value={form.authHeader} onChange={(e) => set({ authHeader: e.target.value })} placeholder="Authorization (Bearer)" /></div>
                    <div className="space-y-1 sm:col-span-2"><Label>Field mapping (JSON: our field → the feed's)</Label><Input className="font-mono text-xs" value={form.mapping} onChange={(e) => set({ mapping: e.target.value })} placeholder='{"listing_id": "ref", "area": "community.name", "phone": "owner.phone"}' data-testid="input-feed-mapping" /></div>
                  </>
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setForm(null)}>Cancel</Button>
                <Button onClick={() => save.mutate(form)} disabled={save.isPending || !form.key.trim() || !form.name.trim()} data-testid="button-save-source">Save</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

type UsageRow = { month: string; sourceName: string; action: string; email: string; calls: number; results: number; credits: number; costUsd: number | null };

function UsagePanel() {
  const { data } = useQuery<{ data: UsageRow[] }>({ queryKey: [`${BASE}/usage?months=3`], staleTime: 0 });
  const rows = data?.data ?? [];
  return (
    <Card className="p-4 space-y-3" data-testid="panel-prospecting-usage">
      <div>
        <h2 className="font-semibold">Usage by workspace</h2>
        <p className="text-sm text-muted-foreground">Calls to each provider, new prospects and the credits charged, this month and the two before; the provider cost uses each source's price per call.</p>
      </div>
      {!rows.length ? <p className="text-sm text-muted-foreground">No usage yet.</p> : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Month</TableHead><TableHead>Workspace</TableHead><TableHead>Source</TableHead><TableHead>For</TableHead><TableHead className="text-right">Calls</TableHead><TableHead className="text-right">Prospects</TableHead><TableHead className="text-right">Credits</TableHead><TableHead className="text-right">Cost (USD)</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((u, i) => (
                <TableRow key={i}><TableCell>{u.month}</TableCell><TableCell className="text-xs">{u.email}</TableCell><TableCell>{u.sourceName}</TableCell><TableCell>{u.action}</TableCell>
                  <TableCell className="text-right">{u.calls}</TableCell><TableCell className="text-right">{u.results}</TableCell><TableCell className="text-right">{u.credits}</TableCell><TableCell className="text-right">{u.costUsd === null ? "—" : u.costUsd.toFixed(2)}</TableCell></TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Card>
  );
}

function BlockedDomains() {
  const confirm = useConfirm();
  const { toast } = useToast();
  const { data } = useQuery<{ data: Blocked[] }>({ queryKey: [`${BASE}/blocked-domains`], staleTime: 0 });
  const [domain, setDomain] = useState("");
  const [reason, setReason] = useState("");
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(BASE) });
  const add = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${BASE}/blocked-domains`, { domain, reason })).json(),
    onSuccess: () => { refresh(); setDomain(""); setReason(""); toast({ title: "Domain blocked" }); },
    onError: (e) => toast({ title: "Not added", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (d: string) => (await apiRequest("DELETE", `${BASE}/blocked-domains/${encodeURIComponent(d)}`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Domain unblocked" }); },
  });
  return (
    <Card className="p-4 space-y-3" data-testid="panel-blocked-domains">
      <div>
        <h2 className="font-semibold">Blocked domains</h2>
        <p className="text-sm text-muted-foreground">Nothing may be collected from these sites or their subdomains (a source's own official API domains excepted).</p>
      </div>
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
        <Input className="w-48" placeholder="example.com" value={domain} onChange={(e) => setDomain(e.target.value)} data-testid="input-block-domain" />
        <Input className="flex-1 min-w-[200px]" placeholder="Why it is blocked" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="input-block-reason" />
        <Button type="submit" disabled={!domain.trim() || !reason.trim() || add.isPending} data-testid="button-block-domain">Block</Button>
      </form>
      <div className="divide-y">
        {(data?.data ?? []).map((b) => (
          <div key={b.domain} className="py-2 flex items-center justify-between gap-2 text-sm" data-testid={`row-blocked-${b.domain}`}>
            <div><span className="font-mono">{b.domain}</span> <span className="text-muted-foreground">— {b.reason}</span></div>
            <Button variant="ghost" size="icon" aria-label={`Unblock ${b.domain}`} onClick={async () => (await confirm({ title: `Unblock ${b.domain}?`, confirmLabel: "Unblock" })) && remove.mutate(b.domain)}><Trash2 className="h-4 w-4" /></Button>
          </div>
        ))}
      </div>
    </Card>
  );
}

export function AdminProspecting() {
  return (
    <div className="space-y-6">
      <Alert>
        <AlertDescription>
          The first matrix is a draft based on each source's published terms (checked 2026-11-02). It is not legal advice: the business owner and the legal advisor must review and sign it off below.
        </AlertDescription>
      </Alert>
      <PolicyApproval />
      <SourceMatrix />
      <UsagePanel />
      <BlockedDomains />
      <OptOutsPanel baseUrl={BASE} title="Platform-wide opt-outs" description="Apply to every workspace. Requests from the public opt-out page (/prospecting/opt-out) land here. Permanent." />
    </div>
  );
}
