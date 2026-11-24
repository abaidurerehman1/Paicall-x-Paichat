/**
 * CHT-03: Settings → Messaging → Messenger & Instagram — AI replies to DMs (chatbot), and per Facebook page:
 * receive its Messenger messages and the DMs of its linked Instagram account in the Inbox.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Instagram, MessageCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";

type Settings = { aiEnabled: boolean; chatbotId: string | null };
type Page = { id: string; pageId: string; name: string; messagingEnabled: boolean; instagram: { id: string; username: string | null } | null; lastError: string | null };
type Overview = { connections: Array<{ id: string; label: string; status: string; needsReconnect: boolean }>; pages: Page[] };

// The AI employees card shows the Messenger main employee, so it reloads too.
const refresh = () => queryClient.invalidateQueries({ predicate: (q) => /^\/api\/(social|meta-leads|ai-routing)/.test(String(q.queryKey[0])) });

export function SocialChannel() {
  const { toast } = useToast();
  const { data: settings } = useQuery<{ data: Settings }>({ queryKey: ["/api/social/settings"], staleTime: 0 });
  const { data: overview } = useQuery<{ data: Overview }>({ queryKey: ["/api/meta-leads"], staleTime: 0 });
  const { data: botsRaw } = useQuery<any>({ queryKey: ["/api/chat-platform/chatbots"] });
  const bots: Array<{ id: string; name: string }> = (Array.isArray(botsRaw) ? botsRaw : botsRaw?.data ?? []).map((b: any) => ({ id: String(b.id), name: String(b.name) }));
  const [s, setS] = useState<Settings | null>(null);
  useEffect(() => { if (settings?.data) setS(settings.data); }, [settings?.data]);

  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/social/settings", s)).json(),
    onSuccess: () => { refresh(); toast({ title: s?.aiEnabled ? "The AI now answers Messenger and Instagram" : "Saved" }); },
    onError: (e) => toast({ title: "Not saved", description: errText(e), variant: "destructive" }),
  });
  const toggle = useMutation({
    mutationFn: async (v: { id: string; enabled: boolean }) => (await apiRequest("PUT", `/api/social/pages/${v.id}/messaging`, { enabled: v.enabled })).json(),
    onSuccess: (_r, v) => { refresh(); toast({ title: v.enabled ? "Messages now arrive in the Inbox" : "Messages switched off" }); },
    onError: (e) => { refresh(); toast({ title: "Not changed", description: errText(e), variant: "destructive" }); },
  });
  const connect = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/integrations/meta_lead_ads/connect")).json(),
    onSuccess: (r: { data: { authorizeUrl: string } }) => { window.location.href = r.data.authorizeUrl; },
    onError: (e) => toast({ title: "Cannot connect", description: errText(e), variant: "destructive" }),
  });
  const o = overview?.data;
  const connected = o?.connections.some((c) => c.status === "connected");
  const broken = o?.connections.some((c) => c.needsReconnect);

  return (
    <DataCard icon={MessageCircle} title="Messenger & Instagram" description="DMs to your Facebook pages and their Instagram accounts appear in the Inbox; the AI can answer them (same knowledge, handover, memory and actions as your other channels).">
      <div className="space-y-4" data-testid="social-channel">
        {s && (
          <div className="grid gap-3 sm:grid-cols-[auto_1fr_auto] sm:items-center" data-testid="social-ai">
            <label className="flex items-center gap-2 text-sm"><Switch checked={s.aiEnabled} onCheckedChange={(v) => setS({ ...s, aiEnabled: v })} data-testid="switch-social-ai" />AI answers</label>
            <Select value={s.chatbotId ?? undefined} onValueChange={(v) => setS({ ...s, chatbotId: v })}>
              <SelectTrigger data-testid="select-social-bot"><SelectValue placeholder={bots.length ? "Choose the chatbot" : "Create a chatbot first"} /></SelectTrigger>
              <SelectContent>{bots.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
            </Select>
            <Button onClick={() => save.mutate()} disabled={save.isPending || (s.aiEnabled && !s.chatbotId)} data-testid="button-social-save">Save</Button>
          </div>
        )}
        {(!connected || broken) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
            <span>{broken ? "Facebook access expired or was revoked." : "Connect Facebook to choose your pages."} Allow Messenger and Instagram messages when asked.</span>
            <Button size="sm" onClick={() => connect.mutate()} disabled={connect.isPending} data-testid="button-social-connect">{broken ? "Reconnect Facebook" : "Connect Facebook"}</Button>
          </div>
        )}
        {o?.pages.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-3 rounded-md border p-2 text-sm" data-testid={`social-page-${p.pageId}`}>
            <Switch checked={p.messagingEnabled} disabled={toggle.isPending} onCheckedChange={(v) => toggle.mutate({ id: p.id, enabled: v })} data-testid={`switch-social-page-${p.pageId}`} />
            <span className="font-medium">{p.name}</span>
            <Badge variant="outline"><MessageCircle className="h-3 w-3 mr-1" />Messenger</Badge>
            {p.instagram ? <Badge variant="outline"><Instagram className="h-3 w-3 mr-1" />{p.instagram.username ? `@${p.instagram.username}` : "Instagram"}</Badge>
              : <span className="text-xs text-muted-foreground">No Instagram account linked to this page</span>}
            {p.lastError && <span className="w-full text-xs text-destructive">{p.lastError}</span>}
          </div>
        ))}
        {connected && !o?.pages.length && <p className="text-sm text-muted-foreground">No pages found for the connected Facebook account.</p>}
        <p className="text-xs text-muted-foreground">Meta lets you reply within 24 hours of the person's last message.</p>
      </div>
    </DataCard>
  );
}
