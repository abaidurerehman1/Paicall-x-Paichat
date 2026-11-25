/**
 * CHT-03: Settings → Messaging → Messenger & Instagram — AI replies to DMs (chatbot), and per Facebook page:
 * receive its Messenger messages and the DMs of its linked Instagram account in the Inbox. Instagram needs a one-time
 * setup on Meta's side: a checklist before connecting, the steps on a page without Instagram (or whose Instagram
 * refused messages), and "Check again" to read the pages from Facebook afterwards.
 */
import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { HelpCircle, Instagram, Loader2, MessageCircle, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { DataCard } from "@/components/layout/DataCard";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { errText } from "@/components/calling/api";
import { INSTAGRAM_MESSAGES_OFF, INSTAGRAM_SETUP_STEPS } from "@shared/instagram-messaging";
import { InstagramDirect } from "./InstagramDirect";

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
  // Reads the pages again from Facebook (e.g. after linking Instagram), without reconnecting.
  const recheck = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/meta-leads/refresh")).json() as Promise<{ data: Overview }>,
    onSuccess: (r) => {
      refresh();
      const missing = r.data.pages.filter((p) => !p.instagram).map((p) => p.name);
      toast(missing.length
        ? { title: "Checked with Facebook", description: `No Instagram account linked yet: ${missing.join(", ")}` }
        : { title: "Instagram is linked", description: "Its DMs arrive in the Inbox once the page is switched on." });
    },
    onError: (e) => toast({ title: "Couldn't check with Facebook", description: errText(e), variant: "destructive" }),
  });
  // Pages whose Instagram steps were opened or closed by hand (a page whose Instagram refused messages starts open).
  const [stepsOpen, setStepsOpen] = useState<Record<string, boolean>>({});
  const o = overview?.data;
  const connected = o?.connections.some((c) => c.status === "connected");
  const broken = o?.connections.some((c) => c.needsReconnect);

  return (
    <DataCard icon={MessageCircle} title="Messenger & Instagram" description="DMs to your Facebook pages and Instagram accounts appear in the Inbox; the AI can answer them (same knowledge, handover, memory and actions as your other channels).">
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
        <InstagramDirect />
        <p className="text-sm font-medium">Facebook Pages (Messenger, and Instagram linked to a page)</p>
        {(!connected || broken) && (
          <div className="space-y-3 rounded-md border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span>{broken ? "Facebook access expired or was revoked." : "Connect Facebook to choose your pages."} Allow Messenger and Instagram messages when asked.</span>
              <Button size="sm" onClick={() => connect.mutate()} disabled={connect.isPending} data-testid="button-social-connect">{broken ? "Reconnect Facebook" : "Connect Facebook"}</Button>
            </div>
            {!broken && (
              <div className="text-xs text-muted-foreground" data-testid="instagram-checklist">
                <p className="font-medium text-foreground">For Instagram DMs through a page, before connecting (or use Connect Instagram above):</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {INSTAGRAM_SETUP_STEPS.slice(0, -1).map((step) => <li key={step.title}>{step.title}</li>)}
                </ul>
              </div>
            )}
          </div>
        )}
        {connected && !!o?.pages.length && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>Linked an Instagram account or changed a page on Facebook?</span>
            <CheckAgainButton onCheck={() => recheck.mutate()} checking={recheck.isPending} testId="button-social-recheck" />
          </div>
        )}
        {o?.pages.map((p) => {
          const instagramOff = p.lastError === INSTAGRAM_MESSAGES_OFF;
          const showSetup = stepsOpen[p.id] ?? instagramOff;
          return (
            <div key={p.id} className="flex flex-wrap items-center gap-3 rounded-md border p-2 text-sm" data-testid={`social-page-${p.pageId}`}>
              <Switch checked={p.messagingEnabled} disabled={toggle.isPending} onCheckedChange={(v) => toggle.mutate({ id: p.id, enabled: v })} data-testid={`switch-social-page-${p.pageId}`} />
              <span className="font-medium">{p.name}</span>
              <Badge variant="outline"><MessageCircle className="h-3 w-3 mr-1" />Messenger</Badge>
              {p.instagram ? <Badge variant="outline"><Instagram className="h-3 w-3 mr-1" />{p.instagram.username ? `@${p.instagram.username}` : "Instagram"}</Badge>
                : <span className="text-xs text-muted-foreground">No Instagram account linked to this page</span>}
              {(!p.instagram || instagramOff) && (
                <Button variant="ghost" size="sm" className="h-auto px-1 py-0 text-xs text-primary hover:underline" onClick={() => setStepsOpen((x) => ({ ...x, [p.id]: !showSetup }))}
                  data-testid={`button-instagram-help-${p.pageId}`}>
                  <HelpCircle className="mr-1 h-3 w-3" />{showSetup ? "Hide the steps" : p.instagram ? "How to fix" : "How to add Instagram"}
                </Button>
              )}
              {p.lastError && <span className="w-full text-xs text-destructive" data-testid={`social-page-error-${p.pageId}`}>{p.lastError}</span>}
              {showSetup && <InstagramSetup onCheck={() => recheck.mutate()} checking={recheck.isPending} />}
            </div>
          );
        })}
        {connected && !o?.pages.length && <p className="text-sm text-muted-foreground">No pages found for the connected Facebook account.</p>}
        <p className="text-xs text-muted-foreground">Meta lets you reply within 24 hours of the person's last message.</p>
      </div>
    </DataCard>
  );
}

function CheckAgainButton({ onCheck, checking, testId }: { onCheck: () => void; checking: boolean; testId: string }) {
  return (
    <Button size="sm" variant="outline" onClick={onCheck} disabled={checking} data-testid={testId}>
      {checking ? <Loader2 className="mr-1 h-3 w-3" /> : <RefreshCw className="mr-1 h-3 w-3" />}Check again
    </Button>
  );
}

/** Meta's one-time Instagram setup, step by step, then "Check again" to read the pages from Facebook. */
function InstagramSetup({ onCheck, checking }: { onCheck: () => void; checking: boolean }) {
  return (
    <div className="w-full space-y-2 rounded-md bg-muted/40 p-3 text-xs" data-testid="instagram-setup">
      <ol className="list-decimal space-y-1.5 pl-4">
        {INSTAGRAM_SETUP_STEPS.map((step) => (
          <li key={step.title}>
            <span className="font-medium text-foreground">{step.title}</span>
            <span className="block text-muted-foreground">{step.where}</span>
          </li>
        ))}
      </ol>
      <CheckAgainButton onCheck={onCheck} checking={checking} testId="button-instagram-check" />
    </div>
  );
}
