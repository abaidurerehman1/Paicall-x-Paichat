/**
 * HHO-07 / HHO-12: /app/maintenance/:id. One ticket: what was reported (guest messages, photos,
 * the appliance), status with automatic guest updates, the full history with who did what (HHO-08),
 * response times, booking a supplier (approved by spend rules or the host) and its costs as linked
 * ledger records (FIN-01: quote → approved expense → invoice → payment) with the final cost.
 */
import { useState } from "react";
import { Link, useRoute } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronLeft, Loader2, Plus, Send, Trash2, Wrench } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { PageHeader } from "@/components/layout/PageHeader";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { HH } from "@/components/holiday-homes/shared";
import { CATEGORY, SAFETY, TICKET_STATUS, URGENCY, type Supplier, type TicketDetail } from "@/components/holiday-homes/maintenance";
import { LinkedRecords, RecordDialog } from "@/components/finance/RecordParts";
import type { FinanceRecord } from "@/components/finance/api";
import type { RecordType } from "@shared/finance";
import { EntityTasks } from "@/components/tasks/TaskParts";
import { CostSummary, HistoryList, SlaPanel } from "@/components/holiday-homes/TicketHistory";

const when = (v: string) => new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
// A booking also writes finance records (FIN-01), so the ledger is refreshed with the ticket.
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(holiday-homes|approvals|finance)/.test(String(q.queryKey[0])) });

function BookDialog({ ticket, onClose }: { ticket: TicketDetail; onClose: () => void }) {
  const { toast } = useToast();
  const { data } = useQuery<{ data: Supplier[] }>({ queryKey: [`${HH}/suppliers`] });
  const all = data?.data ?? [];
  const suitable = [...all].sort((a, b) => Number(b.categories.includes(ticket.category)) - Number(a.categories.includes(ticket.category)) || Number(b.preferred) - Number(a.preferred));
  const [rows, setRows] = useState<Array<{ supplierId: string; amount: string; note: string }>>([{ supplierId: "", amount: "", note: "" }]);
  const [eta, setEta] = useState(ticket.etaNote ?? "");
  const book = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${HH}/tickets/${ticket.id}/book`, {
      options: rows.map((r) => ({ supplierId: r.supplierId, amount: Number(r.amount), note: r.note.trim() || null })), etaNote: eta.trim() || null,
    })).json(),
    onSuccess: (r: { data: { decision: string; jobSent?: boolean } }) => {
      refresh();
      onClose();
      toast(r.data.decision === "auto_approved"
        ? { title: "Booked", description: `Under the spend limit, so it went ahead.${r.data.jobSent === false ? " The job could not be sent — call the supplier." : " The job was sent to the supplier."}` }
        : { title: "Sent for approval", description: "The approver gets WhatsApp buttons, an email link and a notification here." });
    },
    onError: (e) => toast({ title: "Not booked", description: errText(e), variant: "destructive" }),
  });
  const valid = rows.every((r) => r.supplierId && r.amount !== "" && Number(r.amount) >= 0) && new Set(rows.map((r) => r.supplierId)).size === rows.length;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Book a supplier</DialogTitle>
          <DialogDescription>The first option is the recommended one. Under your spend rule's limit it is booked straight away; otherwise the approver chooses.</DialogDescription>
        </DialogHeader>
        {!all.length ? <p className="text-sm text-muted-foreground">Add suppliers first (Maintenance → Suppliers).</p> : (
          <div className="space-y-3">
            {rows.map((r, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2" data-testid={`book-option-${i}`}>
                <div className="flex-1 min-w-[180px] space-y-1">
                  {i === 0 && <Label className="text-xs text-muted-foreground">Supplier</Label>}
                  <Select value={r.supplierId} onValueChange={(v) => setRows(rows.map((x, j) => (j === i ? { ...x, supplierId: v } : x)))}>
                    <SelectTrigger data-testid={`select-book-supplier-${i}`}><SelectValue placeholder={i === 0 ? "Recommended supplier" : "Other supplier"} /></SelectTrigger>
                    <SelectContent>{suitable.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}{s.categories.includes(ticket.category) ? "" : " (other trade)"}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div className="w-[110px] space-y-1">
                  {i === 0 && <Label className="text-xs text-muted-foreground">Price</Label>}
                  <Input type="number" min={0} value={r.amount} aria-label="Price" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} data-testid={`input-book-amount-${i}`} />
                </div>
                <div className="flex-1 min-w-[140px] space-y-1">
                  {i === 0 && <Label className="text-xs text-muted-foreground">Note</Label>}
                  <Input value={r.note} aria-label="Note" placeholder="e.g. can come at 4 pm" onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} />
                </div>
                {i > 0 && <Button variant="ghost" size="icon" aria-label="Remove option" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>}
              </div>
            ))}
            {rows.length < 3 && <Button variant="outline" size="sm" onClick={() => setRows([...rows, { supplierId: "", amount: "", note: "" }])} data-testid="button-add-option"><Plus className="h-4 w-4 mr-1" />Add another option</Button>}
            <div className="space-y-1"><Label>What to tell the guest about timing</Label><Input value={eta} onChange={(e) => setEta(e.target.value)} placeholder="e.g. today between 4 and 6 pm" data-testid="input-book-eta" /></div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => book.mutate()} disabled={!valid || book.isPending} data-testid="button-confirm-book">{book.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Book</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function TicketDetailPage() {
  const [, params] = useRoute("/app/maintenance/:id");
  const { toast } = useToast();
  const id = params?.id ?? "";
  const { data, isLoading } = useQuery<{ data: TicketDetail }>({ queryKey: [`${HH}/tickets/${id}`], enabled: Boolean(id), refetchInterval: 15_000 });
  const [booking, setBooking] = useState(false);
  const [statusDraft, setStatusDraft] = useState<{ status: string; eta: string; notify: boolean } | null>(null);
  const [note, setNote] = useState("");
  const [guestText, setGuestText] = useState("");
  const [addingRecord, setAddingRecord] = useState<{ parent: FinanceRecord; type: RecordType } | null>(null);
  const t = data?.data;

  const setStatus = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${HH}/tickets/${id}/status`, { status: statusDraft!.status, etaNote: statusDraft!.eta.trim() || null, notifyGuest: statusDraft!.notify })).json(),
    onSuccess: () => { refresh(); setStatusDraft(null); toast({ title: "Status updated" }); },
    onError: (e) => toast({ title: "Not updated", description: errText(e), variant: "destructive" }),
  });
  const addNote = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${HH}/tickets/${id}/notes`, { note })).json(),
    onSuccess: () => { refresh(); setNote(""); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const messageGuest = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${HH}/tickets/${id}/message-guest`, { text: guestText })).json(),
    onSuccess: () => { refresh(); setGuestText(""); toast({ title: "Sent to the guest" }); },
    onError: (e) => toast({ title: "Not sent", description: errText(e), variant: "destructive" }),
  });

  if (isLoading || !t) return <div className="py-16 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  const closed = ["closed", "cancelled"].includes(t.status);
  const guestMessages: Array<{ text: string }> = t.timeline.find((e) => e.type === "created")?.data?.guestMessages ?? [];
  const pendingApproval = t.finance.find((r) => r.status === "pending_approval" && r.approvalRequestId)?.approvalRequestId ?? null;

  return (
    <div className="space-y-6">
      <Link href="/app/maintenance" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground"><ChevronLeft className="h-4 w-4" />Maintenance</Link>
      <PageHeader
        icon={Wrench}
        title={`#${t.number} ${t.title}`}
        description={[t.propertyName, t.guestName && `Guest: ${t.guestName}`, CATEGORY[t.category]].filter(Boolean).join(" · ")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={URGENCY[t.urgency]?.tone ?? "secondary"} data-testid="badge-urgency">{URGENCY[t.urgency]?.label}</Badge>
            <Select value={t.status} onValueChange={(v) => setStatusDraft({ status: v, eta: t.etaNote ?? "", notify: true })} disabled={closed}>
              <SelectTrigger className="w-[190px]" data-testid="select-ticket-status"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(TICKET_STATUS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
            </Select>
            {!closed && t.status !== "awaiting_approval" && !["resolved", "verified"].includes(t.status) && (
              <Button onClick={() => setBooking(true)} data-testid="button-book-supplier">Book supplier</Button>
            )}
          </div>
        }
      />

      {t.safetyFlags.length > 0 && (
        <Card className="p-3 border-destructive/40 bg-destructive/5 flex items-center gap-2 text-sm" data-testid="banner-safety">
          <AlertTriangle className="h-4 w-4 text-destructive" />Safety: {t.safetyFlags.map((f) => SAFETY[f] ?? f).join(", ")}
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="p-4 space-y-3">
            <h2 className="font-semibold">Reported</h2>
            {t.description && <p className="text-sm whitespace-pre-wrap" data-testid="text-ticket-description">{t.description}</p>}
            {guestMessages.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Guest's messages</p>
                {guestMessages.map((m, i) => <div key={i} className="text-sm rounded-md bg-muted px-3 py-2">{m.text}</div>)}
              </div>
            )}
            {t.appliance && (
              <p className="text-sm" data-testid="text-ticket-appliance">
                <span className="text-muted-foreground">Appliance: </span>{[t.appliance.name, t.appliance.brand, t.appliance.model].filter(Boolean).join(" ")}
                {t.appliance.notes && <span className="text-muted-foreground"> — {t.appliance.notes}</span>}
              </p>
            )}
            {t.photos.length > 0 && (
              <div className="flex flex-wrap gap-2">{t.photos.map((p, i) => <a key={i} href={p.url} target="_blank" rel="noreferrer"><img src={p.url} alt={p.caption ?? "Photo"} className="h-24 w-24 rounded-md object-cover border" /></a>)}</div>
            )}
            <div className="text-sm text-muted-foreground flex flex-wrap gap-x-4">
              {t.supplierName && <span>Supplier: <span className="text-foreground">{t.supplierName}</span></span>}
              {t.etaNote && <span>Timing: <span className="text-foreground">{t.etaNote}</span></span>}
              <span>Opened {when(t.createdAt)}{t.source === "ai" ? " from the guest's message" : ""}</span>
            </div>
          </Card>

          <Card className="p-4 space-y-3">
            <div>
              <h2 className="font-semibold">History</h2>
              <p className="text-xs text-muted-foreground">Everything about this ticket, with who or what did it: guest messages, status changes, quotes, the approval, the visit, invoices and payments.</p>
            </div>
            <HistoryList items={t.history} />
            <form className="flex gap-2" onSubmit={(ev) => { ev.preventDefault(); if (note.trim()) addNote.mutate(); }}>
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add an internal note" data-testid="input-ticket-note" />
              <Button type="submit" variant="outline" disabled={!note.trim() || addNote.isPending}>Add</Button>
            </form>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="p-4 space-y-3">
            <h2 className="font-semibold">Response times</h2>
            <SlaPanel sla={t.sla} />
          </Card>
          {t.conversationId && (
            <Card className="p-4 space-y-3">
              <h2 className="font-semibold">Message the guest</h2>
              <p className="text-xs text-muted-foreground">Status changes are sent automatically. Goes to the conversation the guest wrote from.</p>
              <Textarea rows={3} value={guestText} onChange={(e) => setGuestText(e.target.value)} data-testid="input-guest-message" />
              <Button className="w-full" onClick={() => messageGuest.mutate()} disabled={!guestText.trim() || messageGuest.isPending} data-testid="button-message-guest">
                <Send className="h-4 w-4 mr-2" />Send
              </Button>
            </Card>
          )}
          <EntityTasks link={{ ticketId: t.id, propertyId: t.propertyId }} title="Tasks" defaultType="maintenance" defaultTitle={`Fix: ${t.title}`} description="Visits and work for this ticket." />
          <Card className="p-4 space-y-3" data-testid="ticket-costs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">Costs</h2>
              {t.finance.length > 0 && <Link href={`/app/finance?ticketId=${t.id}`} className="text-xs underline">Open in ledger</Link>}
            </div>
            <p className="text-xs text-muted-foreground">Quotes, the approved expense, the supplier's invoice and the payment.</p>
            {pendingApproval && <Link href={`/app/approvals?id=${pendingApproval}`} className="text-xs underline">Open the approval</Link>}
            <CostSummary cost={t.cost} />
            <LinkedRecords records={t.finance} onAdd={(parent, type) => setAddingRecord({ parent, type })} />
          </Card>
        </div>
      </div>

      {booking && <BookDialog ticket={t} onClose={() => setBooking(false)} />}
      {addingRecord && <RecordDialog parent={addingRecord.parent} type={addingRecord.type} onClose={() => setAddingRecord(null)} />}
      <Dialog open={Boolean(statusDraft)} onOpenChange={(o) => !o && setStatusDraft(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Change status to "{statusDraft ? TICKET_STATUS[statusDraft.status] : ""}"</DialogTitle></DialogHeader>
          {statusDraft && (
            <div className="space-y-3">
              {statusDraft.status === "scheduled" && (
                <div className="space-y-1"><Label>Timing to tell the guest</Label><Input value={statusDraft.eta} onChange={(e) => setStatusDraft({ ...statusDraft, eta: e.target.value })} placeholder="e.g. tomorrow 10–12" data-testid="input-status-eta" /></div>
              )}
              {t.conversationId && (
                <label className="flex items-center gap-2 text-sm"><Switch checked={statusDraft.notify} onCheckedChange={(v) => setStatusDraft({ ...statusDraft, notify: v })} /> Update the guest</label>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setStatusDraft(null)}>Cancel</Button>
            <Button onClick={() => setStatus.mutate()} disabled={setStatus.isPending} data-testid="button-confirm-status">{setStatus.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
