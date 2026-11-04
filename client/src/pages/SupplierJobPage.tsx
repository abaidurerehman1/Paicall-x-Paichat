/**
 * HHO-10 / HHO-13: /q/:token — the supplier's private job page, opened from WhatsApp or email on
 * their phone, no login. Before booking: the job (no address, no guest details) and a form to
 * quote or decline. Once booked: where and when, Confirm / Can't make it / On my way / Arrived /
 * Done with the final cost, and photos or the invoice.
 */
import { useEffect, useRef, useState } from "react";
import { useRoute } from "wouter";
import { Camera, CheckCircle2, Loader2, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FILE_TYPES } from "@shared/files";

type View = {
  business: string; supplierName: string; phase: "quote" | "closed" | "job" | "done"; timeZone: string;
  job: {
    number: number; title: string; category: string; urgency: string; details: string | null; appliance: string | null; area: string | null;
    address: string | null; photos: number; timeWindow: string | null; deadline: string | null; visit: string | null; status: string;
  };
  quote: { amount: number; currency: string | null; earliest: string | null; inclusions: string | null; warranty: string | null; notes: string | null } | null;
  declined: boolean; confirmedAt: string | null; completedAt: string | null; finalAmount: number | null; currency: string | null;
};

const URGENCY: Record<string, string> = { emergency: "Emergency", same_day: "Today", can_wait: "Can wait" };

async function call(path: string, init?: RequestInit) {
  const res = await fetch(path, { ...init, headers: init?.body instanceof FormData ? undefined : { "Content-Type": "application/json" } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? "Something went wrong");
  return body.data;
}

export default function SupplierJobPage() {
  const [, params] = useRoute("/q/:token");
  const base = `/api/public/supplier-jobs/${params?.token ?? ""}`;
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState({ amount: "", earliestLocal: "", inclusions: "", warranty: "", notes: "" });
  const [finalAmount, setFinalAmount] = useState("");
  const [note, setNote] = useState("");
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => { call(base).then(setView, (e) => setError(e.message)); }, [base]);

  const run = async (fn: () => Promise<any>, ok?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const data = await fn();
      if (data?.view) { setView(data.view); setNotice(data.message ?? ok ?? null); } else if (data) { setView(data); setNotice(ok ?? null); }
    } catch (e: any) {
      setNotice(e.message);
    } finally {
      setBusy(false);
    }
  };
  const sendQuote = (decline: boolean) => run(() => call(`${base}/quote`, {
    method: "POST",
    body: JSON.stringify(decline ? { decline: true, notes: q.notes.trim() || null } : {
      amount: Number(q.amount), earliestLocal: q.earliestLocal || null, inclusions: q.inclusions.trim() || null,
      warranty: q.warranty.trim() || null, notes: q.notes.trim() || null,
    }),
  }), decline ? "Thanks for letting us know." : "Thanks! Your quote is in. We'll let you know if you're chosen.");
  const act = (action: string) => run(() => call(`${base}/job`, {
    method: "POST", body: JSON.stringify({ action, text: note.trim(), amount: action === "done" && Number(finalAmount) > 0 ? Number(finalAmount) : null }),
  }));
  const upload = (f: File) => run(() => { const form = new FormData(); form.append("file", f); return call(`${base}/files`, { method: "POST", body: form }); }, "Added — thank you.");

  if (error) return <div className="mx-auto max-w-md p-6 text-center text-sm text-muted-foreground" data-testid="supplier-link-error">{error}</div>;
  if (!view) return <div className="flex justify-center p-10"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  const j = view.job;

  return (
    <div className="mx-auto max-w-md space-y-4 p-4" data-testid="supplier-job-page">
      <div className="text-sm text-muted-foreground">{view.business} · for {view.supplierName}</div>
      <div>
        <h1 className="text-xl font-semibold" data-testid="supplier-job-title">Job #{j.number}: {j.title}</h1>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="secondary">{j.category}</Badge>
          <Badge variant={j.urgency === "emergency" ? "destructive" : "outline"}>{URGENCY[j.urgency] ?? j.urgency}</Badge>
          {j.area && <span className="inline-flex items-center gap-1 text-muted-foreground"><MapPin className="h-3.5 w-3.5" />{j.address ?? j.area}</span>}
        </div>
      </div>

      <Card className="space-y-2 p-4 text-sm">
        {j.details && <p className="whitespace-pre-wrap">{j.details}</p>}
        {j.appliance && <p><span className="text-muted-foreground">Appliance: </span>{j.appliance}</p>}
        {j.timeWindow && <p><span className="text-muted-foreground">When: </span>{j.timeWindow}</p>}
        {j.visit && <p data-testid="supplier-visit"><span className="text-muted-foreground">Visit: </span>{j.visit}</p>}
        {j.photos > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {Array.from({ length: j.photos }, (_, i) => (
              <a key={i} href={`${base}/photos/${i}`} target="_blank" rel="noreferrer"><img src={`${base}/photos/${i}`} alt={`Photo ${i + 1}`} className="h-20 w-20 rounded-md border object-cover" /></a>
            ))}
          </div>
        )}
      </Card>

      {notice && <div className="rounded-md bg-muted px-3 py-2 text-sm" data-testid="supplier-notice">{notice}</div>}

      {view.phase === "quote" && (
        <Card className="space-y-3 p-4" data-testid="supplier-quote-form">
          <div>
            <h2 className="font-semibold">Your quote</h2>
            <p className="text-xs text-muted-foreground">{j.deadline ? `Please answer by ${j.deadline}.` : ""} {view.quote ? `Sent: ${view.quote.currency ?? ""} ${view.quote.amount}${view.quote.earliest ? `, ${view.quote.earliest}` : ""}. You can change it.` : ""}</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label htmlFor="q-amount">Price</Label><Input id="q-amount" type="number" min={0} inputMode="decimal" value={q.amount} onChange={(e) => setQ({ ...q, amount: e.target.value })} data-testid="input-supplier-amount" /></div>
            <div className="space-y-1"><Label htmlFor="q-when">Earliest visit</Label><Input id="q-when" type="datetime-local" value={q.earliestLocal} onChange={(e) => setQ({ ...q, earliestLocal: e.target.value })} data-testid="input-supplier-when" /></div>
          </div>
          <div className="space-y-1"><Label htmlFor="q-incl">Includes</Label><Input id="q-incl" value={q.inclusions} onChange={(e) => setQ({ ...q, inclusions: e.target.value })} placeholder="e.g. parts and labour" /></div>
          <div className="space-y-1"><Label htmlFor="q-warranty">Warranty</Label><Input id="q-warranty" value={q.warranty} onChange={(e) => setQ({ ...q, warranty: e.target.value })} placeholder="e.g. 3 months" /></div>
          <div className="space-y-1"><Label htmlFor="q-notes">Note</Label><Textarea id="q-notes" rows={2} value={q.notes} onChange={(e) => setQ({ ...q, notes: e.target.value })} /></div>
          <div className="flex flex-wrap gap-2">
            <Button className="flex-1" onClick={() => sendQuote(false)} disabled={busy || !(Number(q.amount) > 0)} data-testid="button-supplier-quote">Send quote</Button>
            <Button variant="outline" onClick={() => sendQuote(true)} disabled={busy} data-testid="button-supplier-decline">Can't take it</Button>
          </div>
        </Card>
      )}

      {view.phase === "closed" && (
        <Card className="p-4 text-sm text-muted-foreground" data-testid="supplier-closed">
          {view.declined ? "You declined this job. Thank you for answering." : "Quotes for this job are closed. Thank you."}
        </Card>
      )}

      {(view.phase === "job" || view.phase === "done") && (
        <Card className="space-y-3 p-4" data-testid="supplier-job-actions">
          {view.phase === "done" ? (
            <p className="flex items-center gap-2 text-sm" data-testid="supplier-done"><CheckCircle2 className="h-4 w-4 text-green-600" />Done — thank you.{view.finalAmount != null ? ` Final cost ${view.currency ?? ""} ${view.finalAmount}.` : ""}</p>
          ) : (
            <>
              <p className="text-sm">{view.confirmedAt ? "You confirmed this visit." : "Please confirm the visit."}</p>
              <div className="grid grid-cols-2 gap-2">
                {!view.confirmedAt && <Button onClick={() => act("confirm")} disabled={busy} data-testid="button-supplier-confirm">Confirm</Button>}
                <Button variant="outline" onClick={() => act("on_way")} disabled={busy}>On my way</Button>
                <Button variant="outline" onClick={() => act("started")} disabled={busy} data-testid="button-supplier-arrived">Arrived</Button>
                <Button variant="outline" onClick={() => act("cant_make_it")} disabled={busy}>Can't make it</Button>
              </div>
              <div className="space-y-2 border-t pt-3">
                <Label htmlFor="final">Finished? Final amount</Label>
                <div className="flex gap-2">
                  <Input id="final" type="number" min={0} inputMode="decimal" value={finalAmount} onChange={(e) => setFinalAmount(e.target.value)} data-testid="input-supplier-final" />
                  <Button onClick={() => act("done")} disabled={busy} data-testid="button-supplier-done">Done</Button>
                </div>
              </div>
            </>
          )}
          <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note (optional)" />
          <input ref={file} type="file" className="hidden" accept={Object.keys(FILE_TYPES).join(",")} onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} data-testid="input-supplier-file" />
          <Button variant="outline" className="w-full" onClick={() => file.current?.click()} disabled={busy}><Camera className="mr-2 h-4 w-4" />Add photos or the invoice</Button>
        </Card>
      )}
    </div>
  );
}
