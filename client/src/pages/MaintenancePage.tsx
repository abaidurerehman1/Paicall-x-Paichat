/**
 * HHO-07 / HHO-12: /app/maintenance. Tickets (from guests' messages or added by staff), the
 * supplier directory, spend rules (what goes ahead on its own, who approves the rest) and HHO-08
 * response times (overdue tickets are escalated). What repairs cost is in the finance ledger
 * (/app/finance). A ticket opens on /app/maintenance/:id.
 */
import { useMemo, useState } from "react";
import Papa from "papaparse";
import { Link, useLocation } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Loader2, Pencil, Plus, Star, Trash2, Upload, Wrench } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { HH, type Owner, type Property } from "@/components/holiday-homes/shared";
import {
  CATEGORY, ISSUE_CATEGORY_KEYS, TICKET_STATUS, URGENCY, fmtMoney,
  performanceText, type SpendApprover, type SpendRule, type Supplier, type SupplierImport, type Ticket, type TicketRow,
} from "@/components/holiday-homes/maintenance";
import { SlaBadge } from "@/components/holiday-homes/TicketHistory";
import { SLA_URGENCIES, type MaintenanceSla, type SlaUrgency } from "@shared/maintenance-sla";
import { DOCUMENT_KIND_LABEL, type DocumentKind } from "@shared/suppliers";

const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(HH) });
const when = (v: string) => new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function NewTicketDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const { data: props } = useQuery<{ data: Property[] }>({ queryKey: [`${HH}/properties`] });
  const [f, setF] = useState({ propertyId: "", category: "plumbing", urgency: "same_day", title: "", description: "" });
  const save = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${HH}/tickets`, { ...f, description: f.description.trim() || null })).json(),
    onSuccess: (r: { data: Ticket }) => { refresh(); toast({ title: `Ticket #${r.data.number} opened` }); setLocation(`/app/maintenance/${r.data.id}`); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>New maintenance ticket</DialogTitle></DialogHeader>
        <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <div className="space-y-1.5 sm:col-span-2">
            <Label>Property</Label>
            <Select value={f.propertyId} onValueChange={(v) => set("propertyId", v)}>
              <SelectTrigger data-testid="select-ticket-property"><SelectValue placeholder="Choose a property" /></SelectTrigger>
              <SelectContent>{(props?.data ?? []).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Category</Label>
            <Select value={f.category} onValueChange={(v) => set("category", v)}>
              <SelectTrigger data-testid="select-ticket-category"><SelectValue /></SelectTrigger>
              <SelectContent>{ISSUE_CATEGORY_KEYS.map((k) => <SelectItem key={k} value={k}>{CATEGORY[k]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Urgency</Label>
            <Select value={f.urgency} onValueChange={(v) => set("urgency", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(URGENCY).map(([k, u]) => <SelectItem key={k} value={k}>{u.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5 sm:col-span-2"><Label>What's wrong</Label><Input value={f.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Dishwasher not draining" data-testid="input-ticket-title" /></div>
          <div className="space-y-1.5 sm:col-span-2"><Label>Details</Label><Textarea rows={3} value={f.description} onChange={(e) => set("description", e.target.value)} /></div>
          <DialogFooter className="sm:col-span-2">
            <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={save.isPending || !f.propertyId || f.title.trim().length < 3} data-testid="button-save-ticket">
              {save.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Open ticket
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TicketsTab() {
  const [status, setStatus] = useState("open");
  const [adding, setAdding] = useState(false);
  const { data, isLoading } = useQuery<{ data: TicketRow[] }>({ queryKey: [`${HH}/tickets?status=${status}`], refetchInterval: 30_000 });
  const rows = data?.data ?? [];
  const emergencies = rows.filter((t) => t.urgency === "emergency" && !["resolved", "verified", "closed", "cancelled"].includes(t.status)).length;
  return (
    <div className="space-y-4">
      {emergencies > 0 && (
        <Card className="p-3 border-destructive/40 bg-destructive/5 flex items-center gap-2 text-sm" data-testid="banner-emergencies">
          <AlertTriangle className="h-4 w-4 text-destructive" />{emergencies} open emergenc{emergencies === 1 ? "y" : "ies"}
        </Card>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-[200px]" data-testid="select-ticket-filter"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="open">Open tickets</SelectItem>
            <SelectItem value="all">All tickets</SelectItem>
            {Object.entries(TICKET_STATUS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
          </SelectContent>
        </Select>
        <Button className="ml-auto" onClick={() => setAdding(true)} data-testid="button-new-ticket"><Plus className="h-4 w-4 mr-2" />New ticket</Button>
      </div>
      {isLoading ? <div className="py-10 flex justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div> : rows.length === 0 ? (
        <EmptyState icon={Wrench} title="No tickets" description="Problems guests report in their messages open tickets here automatically. You can also open one yourself." />
      ) : (
        <Card className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>#</TableHead><TableHead>Issue</TableHead><TableHead>Property</TableHead><TableHead>Urgency</TableHead><TableHead>Status</TableHead><TableHead>Response time</TableHead><TableHead>Supplier</TableHead><TableHead>Opened</TableHead></TableRow></TableHeader>
            <TableBody>
              {rows.map((t) => (
                <TableRow key={t.id} data-testid={`row-ticket-${t.id}`}>
                  <TableCell className="font-mono text-sm">#{t.number}</TableCell>
                  <TableCell>
                    <Link href={`/app/maintenance/${t.id}`} className="font-medium hover:underline">{t.title}</Link>
                    <div className="text-xs text-muted-foreground">{CATEGORY[t.category] ?? t.category}{t.source === "ai" ? " · from the guest's message" : ""}</div>
                  </TableCell>
                  <TableCell className="text-sm">{t.propertyName}{t.guestName && <div className="text-xs text-muted-foreground">{t.guestName}</div>}</TableCell>
                  <TableCell><Badge variant={URGENCY[t.urgency]?.tone ?? "secondary"}>{URGENCY[t.urgency]?.label ?? t.urgency}</Badge></TableCell>
                  <TableCell className="text-sm whitespace-nowrap">{TICKET_STATUS[t.status] ?? t.status}</TableCell>
                  <TableCell className="whitespace-nowrap">{t.sla ? <SlaBadge state={t.sla.state} overdue={t.sla.overdue} /> : null}</TableCell>
                  <TableCell className="text-sm">{t.supplierName ?? "—"}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap">{when(t.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}
      {adding && <NewTicketDialog onClose={() => setAdding(false)} />}
    </div>
  );
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const emptySupplier = {
  name: "", contactName: "", whatsapp: "", phone: "", email: "", categories: [] as string[], areas: "", calloutFee: "", typicalRates: "", paymentTerms: "",
  preferred: false, notes: "", hoursOn: false, days: [1, 2, 3, 4, 5, 6] as number[], start: "08:00", end: "18:00",
};
type SupplierForm = typeof emptySupplier;

const toForm = (s: Supplier): SupplierForm => ({
  name: s.name, contactName: s.contactName ?? "", whatsapp: s.whatsapp ?? "", phone: s.phone ?? "", email: s.email ?? "", categories: s.categories,
  areas: s.serviceAreas.join(", "), calloutFee: s.calloutFee == null ? "" : String(s.calloutFee), typicalRates: s.typicalRates ?? "", paymentTerms: s.paymentTerms ?? "",
  preferred: s.preferred, notes: s.notes ?? "", hoursOn: Boolean(s.workingHours), days: s.workingHours?.days ?? emptySupplier.days,
  start: s.workingHours?.start ?? emptySupplier.start, end: s.workingHours?.end ?? emptySupplier.end,
});

function ImportSuppliersDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const [rows, setRows] = useState<Array<Record<string, string>> | null>(null);
  const [preview, setPreview] = useState<SupplierImport | null>(null);
  const [fileName, setFileName] = useState("");
  const run = useMutation({
    mutationFn: async (v: { rows: Array<Record<string, string>>; dryRun: boolean }) => (await apiRequest("POST", `${HH}/suppliers/import`, v)).json(),
    onSuccess: (r: { data: SupplierImport }) => {
      if (r.data.dryRun) return setPreview(r.data);
      refresh();
      toast({ title: "Suppliers imported", description: `${r.data.created} added, ${r.data.updated} updated${r.data.skipped ? `, ${r.data.skipped} skipped` : ""}` });
      onClose();
    },
    onError: (e) => toast({ title: "Not imported", description: errText(e), variant: "destructive" }),
  });
  const read = (file: File) => {
    setFileName(file.name);
    setPreview(null);
    Papa.parse<Record<string, string>>(file, {
      header: true, skipEmptyLines: "greedy",
      complete: (res) => {
        const data = res.data.filter((r) => Object.values(r).some((v) => String(v ?? "").trim()));
        if (!data.length) return toast({ title: "No rows found", description: "The first line should be the column names.", variant: "destructive" });
        setRows(data);
        run.mutate({ rows: data, dryRun: true });
      },
      error: (err) => toast({ title: "Could not read the file", description: err.message, variant: "destructive" }),
    });
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import suppliers from a spreadsheet</DialogTitle>
          <DialogDescription>
            A CSV with a header row. Columns: Company, Contact, WhatsApp, Phone, Email, Categories (e.g. "Plumbing; AC"), Areas (e.g. "Dubai Marina; JBR"),
            Callout fee, Currency, Preferred (yes / no), Typical rates, Payment terms, Notes. A supplier already in your list (same name, number or email) is updated.
          </DialogDescription>
        </DialogHeader>
        <Input type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); }} data-testid="input-import-file" />
        {run.isPending && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}
        {preview && (
          <div className="space-y-2" data-testid="import-preview">
            <p className="text-sm">{fileName}: <span className="font-medium">{preview.created} new</span>, {preview.updated} to update{preview.skipped ? <>, <span className="text-destructive">{preview.skipped} with problems</span></> : null}.</p>
            <div className="max-h-64 overflow-y-auto rounded-md border text-sm">
              {preview.results.map((r) => (
                <div key={r.row} className="flex gap-2 border-b px-2 py-1 last:border-0" data-testid={`import-row-${r.row}`}>
                  <span className="w-12 shrink-0 text-muted-foreground">Row {r.row}</span>
                  <span className="flex-1">{r.name ?? "—"}</span>
                  <span className={r.action === "skip" ? "text-destructive" : "text-muted-foreground"}>{r.action === "create" ? "New" : r.action === "update" ? "Update" : r.error}</span>
                </div>
              ))}
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => rows && run.mutate({ rows, dryRun: false })} disabled={!rows || !preview || preview.created + preview.updated === 0 || run.isPending} data-testid="button-confirm-import">
            Import {preview ? preview.created + preview.updated : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SuppliersTab() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: Supplier[] }>({ queryKey: [`${HH}/suppliers`] });
  const [editing, setEditing] = useState<{ id: string | null; f: SupplierForm } | null>(null);
  const [importing, setImporting] = useState(false);
  const save = useMutation({
    mutationFn: async () => {
      const f = editing!.f;
      const body = {
        name: f.name, contactName: f.contactName.trim() || null, whatsapp: f.whatsapp.trim() || null, phone: f.phone.trim() || null, email: f.email.trim() || null,
        categories: f.categories, serviceAreas: f.areas.split(/[,;]/).map((a) => a.trim()).filter(Boolean),
        workingHours: f.hoursOn ? { days: [...f.days].sort(), start: f.start, end: f.end } : null,
        calloutFee: f.calloutFee ? Number(f.calloutFee) : null, typicalRates: f.typicalRates.trim() || null, paymentTerms: f.paymentTerms.trim() || null,
        preferred: f.preferred, notes: f.notes.trim() || null,
      };
      return (await apiRequest(editing!.id ? "PUT" : "POST", editing!.id ? `${HH}/suppliers/${editing!.id}` : `${HH}/suppliers`, body)).json();
    },
    onSuccess: () => { refresh(); setEditing(null); toast({ title: "Supplier saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const archive = useMutation({
    mutationFn: async (id: string) => (await apiRequest("POST", `${HH}/suppliers/${id}/archive`, { archived: true })).json(),
    onSuccess: () => { refresh(); toast({ title: "Supplier archived" }); },
    onError: (e) => toast({ title: "Not archived", description: errText(e), variant: "destructive" }),
  });
  const f = editing?.f;
  const set = <K extends keyof SupplierForm>(k: K, v: SupplierForm[K]) => setEditing((x) => x && { ...x, f: { ...x.f, [k]: v } });
  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Suppliers</h2>
          <p className="text-sm text-muted-foreground">Who fixes what, and where. Only suppliers that do a repair's category and serve the property's area are suggested for it. Performance comes from their jobs.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setImporting(true)} data-testid="button-import-suppliers"><Upload className="h-4 w-4 mr-2" />Import CSV</Button>
          <Button onClick={() => setEditing({ id: null, f: { ...emptySupplier } })} data-testid="button-add-supplier"><Plus className="h-4 w-4 mr-2" />Add supplier</Button>
        </div>
      </div>
      {isLoading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : !data?.data.length ? <p className="text-sm text-muted-foreground">No suppliers yet.</p> : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Supplier</TableHead><TableHead>Covers</TableHead><TableHead>Areas</TableHead><TableHead>Performance</TableHead><TableHead>Contact</TableHead><TableHead>Open jobs</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {data.data.map((s) => (
                <TableRow key={s.id} data-testid={`row-supplier-${s.id}`}>
                  <TableCell className="font-medium">
                    <Link href={`/app/maintenance/suppliers/${s.id}`} className="hover:underline">{s.preferred && <Star className="inline h-3.5 w-3.5 mr-1 text-amber-500" />}{s.name}</Link>
                    {s.contactName && <div className="text-xs text-muted-foreground">{s.contactName}</div>}
                    {s.documentAlerts.length > 0 && (
                      <div className="text-xs text-destructive" data-testid="supplier-doc-alert">
                        <AlertTriangle className="inline h-3 w-3 mr-1" />{s.documentAlerts.map((d) => `${DOCUMENT_KIND_LABEL[d.kind as DocumentKind] ?? d.kind} ${d.state === "expired" ? "expired" : "expires"} ${d.expiresOn}`).join(", ")}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">{s.categories.map((c) => CATEGORY[c] ?? c).join(", ") || "—"}</TableCell>
                  <TableCell className="text-sm" data-testid="supplier-areas">{s.serviceAreas.join(", ") || <span className="text-muted-foreground">All areas</span>}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap" data-testid="supplier-performance">{performanceText(s.stats)}</TableCell>
                  <TableCell className="text-sm">{[s.whatsapp && `WhatsApp ${s.whatsapp}`, s.email].filter(Boolean).join(" · ") || s.phone || "—"}</TableCell>
                  <TableCell>{s.openJobs}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <Button size="icon" variant="ghost" aria-label="Edit supplier" onClick={() => setEditing({ id: s.id, f: toForm(s) })}><Pencil className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" aria-label="Archive supplier" className="text-destructive" onClick={() => archive.mutate(s.id)}><Trash2 className="h-4 w-4" /></Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {importing && <ImportSuppliersDialog onClose={() => setImporting(false)} />}
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing?.id ? "Edit supplier" : "Add supplier"}</DialogTitle></DialogHeader>
          {f && (
            <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
              <div className="space-y-1.5"><Label>Company</Label><Input value={f.name} onChange={(e) => set("name", e.target.value)} required data-testid="input-supplier-name" /></div>
              <div className="space-y-1.5"><Label>Contact person</Label><Input value={f.contactName} onChange={(e) => set("contactName", e.target.value)} /></div>
              <div className="space-y-1.5"><Label>WhatsApp</Label><Input value={f.whatsapp} onChange={(e) => set("whatsapp", e.target.value)} placeholder="+971501234567" data-testid="input-supplier-whatsapp" /></div>
              <div className="space-y-1.5"><Label>Email</Label><Input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} data-testid="input-supplier-email" /></div>
              <div className="space-y-1.5"><Label>Phone</Label><Input value={f.phone} onChange={(e) => set("phone", e.target.value)} /></div>
              <div className="space-y-1.5"><Label>Call-out fee</Label><Input type="number" min={0} value={f.calloutFee} onChange={(e) => set("calloutFee", e.target.value)} /></div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Categories</Label>
                <div className="flex flex-wrap gap-3" data-testid="supplier-categories">
                  {ISSUE_CATEGORY_KEYS.map((c) => (
                    <label key={c} className="flex items-center gap-1.5 text-sm">
                      <Checkbox checked={f.categories.includes(c)} onCheckedChange={(v) => set("categories", v ? [...f.categories, c] : f.categories.filter((x) => x !== c))} />{CATEGORY[c]}
                    </label>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Service areas</Label>
                <Input value={f.areas} onChange={(e) => set("areas", e.target.value)} placeholder="e.g. Dubai Marina, JBR, Palm Jumeirah — leave empty for all areas" data-testid="input-supplier-areas" />
                <p className="text-xs text-muted-foreground">Matched against each property's city and address.</p>
              </div>
              <div className="space-y-1.5"><Label>Typical rates</Label><Input value={f.typicalRates} onChange={(e) => set("typicalRates", e.target.value)} placeholder="e.g. AED 150 / hour, parts extra" data-testid="input-supplier-rates" /></div>
              <div className="space-y-1.5"><Label>Payment terms</Label><Input value={f.paymentTerms} onChange={(e) => set("paymentTerms", e.target.value)} placeholder="e.g. on completion, 30 days" data-testid="input-supplier-terms" /></div>
              <div className="space-y-2 rounded-md border p-3 sm:col-span-2">
                <label className="flex items-center gap-2 text-sm"><Switch checked={f.hoursOn} onCheckedChange={(v) => set("hoursOn", v)} data-testid="switch-supplier-hours" />Set working hours (otherwise: any time)</label>
                {f.hoursOn && (
                  <div className="flex flex-wrap items-center gap-2">
                    {DAYS.map((d, i) => (
                      <Button key={d} type="button" size="sm" className="h-8 px-2" variant={f.days.includes(i) ? "default" : "outline"}
                        onClick={() => set("days", f.days.includes(i) ? f.days.filter((x) => x !== i) : [...f.days, i])}>{d}</Button>
                    ))}
                    <Input type="time" className="h-8 w-[110px]" value={f.start} onChange={(e) => set("start", e.target.value)} aria-label="From" />
                    <span className="text-sm">to</span>
                    <Input type="time" className="h-8 w-[110px]" value={f.end} onChange={(e) => set("end", e.target.value)} aria-label="To" />
                  </div>
                )}
              </div>
              <label className="flex items-center gap-2 text-sm sm:col-span-2"><Switch checked={f.preferred} onCheckedChange={(v) => set("preferred", v)} /> Preferred supplier (suggested first)</label>
              <div className="space-y-1.5 sm:col-span-2"><Label>Notes</Label><Textarea rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></div>
              <DialogFooter className="sm:col-span-2">
                <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
                <Button type="submit" disabled={save.isPending || !f.name.trim() || (f.hoursOn && !f.days.length)} data-testid="button-save-supplier">{save.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function approverText(a: SpendApprover, members: { id: string; name: string }[]) {
  if (a.type === "user") return "You (account owner)";
  if (a.type === "property_owner") return "The property's owner";
  return members.find((m) => m.id === a.id)?.name ?? "Team member";
}

type RuleDraft = { id: string | null; scope: string; category: string; limit: string; first: string; backup: string; minutes: string };
const encodeApprover = (a: SpendApprover | undefined) => (!a ? "none" : a.type === "team_member" ? `tm:${a.id}` : a.type);
const decodeApprover = (v: string): SpendApprover | null => (v === "none" ? null : v === "user" ? { type: "user" } : v === "property_owner" ? { type: "property_owner" } : { type: "team_member", id: v.slice(3) });

function SpendRulesTab() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: SpendRule[] }>({ queryKey: [`${HH}/spend-rules`] });
  const { data: props } = useQuery<{ data: Property[] }>({ queryKey: [`${HH}/properties`] });
  const { data: owners } = useQuery<{ data: Owner[] }>({ queryKey: [`${HH}/owners`] });
  const { data: membersRaw } = useQuery<any>({ queryKey: ["/api/team/members"], retry: false });
  const members = useMemo(() => {
    const list = Array.isArray(membersRaw) ? membersRaw : Array.isArray(membersRaw?.data) ? membersRaw.data : [];
    return list.filter((m: any) => m?.id && m.status !== "suspended").map((m: any) => ({ id: String(m.id), name: [m.firstName, m.lastName].filter(Boolean).join(" ") || m.email || "Team member" }));
  }, [membersRaw]);
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      const d = draft!;
      const approvers = [decodeApprover(d.first), decodeApprover(d.backup)].filter(Boolean);
      const body = {
        propertyId: d.scope.startsWith("p:") ? d.scope.slice(2) : null, ownerId: d.scope.startsWith("o:") ? d.scope.slice(2) : null,
        category: d.category === "any" ? null : d.category, autoApproveBelow: d.limit ? Number(d.limit) : null, approvers, escalateAfterMinutes: Number(d.minutes) || 60,
      };
      return (await apiRequest(d.id ? "PUT" : "POST", d.id ? `${HH}/spend-rules/${d.id}` : `${HH}/spend-rules`, body)).json();
    },
    onSuccess: () => { refresh(); setDraft(null); toast({ title: "Spend rule saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${HH}/spend-rules/${id}`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Rule removed" }); },
  });
  const set = (k: keyof RuleDraft, v: string) => setDraft((x) => x && { ...x, [k]: v });
  const approverOptions = [
    <SelectItem key="user" value="user">You (account owner)</SelectItem>,
    <SelectItem key="po" value="property_owner">The property's owner</SelectItem>,
    ...members.map((m: { id: string; name: string }) => <SelectItem key={m.id} value={`tm:${m.id}`}>{m.name}</SelectItem>),
  ];
  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">Spend rules</h2>
          <p className="text-sm text-muted-foreground">
            Repairs under the limit go ahead without asking and are recorded. Anything else is sent for approval (WhatsApp buttons, email or here);
            with no answer in time it goes to the backup approver. The most specific rule wins: property, then owner, then all properties. Without a rule, you approve everything.
          </p>
        </div>
        <Button onClick={() => setDraft({ id: null, scope: "all", category: "any", limit: "", first: "user", backup: "none", minutes: "60" })} data-testid="button-add-spend-rule"><Plus className="h-4 w-4 mr-2" />Add rule</Button>
      </div>
      {isLoading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : !data?.data.length ? <p className="text-sm text-muted-foreground">No rules yet: every repair needs your approval.</p> : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader><TableRow><TableHead>Applies to</TableHead><TableHead>Category</TableHead><TableHead>Goes ahead under</TableHead><TableHead>Approvers</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {data.data.map((r) => (
                <TableRow key={r.id} data-testid={`row-spend-rule-${r.id}`}>
                  <TableCell className="text-sm">{r.propertyName ? `Property: ${r.propertyName}` : r.ownerName ? `Owner: ${r.ownerName}` : "All properties"}</TableCell>
                  <TableCell className="text-sm">{r.category ? CATEGORY[r.category] ?? r.category : "Any"}</TableCell>
                  <TableCell className="text-sm">{r.autoApproveBelow != null ? r.autoApproveBelow.toLocaleString() : "Always ask"}</TableCell>
                  <TableCell className="text-sm">{r.approvers.length ? r.approvers.map((a) => approverText(a, members)).join(" → ") : "You"} <span className="text-muted-foreground">({r.escalateAfterMinutes} min each)</span></TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <Button size="icon" variant="ghost" aria-label="Edit rule" onClick={() => setDraft({ id: r.id, scope: r.propertyId ? `p:${r.propertyId}` : r.ownerId ? `o:${r.ownerId}` : "all", category: r.category ?? "any", limit: r.autoApproveBelow == null ? "" : String(r.autoApproveBelow), first: encodeApprover(r.approvers[0]) === "none" ? "user" : encodeApprover(r.approvers[0]), backup: encodeApprover(r.approvers[1]), minutes: String(r.escalateAfterMinutes) })}><Pencil className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" aria-label="Remove rule" className="text-destructive" onClick={() => remove.mutate(r.id)}><Trash2 className="h-4 w-4" /></Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <Dialog open={Boolean(draft)} onOpenChange={(o) => !o && setDraft(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{draft?.id ? "Edit spend rule" : "Add spend rule"}</DialogTitle>
            <DialogDescription>A property owner approves by WhatsApp from the phone number saved on their owner record, or by the email link.</DialogDescription>
          </DialogHeader>
          {draft && (
            <form className="grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Applies to</Label>
                <Select value={draft.scope} onValueChange={(v) => set("scope", v)}>
                  <SelectTrigger data-testid="select-rule-scope"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All properties</SelectItem>
                    {(owners?.data ?? []).map((o) => <SelectItem key={o.id} value={`o:${o.id}`}>Owner: {o.name}</SelectItem>)}
                    {(props?.data ?? []).map((p) => <SelectItem key={p.id} value={`p:${p.id}`}>Property: {p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Category</Label>
                <Select value={draft.category} onValueChange={(v) => set("category", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="any">Any</SelectItem>{ISSUE_CATEGORY_KEYS.map((c) => <SelectItem key={c} value={c}>{CATEGORY[c]}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5"><Label>Goes ahead under</Label><Input type="number" min={0} value={draft.limit} onChange={(e) => set("limit", e.target.value)} placeholder="Empty = always ask" data-testid="input-rule-limit" /></div>
              <div className="space-y-1.5">
                <Label>Approver</Label>
                <Select value={draft.first} onValueChange={(v) => set("first", v)}><SelectTrigger data-testid="select-rule-first"><SelectValue /></SelectTrigger><SelectContent>{approverOptions}</SelectContent></Select>
              </div>
              <div className="space-y-1.5">
                <Label>Backup approver</Label>
                <Select value={draft.backup} onValueChange={(v) => set("backup", v)}>
                  <SelectTrigger data-testid="select-rule-backup"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="none">None</SelectItem>{approverOptions}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 sm:col-span-2"><Label>Move to the backup after (minutes)</Label><Input type="number" min={5} value={draft.minutes} onChange={(e) => set("minutes", e.target.value)} /></div>
              <DialogFooter className="sm:col-span-2">
                <Button type="button" variant="outline" onClick={() => setDraft(null)}>Cancel</Button>
                <Button type="submit" disabled={save.isPending} data-testid="button-save-spend-rule">{save.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}

/** HHO-08: how fast each urgency must be handled; overdue tickets are escalated. Stored in hours, minutes on the server. */
function ResponseTimesTab() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: { maintenanceSla: MaintenanceSla } }>({ queryKey: [`${HH}/settings`] });
  const [draft, setDraft] = useState<{ enabled: boolean; visitGrace: string; limits: Record<SlaUrgency, { schedule: string; resolve: string }> } | null>(null);
  const sla = data?.data.maintenanceSla;
  const d = draft ?? (sla ? {
    enabled: sla.enabled, visitGrace: String(sla.visitGraceMinutes / 60),
    limits: Object.fromEntries(SLA_URGENCIES.map((u) => [u, { schedule: String(sla.limits[u].scheduleMinutes / 60), resolve: String(sla.limits[u].resolveMinutes / 60) }])) as Record<SlaUrgency, { schedule: string; resolve: string }>,
  } : null);
  const minutes = (hours: string) => Math.round((Number(hours) || 0) * 60);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${HH}/settings`, {
      maintenanceSla: {
        enabled: d!.enabled, visitGraceMinutes: minutes(d!.visitGrace),
        limits: Object.fromEntries(SLA_URGENCIES.map((u) => [u, { scheduleMinutes: minutes(d!.limits[u].schedule), resolveMinutes: minutes(d!.limits[u].resolve) }])),
      },
    })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [`${HH}/settings`] }); setDraft(null); toast({ title: "Response times saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!d) return <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />;
  const set = (next: Partial<typeof d>) => setDraft({ ...d, ...next });
  return (
    <Card className="max-w-2xl space-y-4 p-4">
      <div>
        <h2 className="font-semibold">Response times</h2>
        <p className="text-sm text-muted-foreground">
          How fast a fix must be arranged (a supplier booked) and the problem resolved, counted from when the ticket opens. An overdue ticket is escalated
          to you on WhatsApp and in the app with the next step — and again if it is still overdue one more period later.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm"><Switch checked={d.enabled} onCheckedChange={(v) => set({ enabled: v })} data-testid="switch-sla" />Escalate overdue tickets</label>
      <table className="w-full text-sm" data-testid="sla-limits">
        <thead><tr className="text-left text-xs text-muted-foreground"><th className="pb-2 font-medium">Urgency</th><th className="pb-2 font-medium">Fix arranged within (hours)</th><th className="pb-2 font-medium">Resolved within (hours)</th></tr></thead>
        <tbody>
          {SLA_URGENCIES.map((u) => (
            <tr key={u}>
              <td className="py-1 pr-2"><Badge variant={URGENCY[u]?.tone ?? "secondary"}>{URGENCY[u]?.label ?? u}</Badge></td>
              {(["schedule", "resolve"] as const).map((k) => (
                <td key={k} className="py-1 pr-2">
                  <Input type="number" min={0.1} step="0.5" className="max-w-[120px]" value={d.limits[u][k]} data-testid={`input-sla-${u}-${k}`}
                    onChange={(e) => set({ limits: { ...d.limits, [u]: { ...d.limits[u], [k]: e.target.value } } })} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="space-y-1.5">
        <Label>A booked visit may start up to (hours) late before it is escalated</Label>
        <Input type="number" min={0} step="0.5" className="max-w-[120px]" value={d.visitGrace} onChange={(e) => set({ visitGrace: e.target.value })} data-testid="input-sla-visit" />
      </div>
      <div className="flex justify-end">
        <Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-sla">{save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save</Button>
      </div>
    </Card>
  );
}

type SupplierQuotesSettings = {
  auto: boolean; suppliers: number; replyMinutes: Record<SlaUrgency, number>; remind: boolean; shareAccess: boolean; closeAfterHours: number;
};

/** HHO-10 / HHO-13: asking suppliers for quotes automatically, reply times, access and closing fixed tickets. */
function SupplierQuotesSettingsCard() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: { supplierQuotes: SupplierQuotesSettings } }>({ queryKey: [`${HH}/settings`] });
  const [draft, setDraft] = useState<SupplierQuotesSettings | null>(null);
  const d = draft ?? data?.data.supplierQuotes ?? null;
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", `${HH}/settings`, { supplierQuotes: d })).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [`${HH}/settings`] }); setDraft(null); toast({ title: "Quote settings saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!d) return null;
  const set = (next: Partial<SupplierQuotesSettings>) => setDraft({ ...d, ...next });
  return (
    <Card className="max-w-2xl space-y-4 p-4" data-testid="quote-settings">
      <div>
        <h2 className="font-semibold">Quotes and jobs</h2>
        <p className="text-sm text-muted-foreground">
          The AI asks the best-matching suppliers for a price and a time, reads their replies, reminds those who don't answer and, when replies close,
          sends you the best quote with the reason — your spend rules decide whether it needs your approval.
        </p>
      </div>
      <label className="flex items-center gap-2 text-sm"><Switch checked={d.auto} onCheckedChange={(v) => set({ auto: v })} data-testid="switch-auto-quotes" />Ask for quotes as soon as a ticket opens</label>
      <div className="flex flex-wrap items-end gap-4">
        <div className="space-y-1.5">
          <Label>Suppliers to ask</Label>
          <Select value={String(d.suppliers)} onValueChange={(v) => set({ suppliers: Number(v) })}>
            <SelectTrigger className="w-[100px]" data-testid="select-quote-suppliers"><SelectValue /></SelectTrigger>
            <SelectContent>{[1, 2, 3].map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <label className="flex items-center gap-2 text-sm pb-2"><Switch checked={d.remind} onCheckedChange={(v) => set({ remind: v })} />Remind suppliers who haven't answered half-way</label>
      </div>
      <div className="space-y-1.5">
        <Label>Replies close after (minutes)</Label>
        <div className="flex flex-wrap gap-3">
          {SLA_URGENCIES.map((u) => (
            <label key={u} className="flex items-center gap-2 text-sm">
              <Badge variant={URGENCY[u]?.tone ?? "secondary"}>{URGENCY[u]?.label ?? u}</Badge>
              <Input type="number" min={10} className="w-[100px]" value={d.replyMinutes[u]} data-testid={`input-reply-${u}`}
                onChange={(e) => set({ replyMinutes: { ...d.replyMinutes, [u]: Number(e.target.value) } })} />
            </label>
          ))}
        </div>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <Switch checked={d.shareAccess} onCheckedChange={(v) => set({ shareAccess: v })} data-testid="switch-share-access" />
        <span>Give the booked supplier the property's access details when nobody is staying<span className="block text-xs text-muted-foreground">Off: you are asked to arrange access. When a guest is staying, they let the supplier in.</span></span>
      </label>
      <div className="space-y-1.5">
        <Label>Close a fixed ticket by itself after (hours) if nobody reports a problem</Label>
        <Input type="number" min={1} className="max-w-[120px]" value={d.closeAfterHours} onChange={(e) => set({ closeAfterHours: Number(e.target.value) })} data-testid="input-close-after" />
      </div>
      <div className="flex justify-end">
        <Button onClick={() => save.mutate()} disabled={save.isPending || !draft} data-testid="button-save-quote-settings">{save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save</Button>
      </div>
    </Card>
  );
}

export default function MaintenancePage() {
  return (
    <div className="space-y-6">
      <PageHeader
        icon={Wrench}
        title="Maintenance"
        description="Problems at your properties, who fixes them, and who approves what they cost."
        actions={<Button variant="outline" asChild><Link href="/app/finance" data-testid="button-costs-ledger">Costs in the ledger</Link></Button>}
      />
      <Tabs defaultValue="tickets">
        <TabsList>
          <TabsTrigger value="tickets">Tickets</TabsTrigger>
          <TabsTrigger value="suppliers" data-testid="tab-suppliers">Suppliers</TabsTrigger>
          <TabsTrigger value="rules" data-testid="tab-spend-rules">Spend rules</TabsTrigger>
          <TabsTrigger value="sla" data-testid="tab-response-times">Response times</TabsTrigger>
        </TabsList>
        <TabsContent value="tickets" className="mt-4"><TicketsTab /></TabsContent>
        <TabsContent value="suppliers" className="mt-4"><SuppliersTab /></TabsContent>
        <TabsContent value="rules" className="mt-4"><SpendRulesTab /></TabsContent>
        <TabsContent value="sla" className="mt-4 space-y-4"><ResponseTimesTab /><SupplierQuotesSettingsCard /></TabsContent>
      </Tabs>
    </div>
  );
}

