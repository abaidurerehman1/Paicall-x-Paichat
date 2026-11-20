/**
 * PRO-02: the review screen. A table of prospects (all, or one search's) with filters on location, property type,
 * price, bedrooms, category and any captured field; status counts; bulk approve / reject / mark reviewed (the selected
 * rows or everything matching the filters); export; merge duplicates. A row opens the prospect: every value with its
 * source and date, edit, Find emails, Google's live details, the full outreach history and the next action.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, Download, ExternalLink, GitMerge, Loader2, MailSearch, MapPin, Pencil, Search, Trash2, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { downloadCsv, errText } from "@/components/calling/api";
import { MANUAL_STATUSES, PROSPECT_STATUSES, STATUS_LABEL, type ProspectStatus } from "@shared/prospecting";
import { useConfirm } from "@/components/ui/confirm";

export type ProspectRow = {
  id: string; kind: string; displayName: string; sourceKey: string; sourceName: string; sourceUrl: string | null; capturedAt: string;
  status: ProspectStatus; statusLabel: string; score: number | null; fields: Record<string, string>; reachable: boolean; dataPoints: number;
  nextAction: string; nameFromGoogle: boolean;
};
type DataPoint = { id: string; field: string; value: string; sourceName: string; sourceUrl: string | null; capturedAt: string; expiresAt: string | null };
type HistoryItem = { at: string; kind: "event" | "step" | "message"; type: string; detail: Record<string, any> };
type ProspectDetail = ProspectRow & {
  sourceRecordId: string | null; dataPoints: DataPoint[]; searches: Array<{ id: string; name: string }>;
  campaigns: Array<{ campaignId: string; name: string; status: string; detail: string | null; enrolledAt: string; runStatus: string | null; exitReason: string | null }>;
  meetings: Array<{ id: string; date: string; time: string; duration: number; title: string | null; status: string; onCalendar: boolean }>;
  history: HistoryItem[];
};

const when = (d: string | null | undefined) => (d ? new Date(d).toLocaleString() : "—");
export const STATUS_VARIANT: Partial<Record<ProspectStatus, "default" | "secondary" | "outline" | "destructive">> = {
  approved: "default", rejected: "destructive", opted_out: "destructive", replied: "default", interested: "default", meeting_booked: "default", won: "default",
};
const EDIT_FIELDS = ["name", "company", "title", "email", "phone", "website", "area", "city", "country", "industry", "property_type", "bedrooms", "listing_type", "price", "notes"];
const FIELD_LABEL: Record<string, string> = {
  name: "Name", company: "Company", title: "Role", email: "Email", phone: "Phone", website: "Website", area: "Area", city: "City", country: "Country",
  industry: "Category", property_type: "Property type", bedrooms: "Bedrooms", listing_type: "Rent / sale", price: "Price", notes: "Notes",
  listing_id: "Listing ID", listing_url: "Listing", place_id: "Google place", company_number: "Company number", address: "Address",
};
const EVENT_TEXT: Record<string, (d: any) => string> = {
  found: (d) => `Found by ${d.source}`, updated: (d) => `More details from ${d.source} (${(d.fields ?? []).join(", ")})`,
  status: (d) => `Status: ${STATUS_LABEL[d.from as ProspectStatus] ?? d.from} → ${STATUS_LABEL[d.to as ProspectStatus] ?? d.to}${d.note ? ` (${d.note})` : ""}`,
  edited: (d) => `Edited: ${(d.fields ?? []).join(", ")}`, merged: (d) => `Merged ${d.count} duplicate${d.count === 1 ? "" : "s"} into this one`,
  enrolled: (d) => `Started campaign "${d.campaign}" (${(d.channels ?? []).join(", ")})`, skipped: (d) => `Not contacted by "${d.campaign}": ${d.reason}`,
  replied: (d) => `Replied${d.body ? `: "${d.body}"` : ""} — sequence stopped`, meeting_booked: (d) => `Booked a meeting${d.when ? ` (${d.when})` : ""} — sequence stopped`,
  reply_classified: (d) => `Reply read as "${String(d.intent).replace("_", " ")}"`, meeting_offered: (d) => `Offered meeting times: ${(d.slots ?? []).join("; ")}`,
  answered: () => "Answered their question from the knowledge base",
  won: () => "Became a customer", opted_out: () => "Opted out — details deleted, never contacted again",
};

function historyText(h: HistoryItem): string {
  if (h.kind === "event") return EVENT_TEXT[h.type]?.(h.detail) ?? h.type;
  if (h.kind === "step") return `Sequence: ${h.detail.message ?? h.type}${h.detail.status && h.detail.status !== "done" ? ` (${h.detail.status})` : ""}`;
  const [dir, channel] = h.type.split("_");
  return `${dir === "inbound" ? "Reply" : "Sent"} by ${channel}${h.detail.status ? ` · ${h.detail.status}` : ""}: ${String(h.detail.body ?? "").slice(0, 200)}`;
}

/**
 * Names of Google places fetched in this session. Google's terms let us show them, not store them, and each one is a
 * paid lookup: they are fetched only when the user asks, and kept in memory until the page is reloaded, so the same
 * name is never paid for twice (not after a refresh, an approve or a page change).
 */
const googleNames = (() => {
  const names = new Map<string, string>();
  const listeners = new Set<() => void>();
  let version = 0;
  return {
    get: (id: string) => names.get(id),
    add(found: Record<string, string>) {
      for (const [id, name] of Object.entries(found)) names.set(id, name);
      version++;
      listeners.forEach((l) => l());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    version: () => version,
  };
})();

function useGoogleName() {
  useSyncExternalStore(googleNames.subscribe, googleNames.version);
  return googleNames.get;
}

export const refreshProspects = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/prospecting/") });

type Filters = Record<string, string>;
const FILTERS: Array<{ key: string; label: string; width?: string; type?: string }> = [
  { key: "q", label: "Search" }, { key: "area", label: "Location" }, { key: "propertyType", label: "Property type" }, { key: "industry", label: "Category" },
  { key: "bedroomsMin", label: "Beds from", width: "w-24", type: "number" }, { key: "bedroomsMax", label: "Beds to", width: "w-24", type: "number" },
  { key: "priceMin", label: "Price from", width: "w-28", type: "number" }, { key: "priceMax", label: "Price to", width: "w-28", type: "number" },
];

export function ProspectReview({ searchId, openProspectId }: { searchId?: string; openProspectId?: string | null }) {
  const confirm = useConfirm();
  const { toast } = useToast();
  const [filters, setFilters] = useState<Filters>({});
  const [draft, setDraft] = useState<Filters>({});
  const [status, setStatus] = useState<string>("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(openProspectId ?? null);
  useEffect(() => { if (openProspectId) setOpenId(openProspectId); }, [openProspectId]);

  const query = useMemo(() => {
    const q = new URLSearchParams({ page: String(page), pageSize: "50", sort: "score" });
    if (searchId) q.set("searchId", searchId);
    if (status) q.set("status", status);
    for (const [k, v] of Object.entries(filters)) if (v.trim()) q.set(k, v.trim());
    return q;
  }, [filters, status, page, searchId]);
  const url = `/api/prospecting/prospects?${query}`;
  const { data, isLoading } = useQuery<{ data: ProspectRow[]; total: number; pageSize: number; statusCounts: Record<string, number> }>({ queryKey: [url], staleTime: 0 });
  const rows = data?.data ?? [];
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  // Google places keep a placeholder name (Google's terms); their real names are a paid lookup, made only on request.
  const googleName = useGoogleName();
  const nameOf = (p: ProspectRow) => googleName(p.id) ?? p.displayName;
  const unnamed = rows.filter((r) => r.nameFromGoogle && !googleName(r.id)).map((r) => r.id);
  const { data: sourcesData } = useQuery<{ data: Array<{ key: string; creditsPerCall: number }> }>({ queryKey: ["/api/prospecting/sources"], enabled: unnamed.length > 0 });
  const perLookup = sourcesData?.data.find((s) => s.key === "google_places")?.creditsPerCall ?? 0;
  const lookupCost = Math.ceil(unnamed.length * perLookup);
  const showNames = useMutation({
    mutationFn: async (ids: string[]) => (await apiRequest("POST", "/api/prospecting/prospects/live-names", { ids })).json() as Promise<{ data: Record<string, string> }>,
    onSuccess: (r, ids) => {
      googleNames.add(r.data);
      const missed = ids.length - Object.keys(r.data).length;
      if (missed > 0) toast({ title: `${missed} name${missed === 1 ? "" : "s"} couldn't be loaded from Google` });
    },
    onError: (e) => toast({ title: "Names not loaded", description: errText(e), variant: "destructive" }),
  });

  const bulk = useMutation({
    mutationFn: async ({ to, all }: { to: string; all: boolean }) => {
      const filterBody = Object.fromEntries([...query.entries()].filter(([k]) => !["page", "pageSize", "sort"].includes(k)));
      return (await apiRequest("POST", "/api/prospecting/prospects/status", all ? { filters: filterBody, status: to } : { ids: [...selected], status: to })).json();
    },
    onSuccess: (r, v) => {
      setSelected(new Set());
      refreshProspects();
      toast({ title: `${r.data.changed} marked ${STATUS_LABEL[v.to as ProspectStatus].toLowerCase()}`, description: r.data.refused ? `${r.data.refused} already in outreach or opted out were left as they are` : undefined });
    },
    onError: (e) => toast({ title: "Not changed", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `/api/prospecting/prospects/${id}`)).json(),
    onSuccess: (_r, id) => { setSelected((s) => { const n = new Set(s); n.delete(id); return n; }); refreshProspects(); toast({ title: "Prospect deleted" }); },
    onError: (e) => toast({ title: "Not deleted", description: errText(e), variant: "destructive" }),
  });
  const askRemove = async (id: string, name: string) => {
    if (await confirm({ title: `Delete "${name}" and all its data?`, confirmLabel: "Delete", destructive: true })) remove.mutate(id);
  };
  const merge = useMutation({
    mutationFn: async () => {
      const ids = rows.filter((r) => selected.has(r.id)).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).map((r) => r.id);
      return (await apiRequest("POST", "/api/prospecting/prospects/merge", { keepId: ids[0], ids: ids.slice(1) })).json();
    },
    onSuccess: (r) => { setSelected(new Set()); refreshProspects(); toast({ title: "Merged", description: `Kept "${r.data.displayName}" with every value and its history` }); },
    onError: (e) => toast({ title: "Not merged", description: errText(e), variant: "destructive" }),
  });

  const allOnPage = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const counts = data?.statusCounts ?? {};
  const allCount = Object.values(counts).reduce((a, b) => a + b, 0);
  const apply = () => { setFilters(draft); setPage(1); };
  const n = selected.size;
  return (
    <div className="space-y-3" data-testid="prospect-review">
      <div className="flex flex-wrap gap-1.5">
        {[["", "All", allCount], ...PROSPECT_STATUSES.filter((s) => counts[s]).map((s) => [s, STATUS_LABEL[s], counts[s]])].map(([k, label, c]) => (
          <Button key={k as string} size="sm" variant={status === k ? "default" : "outline"} onClick={() => { setStatus(k as string); setPage(1); setSelected(new Set()); }} data-testid={`status-chip-${k || "all"}`}>
            {label} <span className="ml-1 text-xs opacity-70">{c as number}</span>
          </Button>
        ))}
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); apply(); }}>
        {FILTERS.map((f) => (
          <div key={f.key} className="space-y-1">
            <Label className="text-xs">{f.label}</Label>
            <Input className={`h-8 ${f.width ?? "w-36"}`} type={f.type ?? "text"} value={draft[f.key] ?? ""} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })} data-testid={`filter-${f.key}`} />
          </div>
        ))}
        <div className="space-y-1">
          <Label className="text-xs">Reachable</Label>
          <Select value={draft.reachable ?? "any"} onValueChange={(v) => setDraft({ ...draft, reachable: v === "any" ? "" : v })}>
            <SelectTrigger className="h-8 w-32" data-testid="filter-reachable"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="any">Any</SelectItem><SelectItem value="true">Email or phone</SelectItem><SelectItem value="false">No contact yet</SelectItem></SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Other field</Label>
          <div className="flex gap-1">
            <Select value={draft.field ?? ""} onValueChange={(v) => setDraft({ ...draft, field: v })}>
              <SelectTrigger className="h-8 w-32" data-testid="filter-field"><SelectValue placeholder="Field" /></SelectTrigger>
              <SelectContent>{["listing_type", "city", "country", "title", "company", "website", "listing_id", "currency"].map((f) => <SelectItem key={f} value={f}>{FIELD_LABEL[f] ?? f}</SelectItem>)}</SelectContent>
            </Select>
            <Input className="h-8 w-32" placeholder="contains" value={draft.value ?? ""} onChange={(e) => setDraft({ ...draft, value: e.target.value })} data-testid="filter-value" />
          </div>
        </div>
        <Button type="submit" size="sm" data-testid="button-apply-filters"><Search className="mr-1 h-4 w-4" />Filter</Button>
        {Object.values(filters).some(Boolean) && <Button type="button" size="sm" variant="ghost" onClick={() => { setDraft({}); setFilters({}); setPage(1); }}>Clear</Button>}
      </form>

      <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/30 p-2 text-sm">
        <span className="mr-1" data-testid="selection-count">{n ? `${n} selected` : `${data?.total ?? 0} prospects`}</span>
        <Button size="sm" disabled={!n || bulk.isPending} onClick={() => bulk.mutate({ to: "approved", all: false })} data-testid="button-bulk-approve"><CheckCircle2 className="mr-1 h-4 w-4" />Approve</Button>
        <Button size="sm" variant="outline" disabled={!n || bulk.isPending} onClick={() => bulk.mutate({ to: "rejected", all: false })} data-testid="button-bulk-reject"><XCircle className="mr-1 h-4 w-4" />Reject</Button>
        <Button size="sm" variant="outline" disabled={!n || bulk.isPending} onClick={() => bulk.mutate({ to: "reviewed", all: false })} data-testid="button-bulk-reviewed">Mark reviewed</Button>
        <Button size="sm" variant="outline" disabled={n < 2 || merge.isPending} onClick={async () => (await confirm({ title: `Merge ${n} prospects into one?`, confirmLabel: "Merge" })) && merge.mutate()} data-testid="button-merge"><GitMerge className="mr-1 h-4 w-4" />Merge</Button>
        <span className="flex-1" />
        {unnamed.length > 0 && (
          <Button size="sm" variant="outline" disabled={showNames.isPending} onClick={() => showNames.mutate(unnamed)} data-testid="button-show-names"
            title="Google's terms don't let us store these names: each is looked up live from Google Maps, once per session">
            {showNames.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <MapPin className="mr-1 h-4 w-4" />}
            Show names ({lookupCost > 0 ? `${lookupCost} credit${lookupCost === 1 ? "" : "s"}` : `${unnamed.length}`})
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={!data?.total || bulk.isPending}
          onClick={async () => (await confirm({ title: `Approve all ${data?.total} prospects matching the filters?`, description: "Ones already in outreach stay as they are.", confirmLabel: "Approve all" })) && bulk.mutate({ to: "approved", all: true })} data-testid="button-approve-all">
          Approve all {data?.total ?? 0}
        </Button>
        <Button size="sm" variant="outline" onClick={() => downloadCsv(`/api/prospecting/prospects/export.csv?${query}`, "prospects.csv").catch((e) => toast({ title: "Export failed", description: errText(e), variant: "destructive" }))} data-testid="button-export">
          <Download className="mr-1 h-4 w-4" />Export
        </Button>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
      ) : rows.length === 0 ? (
        <EmptyState icon={Search} title="No prospects here" description={searchId ? "Run the search, or import your own list into it." : "Start a search or import your own list."} />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8"><Checkbox checked={allOnPage} onCheckedChange={(v) => setSelected(v ? new Set([...selected, ...rows.map((r) => r.id)]) : new Set([...selected].filter((id) => !rows.some((r) => r.id === id))))} data-testid="select-all" /></TableHead>
                <TableHead>Prospect</TableHead><TableHead>Status</TableHead><TableHead>Location</TableHead><TableHead>Details</TableHead><TableHead>Contact</TableHead><TableHead>Source</TableHead><TableHead>Next action</TableHead><TableHead className="w-10"><span className="sr-only">Delete</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((p) => {
                const f = p.fields;
                const details = [f.property_type, f.bedrooms !== undefined ? (f.bedrooms === "0" ? "studio" : `${f.bedrooms} bd`) : null, f.listing_type, f.price ? `${f.currency ?? ""} ${Number(f.price).toLocaleString()}`.trim() : null, f.industry].filter(Boolean).join(" · ");
                return (
                  <TableRow key={p.id} className="cursor-pointer" data-testid={`row-prospect-${p.id}`} onClick={() => setOpenId(p.id)}>
                    <TableCell onClick={(e) => e.stopPropagation()}><Checkbox checked={selected.has(p.id)} onCheckedChange={(v) => { const s = new Set(selected); if (v) s.add(p.id); else s.delete(p.id); setSelected(s); }} data-testid={`select-${p.id}`} /></TableCell>
                    <TableCell className="font-medium">
                      {nameOf(p)}
                      {googleName(p.id) && <div className="text-xs font-normal text-muted-foreground" data-testid={`live-name-${p.id}`}>Google Maps</div>}
                      {f.title &&<div className="text-xs text-muted-foreground">{f.name ? `${f.name}, ` : ""}{f.title}</div>}</TableCell>
                    <TableCell><Badge variant={STATUS_VARIANT[p.status] ?? "outline"} data-testid={`status-${p.id}`}>{p.statusLabel}</Badge></TableCell>
                    <TableCell className="text-sm">{[f.area, f.city !== f.area ? f.city : null, f.country].filter(Boolean).join(", ") || (f.place_id ? <span className="text-xs text-muted-foreground">Google place</span> : "—")}</TableCell>
                    <TableCell className="text-sm">{details || "—"}</TableCell>
                    <TableCell className="text-xs">{f.email && <div>{f.email}</div>}{f.phone && <div>{f.phone}</div>}{!p.reachable && <span className="text-muted-foreground">None yet</span>}</TableCell>
                    <TableCell className="text-xs">{p.sourceName}{p.sourceUrl && <div className="max-w-[220px] truncate text-muted-foreground" title={p.sourceUrl}>{p.sourceUrl}</div>}<div className="text-muted-foreground">{when(p.capturedAt)}</div></TableCell>
                    <TableCell className="text-xs max-w-[220px]">{p.nextAction}</TableCell>
                    <TableCell onClick={(e) => e.stopPropagation()}>
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-destructive" aria-label={`Delete ${nameOf(p)}`} title="Delete prospect"
                        disabled={remove.isPending} onClick={() => askRemove(p.id, nameOf(p))} data-testid={`button-delete-prospect-${p.id}`}><Trash2 className="h-4 w-4" /></Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-end gap-2 text-sm">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>{page} / {pages}</span>
          <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}
      {openId && <ProspectDialog id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}

// ── One prospect ─────────────────────────────────────────────────────────────────────

type Live = { name: string | null; address: string | null; phone: string | null; website: string | null; mapsUrl: string; rating: number | null; ratings: number | null; category: string | null };

export function ProspectDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const confirm = useConfirm();
  const { toast } = useToast();
  const key = `/api/prospecting/prospects/${id}`;
  const { data, isLoading } = useQuery<{ data: ProspectDetail }>({ queryKey: [key], staleTime: 0 });
  const p = data?.data;
  const [editing, setEditing] = useState<Record<string, string> | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const googleName = useGoogleName();

  const done = (title: string) => () => { refreshProspects(); toast({ title }); };
  const fail = (title: string) => (e: unknown) => toast({ title, description: errText(e), variant: "destructive" });
  const setStatus = useMutation({ mutationFn: async (status: string) => (await apiRequest("POST", "/api/prospecting/prospects/status", { ids: [id], status })).json(), onSuccess: done("Status changed"), onError: fail("Not changed") });
  const save = useMutation({
    mutationFn: async (fields: Record<string, string>) => (await apiRequest("PUT", key, { fields })).json(),
    onSuccess: () => { setEditing(null); done("Saved")(); }, onError: fail("Not saved"),
  });
  const enrich = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${key}/enrich`)).json(),
    onSuccess: (r) => { refreshProspects(); toast({ title: r.data.found ? "Email found" : "Nothing found", description: r.data.message }); },
    onError: fail("Find emails failed"),
  });
  const loadLive = useMutation({ mutationFn: async () => (await apiRequest("GET", `${key}/live`)).json(), onSuccess: (r) => { setLive(r.data); if (r.data.name) googleNames.add({ [id]: r.data.name }); }, onError: fail("Couldn't load from Google") });
  const remove = useMutation({ mutationFn: async () => (await apiRequest("DELETE", key)).json(), onSuccess: () => { refreshProspects(); onClose(); }, onError: fail("Not deleted") });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto" data-testid="prospect-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">{live?.name ?? googleName(id) ?? p?.displayName ?? "Prospect"} {p &&<Badge variant={STATUS_VARIANT[p.status] ?? "outline"} data-testid="prospect-status">{p.statusLabel}</Badge>}</DialogTitle>
          <DialogDescription>{p ? `From ${p.sourceName} · captured ${when(p.capturedAt)}${p.searches.length ? ` · search: ${p.searches.map((s) => s.name).join(", ")}` : ""}` : ""}</DialogDescription>
        </DialogHeader>
        {isLoading || !p ? <Loader2 className="h-5 w-5 animate-spin" /> : (
          <div className="space-y-4">
            <div className="rounded-md border bg-muted/30 p-3 text-sm" data-testid="prospect-next-action"><span className="font-medium">Next action: </span>{p.nextAction}</div>
            <div className="flex flex-wrap gap-2">
              {MANUAL_STATUSES.filter((s) => s !== p.status).map((s) => (
                <Button key={s} size="sm" variant={s === "approved" ? "default" : "outline"} onClick={() => setStatus.mutate(s)} disabled={setStatus.isPending || p.status === "opted_out"} data-testid={`set-status-${s}`}>{STATUS_LABEL[s]}</Button>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              {p.status !== "opted_out" && <Button size="sm" variant="outline" onClick={() => setEditing({ ...Object.fromEntries(EDIT_FIELDS.map((f) => [f, p.fields[f] ?? ""])) })} data-testid="button-edit-prospect"><Pencil className="mr-1 h-4 w-4" />Edit</Button>}
              {p.kind === "company" && p.status !== "opted_out" && <Button size="sm" variant="outline" onClick={() => enrich.mutate()} disabled={enrich.isPending} data-testid="button-enrich">{enrich.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <MailSearch className="mr-1 h-4 w-4" />}Find emails</Button>}
              {p.fields.place_id && <Button size="sm" variant="outline" onClick={() => loadLive.mutate()} disabled={loadLive.isPending} data-testid="button-live"><MapPin className="mr-1 h-4 w-4" />Details from Google</Button>}
              <Button size="sm" variant="ghost" onClick={async () => (await confirm({ title: "Delete this prospect and all its data?", confirmLabel: "Delete", destructive: true })) && remove.mutate()} data-testid="button-prospect-delete"><Trash2 className="mr-1 h-4 w-4" />Delete</Button>
            </div>
            {live && (
              <div className="rounded-md border p-3 text-sm" data-testid="live-details">
                <div className="font-medium">{live.name}</div>
                <div>{live.address}</div>
                <div>{[live.phone, live.website].filter(Boolean).join(" · ")}</div>
                {live.rating !== null && <div className="text-xs text-muted-foreground">{live.rating} ★ ({live.ratings}) · {live.category}</div>}
                <div className="mt-1 text-xs text-muted-foreground">Shown live from <a className="underline" href={live.mapsUrl} target="_blank" rel="noreferrer">Google Maps</a>; not stored (Google's terms). To contact them, add their details with Edit or use Find emails.</div>
              </div>
            )}
            {editing && (
              <div className="space-y-2 rounded-md border p-3" data-testid="edit-prospect">
                <div className="grid gap-2 sm:grid-cols-3">
                  {EDIT_FIELDS.map((f) => (
                    <div key={f} className="space-y-1"><Label className="text-xs">{FIELD_LABEL[f]}</Label>
                      <Input className="h-8" value={editing[f]} onChange={(e) => setEditing({ ...editing, [f]: e.target.value })} data-testid={`edit-${f}`} /></div>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">Changes are kept as new values from "Typed in by you", with the date; earlier values stay in the history below.</p>
                <div className="flex gap-2">
                  <Button size="sm" onClick={() => save.mutate(Object.fromEntries(Object.entries(editing).filter(([k, v]) => v.trim() && v !== (p.fields[k] ?? ""))))} disabled={save.isPending} data-testid="button-save-prospect">Save</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                </div>
              </div>
            )}
            <section>
              <h3 className="mb-1 text-sm font-semibold">Details (each with its source and date)</h3>
              <div className="max-h-64 overflow-auto">
                <Table>
                  <TableHeader><TableRow><TableHead>Field</TableHead><TableHead>Value</TableHead><TableHead>Source</TableHead><TableHead>Captured</TableHead><TableHead>Kept until</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {p.dataPoints.map((d) => (
                      <TableRow key={d.id} data-testid={`row-datapoint-${d.field}`}>
                        <TableCell className="text-sm">{FIELD_LABEL[d.field] ?? d.field}</TableCell>
                        <TableCell className="break-all text-sm">{d.value}</TableCell>
                        <TableCell className="text-sm">{d.sourceName}{d.sourceUrl && /^https?:/.test(d.sourceUrl) ? <a className="ml-1 inline-flex" href={d.sourceUrl} target="_blank" rel="noreferrer"><ExternalLink className="h-3 w-3" /></a> : d.sourceUrl ? <div className="break-all text-xs text-muted-foreground">{d.sourceUrl}</div> : null}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">{when(d.capturedAt)}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">{d.expiresAt ? when(d.expiresAt) : "Kept"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>
            {p.meetings.length > 0 && (
              <section>
                <h3 className="mb-1 text-sm font-semibold">Meetings</h3>
                <ul className="space-y-1 text-sm" data-testid="prospect-meetings">
                  {p.meetings.map((m) => <li key={m.id}>{m.title ?? "Meeting"}: {m.date} at {m.time} ({m.duration} min) · {m.status}{m.onCalendar ? " · on the calendar" : ""}</li>)}
                </ul>
              </section>
            )}
            {p.campaigns.length > 0 && (
              <section>
                <h3 className="mb-1 text-sm font-semibold">Campaigns</h3>
                <ul className="space-y-1 text-sm" data-testid="prospect-campaigns">
                  {p.campaigns.map((c) => <li key={c.campaignId}>{c.name}: {c.status === "skipped" ? `not contacted (${c.detail})` : `started ${when(c.enrolledAt)}${c.runStatus ? ` · sequence ${c.runStatus}${c.exitReason ? ` (${c.exitReason})` : ""}` : ""}`}</li>)}
                </ul>
              </section>
            )}
            <section>
              <h3 className="mb-1 text-sm font-semibold">History</h3>
              <ol className="max-h-72 space-y-1 overflow-auto text-sm" data-testid="prospect-history">
                {p.history.map((h, i) => (
                  <li key={i} className="flex gap-3"><span className="w-40 shrink-0 text-xs text-muted-foreground">{when(h.at)}</span><span>{historyText(h)}</span></li>
                ))}
              </ol>
            </section>
          </div>
        )}
        <DialogFooter />
      </DialogContent>
    </Dialog>
  );
}
