/**
 * FIN-02: /app/finance/invoices — supplier invoices and receipts read by the AI. They arrive on
 * WhatsApp (from a booked supplier), by email (the account's forwarding address) or by upload
 * here. Recorded ones go straight to the ledger on the right job; the rest wait here for review:
 * check what the AI read, choose the approved cost it belongs to, record — or discard.
 */
import { useRef, useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, FileText, Loader2, Receipt, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { openPrivateFile, uploadPrivateFile } from "@/lib/private-files";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { FIN, money, type FinanceRecord, type RecordList } from "@/components/finance/api";
import type { InvoiceReading } from "@shared/finance-documents";

type Doc = {
  id: string; source: string; sender: string | null; file: { id: string; name: string; mime: string }; status: string; statusLabel: string;
  reading: InvoiceReading | null; confidence: number | null; issues: string[]; error: string | null;
  supplierId: string | null; supplierName: string | null; ticketId: string | null; ticketNumber: number | null;
  expenseId: string | null; expenseTotal: number | null; recordId: string | null; recordNumber: number | null; createdAt: string;
};

const SOURCE: Record<string, string> = { whatsapp: "WhatsApp", email: "Email", upload: "Upload" };
const TONE: Record<string, "default" | "secondary" | "destructive" | "outline"> = { recorded: "default", needs_review: "destructive", processing: "secondary", failed: "destructive", not_invoice: "outline", discarded: "outline" };
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(finance|holiday-homes)/.test(String(q.queryKey[0])) });

function ReviewDialog({ doc, onClose }: { doc: Doc; onClose: () => void }) {
  const { toast } = useToast();
  const r = doc.reading;
  const { data } = useQuery<{ data: RecordList }>({ queryKey: [`${FIN}/records?type=expense&limit=200${doc.supplierId ? `&supplierId=${doc.supplierId}` : ""}`] });
  const expenses = (data?.data.records ?? []).filter((e: FinanceRecord) => e.status !== "cancelled");
  const [f, setF] = useState({
    expenseId: doc.expenseId ?? "", total: r?.total != null ? String(r.total) : "", tax: r?.tax != null ? String(r.tax) : "",
    subtotal: r?.subtotal != null ? String(r.subtotal) : "", invoiceNumber: r?.invoiceNumber ?? "", invoiceDate: r?.invoiceDate ?? "",
  });
  const record = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${FIN}/documents/${doc.id}/record`, {
      expenseId: f.expenseId, total: Number(f.total), tax: f.tax === "" ? null : Number(f.tax), subtotal: f.subtotal === "" ? null : Number(f.subtotal),
      invoiceNumber: f.invoiceNumber.trim() || null, invoiceDate: f.invoiceDate || null,
    })).json(),
    onSuccess: (res: { data: Doc }) => { refresh(); onClose(); toast({ title: "Invoice recorded", description: res.data.issues[0] ?? undefined }); },
    onError: (e) => toast({ title: "Not recorded", description: errText(e), variant: "destructive" }),
  });
  const discard = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${FIN}/documents/${doc.id}/discard`, {})).json(),
    onSuccess: () => { refresh(); onClose(); toast({ title: "Discarded" }); },
    onError: (e) => toast({ title: "Not discarded", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Review: {doc.file.name}</DialogTitle>
          <DialogDescription>Check what the AI read and choose the approved cost it belongs to.</DialogDescription>
        </DialogHeader>
        {doc.issues.length > 0 && <ul className="text-sm text-amber-700 dark:text-amber-400 list-disc pl-5" data-testid="review-issues">{doc.issues.map((i) => <li key={i}>{i}</li>)}</ul>}
        <Button variant="ghost" className="px-0 h-auto justify-start underline" onClick={() => openPrivateFile(`${FIN}/documents/${doc.id}/file`).catch((e) => toast({ title: "Not opened", description: errText(e), variant: "destructive" }))}>
          <FileText className="h-4 w-4 mr-1" />Open the file
        </Button>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2">
            <Label>Approved cost (job)</Label>
            <Select value={f.expenseId} onValueChange={(v) => setF({ ...f, expenseId: v })}>
              <SelectTrigger data-testid="select-review-expense"><SelectValue placeholder="Choose…" /></SelectTrigger>
              <SelectContent>{expenses.map((e) => <SelectItem key={e.id} value={e.id}>#{e.number} {e.description} — {money(e.total, e.currency)}{e.supplierName ? ` (${e.supplierName})` : ""}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-1"><Label>Total</Label><Input type="number" min={0} step="0.01" value={f.total} onChange={(e) => setF({ ...f, total: e.target.value })} data-testid="input-review-total" /></div>
          <div className="space-y-1"><Label>Tax</Label><Input type="number" min={0} step="0.01" value={f.tax} onChange={(e) => setF({ ...f, tax: e.target.value })} /></div>
          <div className="space-y-1"><Label>Invoice number</Label><Input value={f.invoiceNumber} onChange={(e) => setF({ ...f, invoiceNumber: e.target.value })} /></div>
          <div className="space-y-1"><Label>Invoice date</Label><Input type="date" value={f.invoiceDate} onChange={(e) => setF({ ...f, invoiceDate: e.target.value })} /></div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="ghost" className="text-destructive" onClick={() => discard.mutate()} disabled={discard.isPending} data-testid="button-discard-doc">Discard</Button>
          <Button onClick={() => record.mutate()} disabled={!f.expenseId || !(Number(f.total) > 0) || record.isPending} data-testid="button-record-doc">Record invoice</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function InboxCard() {
  const { toast } = useToast();
  const { data } = useQuery<{ data: { address: string | null; webhookUrl: string } }>({ queryKey: [`${FIN}/documents/inbox`] });
  if (!data) return null;
  const value = data.data.address ?? data.data.webhookUrl;
  return (
    <Card className="p-4 space-y-2" data-testid="invoice-inbox">
      <h2 className="font-semibold">Forward invoices by email</h2>
      <p className="text-xs text-muted-foreground">
        {data.data.address ? "Suppliers can email invoices here, or forward them yourself. PDFs and photos are read automatically."
          : "Point your mail provider's inbound route (e.g. invoices@yourdomain) to this address; PDFs and photos attached are read automatically."}
      </p>
      <div className="flex gap-2">
        <Input readOnly value={value} className="font-mono text-xs" data-testid="input-inbox-address" />
        <Button size="icon" variant="outline" aria-label="Copy" onClick={() => navigator.clipboard.writeText(value).then(() => toast({ title: "Copied" }))}><Copy className="h-4 w-4" /></Button>
      </div>
    </Card>
  );
}

export default function FinanceInvoicesPage() {
  const { toast } = useToast();
  const [tab, setTab] = useState("review");
  const [reviewing, setReviewing] = useState<Doc | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const status = tab === "review" ? "" : tab;
  const { data, isLoading } = useQuery<{ data: Doc[] }>({ queryKey: [`${FIN}/documents${status ? `?status=${status}` : ""}`], refetchInterval: 10_000, refetchOnMount: "always" });
  const upload = useMutation({
    mutationFn: (file: File) => uploadPrivateFile<Doc>(`${FIN}/documents`, file),
    onSuccess: (d) => {
      refresh();
      toast(d.status === "recorded" ? { title: "Invoice recorded", description: `On ${d.supplierName ?? "the supplier"}'s job${d.issues[0] ? ` — ${d.issues[0]}` : ""}.` }
        : { title: d.statusLabel, description: d.issues.join("; ") || d.error || undefined });
    },
    onError: (e) => toast({ title: "Not uploaded", description: errText(e), variant: "destructive" }),
  });
  const docs = data?.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader icon={Receipt} title="Invoices" description="Supplier invoices and receipts, read by the AI and recorded on the right job — with differences from the approved cost flagged."
        actions={<>
          <input ref={input} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="hidden" data-testid="input-invoice-file"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ""; }} />
          <Button onClick={() => input.current?.click()} disabled={upload.isPending} data-testid="button-upload-invoice">
            {upload.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Upload className="h-4 w-4 mr-2" />}Upload invoice
          </Button>
        </>} />
      <InboxCard />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="review" data-testid="tab-docs-review">Needs a look</TabsTrigger>
          <TabsTrigger value="recorded" data-testid="tab-docs-recorded">Recorded</TabsTrigger>
          <TabsTrigger value="all">All</TabsTrigger>
        </TabsList>
      </Tabs>
      <Card className="p-4">
        {isLoading ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : !docs.length ? (
          <p className="text-sm text-muted-foreground" data-testid="docs-empty">{tab === "review" ? "Nothing needs a look." : "No invoices yet."}</p>
        ) : (
          <ul className="divide-y" data-testid="docs-list">
            {docs.map((d) => (
              <li key={d.id} className="py-3 flex flex-wrap items-start justify-between gap-3" data-testid={`doc-${d.id}`}>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{d.reading?.supplierName ?? d.supplierName ?? d.file.name}</span>
                    <Badge variant={TONE[d.status] ?? "outline"}>{d.statusLabel}</Badge>
                    <span className="text-xs text-muted-foreground">{SOURCE[d.source] ?? d.source}{d.sender ? ` · ${d.sender}` : ""} · {new Date(d.createdAt).toLocaleString()}</span>
                  </div>
                  <p className="text-sm">
                    {d.reading?.total != null ? money(d.reading.total, d.reading.currency ?? "") : "No total"}
                    {d.reading?.invoiceNumber ? ` · invoice ${d.reading.invoiceNumber}` : ""}
                    {d.ticketId && <> · <Link href={`/app/maintenance/${d.ticketId}`} className="underline">ticket #{d.ticketNumber}</Link></>}
                    {d.recordId && <> · <Link href={`/app/finance/${d.recordId}`} className="underline">invoice #{d.recordNumber}</Link></>}
                  </p>
                  {d.issues.length > 0 && <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="doc-issues">{d.issues.join(" · ")}</p>}
                  {d.error && <p className="text-xs text-destructive">{d.error}</p>}
                </div>
                {(d.status === "needs_review" || d.status === "failed") && (
                  <Button size="sm" onClick={() => setReviewing(d)} data-testid={`button-review-${d.id}`}>Review</Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {reviewing && <ReviewDialog doc={reviewing} onClose={() => setReviewing(null)} />}
    </div>
  );
}
