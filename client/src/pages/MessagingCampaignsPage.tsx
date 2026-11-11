/**
 * CMP-03: /app/messaging-campaigns — email / SMS / WhatsApp campaigns: the list, a new campaign, and the brand
 * voice AI writes in. Each campaign opens in the builder (MessagingCampaignPage).
 */
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Loader2, Megaphone, Plus, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader } from "@/components/layout/PageHeader";
import { DataCard } from "@/components/layout/DataCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import type { BrandVoice } from "@shared/messaging-campaigns";

export const CAMPAIGN_STATUS: Record<string, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  draft: { label: "Draft", variant: "outline" },
  pending_approval: { label: "Waiting for approval", variant: "secondary" },
  scheduled: { label: "Scheduled", variant: "secondary" },
  starting: { label: "Starting", variant: "secondary" },
  running: { label: "Running", variant: "default" },
  paused: { label: "Paused", variant: "destructive" },
  completed: { label: "Completed", variant: "outline" },
  cancelled: { label: "Cancelled", variant: "outline" },
};

type Row = { id: string; name: string; status: string; enrolled: number; steps: Array<{ type: string }>; createdAt: string; launchedAt: string | null; reviewStatus: string | null };

export default function MessagingCampaignsPage() {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { data, isLoading } = useQuery<{ data: Row[] }>({ queryKey: ["/api/messaging-campaigns"] });
  const [creating, setCreating] = useState(false);
  const [voice, setVoice] = useState(false);
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/messaging-campaigns", { name })).json(),
    onSuccess: (r: { data: Row }) => { queryClient.invalidateQueries({ queryKey: ["/api/messaging-campaigns"] }); setLocation(`/app/messaging-campaigns/${r.data.id}`); },
    onError: (e) => toast({ title: "Not created", description: errText(e), variant: "destructive" }),
  });
  const rows = data?.data ?? [];
  return (
    <div className="space-y-6 p-6" data-testid="messaging-campaigns-page">
      <PageHeader title="Messaging campaigns" description="Email, SMS and WhatsApp sequences: pick the audience, let AI write the messages, check every detail, then launch." icon={Megaphone}
        actions={<>
          <Button variant="outline" onClick={() => setVoice(true)} data-testid="button-brand-voice"><Sparkles className="mr-1 h-4 w-4" />Brand voice</Button>
          <Button onClick={() => setCreating(true)} data-testid="button-new-messaging-campaign"><Plus className="mr-1 h-4 w-4" />New campaign</Button>
        </>} />
      <DataCard noPadding>
        {isLoading ? <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin" /></div> : !rows.length ? (
          <EmptyState icon={Megaphone} title="No messaging campaigns yet" description="Create one to send a sequence of emails, SMS or WhatsApp messages to a list." />
        ) : (
          <table className="w-full text-sm" data-testid="messaging-campaigns-table">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-3">Campaign</th><th className="p-3">Status</th><th className="p-3">Steps</th><th className="p-3 text-right">People</th><th className="p-3">Created</th></tr></thead>
            <tbody className="divide-y">
              {rows.map((c) => (
                <tr key={c.id} className="cursor-pointer hover:bg-muted/50" onClick={() => setLocation(`/app/messaging-campaigns/${c.id}`)} data-testid={`messaging-campaign-${c.id}`}>
                  <td className="p-3 font-medium">{c.name}</td>
                  <td className="p-3"><Badge variant={CAMPAIGN_STATUS[c.status]?.variant ?? "outline"}>{CAMPAIGN_STATUS[c.status]?.label ?? c.status}</Badge>{c.reviewStatus === "needs_review" && <Badge variant="destructive" className="ml-1">Review</Badge>}</td>
                  <td className="p-3 text-xs text-muted-foreground">{c.steps.map((s) => s.type).join(" → ")}</td>
                  <td className="p-3 text-right">{c.enrolled || "—"}</td>
                  <td className="p-3 text-xs">{new Date(c.createdAt).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </DataCard>
      {creating && (
        <Dialog open onOpenChange={(o) => !o && setCreating(false)}>
          <DialogContent>
            <DialogHeader><DialogTitle>New campaign</DialogTitle><DialogDescription>You can change everything before launch.</DialogDescription></DialogHeader>
            <div className="space-y-1"><Label>Name</Label><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Dubai Hills villas: viewings" data-testid="input-campaign-name" onKeyDown={(e) => e.key === "Enter" && name.trim() && create.mutate()} /></div>
            <DialogFooter><Button onClick={() => create.mutate()} disabled={!name.trim() || create.isPending} data-testid="button-create-campaign">Create</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {voice && <BrandVoiceDialog onClose={() => setVoice(false)} />}
    </div>
  );
}

export function BrandVoiceDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useToast();
  const { data } = useQuery<{ data: BrandVoice }>({ queryKey: ["/api/messaging-campaigns/brand-voice"] });
  const [v, setV] = useState<Record<string, string> | null>(null);
  const cur = v ?? (data?.data ? { tone: data.data.tone, audience: data.data.audience, dos: data.data.dos.join("\n"), donts: data.data.donts.join("\n"), signature: data.data.signature, example: data.data.example } : null);
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/messaging-campaigns/brand-voice", cur)).json(),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/messaging-campaigns/brand-voice"] }); toast({ title: "Brand voice saved" }); onClose(); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  if (!cur) return null;
  const f = (k: string, label: string, rows = 0, placeholder = "") => (
    <div className="space-y-1"><Label>{label}</Label>{rows ? <Textarea rows={rows} value={cur[k]} placeholder={placeholder} onChange={(e) => setV({ ...cur, [k]: e.target.value })} /> : <Input value={cur[k]} placeholder={placeholder} onChange={(e) => setV({ ...cur, [k]: e.target.value })} data-testid={`input-voice-${k}`} />}</div>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg" data-testid="brand-voice-dialog">
        <DialogHeader><DialogTitle>Brand voice</DialogTitle><DialogDescription>How AI writes your campaign messages.</DialogDescription></DialogHeader>
        <div className="space-y-3 text-sm">
          {f("tone", "Tone", 0, "Warm, concise and professional")}
          {f("audience", "Who you write to", 0, "Families and investors looking at villas in Dubai")}
          {f("dos", "Always (one per line)", 2, "Use the person's first name\nMention one concrete benefit")}
          {f("donts", "Never (one per line)", 2, "No discounts unless given\nNo slang")}
          {f("signature", "Email signature", 0, "Sara, Palm Homes")}
          {f("example", "An example of your writing (optional)", 3)}
        </div>
        <DialogFooter><Button onClick={() => save.mutate()} disabled={save.isPending} data-testid="button-save-voice">Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
