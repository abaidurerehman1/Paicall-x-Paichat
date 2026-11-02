/**
 * CHT-04: when the AI hands a chat to a person (account owner sets this).
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "./shared";

type Settings = {
  enabled: boolean; onHumanRequest: boolean; onNegativeSentiment: boolean; onLowConfidence: boolean;
  lowConfidenceAfter: number; keywords: string[]; message: string;
};
const KEY = "/api/conversations/handover-settings";

export function HandoverSettingsDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const { data } = useQuery<{ data: Settings }>({ queryKey: [KEY] });
  const [s, setS] = useState<Settings | null>(null);
  const [kw, setKw] = useState("");
  useEffect(() => { if (data && !s) setS(data.data); }, [data, s]);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", KEY, s)).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: [KEY] }); toast({ title: "Handover rules saved" }); onClose(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const set = (patch: Partial<Settings>) => setS((v) => (v ? { ...v, ...patch } : v));
  const Toggle = ({ k, label, hint }: { k: keyof Settings; label: string; hint: string }) => (
    <label className="flex items-start justify-between gap-3">
      <span><span className="text-sm font-medium">{label}</span><span className="block text-xs text-muted-foreground">{hint}</span></span>
      <Switch checked={Boolean(s?.[k])} onCheckedChange={(v) => set({ [k]: v } as Partial<Settings>)} disabled={!s?.enabled && k !== "enabled"} data-testid={`switch-handover-${k}`} />
    </label>
  );

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Handover rules</DialogTitle>
          <DialogDescription>When the website chatbot stops and a person takes over. Staff get an alert in the inbox (and an email when nobody is online).</DialogDescription>
        </DialogHeader>
        {!s ? null : (
          <div className="space-y-4">
            <Toggle k="enabled" label="Allow handover to staff" hint="Off: the AI always answers." />
            <Toggle k="onHumanRequest" label="When the customer asks for a person" hint={`"I want to talk to a person", "agent please", "customer service"…`} />
            <Toggle k="onNegativeSentiment" label="When the customer sounds upset" hint="Angry words, shouting, !!!" />
            <div className="space-y-2">
              <Toggle k="onLowConfidence" label="When the AI cannot answer" hint="The knowledge base has nothing on the question." />
              {s.onLowConfidence && s.enabled && (
                <div className="flex items-center gap-2 pl-1 text-sm">
                  after
                  <Select value={String(s.lowConfidenceAfter)} onValueChange={(v) => set({ lowConfidenceAfter: Number(v) })}>
                    <SelectTrigger className="h-8 w-[70px]"><SelectValue /></SelectTrigger>
                    <SelectContent>{[1, 2, 3, 4, 5].map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
                  </Select>
                  unanswered question(s) in a row
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <Label>Always hand over when the message mentions</Label>
              <div className="flex flex-wrap gap-1">
                {s.keywords.map((k) => (
                  <span key={k} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-xs">
                    {k}<button type="button" onClick={() => set({ keywords: s.keywords.filter((x) => x !== k) })} aria-label={`Remove ${k}`}><X className="h-3 w-3" /></button>
                  </span>
                ))}
              </div>
              <Input value={kw} onChange={(e) => setKw(e.target.value)} placeholder="e.g. refund, complaint, cancel — press Enter" disabled={!s.enabled}
                onKeyDown={(e) => { if (e.key === "Enter" && kw.trim()) { e.preventDefault(); if (!s.keywords.includes(kw.trim())) set({ keywords: [...s.keywords, kw.trim()] }); setKw(""); } }}
                data-testid="input-handover-keyword" />
            </div>
            <div className="space-y-1.5">
              <Label>Message to the customer</Label>
              <Textarea rows={2} value={s.message} onChange={(e) => set({ message: e.target.value })} data-testid="input-handover-message" />
              <p className="text-xs text-muted-foreground">The chat also shows the expected wait, based on how fast your team usually answers.</p>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={!s || save.isPending} data-testid="button-save-handover">Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
