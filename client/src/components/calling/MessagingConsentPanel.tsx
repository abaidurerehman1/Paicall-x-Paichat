/**
 * CMP-02: a person's messaging consent on their contact page: current state per channel, the
 * history (the proof), suppressions, "Record consent", and the export of the proof.
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, FileText, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { downloadCsv, errText } from "./api";

type Proof = {
  currentConsent: Record<string, { status: string; at?: string; source?: string }>;
  events: { channel: string; address: string; status: string; method: string; source: string | null; proof: string | null; at: string }[];
  suppressions: { channel: string; address: string; scope: string; reason: string; at: string }[];
};
const CHANNELS = [["email", "Email"], ["sms", "SMS"], ["whatsapp", "WhatsApp"]] as const;
const STATUS: Record<string, "secondary" | "destructive" | "outline"> = { granted: "secondary", denied: "destructive", pending: "outline" };

export function MessagingConsentPanel({ contactId }: { contactId: string }) {
  const { toast } = useToast();
  const url = `/api/messaging-compliance/contacts/${contactId}/consent`;
  const { data } = useQuery<{ data: Proof }>({ queryKey: [url], staleTime: 0 });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ channel: "email", status: "granted", source: "", proof: "" });
  const record = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/messaging-compliance/consent", { contactId, ...form, source: form.source || undefined, proof: form.proof || undefined })).json(),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/messaging-compliance") || String(q.queryKey[0]).startsWith("/api/global-contacts") });
      setOpen(false);
      toast({ title: res.data?.status === "pending" ? "Confirmation email sent" : "Consent recorded", description: res.data?.message });
    },
    onError: (e) => toast({ title: "Not recorded", description: errText(e), variant: "destructive" }),
  });
  const p = data?.data;

  return (
    <Card className="space-y-3 p-4" data-testid="panel-messaging-consent">
      <div className="flex items-center justify-between gap-2">
        <h3 className="inline-flex items-center gap-2 font-medium"><FileText className="h-4 w-4" />Messaging consent</h3>
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" onClick={() => setOpen(true)} data-testid="button-record-consent"><Plus className="h-3.5 w-3.5 mr-1" />Record</Button>
          <Button size="sm" variant="ghost" onClick={() => downloadCsv(`${url}?format=csv`, "consent.csv").catch((e) => toast({ title: "Export failed", description: errText(e), variant: "destructive" }))} data-testid="button-export-consent"><Download className="h-3.5 w-3.5 mr-1" />Export</Button>
        </div>
      </div>
      <div className="space-y-1 text-sm">
        {CHANNELS.map(([c, label]) => {
          const st = p?.currentConsent?.[c]?.status;
          const sup = p?.suppressions.find((s) => s.channel === c || s.channel === "all");
          return (
            <div key={c} className="flex items-center justify-between gap-2" data-testid={`consent-${c}`}>
              <span>{label}</span>
              <span className="flex gap-1">
                {sup && <Badge variant="destructive">Suppressed</Badge>}
                <Badge variant={st ? STATUS[st] ?? "outline" : "outline"}>{st === "granted" ? "Opted in" : st === "denied" ? "Opted out" : st === "pending" ? "Awaiting confirmation" : "Not recorded"}</Badge>
              </span>
            </div>
          );
        })}
      </div>
      {p && p.events.length > 0 && (
        <div className="border-t pt-2 space-y-1 max-h-48 overflow-y-auto" data-testid="list-consent-events">
          {[...p.events].reverse().slice(0, 15).map((e, i) => (
            <div key={i} className="text-xs text-muted-foreground">
              <span className="text-foreground">{new Date(e.at).toLocaleString()}</span> · {e.channel} · {e.status} ({e.method.replace(/_/g, " ")}){e.source ? ` · ${e.source}` : ""}{e.proof ? ` · ${e.proof}` : ""}
            </div>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader><DialogTitle>Record consent</DialogTitle><DialogDescription>Kept in the contact's consent history as proof.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1"><Label>Channel</Label>
                <Select value={form.channel} onValueChange={(v) => setForm({ ...form, channel: v })}>
                  <SelectTrigger data-testid="select-consent-channel"><SelectValue /></SelectTrigger>
                  <SelectContent>{CHANNELS.map(([c, l]) => <SelectItem key={c} value={c}>{l}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1"><Label>Consent</Label>
                <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="granted">Opted in</SelectItem><SelectItem value="denied">Opted out</SelectItem></SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1"><Label htmlFor="mc-source">Source</Label><Input id="mc-source" placeholder="e.g. Website sign-up form" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} data-testid="input-consent-source-msg" /></div>
            <div className="space-y-1"><Label htmlFor="mc-proof">Proof</Label><Input id="mc-proof" placeholder="Link or reference" value={form.proof} onChange={(e) => setForm({ ...form, proof: e.target.value })} data-testid="input-consent-proof-msg" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => record.mutate()} disabled={record.isPending} data-testid="button-save-consent-msg">Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
