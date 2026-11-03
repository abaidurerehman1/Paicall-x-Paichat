/**
 * HHO-09: /app/maintenance/suppliers/:id — one supplier: what they do and where, how to reach
 * them, hours, rates and terms; performance from their jobs (completion, time to arrive / fix,
 * quote acceptance, average cost, rating); documents with expiry; their recent jobs.
 */
import { useRef, useState } from "react";
import { Link, useRoute } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronLeft, FileText, Loader2, Star, Trash2, Upload, Wrench } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { openPrivateFile, uploadPrivateFile } from "@/lib/private-files";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { HH } from "@/components/holiday-homes/shared";
import { CATEGORY, TICKET_STATUS, URGENCY, fmtMoney, type SupplierDetail, type SupplierDocument } from "@/components/holiday-homes/maintenance";
import { DOCUMENT_KINDS, DOCUMENT_KIND_LABEL, type DocumentKind, type DocumentState } from "@shared/suppliers";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const minutes = (m: number | null) => (m == null ? "—" : m < 60 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 6) / 10} h` : `${Math.round(m / 144) / 10} days`);
const when = (v: string) => new Date(v).toLocaleDateString(undefined, { dateStyle: "medium" });
const DOC_STATE: Record<DocumentState, { label: string; className: string }> = {
  valid: { label: "Valid", className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  expiring: { label: "Expires soon", className: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  expired: { label: "Expired", className: "bg-red-500/15 text-red-700 dark:text-red-300" },
  no_expiry: { label: "No expiry", className: "bg-muted text-muted-foreground" },
};

function Tile({ label, value, hint, testId }: { label: string; value: string; hint?: string; testId: string }) {
  return (
    <Card className="p-3" data-testid={testId}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-semibold">{value}</div>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
    </Card>
  );
}

function Documents({ supplierId }: { supplierId: string }) {
  const { toast } = useToast();
  const url = `${HH}/suppliers/${supplierId}/documents`;
  const { data } = useQuery<{ data: SupplierDocument[] }>({ queryKey: [url] });
  const [kind, setKind] = useState<DocumentKind>("trade_licence");
  const [expires, setExpires] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith(`${HH}/suppliers`) });
  const upload = useMutation({
    mutationFn: async (f: File) => uploadPrivateFile<SupplierDocument>(url, f, { kind, expiresOn: expires }),
    onSuccess: () => { refresh(); setExpires(""); toast({ title: "Document added" }); },
    onError: (e) => toast({ title: "Not added", description: errText(e), variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => (await apiRequest("DELETE", `${url}/${id}`)).json(),
    onSuccess: () => { refresh(); toast({ title: "Document removed" }); },
  });
  const docs = data?.data ?? [];
  return (
    <Card className="space-y-3 p-4" data-testid="supplier-documents">
      <div>
        <h2 className="font-semibold">Documents</h2>
        <p className="text-xs text-muted-foreground">Trade licence, insurance, certificates. Expired or soon-expiring ones are flagged when the supplier is suggested.</p>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label className="text-xs">Type</Label>
          <Select value={kind} onValueChange={(v) => setKind(v as DocumentKind)}>
            <SelectTrigger className="h-9 w-[160px]" data-testid="select-doc-kind"><SelectValue /></SelectTrigger>
            <SelectContent>{DOCUMENT_KINDS.map((k) => <SelectItem key={k} value={k}>{DOCUMENT_KIND_LABEL[k]}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1"><Label className="text-xs">Expires on</Label><Input type="date" className="h-9 w-[160px]" value={expires} onChange={(e) => setExpires(e.target.value)} data-testid="input-doc-expiry" /></div>
        <Button variant="outline" onClick={() => file.current?.click()} disabled={upload.isPending} data-testid="button-upload-doc">
          {upload.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}Upload PDF / photo
        </Button>
        <input ref={file} type="file" accept="application/pdf,image/*" className="hidden" data-testid="input-doc-file"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) upload.mutate(f); }} />
      </div>
      <ul className="divide-y text-sm">
        {docs.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center gap-2 py-2" data-testid={`doc-${d.id}`}>
            <FileText className="h-4 w-4 text-muted-foreground" />
            <span className="font-medium">{DOCUMENT_KIND_LABEL[d.kind as DocumentKind] ?? d.kind}</span>
            <button className="text-muted-foreground underline" onClick={() => openPrivateFile(`${url}/${d.id}`).catch((e) => toast({ title: errText(e), variant: "destructive" }))}>{d.file.name}</button>
            <span className={`ml-auto rounded px-2 py-0.5 text-xs font-medium ${DOC_STATE[d.state].className}`} data-testid="doc-state">
              {DOC_STATE[d.state].label}{d.expiresOn ? ` · ${d.expiresOn}` : ""}
            </span>
            <Button size="icon" variant="ghost" aria-label="Remove document" onClick={() => remove.mutate(d.id)}><Trash2 className="h-4 w-4" /></Button>
          </li>
        ))}
        {!docs.length && <li className="py-2 text-muted-foreground">No documents yet.</li>}
      </ul>
    </Card>
  );
}

export default function SupplierDetailPage() {
  const [, params] = useRoute("/app/maintenance/suppliers/:id");
  const id = params?.id ?? "";
  const { data, isLoading } = useQuery<{ data: SupplierDetail }>({ queryKey: [`${HH}/suppliers/${id}`], enabled: Boolean(id) });
  const s = data?.data;
  if (isLoading || !s) return <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  const st = s.stats;
  const facts: Array<[string, string]> = [
    ["Categories", s.categories.map((c) => CATEGORY[c] ?? c).join(", ") || "—"],
    ["Service areas", s.serviceAreas.join(", ") || "All areas"],
    ["Hours", s.workingHours ? `${s.workingHours.days.map((d) => DAYS[d]).join(", ")} ${s.workingHours.start}–${s.workingHours.end}` : "Any time"],
    ["Contact", [s.contactName, s.whatsapp && `WhatsApp ${s.whatsapp}`, s.phone, s.email].filter(Boolean).join(" · ") || "—"],
    ["Call-out fee", s.calloutFee != null ? fmtMoney(s.calloutFee, s.currency ?? "") : "—"],
    ["Typical rates", s.typicalRates ?? "—"],
    ["Payment terms", s.paymentTerms ?? "—"],
  ];
  return (
    <div className="space-y-6">
      <Link href="/app/maintenance" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="h-4 w-4" />Maintenance</Link>
      <PageHeader icon={Wrench} title={s.name} description={s.notes ?? "Supplier"}
        actions={<div className="flex gap-2">{s.preferred && <Badge><Star className="mr-1 h-3 w-3" />Preferred</Badge>}{s.archivedAt && <Badge variant="outline">Archived</Badge>}</div>} />
      {s.documentAlerts.length > 0 && (
        <Card className="flex items-center gap-2 border-destructive/40 bg-destructive/5 p-3 text-sm" data-testid="supplier-doc-alert">
          <AlertTriangle className="h-4 w-4 text-destructive" />
          {s.documentAlerts.map((d) => `${DOCUMENT_KIND_LABEL[d.kind as DocumentKind] ?? d.kind} ${d.state === "expired" ? "expired" : "expires"} ${d.expiresOn}`).join(" · ")}
        </Card>
      )}
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6" data-testid="supplier-stats">
        <Tile testId="stat-jobs" label="Jobs" value={String(st.jobs)} hint={`${st.completed} completed${st.cancelled ? ` · ${st.cancelled} cancelled` : ""}`} />
        <Tile testId="stat-completion" label="Completion" value={st.completionRate != null ? `${st.completionRate}%` : "—"} />
        <Tile testId="stat-arrive" label="Time to arrive" value={minutes(st.avgArriveMinutes)} hint="booked → started" />
        <Tile testId="stat-fix" label="Time to fix" value={minutes(st.avgFixMinutes)} hint="booked → resolved" />
        <Tile testId="stat-quotes" label="Quotes accepted" value={st.quoteAcceptanceRate != null ? `${st.quoteAcceptanceRate}%` : "—"} hint={`${st.quotesAccepted} of ${st.quotes}`} />
        <Tile testId="stat-rating" label="Rating" value={st.rating != null ? `★ ${st.rating}` : "—"} hint={st.averageCost != null ? `avg cost ${fmtMoney(st.averageCost, s.currency ?? "")}` : `${st.ratings} rated`} />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="p-4">
            <h2 className="mb-2 font-semibold">Recent jobs</h2>
            {!s.jobs.length ? <p className="text-sm text-muted-foreground">No jobs with you yet.</p> : (
              <Table data-testid="supplier-jobs">
                <TableHeader><TableRow><TableHead>Ticket</TableHead><TableHead>Property</TableHead><TableHead>Urgency</TableHead><TableHead>Status</TableHead><TableHead>Rating</TableHead></TableRow></TableHeader>
                <TableBody>
                  {s.jobs.map((j) => (
                    <TableRow key={j.id}>
                      <TableCell><Link href={`/app/maintenance/${j.id}`} className="hover:underline">#{j.number} {j.title}</Link><div className="text-xs text-muted-foreground">{when(j.createdAt)}</div></TableCell>
                      <TableCell className="text-sm">{j.propertyName}</TableCell>
                      <TableCell><Badge variant={URGENCY[j.urgency]?.tone ?? "secondary"}>{URGENCY[j.urgency]?.label ?? j.urgency}</Badge></TableCell>
                      <TableCell className="text-sm">{TICKET_STATUS[j.status] ?? j.status}</TableCell>
                      <TableCell className="text-sm">{j.rating ? "★".repeat(j.rating) : "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Card>
        </div>
        <div className="space-y-6">
          <Card className="space-y-2 p-4" data-testid="supplier-facts">
            {facts.map(([k, v]) => <div key={k} className="text-sm"><div className="text-xs text-muted-foreground">{k}</div><div>{v}</div></div>)}
          </Card>
          <Documents supplierId={s.id} />
        </div>
      </div>
    </div>
  );
}
