/**
 * HHO-10 / HHO-11 / HHO-13 on the ticket page:
 *   QuotesCard   ask suppliers for quotes; their answers side by side (price, when, inclusions,
 *                warranty, track record), best first with the recommendation and its reason;
 *                choose one (→ approval / booking), type in a quote given by phone, stop asking.
 *   JobCard      the booked supplier: job delivered, confirmed, reminded, done, final cost; once
 *                resolved, "Is it fixed?" — confirm (closes) or still broken (reopens).
 *   SupplierFiles photos and documents the supplier sent.
 */
import { useState } from "react";
import { Link } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, FileText, Image, Loader2, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { openPrivateFile } from "@/lib/private-files";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { HH } from "@/components/holiday-homes/shared";
import { fmtMoney, type QuoteRequest, type SupplierMatches, type TicketDetail } from "@/components/holiday-homes/maintenance";

const refresh = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(holiday-homes|approvals|finance)/.test(String(q.queryKey[0])) });
const when = (v: string) => new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const REPLY_TIMES: Array<[string, string]> = [["", "Default for this urgency"], ["30", "30 minutes"], ["60", "1 hour"], ["120", "2 hours"], ["240", "4 hours"], ["1440", "24 hours"]];
const CLOSED_BECAUSE: Record<string, string> = { all_answered: "everyone answered", deadline: "at the deadline", chosen: "a quote was chosen", cancelled: "stopped" };
const STATUS_TONE: Record<string, "default" | "secondary" | "destructive" | "outline"> = {
  quoted: "default", booked: "default", sent: "secondary", declined: "outline", no_response: "outline", failed: "destructive", lost: "outline", withdrawn: "outline",
};

function AskDialog({ ticket, onClose }: { ticket: TicketDetail; onClose: () => void }) {
  const { toast } = useToast();
  const { data } = useQuery<{ data: SupplierMatches }>({ queryKey: [`${HH}/suppliers/match?ticketId=${ticket.id}`] });
  const reachable = (data?.data.matches ?? []).filter((m) => m.supplier.whatsapp || m.supplier.email);
  const [picked, setPicked] = useState<string[] | null>(null);
  const chosen = picked ?? reachable.slice(0, 3).map((m) => m.supplier.id);
  const [reply, setReply] = useState("");
  const [windowText, setWindowText] = useState("");
  const ask = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${HH}/tickets/${ticket.id}/quotes`, {
      supplierIds: chosen, replyMinutes: reply ? Number(reply) : undefined, timeWindow: windowText.trim() || null,
    })).json(),
    onSuccess: () => { refresh(); onClose(); toast({ title: "Suppliers asked for quotes", description: "Their replies are read automatically and compared at the deadline." }); },
    onError: (e) => toast({ title: "Not sent", description: errText(e), variant: "destructive" }),
  });
  const toggle = (id: string) => setPicked(chosen.includes(id) ? chosen.filter((x) => x !== id) : chosen.length < 3 ? [...chosen, id] : chosen);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Ask suppliers for quotes</DialogTitle>
          <DialogDescription>Up to 3 suppliers get the problem, the area and when it's needed — not the guest's details or the address — and reply with a price and a time.</DialogDescription>
        </DialogHeader>
        {!data ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /> : !reachable.length ? (
          <p className="text-sm text-muted-foreground" data-testid="ask-none">No supplier with WhatsApp or email does this job in {data.data.property.city ?? "this area"}. Add one under Suppliers, or book by phone.</p>
        ) : (
          <div className="space-y-4">
            <div className="space-y-2" data-testid="ask-suppliers">
              {reachable.map((m) => (
                <label key={m.supplier.id} className="flex items-start gap-2 text-sm cursor-pointer">
                  <Checkbox checked={chosen.includes(m.supplier.id)} onCheckedChange={() => toggle(m.supplier.id)} disabled={!chosen.includes(m.supplier.id) && chosen.length >= 3} data-testid={`ask-${m.supplier.id}`} />
                  <span>
                    <span className="font-medium">{m.supplier.name}</span>{m.supplier.preferred && <Badge variant="secondary" className="ml-2">Preferred</Badge>}
                    <span className="block text-xs text-muted-foreground">{m.reasons.join(" · ")}{m.warnings.length ? <span className="text-amber-600 dark:text-amber-400"> · {m.warnings.join(" · ")}</span> : null}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Replies by</Label>
                <Select value={reply || "default"} onValueChange={(v) => setReply(v === "default" ? "" : v)}>
                  <SelectTrigger data-testid="select-reply-time"><SelectValue /></SelectTrigger>
                  <SelectContent>{REPLY_TIMES.map(([v, l]) => <SelectItem key={v || "default"} value={v || "default"}>{l}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1"><Label>When the work should happen</Label><Input value={windowText} onChange={(e) => setWindowText(e.target.value)} placeholder="e.g. tomorrow after 2 pm" data-testid="input-time-window" /></div>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => ask.mutate()} disabled={!chosen.length || ask.isPending} data-testid="button-send-rfq">{ask.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Ask {chosen.length || ""}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A quote the supplier gave by phone (or a decline), typed in by staff. */
function EnterQuoteDialog({ ticketId, request, onClose }: { ticketId: string; request: QuoteRequest; onClose: () => void }) {
  const { toast } = useToast();
  const [f, setF] = useState({ amount: "", earliestText: "", inclusions: "", warranty: "" });
  const save = useMutation({
    mutationFn: async (decline: boolean) => (await apiRequest("POST", `${HH}/tickets/${ticketId}/quotes/${request.id}`, decline ? { decline: true } : {
      amount: Number(f.amount), earliestText: f.earliestText.trim() || null, inclusions: f.inclusions.trim() || null, warranty: f.warranty.trim() || null,
    })).json(),
    onSuccess: () => { refresh(); onClose(); toast({ title: "Saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader><DialogTitle>{request.supplierName}'s quote</DialogTitle><DialogDescription>What they told you by phone.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label>Price</Label><Input type="number" min={0} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} data-testid="input-quote-amount" /></div>
          <div className="space-y-1"><Label>Can come</Label><Input value={f.earliestText} onChange={(e) => setF({ ...f, earliestText: e.target.value })} placeholder="e.g. today 18:00" /></div>
          <div className="space-y-1"><Label>Includes</Label><Input value={f.inclusions} onChange={(e) => setF({ ...f, inclusions: e.target.value })} placeholder="e.g. parts and labour" /></div>
          <div className="space-y-1"><Label>Warranty</Label><Input value={f.warranty} onChange={(e) => setF({ ...f, warranty: e.target.value })} placeholder="e.g. 3 months" /></div>
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => save.mutate(true)} disabled={save.isPending}>They declined</Button>
          <Button onClick={() => save.mutate(false)} disabled={!(Number(f.amount) > 0) || save.isPending} data-testid="button-save-quote">Save quote</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function track(r: QuoteRequest) {
  const s = r.supplier;
  return [s.rating != null ? `★ ${s.rating.toFixed(1)}` : null, s.jobs ? `${s.jobs} job${s.jobs === 1 ? "" : "s"}` : "new", s.completionRate != null && s.jobs >= 2 ? `${s.completionRate}% done` : null]
    .filter(Boolean).join(" · ");
}

export function QuotesCard({ ticket }: { ticket: TicketDetail }) {
  const { toast } = useToast();
  const q = ticket.quotes;
  const [asking, setAsking] = useState(false);
  const [entering, setEntering] = useState<QuoteRequest | null>(null);
  const choose = useMutation({
    mutationFn: async (requestId: string) => (await apiRequest("POST", `${HH}/tickets/${ticket.id}/quotes/${requestId}/choose`, {})).json(),
    onSuccess: (r: { data: { decision: string } }) => {
      refresh();
      toast(r.data.decision === "pending" ? { title: "Sent for approval", description: "The approver chooses on WhatsApp, by email or on the Approvals page." }
        : { title: "Booked", description: "The supplier gets the job and the guest the visit time." });
    },
    onError: (e) => toast({ title: "Not chosen", description: errText(e), variant: "destructive" }),
  });
  const stop = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${HH}/tickets/${ticket.id}/quotes/cancel`, {})).json(),
    onSuccess: () => { refresh(); toast({ title: "Stopped asking for quotes" }); },
    onError: (e) => toast({ title: "Not stopped", description: errText(e), variant: "destructive" }),
  });
  const booked = Boolean(ticket.supplierId) && !["reported", "triaged", "quoting", "awaiting_approval"].includes(ticket.status);
  const canStart = q.canStart || (!q.round && ["reported", "triaged"].includes(ticket.status));
  if (!q.round && !canStart) return null;
  const round = q.round;
  const recommended = q.requests.find((r) => r.id === q.recommendation?.requestId);
  const quoted = q.requests.filter((r) => r.quote);

  return (
    <Card className="p-4 space-y-3" data-testid="ticket-quotes">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Quotes</h2>
          <p className="text-xs text-muted-foreground" data-testid="quotes-status">
            {!round ? "Ask up to 3 matching suppliers for a price and a time; the AI reads their replies and recommends one."
              : round.status === "open" ? `Waiting for replies until ${round.deadlineText}. One reminder goes half-way.`
              : `Closed${round.closeReason && CLOSED_BECAUSE[round.closeReason] ? `: ${CLOSED_BECAUSE[round.closeReason]}` : ""}${round.closedAt ? ` · ${when(round.closedAt)}` : ""}.`}
            {round?.approval?.status === "pending" && <> <Link href={`/app/approvals?id=${round.approval.id}`} className="underline">Waiting for approval</Link>.</>}
          </p>
        </div>
        <div className="flex gap-2">
          {round?.status === "open" && <Button variant="outline" size="sm" onClick={() => stop.mutate()} disabled={stop.isPending} data-testid="button-stop-quotes">Stop asking</Button>}
          {canStart && <Button size="sm" onClick={() => setAsking(true)} data-testid="button-ask-quotes">{round ? "Ask again" : "Ask for quotes"}</Button>}
        </div>
      </div>

      {recommended && q.recommendation?.reason && (
        <div className="flex gap-2 rounded-md border border-primary/30 bg-primary/5 p-3 text-sm" data-testid="quote-recommendation">
          <Sparkles className="h-4 w-4 mt-0.5 text-primary shrink-0" />
          <span><span className="font-medium">Recommended: </span>{q.recommendation.reason}</span>
        </div>
      )}

      {q.requests.length > 0 && (
        <div className="overflow-x-auto -mx-4 px-4">
          <table className="w-full min-w-[640px] text-sm" data-testid="quotes-table">
            <thead>
              <tr className="text-left text-xs text-muted-foreground border-b">
                <th className="py-2 pr-3 font-medium">Supplier</th><th className="py-2 pr-3 font-medium">Price</th><th className="py-2 pr-3 font-medium">Can come</th>
                <th className="py-2 pr-3 font-medium">Includes / warranty</th><th className="py-2 pr-3 font-medium">Track record</th><th className="py-2 pr-3 font-medium">Status</th><th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {q.requests.map((r) => (
                <tr key={r.id} className={`border-b last:border-0 align-top ${r.recommended ? "bg-primary/5" : ""}`} data-testid={`quote-row-${r.id}`}>
                  <td className="py-2 pr-3">
                    <Link href={`/app/maintenance/suppliers/${r.supplierId}`} className="font-medium hover:underline">{r.supplierName}</Link>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {r.recommended && quoted.length > 0 && <Badge data-testid="badge-recommended">Recommended</Badge>}
                      {r.supplier.preferred && <Badge variant="secondary">Preferred</Badge>}
                      {r.supplier.documentAlerts.some((d) => d.state === "expired") && <Badge variant="destructive">Document expired</Badge>}
                    </div>
                  </td>
                  <td className="py-2 pr-3 font-medium whitespace-nowrap" data-testid="quote-price">{r.quote ? fmtMoney(r.quote.amount, r.quote.currency) : "—"}</td>
                  <td className="py-2 pr-3" data-testid="quote-when">{r.quote?.earliestText ?? "—"}</td>
                  <td className="py-2 pr-3 text-xs">
                    {[r.quote?.inclusions, r.quote?.warranty ? `${r.quote.warranty} warranty` : null].filter(Boolean).join(" · ") || "—"}
                    {r.quote?.validUntil && <div className={r.quote.expired ? "text-destructive" : "text-muted-foreground"}>{r.quote.expired ? "Expired" : "Valid until"} {r.quote.validUntil}</div>}
                  </td>
                  <td className="py-2 pr-3 text-xs">{track(r)}</td>
                  <td className="py-2 pr-3">
                    <Badge variant={STATUS_TONE[r.status] ?? "outline"} data-testid="quote-status">{r.statusLabel}</Badge>
                    {r.readBy === "ai" && <div className="text-xs text-muted-foreground mt-1">read by the AI</div>}
                    {r.status === "failed" && r.error && <div className="text-xs text-destructive mt-1">{r.error}</div>}
                  </td>
                  <td className="py-2 text-right whitespace-nowrap">
                    {r.status === "quoted" && !booked && !r.quote?.expired && (
                      <Button size="sm" variant={r.recommended ? "default" : "outline"} onClick={() => choose.mutate(r.id)} disabled={choose.isPending} data-testid={`button-choose-${r.id}`}>Choose</Button>
                    )}
                    {round?.status === "open" && ["sent", "no_response", "failed"].includes(r.status) && (
                      <Button size="sm" variant="ghost" onClick={() => setEntering(r)} data-testid={`button-enter-quote-${r.id}`}>Enter quote</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {asking && <AskDialog ticket={ticket} onClose={() => setAsking(false)} />}
      {entering && <EnterQuoteDialog ticketId={ticket.id} request={entering} onClose={() => setEntering(null)} />}
    </Card>
  );
}

export function JobCard({ ticket }: { ticket: TicketDetail }) {
  const { toast } = useToast();
  const job = ticket.job;
  const [complaint, setComplaint] = useState<string | null>(null);
  const settle = useMutation({
    mutationFn: async (fixed: boolean) => (await apiRequest("POST", `${HH}/tickets/${ticket.id}/fixed`, { fixed, note: fixed ? null : complaint?.trim() || null })).json(),
    onSuccess: (_r, fixed) => { refresh(); setComplaint(null); toast({ title: fixed ? "Closed: confirmed fixed" : "Reopened" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const resolved = ["resolved", "verified"].includes(ticket.status);
  if (!job && !resolved) return null;
  const step = (done: boolean, text: string, testId?: string) => (
    <li className={`flex items-start gap-2 ${done ? "" : "text-muted-foreground"}`} data-testid={testId}>
      {done ? <CheckCircle2 className="h-4 w-4 mt-0.5 text-green-600 shrink-0" /> : <span className="h-4 w-4 mt-0.5 rounded-full border shrink-0" />}<span>{text}</span>
    </li>
  );
  return (
    <Card className="p-4 space-y-3" data-testid="ticket-job">
      <h2 className="font-semibold">The job</h2>
      {job && (
        <ul className="space-y-1.5 text-sm">
          {step(Boolean(job.channel), job.channel ? `Sent to ${job.supplierName} by ${job.channel === "whatsapp" ? "WhatsApp" : "email"}` : `Not delivered to ${job.supplierName}${job.error ? ` (${job.error})` : ""}: call them`, "job-sent")}
          {step(Boolean(job.confirmedAt), job.confirmedAt ? `Confirmed ${when(job.confirmedAt)}` : "Waiting for their confirmation", "job-confirmed")}
          {ticket.scheduledFor && step(Boolean(job.visitRemindedAt), job.visitRemindedAt ? "Reminded before the visit" : `Visit ${when(ticket.scheduledFor)}`)}
          {step(Boolean(job.completedAt), job.completedAt ? `Done ${when(job.completedAt)}` : "Not done yet", "job-done")}
          {job.finalAmount != null && step(true, `Final cost ${fmtMoney(job.finalAmount, job.currency ?? "")}${job.amount != null && job.finalAmount !== job.amount ? ` (agreed ${fmtMoney(job.amount, job.currency ?? "")})` : ""}`, "job-final")}
        </ul>
      )}
      {resolved && (
        <div className="rounded-md border p-3 space-y-2" data-testid="fix-check">
          <p className="text-sm font-medium">Is it fixed?</p>
          <p className="text-xs text-muted-foreground">
            {ticket.fixCheckAt ? `The guest was asked ${when(ticket.fixCheckAt)}. ` : ""}It closes when the guest or you confirm, or by itself if nobody reports a problem in time.
          </p>
          {complaint == null ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => settle.mutate(true)} disabled={settle.isPending} data-testid="button-confirm-fixed">Confirm fixed</Button>
              <Button size="sm" variant="outline" onClick={() => setComplaint("")} data-testid="button-not-fixed">Still broken</Button>
            </div>
          ) : (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); settle.mutate(false); }}>
              <Input value={complaint} onChange={(e) => setComplaint(e.target.value)} placeholder="What's still wrong?" data-testid="input-not-fixed" />
              <Button size="sm" type="submit" variant="destructive" disabled={settle.isPending}>Reopen</Button>
            </form>
          )}
        </div>
      )}
    </Card>
  );
}

export function SupplierFiles({ ticket }: { ticket: TicketDetail }) {
  const { toast } = useToast();
  if (!ticket.files.length) return null;
  return (
    <Card className="p-4 space-y-2" data-testid="ticket-files">
      <h2 className="font-semibold">From the supplier</h2>
      <ul className="space-y-1 text-sm">
        {ticket.files.map((f) => (
          <li key={f.id}>
            <button type="button" className="inline-flex items-center gap-2 hover:underline text-left"
              onClick={() => openPrivateFile(`${HH}/tickets/${ticket.id}/files/${f.id}`).catch((e) => toast({ title: "Not opened", description: errText(e), variant: "destructive" }))}>
              {f.kind === "photo" ? <Image className="h-4 w-4" /> : <FileText className="h-4 w-4" />}{f.name}
              <span className="text-xs text-muted-foreground">{new Date(f.uploadedAt).toLocaleDateString()}</span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

